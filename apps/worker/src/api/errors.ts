/**
 * One JSON error shape for the whole API: `{ "error": { "code", "message", "issues"? } }`. The code is for
 * programs (stable), the message is plain words for people, and `issues` lists what was wrong with a request's
 * input (one entry per field). Nothing in an error holds money, names or other data from the household.
 */

import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { API_ROUTES } from "./access.ts";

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
	| "balance_unknown"
	| "not_implemented"
	| "misconfigured"
	| "internal";

/** One thing wrong with one field of a request. */
export interface Issue {
	readonly path: string;
	readonly message: string;
}

export interface ErrorBody {
	readonly error: {
		readonly code: ErrorCode;
		readonly message: string;
		readonly issues?: readonly Issue[];
	};
}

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

/** The handler for anything a route throws. Unexpected errors say nothing about their cause. */
export function onError(error: Error, c: Context): Response {
	if (error instanceof ApiError) {
		return c.json(errorBody(error.code, error.message, error.issues), error.status);
	}
	if (error instanceof HTTPException) {
		return c.json(errorBody("invalid_request", "The request couldn't be read."), 400);
	}
	// Only the error's kind is logged: its message can hold row values.
	console.error(`Unhandled ${error.name}`);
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
