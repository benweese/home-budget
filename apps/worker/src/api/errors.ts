/**
 * One JSON error shape for the whole API: `{ "error": { "code", "message", "issues"? } }`. The code is for
 * programs (stable), the message is plain words for people, and `issues` lists what was wrong with a request's
 * input (one entry per field). Nothing in an error holds money, names or other data from the household.
 */

import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { AppEnv } from "./env.ts";
import { createThrottle, sendNotice } from "../notify/discord.ts";
import { API_ROUTES } from "./access.ts";
import { realNow } from "./clock.ts";

/** The stable words a program can branch on in an error answer. */
export type ErrorCode =
	| "invalid_request"
	| "invalid_now"
	| "now_override_not_allowed"
	| "unauthorized"
	| "forbidden"
	| "not_found"
	| "method_not_allowed"
	| "conflict"
	| "payload_too_large"
	| "unsupported_media_type"
	| "too_many_requests"
	| "balance_unknown"
	| "not_implemented"
	| "misconfigured"
	| "not_set_up"
	| "report_limit"
	| "upstream_failed"
	| "internal";

/** One thing wrong with one field of a request. */
export interface Issue {
	readonly path: string;
	readonly message: string;
}

/** The one JSON shape of every API error. */
export interface ErrorBody {
	readonly error: {
		readonly code: ErrorCode;
		readonly message: string;
		readonly issues?: readonly Issue[];
	};
}

/** Builds that shape, for places that answer without throwing an {@link ApiError}. */
export function errorBody(code: ErrorCode, message: string, issues?: readonly Issue[]): ErrorBody {
	return { error: { code, message, ...(issues === undefined ? {} : { issues }) } };
}

/** Throw it from a route or middleware; `onError` turns it into the error shape. */
export class ApiError extends Error {
	readonly status: ContentfulStatusCode;
	readonly code: ErrorCode;
	readonly issues: readonly Issue[] | undefined;

	constructor(status: ContentfulStatusCode, code: ErrorCode, message: string, issues?: readonly Issue[]) {
		super(message);
		this.name = "ApiError";
		this.status = status;
		this.code = code;
		this.issues = issues;
	}
}

/** One crash alert per ten minutes per isolate: a page that fails on every request tells the channel once, not hundreds of times. */
const crashAlertDue = createThrottle(10 * 60_000);

/**
 * Tells the Discord channel (if the `DISCORD_WEBHOOK_URL` secret is set) that a request crashed: the error's kind, the
 * method (only a known one) and the route pattern (`/api/entries/:id/note`, never the real path or query). Runs after the answer
 * (`waitUntil`), and does nothing where there is no execution context.
 */
function alertCrash(c: Context<AppEnv>, error: Error): void {
	try {
		const hook = c.env.DISCORD_WEBHOOK_URL;
		if (hook === undefined) return;
		const kind = /^[A-Za-z0-9_]{1,40}$/.test(error.name) ? error.name : "Error";
		// A method is any token the caller chose: only the ones the API knows are repeated.
		const method = ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(c.req.method) ? c.req.method : "?";
		const ctx = c.executionCtx; // throws where there is none (a unit test calling the app directly): nothing sent
		// The slot is taken only now that a post can really be made.
		if (!crashAlertDue(realNow().getTime())) return;
		ctx.waitUntil(
			sendNotice(hook, {
				level: "error",
				text: `A request crashed: ${method} ${routePath(c, -1)} (${kind}). Alerts like this are sent at most once every ten minutes.`,
			}),
		);
	} catch {
		// An alert must never turn a 500 answer into something worse (no env, no execution context).
	}
}

/** The handler for anything a route throws. Unexpected errors say nothing about their cause. */
export function onError(error: Error, c: Context<AppEnv>): Response {
	if (error instanceof ApiError) {
		return c.json(errorBody(error.code, error.message, error.issues), error.status);
	}
	if (error instanceof HTTPException) {
		return c.json(errorBody("invalid_request", "The request couldn't be read."), 400);
	}
	// Only the error's kind is logged: its message can hold row values.
	console.error(`Unhandled ${error.name}`);
	alertCrash(c, error);
	return c.json(errorBody("internal", "Something went wrong on our side. Try again in a moment."), 500);
}

const pathMatches = (pattern: string, path: string): boolean => {
	const want = pattern.split("/");
	const have = path.split("/");
	return want.length === have.length && want.every((part, i) => part.startsWith(":") || part === have.at(i));
};

/** A 404 in the error shape; a known path asked with the wrong method is a 405 that says which methods work. */
export function notFound(c: Context): Response {
	const methods = API_ROUTES.filter((r) => pathMatches(r.path, c.req.path)).map((r) => r.method);
	if (methods.length > 0 && !methods.some((m) => m === c.req.method)) {
		c.header("Allow", [...new Set(methods)].join(", "));
		return c.json(errorBody("method_not_allowed", "That address doesn't answer to that method."), 405);
	}
	return c.json(errorBody("not_found", "There is nothing at that address."), 404);
}
