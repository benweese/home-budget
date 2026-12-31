import { env } from "cloudflare:workers";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createDb } from "../../src/db/index.ts";
import { seedAddams } from "../../src/db/seed.ts";
import { call, NOW, refused, seedApi, type CallOptions } from "./helpers.ts";

seedApi();

/** What a deployed Worker has: no stub login, no clock override (the generated config never sets them). */
const deployed: CallOptions["bindings"] = { AUTH_MODE: undefined, NOW_OVERRIDE: undefined };

/**
 * The headers every /api answer carries, the answer's status notwithstanding. One list, so the tests below read as
 * "every answer, whatever it is".
 */
function expectHardened(res: Response, label: string): void {
	const h = (name: string) => res.headers.get(name);
	expect(h("strict-transport-security"), `${label}: HSTS`).toBe("max-age=63072000; includeSubDomains");
	expect(h("cache-control"), `${label}: cache-control`).toBe("no-store");
	expect(h("content-security-policy"), `${label}: CSP`).toBe("default-src 'none'; frame-ancestors 'none'");
	expect(h("x-frame-options"), `${label}: X-Frame-Options`).toBe("DENY");
	expect(h("x-content-type-options"), `${label}: nosniff`).toBe("nosniff");
	expect(h("referrer-policy"), `${label}: referrer`).toBe("no-referrer");
	expect(h("permissions-policy"), `${label}: permissions`).toBe("camera=(), microphone=(), geolocation=()");
	expect(h("cross-origin-opener-policy"), `${label}: COOP`).toBe("same-origin");
	// These come from Hono's `secureHeaders` defaults; asserted so a Hono upgrade that changes one is seen here.
	expect(h("cross-origin-resource-policy"), `${label}: CORP`).toBe("same-origin");
	expect(h("origin-agent-cluster"), `${label}: origin-agent-cluster`).toBe("?1");
	expect(h("x-dns-prefetch-control"), `${label}: dns prefetch`).toBe("off");
	expect(h("x-download-options"), `${label}: download options`).toBe("noopen");
	expect(h("x-permitted-cross-domain-policies"), `${label}: cross-domain policies`).toBe("none");
	expect(h("x-xss-protection"), `${label}: xss protection`).toBe("0");
	expect(h("access-control-allow-origin"), `${label}: no CORS`).toBeNull();
}

interface Case {
	readonly name: string;
	readonly path: string;
	readonly status: number;
	readonly options?: CallOptions;
}

const body = (extra: object) => ({
	kind: "add",
	amountCents: 4_000,
	note: "shoes",
	date: "2026-12-03",
	...extra,
});

const cases: readonly Case[] = [
	{ name: "health, 200", path: "/api/health", status: 200 },
	{ name: "a signed-in read, 200", path: "/api/me", status: 200, options: { as: "gomez" } },
	{ name: "no login, 401", path: "/api/me", status: 401 },
	// The app answers a bare /api in these tests; whether production routing (`run_worker_first: ["/api/*"]`) sends it
	// to the Worker at all is unconfirmed.
	{ name: "the app given a bare /api, 401", path: "/api", status: 401 },
	{ name: "/api/ with a slash, 401", path: "/api/", status: 401 },
	{ name: "an unknown path with no login, 401", path: "/api/nope", status: 401 },
	{ name: "an unknown path signed in, 404", path: "/api/nope", status: 404, options: { as: "gomez" } },
	{
		name: "a dev route that is off, 404",
		path: "/api/dev/run-jobs",
		status: 404,
		options: { as: "gomez", method: "POST", bindings: { NOW_OVERRIDE: undefined }, now: null },
	},
	{ name: "the wrong method, 405", path: "/api/me", status: 405, options: { as: "gomez", method: "DELETE" } },
	{ name: "a bad query, 400", path: "/api/entries?from=nope", status: 400, options: { as: "gomez" } },
	{
		name: "a Member on an Admin route, 403",
		path: "/api/settings",
		status: 403,
		options: { as: "morticia" },
	},
	{
		name: "a body over 16 KB, 413",
		path: "/api/entries",
		status: 413,
		options: {
			as: "morticia",
			method: "POST",
			body: body({ note: "x".repeat(20_000), requestId: "request-0413" }),
		},
	},
	{
		name: "an X-Now header on a deployed Worker, 400",
		path: "/api/me",
		status: 400,
		options: { now: NOW, bindings: deployed },
	},
	{ name: "OPTIONS, 401", path: "/api/me", status: 401, options: { method: "OPTIONS" } },
	{ name: "HEAD, 401", path: "/api/me", status: 401, options: { method: "HEAD" } },
];

describe("every /api answer carries the security headers", () => {
	test.each(cases)("$name", async ({ path, status, options, name }) => {
		const res = await call(path, options);
		expect(res.status).toBe(status);
		expectHardened(res, name);
	});

	test("the answer from a thrown database error carries them too", async () => {
		const res = await call("/api/me", { as: "gomez", bindings: { DB: failingDb("boom") } });
		expect(res.status).toBe(500);
		expectHardened(res, "a 500");
	});
});

describe("/api/dev/* is a 404 for everyone, signed in or not, wherever the clock override is off", () => {
	test.each(["/api/dev", "/api/dev/", "/api/dev/run-jobs", "/api/dev/login", "/api/dev/anything/else"])(
		"%s with no login",
		async (path) => {
			for (const method of ["GET", "POST", "PUT", "DELETE"]) {
				const res = await call(path, { method, now: null, bindings: deployed });
				expect(await refused(res), `${method} ${path}`).toMatchObject({ status: 404, code: "not_found" });
				expectHardened(res, `${method} ${path}`);
			}
		},
	);

	test("where the override is allowed (local), the route is there and asks for a login", async () => {
		const res = await call("/api/dev/run-jobs", { method: "POST" });
		expect(res.status).toBe(401);
	});
});

describe("nothing sets a permissive CORS header", () => {
	test("a cross-origin request gets no Access-Control-Allow-* header, on a read, a refusal or a preflight", async () => {
		for (const options of [
			{ as: "gomez" as const, headers: { Origin: "https://other.example" } },
			{ headers: { Origin: "https://other.example" } },
			{
				method: "OPTIONS",
				headers: { Origin: "https://other.example", "Access-Control-Request-Method": "GET" },
			},
		]) {
			const res = await call("/api/me", options);
			const cors = [...res.headers.keys()].filter((name) => name.startsWith("access-control-"));
			expect(cors).toEqual([]);
		}
	});
});

/**
 * A D1 stand-in that fails the way a broken database does: its error message holds the SQL, a value from a row and a
 * token, which is the worst case for a leak. `failAfter` lets that many statements work first, so the failure can land
 * in the login, the clock or a route.
 */
function failingDb(secret: string, failAfter = 0): D1Database {
	let used = 0;
	const fail = (): never => {
		const error = new Error(
			`D1_ERROR: SELECT amount_cents FROM entries WHERE note = '${secret}' AND token = 'tok-${secret}': SQLITE_ERROR`,
		);
		error.stack = `Error: ${error.message}\n    at /src/api/load.ts:12:3 (${secret})`;
		throw error;
	};
	return new Proxy(env.DB, {
		get(target, prop): unknown {
			const original: unknown = Reflect.get(target, prop);
			if ((prop !== "prepare" && prop !== "batch" && prop !== "exec") || typeof original !== "function") {
				return original;
			}
			return (...args: unknown[]): unknown => {
				used += 1;
				if (used > failAfter) return fail();
				const result: unknown = Reflect.apply(original, target, args);
				return result;
			};
		},
	});
}

describe("a database failure is a plain 500 with no detail", () => {
	const SECRET = "SECRET-NOTE-7731";
	const expected = {
		error: { code: "internal", message: "Something went wrong on our side. Try again in a moment." },
	};

	afterEach(() => {
		vi.restoreAllMocks();
	});

	test.each([0, 1, 2])("after %i working statements: 500 internal, the one error body", async (failAfter) => {
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const res = await call("/api/snapshot/partner", {
			as: "morticia",
			bindings: { DB: failingDb(SECRET, failAfter) },
		});
		expect(await refused(res.clone())).toMatchObject({ status: 500, code: "internal" });
		expect(await res.json()).toEqual(expected);
		const text = JSON.stringify([...res.headers.entries()]);
		for (const leak of [SECRET, "SELECT", "SQLITE", "D1_ERROR", "load.ts", "amount_cents", "tok-"]) {
			expect(text, `headers leak ${leak}`).not.toContain(leak);
		}
		// What is logged is the error's kind and nothing else.
		expect(spy.mock.calls).toEqual([["Unhandled Error"]]);
	});

	test("a failing write is the same 500 and no detail, and the body text never appears in it", async () => {
		const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const res = await call("/api/entries", {
			as: "morticia",
			method: "POST",
			bindings: { DB: failingDb(SECRET, 2) },
			body: body({ note: SECRET, requestId: "request-0500" }),
		});
		expect(res.status).toBe(500);
		const text = await res.text();
		expect(JSON.parse(text)).toEqual(expected);
		for (const leak of [SECRET, "SELECT", "SQLITE", "D1_ERROR", "load.ts", "4000", "stack"]) {
			expect(text, `body leaks ${leak}`).not.toContain(leak);
		}
		expect(spy.mock.calls).toEqual([["Unhandled Error"]]);
	});
});

describe("logs: no request body, token, note or amount is ever written", () => {
	const LOGS = ["log", "info", "warn", "error", "debug", "trace", "dir", "table", "assert"] as const;
	const NOTE = "NOTE-TEXT-5519";
	const TOKEN_PART = "TOKEN-PART-8842";

	afterEach(() => {
		vi.restoreAllMocks();
	});

	test("successful and refused requests write nothing at all", async () => {
		const spies = LOGS.map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
		const id = (n: number) => `request-log-${String(n)}`;
		await call("/api/health");
		await call("/api/me", { as: "gomez" });
		await call("/api/me", {
			headers: { "Cf-Access-Jwt-Assertion": `${TOKEN_PART}.${TOKEN_PART}.${TOKEN_PART}` },
		});
		await call("/api/me", { as: "gomez", method: "DELETE" });
		await call("/api/entries?from=nope", { as: "gomez" });
		await call("/api/entries", {
			as: "morticia",
			method: "POST",
			body: body({ note: NOTE, requestId: id(1), envelopeId: "shopping" }),
		});
		// Refused: an unknown envelope, a bad shape, a body too large, a forged token on a deployed Worker.
		await call("/api/entries", {
			as: "morticia",
			method: "POST",
			body: body({ note: NOTE, requestId: id(2), envelopeId: "no-such-envelope" }),
		});
		await call("/api/entries", { as: "morticia", method: "POST", body: { note: NOTE, amountCents: "x" } });
		await call("/api/entries", {
			as: "morticia",
			method: "POST",
			body: body({ note: NOTE.repeat(4_000), requestId: id(3) }),
		});
		await call("/api/me", {
			headers: { "Cf-Access-Jwt-Assertion": `${TOKEN_PART}.${TOKEN_PART}.${TOKEN_PART}` },
			bindings: deployed,
			now: null,
		});
		for (const spy of spies) expect(spy).not.toHaveBeenCalled();
	});

	test("an unexpected error logs one line, its kind only", async () => {
		const spies = LOGS.map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
		await call("/api/entries", {
			as: "morticia",
			method: "POST",
			bindings: { DB: failingDb(NOTE, 2) },
			body: body({ note: NOTE, amountCents: 123_456, requestId: "request-log-9" }),
		});
		const lines = spies.flatMap((spy) => spy.mock.calls);
		expect(lines).toEqual([["Unhandled Error"]]);
	});
});

describe("the Worker's source", () => {
	const sources = import.meta.glob("../../src/**/*.ts", { query: "?raw", import: "default", eager: true });

	/**
	 * The audit's finding, kept as a test: the only mentions of `console` in the Worker's code are the call in
	 * `errors.ts`, which writes "Unhandled <error name>", and the backup job's one line in `bodies.ts`, which writes a
	 * `BackupError`'s message (a fixed sentence per problem, never a key, row or table value), and the health check's one
	 * line there, which writes a `HealthError`'s message (our own sentences about what is late or failed, never a value), and the tick's
	 * line in `scheduled.ts` when the day's balances can't be recorded, which writes the error's name alone. Any other use of the
	 * identifier (a call, an alias, a destructure) must be added here on purpose, with a reason.
	 */
	test("uses the console identifier four times: two error kinds, the backup's fixed sentence and the health check's own sentences", () => {
		const hits = Object.entries(sources).flatMap(([file, text]) =>
			typeof text === "string"
				? text
						.split("\n")
						.filter((line) => /\bconsole\b/.test(line) && !/^\s*(\*|\/\/|\/\*)/.test(line))
						.map((line) => `${file.replace("../../src/", "")}: ${line.trim()}`)
				: [],
		);
		expect(hits).toEqual([
			"api/errors.ts: console.error(`Unhandled ${error.name}`);",
			"jobs/bodies.ts: if (error instanceof HealthError) console.error(`Job health: ${error.message}`);",
			"jobs/bodies.ts: if (error instanceof BackupError) console.error(error.message);",
			'jobs/scheduled.ts: console.error(`Balances not recorded: ${error instanceof Error ? error.name : "Error"}`);',
		]);
	});
});

test("the test helpers run on the seeded database", async () => {
	// Guards the setup the tests above rely on: a login that works, so each 4xx there is the thing under test.
	const db = createDb(env.DB);
	await expect(seedAddams(db)).rejects.toThrow();
	expect((await call("/api/me", { as: "gomez" })).status).toBe(200);
});
