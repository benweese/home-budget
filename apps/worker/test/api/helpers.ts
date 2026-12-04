import { env } from "cloudflare:workers";
import { beforeAll } from "vitest";
import { z } from "zod";
import { hc } from "hono/client";
import app, { type AppType } from "../../src/index.ts";
import type { Bindings } from "../../src/api/env.ts";
import { createDb } from "../../src/db/index.ts";
import { seedAddams } from "../../src/db/seed.ts";
import { DEV_LOGINS, seedDevLogins } from "../../src/dev/logins.ts";
import { stubToken } from "../../src/dev/stub-token.ts";

/** The demo's Thursday, 10:00 in the household's time zone (the Addams seed's "today"). */
export const NOW = "2026-12-03T15:00:00Z";

/** Seeds the Addams household and the dev logins into this test file's database. Call in `beforeAll`. */
export function seedApi(): void {
	beforeAll(async () => {
		const db = createDb(env.DB);
		await seedAddams(db);
		await seedDevLogins(db);
	});
}

export type Who = keyof typeof DEV_LOGINS | "nobody";

export interface CallOptions {
	/** Who signs in (default: nobody, no token). */
	readonly as?: Who;
	/** The X-Now header (default: NOW); `null` sends none. */
	readonly now?: string | null;
	readonly method?: string;
	/** A JSON body (sent with the JSON content type). */
	readonly body?: unknown;
	/** Extra request headers. */
	readonly headers?: Record<string, string>;
	/** Bindings for this call; the default has the stub login and the override on, like the local config. */
	readonly bindings?: Partial<Bindings>;
}

/** A made-up backup key (32 bytes in base64) for tests that run the real backup job. */
export const TEST_BACKUP_KEY = btoa(
	String.fromCharCode(...Array.from({ length: 32 }, (_, i) => (i * 5 + 9) % 256)),
);

export const localBindings = (): Bindings => ({
	DB: env.DB,
	BACKUPS: env.BACKUPS,
	BACKUP_KEY: TEST_BACKUP_KEY,
	AUTH_MODE: "stub",
	NOW_OVERRIDE: "allowed",
});

/** Calls the Worker's app directly with chosen bindings. */
export function call(path: string, options: CallOptions = {}): Promise<Response> {
	const { as = "nobody", now = NOW, method = "GET", headers = {}, bindings = {}, body } = options;
	const sent: Record<string, string> = { ...headers };
	if (body !== undefined) sent["Content-Type"] = "application/json";
	if (as !== "nobody") sent["Cf-Access-Jwt-Assertion"] = stubToken(DEV_LOGINS[as]);
	if (now !== null) sent["X-Now"] = now;
	return Promise.resolve(
		app.request(
			path,
			{ method, headers: sent, ...(body === undefined ? {} : { body: JSON.stringify(body) }) },
			{ ...localBindings(), ...bindings },
		),
	);
}

/** Calls and reads the JSON body. */
export async function json(
	path: string,
	options: CallOptions = {},
): Promise<{ status: number; body: unknown }> {
	const res = await call(path, options);
	return { status: res.status, body: await res.json() };
}

/** A typed Hono RPC client of the Worker for one signed-in person (the same types apps/web gets from `AppType`). */
export function client(as: Who, options: Pick<CallOptions, "now" | "bindings"> = {}) {
	const { now = NOW, bindings = {} } = options;
	const headers: Record<string, string> = {};
	if (as !== "nobody") headers["Cf-Access-Jwt-Assertion"] = stubToken(DEV_LOGINS[as]);
	if (now !== null) headers["X-Now"] = now;
	return hc<AppType>("http://localhost", {
		headers,
		fetch: (input: RequestInfo | URL, init?: RequestInit) =>
			Promise.resolve(app.request(input, init, { ...localBindings(), ...bindings })),
	});
}

type Success<T> = T extends { error: unknown } ? never : T;

const isSuccess = <T>(body: T): body is Success<T> =>
	!(typeof body === "object" && body !== null && "error" in body);

/**
 * The body of a 200 answer, typed from the route: `ok(res, await res.json())`. Anything else fails with what came back.
 * (The body is passed in so TypeScript sees the route's own response types, not a union of every answer.)
 */
export function ok<T>(res: { status: number }, body: T): Success<T> {
	if (res.status !== 200 || !isSuccess(body)) {
		throw new Error(`Expected 200, got ${String(res.status)}: ${JSON.stringify(body)}`);
	}
	return body;
}

/** The error answer's status and body (the one error shape), or a failure when the call succeeded. */
export async function refused(res: Response): Promise<{
	status: number;
	code: string;
	message: string;
	issues: { path: string; message: string }[] | undefined;
}> {
	const body: unknown = await res.json();
	const parsed = ErrorEnvelope.safeParse(body);
	if (!parsed.success)
		throw new Error(`Expected an error answer, got ${String(res.status)}: ${JSON.stringify(body)}`);
	const { code, message, issues } = parsed.data.error;
	return { status: res.status, code, message, issues };
}

const ErrorEnvelope = z.object({
	error: z.object({
		code: z.string(),
		message: z.string(),
		issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
	}),
});

const b64url = (text: string): string =>
	btoa(text).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

/** A token with exactly the header, payload and signature text given (to try shapes the dev helper never makes). */
export const rawToken = (header: unknown, payload: unknown, signature = "c2ln"): string =>
	`${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}.${signature}`;

/** Calls with a literal token header. */
export const withToken = (path: string, token: string, options: Omit<CallOptions, "as" | "headers"> = {}) =>
	call(path, { ...options, headers: { "Cf-Access-Jwt-Assertion": token } });

/** Runs one SQL statement on the test database (for rows the seed doesn't have). */
export const sql = (statement: string) => env.DB.prepare(statement).run();
