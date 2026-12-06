import { describe, expect, test } from "vitest";
import {
	MIN_HSTS_SECONDS,
	OTHER_ORIGIN,
	parseTarget,
	printable,
	report,
	runChecks,
	type CheckResult,
	type Fetcher,
} from "./security-check-lib.ts";

const ORIGIN = "https://demo.example.com";
const LOGIN = "https://example-team.cloudflareaccess.com/cdn-cgi/access/login/demo.example.com?kid=abc";

/** The security headers the Worker sends on every /api answer (apps/worker/test/api/security-headers.test.ts holds it to this). */
const GOOD: Record<string, string> = {
	"strict-transport-security": "max-age=63072000; includeSubDomains",
	"cache-control": "no-store",
	"content-security-policy": "default-src 'none'; frame-ancestors 'none'",
	"x-frame-options": "DENY",
	"x-content-type-options": "nosniff",
	"referrer-policy": "no-referrer",
	"permissions-policy": "camera=(), microphone=(), geolocation=()",
};

const json = (status: number, body: unknown, headers: Record<string, string> = GOOD): Response =>
	new Response(JSON.stringify(body), { status, headers: { ...headers, "content-type": "application/json" } });
const unauthorized = (headers?: Record<string, string>) =>
	json(401, { error: { code: "unauthorized", message: "Sign in to use the budget." } }, headers);
const notFound = (headers?: Record<string, string>) =>
	json(404, { error: { code: "not_found", message: "There is nothing at that address." } }, headers);
const nowRefused = (headers?: Record<string, string>) =>
	json(400, { error: { code: "now_override_not_allowed", message: "No." } }, headers);
const redirectToAccess = (): Response => new Response(null, { status: 302, headers: { location: LOGIN } });

interface Seen {
	readonly url: string;
	readonly init: RequestInit;
}

/** A fake site: `answer` gets the path (and the request's headers) and returns what the site would say. */
function site(answer: (path: string, headers: Headers) => Response | Error): {
	fetcher: Fetcher;
	seen: Seen[];
} {
	const seen: Seen[] = [];
	const fetcher: Fetcher = (url, init) => {
		seen.push({ url, init });
		const path = new URL(url).pathname;
		const result = answer(path, new Headers(init.headers));
		return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
	};
	return { fetcher, seen };
}

/** A Worker with no Access in front and every protection on, as seen without a login. */
const exposedWorker = (path: string, headers: Headers): Response => {
	if (path === "/api/health") return json(200, { status: "ok" });
	if (headers.has("x-now")) return nowRefused();
	if (path.startsWith("/api/dev/")) return notFound();
	return unauthorized();
};

const byName = (results: readonly CheckResult[], part: string): CheckResult => {
	const hits = results.filter((r) => r.name.includes(part));
	expect(hits, `one check named like "${part}"`).toHaveLength(1);
	const [hit] = hits;
	if (hit === undefined) throw new Error("unreachable");
	return hit;
};

describe("parseTarget: where the check is allowed to go", () => {
	test.each([
		["https://demo.example.com", "https://demo.example.com"],
		["https://demo.example.com/", "https://demo.example.com"],
		["http://localhost:8787", "http://localhost:8787"],
		["http://127.0.0.1:8787/", "http://127.0.0.1:8787"],
		["http://[::1]:8787", "http://[::1]:8787"],
		["https://localhost", "https://localhost"],
	])("%s is fine", (input, origin) => {
		expect(parseTarget(input)).toEqual({ ok: true, origin });
	});

	test.each([
		[undefined, /address/i],
		["", /address/i],
		["demo.example.com", /full address|https/i],
		["http://demo.example.com", /https/i],
		["http://localhost.example.com", /https/i],
		["http://127.0.0.1.example.com", /https/i],
		["ftp://demo.example.com", /https/i],
		["https://user:secret@demo.example.com", /password|credentials|login/i],
		["https://user@demo.example.com", /password|credentials|login/i],
		["https://demo.example.com/api/me", /just the site|no path/i],
		["https://demo.example.com/?x=1", /just the site|no path/i],
		["https://demo.example.com/#top", /just the site|no path/i],
		["https://:secret@demo.example.com", /password|credentials|login/i],
		["ftp://localhost", /https/i],
		["ws://127.0.0.1:8787", /https/i],
	])("%s is refused: %s", (input, message) => {
		const result = parseTarget(input);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.message).toMatch(message);
	});

	test("a refusal never repeats the typed password", () => {
		const result = parseTarget("https://user:hunter2@demo.example.com");
		expect(JSON.stringify(result)).not.toContain("hunter2");
	});
});

describe("what the check sends", () => {
	test("never a credential, never follows a redirect, only the site's own address", async () => {
		const { fetcher, seen } = site(exposedWorker);
		await runChecks(ORIGIN, fetcher);
		expect(seen.length).toBeGreaterThan(5);
		for (const { url, init } of seen) {
			expect(url.startsWith(`${ORIGIN}/api/`)).toBe(true);
			expect(init.redirect).toBe("manual");
			expect(init.credentials).toBe("omit");
			expect(init.method ?? "GET").toBe("GET");
			const names = [...new Headers(init.headers).keys()];
			for (const name of names) {
				expect(name).not.toMatch(/authorization|cookie|cf-access|token|jwt|secret/);
			}
		}
	});

	test("the X-Now probe and the Origin probe are sent", async () => {
		const { fetcher, seen } = site(exposedWorker);
		await runChecks(ORIGIN, fetcher);
		const sent = seen.map((s) => new Headers(s.init.headers));
		expect(sent.some((h) => h.get("x-now") !== null)).toBe(true);
		expect(sent.some((h) => h.get("origin") === OTHER_ORIGIN)).toBe(true);
	});
});

describe("behind Access (what a deployed site shows without a login)", () => {
	test("every data path is a login redirect: those checks pass, the rest say they can't be seen", async () => {
		const { fetcher } = site(() => redirectToAccess());
		const results = await runChecks(ORIGIN, fetcher);
		for (const path of ["/api/me", "/api/entries", "/api/snapshot/dashboard"]) {
			expect(byName(results, `GET ${path}`).status).toBe("pass");
		}
		const rest = results.filter((r) => !r.name.startsWith("GET /api/") || r.name.includes("dev"));
		expect(rest.length).toBeGreaterThan(5);
		expect(rest.every((r) => r.status === "unseen")).toBe(true);
		expect(report(results, { strict: false }).exitCode).toBe(0);
		expect(report(results, { strict: true }).exitCode).toBe(1);
	});

	test.each([
		["a redirect to the team's Access host", () => redirectToAccess()],
		[
			"a redirect to the Access login path on the site itself",
			() => new Response(null, { status: 302, headers: { location: `${ORIGIN}/cdn-cgi/access/login/x` } }),
		],
		[
			"a 403 Access page",
			() =>
				new Response("<html>Cloudflare Access: forbidden, https://example-team.cloudflareaccess.com</html>", {
					status: 403,
					headers: { "content-type": "text/html; charset=utf-8" },
				}),
		],
	])("%s counts as the login", async (_name, response) => {
		const { fetcher } = site(response);
		const results = await runChecks(ORIGIN, fetcher);
		expect(byName(results, "GET /api/me").status).toBe("pass");
	});

	test("a 2xx HTML page that mentions Access is not the login: it fails", async () => {
		const { fetcher } = site(
			() =>
				new Response("<html>cdn-cgi/access leak rows: Cloudflare Access cloudflareaccess.com</html>", {
					status: 200,
					headers: { "content-type": "text/html" },
				}),
		);
		const result = byName(await runChecks(ORIGIN, fetcher), "GET /api/me");
		expect(result.status).toBe("fail");
	});

	test("a 401/403 HTML page needs the Access markers to count", async () => {
		const { fetcher } = site(
			() =>
				new Response("<html>nothing to see</html>", {
					status: 403,
					headers: { "content-type": "text/html" },
				}),
		);
		expect(byName(await runChecks(ORIGIN, fetcher), "GET /api/me").status).toBe("fail");
	});

	test("a redirect to somewhere that is not Access fails", async () => {
		const { fetcher } = site(
			() => new Response(null, { status: 302, headers: { location: "https://elsewhere.example/login" } }),
		);
		const result = byName(await runChecks(ORIGIN, fetcher), "GET /api/me");
		expect(result.status).toBe("fail");
		expect(result.detail).toContain("elsewhere.example");
	});

	test("a redirect to a page on the site itself that is not the Access login fails", async () => {
		const { fetcher } = site(() => new Response(null, { status: 302, headers: { location: "/login" } }));
		expect(byName(await runChecks(ORIGIN, fetcher), "GET /api/me").status).toBe("fail");
	});

	test("a 300 and a 399 to Access count like a 302", async () => {
		for (const status of [300, 399]) {
			const { fetcher } = site(() => new Response(null, { status, headers: { location: LOGIN } }));
			expect(byName(await runChecks(ORIGIN, fetcher), "GET /api/me").status, String(status)).toBe("pass");
		}
	});

	test("a page that merely mentions Access, but is not HTML, is not the login", async () => {
		const { fetcher } = site(
			() => new Response("Cloudflare Access", { status: 200, headers: { "content-type": "text/plain" } }),
		);
		expect(byName(await runChecks(ORIGIN, fetcher), "GET /api/me").status).toBe("fail");
	});

	test("a redirect with a look-alike host fails (the host must end in .cloudflareaccess.com)", async () => {
		const { fetcher } = site(
			() =>
				new Response(null, {
					status: 302,
					headers: { location: "https://example.com/?x=.cloudflareaccess.com" },
				}),
		);
		expect(byName(await runChecks(ORIGIN, fetcher), "GET /api/me").status).toBe("fail");
		const { fetcher: second } = site(
			() =>
				new Response(null, {
					status: 302,
					headers: { location: "https://cloudflareaccess.com.evil.example/" },
				}),
		);
		expect(byName(await runChecks(ORIGIN, second), "GET /api/me").status).toBe("fail");
	});
});

describe("a site with no Access in front (the Worker's own answers)", () => {
	test("a correct Worker passes everything", async () => {
		const { fetcher } = site(exposedWorker);
		const results = await runChecks(ORIGIN, fetcher);
		expect(results.filter((r) => r.status !== "pass").map((r) => `${r.name}: ${r.detail}`)).toEqual([]);
		const out = report(results, { strict: true });
		expect(out.exitCode).toBe(0);
		expect(out.lines.join("\n")).toMatch(/PASS/);
	});

	test.each([401, 403])("a %i from the Worker counts as refused", async (status) => {
		const { fetcher } = site((path, h) =>
			path === "/api/health" || h.has("x-now")
				? exposedWorker(path, h)
				: json(status, { error: { code: "unauthorized", message: "x" } }),
		);
		expect(byName(await runChecks(ORIGIN, fetcher), "GET /api/me").status).toBe("pass");
	});

	test("JSON data without a login fails, and the data is never printed", async () => {
		const { fetcher } = site((path, h) =>
			path === "/api/me" && !h.has("x-now") && !h.has("origin")
				? json(200, { person: { name: "SECRET-NAME-123" }, balance: 987654 })
				: exposedWorker(path, h),
		);
		const results = await runChecks(ORIGIN, fetcher);
		const result = byName(results, "GET /api/me");
		expect(result.status).toBe("fail");
		expect(result.detail).toMatch(/200/);
		const out = report(results, { strict: false });
		expect(out.exitCode).toBe(1);
		const text = JSON.stringify([results, out.lines]);
		expect(text).not.toContain("SECRET-NAME-123");
		expect(text).not.toContain("987654");
	});

	test("an HTML 200 on a data path fails (it is not a login)", async () => {
		const { fetcher } = site((path, h) =>
			path === "/api/entries"
				? new Response("<html>hello</html>", { status: 200, headers: { "content-type": "text/html" } })
				: exposedWorker(path, h),
		);
		expect(byName(await runChecks(ORIGIN, fetcher), "GET /api/entries").status).toBe("fail");
	});

	test.each([404, 500])("a %i on a data path fails (expected a login or 401/403)", async (status) => {
		const { fetcher } = site((path, h) =>
			path === "/api/entries"
				? json(status, { error: { code: "internal", message: "x" } })
				: exposedWorker(path, h),
		);
		expect(byName(await runChecks(ORIGIN, fetcher), "GET /api/entries").status).toBe("fail");
	});

	test("an unreachable site fails, with the reason in words", async () => {
		const { fetcher } = site(() => new Error("connect ECONNREFUSED"));
		const results = await runChecks(ORIGIN, fetcher);
		expect(byName(results, "GET /api/me").status).toBe("fail");
		expect(byName(results, "GET /api/me").detail).toMatch(/reach/i);
		expect(report(results, { strict: false }).exitCode).toBe(1);
	});

	test("when nothing answered, the unseen checks don't blame Access", async () => {
		const { fetcher } = site(() => new Error("connect ECONNREFUSED"));
		const result = byName(await runChecks(ORIGIN, fetcher), "X-Frame-Options");
		expect(result.status).toBe("unseen");
		expect(result.detail).not.toMatch(/Access/);
	});

	test("the health answer is the only 2xx JSON allowed, and only as exactly { status: ok }", async () => {
		const { fetcher } = site((path, h) =>
			path === "/api/health" ? json(200, { status: "ok", households: [1, 2] }) : exposedWorker(path, h),
		);
		const results = await runChecks(ORIGIN, fetcher);
		expect(byName(results, "GET /api/health").status).toBe("fail");
	});

	test("any other 2xx JSON on the health address is data, not health", async () => {
		const { fetcher } = site((path, h) =>
			path === "/api/health" ? json(200, { ok: true }) : exposedWorker(path, h),
		);
		expect(byName(await runChecks(ORIGIN, fetcher), "GET /api/health").status).toBe("fail");
	});

	test("a health-shaped answer on a data path is still an answer without a login", async () => {
		const { fetcher } = site((path, h) =>
			path === "/api/me" && !h.has("x-now") && !h.has("origin")
				? json(200, { status: "ok" })
				: exposedWorker(path, h),
		);
		const result = byName(await runChecks(ORIGIN, fetcher), "GET /api/me");
		expect(result.status).toBe("fail");
		expect(result.detail).toMatch(/without signing in/);
	});

	test("the health answer passing means it is not data", async () => {
		const { fetcher } = site(exposedWorker);
		expect(byName(await runChecks(ORIGIN, fetcher), "GET /api/health").status).toBe("pass");
	});
});

describe("security headers", () => {
	const without = (name: string): Record<string, string> =>
		Object.fromEntries(Object.entries(GOOD).filter(([key]) => key !== name));
	/** An exposed Worker whose answers carry `headers` instead of the good set. */
	const withHeaders = (headers: Record<string, string>) =>
		site((path, h) => {
			if (path === "/api/health") return json(200, { status: "ok" }, headers);
			if (h.has("x-now")) return nowRefused(headers);
			if (path.startsWith("/api/dev/")) return notFound(headers);
			return unauthorized(headers);
		});

	test.each([
		["Strict-Transport-Security", "strict-transport-security"],
		["Cache-Control", "cache-control"],
		["Content-Security-Policy", "content-security-policy"],
		["X-Frame-Options", "x-frame-options"],
		["X-Content-Type-Options", "x-content-type-options"],
		["Referrer-Policy", "referrer-policy"],
		["Permissions-Policy", "permissions-policy"],
	])("a missing %s fails that check and only that one", async (title, header) => {
		const results = await runChecks(ORIGIN, withHeaders(without(header)).fetcher);
		const failed = results.filter((r) => r.status === "fail");
		expect(failed.map((r) => r.name)).toHaveLength(1);
		expect(failed.at(0)?.name).toContain(title);
		expect(failed.at(0)?.detail).toMatch(/missing|no /i);
	});

	test.each([
		[
			"HSTS one second short of a year",
			{ "strict-transport-security": `max-age=${String(MIN_HSTS_SECONDS - 1)}; includeSubDomains` },
			"Strict-Transport-Security",
		],
		[
			"HSTS without includeSubDomains",
			{ "strict-transport-security": "max-age=63072000" },
			"Strict-Transport-Security",
		],
		[
			"HSTS with a zero max-age",
			{ "strict-transport-security": "max-age=0; includeSubDomains" },
			"Strict-Transport-Security",
		],
		[
			"HSTS with no max-age",
			{ "strict-transport-security": "includeSubDomains" },
			"Strict-Transport-Security",
		],
		["Cache-Control: no-cache", { "cache-control": "no-cache" }, "Cache-Control"],
		["Cache-Control: private", { "cache-control": "private, max-age=60" }, "Cache-Control"],
		[
			"a CSP with a loose default-src",
			{ "content-security-policy": "default-src 'self'; frame-ancestors 'none'" },
			"Content-Security-Policy",
		],
		[
			"a CSP with no frame-ancestors",
			{ "content-security-policy": "default-src 'none'" },
			"Content-Security-Policy",
		],
		[
			"a CSP with frame-ancestors 'self'",
			{ "content-security-policy": "default-src 'none'; frame-ancestors 'self'" },
			"Content-Security-Policy",
		],
		["X-Frame-Options: SAMEORIGIN", { "x-frame-options": "SAMEORIGIN" }, "X-Frame-Options"],
		["X-Content-Type-Options: other", { "x-content-type-options": "sniff" }, "X-Content-Type-Options"],
		["Referrer-Policy: origin", { "referrer-policy": "origin" }, "Referrer-Policy"],
		[
			"a Permissions-Policy that allows the camera",
			{ "permissions-policy": "camera=*, microphone=(), geolocation=()" },
			"Permissions-Policy",
		],
		[
			"a Permissions-Policy missing geolocation",
			{ "permissions-policy": "camera=(), microphone=()" },
			"Permissions-Policy",
		],
	])("%s fails", async (_what, change, title) => {
		const results = await runChecks(ORIGIN, withHeaders({ ...GOOD, ...change }).fetcher);
		expect(byName(results, title).status).toBe("fail");
		expect(results.filter((r) => r.status === "fail")).toHaveLength(1);
	});

	test.each([
		["a year exactly", `max-age=${String(MIN_HSTS_SECONDS)}; includeSubDomains`],
		["directives in another order and case", `includeSubdomains; max-age=${String(MIN_HSTS_SECONDS)}`],
		["a longer age with preload", "max-age=63072000; includeSubDomains; preload"],
	])("HSTS with %s passes", async (_what, value) => {
		const results = await runChecks(
			ORIGIN,
			withHeaders({ ...GOOD, "strict-transport-security": value }).fetcher,
		);
		expect(byName(results, "Strict-Transport-Security").status).toBe("pass");
	});

	test("accepts a CSP with more directives and a Cache-Control with more tokens", async () => {
		const results = await runChecks(
			ORIGIN,
			withHeaders({
				...GOOD,
				"content-security-policy": "frame-ancestors 'none'; default-src 'none'; base-uri 'none'",
				"cache-control": "No-Store, max-age=0",
				"x-frame-options": "deny",
			}).fetcher,
		);
		expect(results.filter((r) => r.status === "fail")).toEqual([]);
	});

	test("a bad header on the health answer alone is caught (health is the Worker too)", async () => {
		const { fetcher } = site((path, h) =>
			path === "/api/health"
				? json(200, { status: "ok" }, { ...GOOD, "x-frame-options": "SAMEORIGIN" })
				: exposedWorker(path, h),
		);
		expect(byName(await runChecks(ORIGIN, fetcher), "X-Frame-Options").status).toBe("fail");
	});

	test("an HSTS max-age with trailing junk or a prefix is not a max-age", async () => {
		for (const value of ["max-age=63072000x; includeSubDomains", "x-max-age=63072000; includeSubDomains"]) {
			const results = await runChecks(
				ORIGIN,
				withHeaders({ ...GOOD, "strict-transport-security": value }).fetcher,
			);
			expect(byName(results, "Strict-Transport-Security").status, value).toBe("fail");
		}
	});

	test("one bad answer among good ones is enough, and the detail names its path", async () => {
		const { fetcher } = site((path, h) =>
			path === "/api/entries" ? unauthorized(without("x-frame-options")) : exposedWorker(path, h),
		);
		const result = byName(await runChecks(ORIGIN, fetcher), "X-Frame-Options");
		expect(result.status).toBe("fail");
		expect(result.detail).toContain("/api/entries");
	});

	test("with Access on most answers and one unreachable, the reason is still Access", async () => {
		const { fetcher } = site((path) => (path === "/api/entries" ? new Error("reset") : redirectToAccess()));
		expect(byName(await runChecks(ORIGIN, fetcher), "X-Frame-Options").detail).toMatch(/Access/);
	});

	test("an Access-only view can't judge them: unseen, not pass", async () => {
		const { fetcher } = site(() => redirectToAccess());
		const results = await runChecks(ORIGIN, fetcher);
		for (const title of ["Strict-Transport-Security", "Cache-Control", "X-Frame-Options"]) {
			const result = byName(results, title);
			expect(result.status).toBe("unseen");
			expect(result.detail).toMatch(/Access/);
		}
	});

	test("headers on Access's own answers are not counted as the Worker's", async () => {
		// A redirect that happens to carry good headers still isn't the Worker.
		const { fetcher } = site(
			() => new Response(null, { status: 302, headers: { location: LOGIN, ...GOOD } }),
		);
		expect(byName(await runChecks(ORIGIN, fetcher), "Strict-Transport-Security").status).toBe("unseen");
	});
});

describe("the dev routes", () => {
	test.each(["/api/dev/run-jobs", "/api/dev/login"])("%s: 404 passes", async (path) => {
		const { fetcher } = site(exposedWorker);
		expect(byName(await runChecks(ORIGIN, fetcher), `GET ${path}`).status).toBe("pass");
	});

	test("a 401 is not a 404: the check says it can't see which", async () => {
		const { fetcher } = site((path, h) =>
			path.startsWith("/api/dev/") ? unauthorized() : exposedWorker(path, h),
		);
		const result = byName(await runChecks(ORIGIN, fetcher), "GET /api/dev/run-jobs");
		expect(result.status).toBe("unseen");
		expect(result.detail).toMatch(/404/);
	});

	test.each([
		["200 JSON", () => json(200, { ran: [] })],
		[
			"200 HTML",
			() => new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } }),
		],
		["a 500", () => json(500, { error: { code: "internal", message: "x" } })],
		["a 405", () => json(405, { error: { code: "method_not_allowed", message: "x" } })],
	])("%s fails", async (_what, response) => {
		const { fetcher } = site((path, h) =>
			path.startsWith("/api/dev/") ? response() : exposedWorker(path, h),
		);
		const results = await runChecks(ORIGIN, fetcher);
		expect(byName(results, "GET /api/dev/run-jobs").status).toBe("fail");
		expect(byName(results, "GET /api/dev/login").status).toBe("fail");
	});
});

describe("the X-Now header", () => {
	test("a 400 now_override_not_allowed passes", async () => {
		const { fetcher } = site(exposedWorker);
		expect(byName(await runChecks(ORIGIN, fetcher), "X-Now").status).toBe("pass");
	});

	test.each([
		["accepted (200 JSON)", () => json(200, { now: { overridden: true } })],
		["ignored (a 401)", () => unauthorized()],
		["a 400 for another reason", () => json(400, { error: { code: "invalid_now", message: "x" } })],
		["a 500", () => json(500, { error: { code: "internal", message: "x" } })],
	])("%s fails", async (_what, response) => {
		const { fetcher } = site((path, h) => (h.has("x-now") ? response() : exposedWorker(path, h)));
		expect(byName(await runChecks(ORIGIN, fetcher), "X-Now").status).toBe("fail");
	});

	test("a 401 that happens to carry the code is not the refusal (it has to be a 400)", async () => {
		const { fetcher } = site((path, h) =>
			h.has("x-now")
				? json(401, { error: { code: "now_override_not_allowed", message: "x" } })
				: exposedWorker(path, h),
		);
		expect(byName(await runChecks(ORIGIN, fetcher), "X-Now").status).toBe("fail");
	});

	test("an Access view can't tell: unseen", async () => {
		const { fetcher } = site(() => redirectToAccess());
		expect(byName(await runChecks(ORIGIN, fetcher), "X-Now").status).toBe("unseen");
	});
});

describe("CORS", () => {
	test("no Access-Control-Allow-Origin on a correct Worker passes", async () => {
		const { fetcher } = site(exposedWorker);
		expect(byName(await runChecks(ORIGIN, fetcher), "Access-Control-Allow-Origin").status).toBe("pass");
	});

	test.each([
		["*", { "access-control-allow-origin": "*" }],
		["the caller's own origin echoed back", { "access-control-allow-origin": OTHER_ORIGIN }],
	])("%s fails", async (_what, extra) => {
		const { fetcher } = site((path, h) => {
			const res = exposedWorker(path, h);
			return h.has("origin")
				? new Response(res.body, {
						status: res.status,
						headers: { ...GOOD, ...extra, "content-type": "application/json" },
					})
				: res;
		});
		expect(byName(await runChecks(ORIGIN, fetcher), "Access-Control-Allow-Origin").status).toBe("fail");
	});

	test("a * on any one answer fails, even the health one", async () => {
		const { fetcher } = site((path, h) =>
			path === "/api/health"
				? json(200, { status: "ok" }, { ...GOOD, "access-control-allow-origin": "*" })
				: exposedWorker(path, h),
		);
		expect(byName(await runChecks(ORIGIN, fetcher), "Access-Control-Allow-Origin").status).toBe("fail");
	});

	test.each([
		["*", "*"],
		["the caller's own origin", OTHER_ORIGIN],
		["null", "null"],
	])(
		"%s on Access's own redirect is unseen, not a fail (the Worker was never reached)",
		async (_what, value) => {
			const { fetcher } = site(
				() =>
					new Response(null, {
						status: 302,
						headers: { location: LOGIN, "access-control-allow-origin": value },
					}),
			);
			expect(byName(await runChecks(ORIGIN, fetcher), "Access-Control-Allow-Origin").status).toBe("unseen");
		},
	);

	test("an Access redirect that reflects the origin does not hide a * from the Worker's own answer", async () => {
		const { fetcher } = site((path) =>
			path === "/api/health"
				? json(200, { status: "ok" }, { ...GOOD, "access-control-allow-origin": "*" })
				: new Response(null, {
						status: 302,
						headers: { location: LOGIN, "access-control-allow-origin": OTHER_ORIGIN },
					}),
		);
		const result = byName(await runChecks(ORIGIN, fetcher), "Access-Control-Allow-Origin");
		expect(result.status).toBe("fail");
		expect(result.detail).toContain("/api/health");
	});

	test("Access-Control-Allow-Origin: null fails", async () => {
		const { fetcher } = site((path, h) => {
			const res = exposedWorker(path, h);
			return h.has("origin")
				? new Response(res.body, {
						status: res.status,
						headers: { ...GOOD, "access-control-allow-origin": "null", "content-type": "application/json" },
					})
				: res;
		});
		expect(byName(await runChecks(ORIGIN, fetcher), "Access-Control-Allow-Origin").status).toBe("fail");
	});

	test("a pass needs the cross-origin probes themselves answered by the Worker: health alone is unseen", async () => {
		const { fetcher, seen } = site((path) =>
			path === "/api/health" ? json(200, { status: "ok" }) : redirectToAccess(),
		);
		const results = await runChecks(ORIGIN, fetcher);
		expect(byName(results, "Access-Control-Allow-Origin").status).toBe("unseen");
		const health = seen.find((s) => new URL(s.url).pathname === "/api/health");
		expect(new Headers(health?.init.headers).get("origin")).toBe(OTHER_ORIGIN);
	});

	test("the check's wording says Allow-Credentials is not checked", async () => {
		const { fetcher } = site(exposedWorker);
		expect(byName(await runChecks(ORIGIN, fetcher), "Access-Control-Allow-Origin").name).toMatch(
			/Allow-Credentials not checked/,
		);
	});

	test("an Access view with no CORS header: unseen for the Worker", async () => {
		const { fetcher } = site(() => redirectToAccess());
		expect(byName(await runChecks(ORIGIN, fetcher), "Access-Control-Allow-Origin").status).toBe("unseen");
	});
});

describe("text the server chose is never printed raw", () => {
	const ESC = "\u001b[31m";
	const printed = (results: readonly CheckResult[]): string =>
		JSON.stringify([results, report(results, { strict: false }).lines]);

	test("an error code is echoed only in the Worker's own shape", async () => {
		const { fetcher } = site(() => json(401, { error: { code: `${ESC}red`, message: "x" } }));
		const results = await runChecks(ORIGIN, fetcher);
		expect(printed(results)).not.toContain("u001b");
		expect(report(results, { strict: false }).lines.join("\n")).not.toContain("\u001b");
		expect(byName(results, "GET /api/me").detail).toContain("unknown code");
	});

	test("a content type, a redirect host, an error reason and a header value are cleaned too", async () => {
		const kinds: Record<string, () => Response | Error> = {
			type: () => new Response("x", { status: 200, headers: { "content-type": `${ESC}evil/x` } }),
			host: () => new Response(null, { status: 302, headers: { location: `https://a${ESC}b.example/` } }),
			error: () => new Error(`${ESC}boom`),
		};
		for (const [name, make] of Object.entries(kinds)) {
			const { fetcher } = site(make);
			const out = report(await runChecks(ORIGIN, fetcher), { strict: false }).lines.join("\n");
			expect(out, name).not.toContain("\u001b");
		}
		const { fetcher } = site((path, h) =>
			path === "/api/health"
				? json(200, { status: "ok" }, { ...GOOD, "x-frame-options": `${ESC}DENY` })
				: exposedWorker(path, h),
		);
		const out = report(await runChecks(ORIGIN, fetcher), { strict: false }).lines.join("\n");
		expect(out).not.toContain("\u001b");
		expect(out).toMatch(/X-Frame-Options/);
	});

	test("printable keeps ordinary text, swaps the rest and cuts long text", () => {
		expect(printable("max-age=1; ok")).toBe("max-age=1; ok");
		expect(printable("a\nb\u0000c\u00e9")).toBe("a?b?c?");
		expect(printable("x".repeat(130))).toBe(`${"x".repeat(120)}...`);
		expect(printable("x".repeat(10), 5)).toBe("xxxxx...");
		expect(printable("a\u007fb")).toBe("a?b");
		expect(printable("x".repeat(120))).toBe("x".repeat(120));
		expect(printable("~ ")).toBe("~ ");
	});
});

describe("report", () => {
	const r = (status: CheckResult["status"]): CheckResult => ({
		name: `check ${status}`,
		status,
		detail: "why",
	});

	test("one line per check with PASS / FAIL / UNSEEN, then a result line", () => {
		const out = report([r("pass"), r("fail"), r("unseen")], { strict: false });
		expect(out.lines.slice(0, 3)).toEqual([
			"PASS   check pass: why",
			"FAIL   check fail: why",
			"UNSEEN check unseen: why",
		]);
		expect(out.lines.at(-1)).toMatch(/^RESULT: FAIL/);
		expect(out.exitCode).toBe(1);
	});

	test("all pass is exit 0, in strict mode too", () => {
		for (const strict of [false, true]) {
			const out = report([r("pass"), r("pass")], { strict });
			expect(out.exitCode).toBe(0);
			expect(out.lines.at(-1)).toBe("RESULT: PASS (2 of 2 checks)");
		}
	});

	test("unseen checks: exit 0 with a loud partial line, exit 1 when strict", () => {
		const loose = report([r("pass"), r("unseen"), r("unseen")], { strict: false });
		expect(loose.exitCode).toBe(0);
		expect(loose.lines.at(-1)).toMatch(/^RESULT: PASS, BUT 2 CHECKS COULD NOT BE SEEN/);
		const strict = report([r("pass"), r("unseen")], { strict: true });
		expect(strict.exitCode).toBe(1);
		expect(strict.lines.at(-1)).toMatch(/^RESULT: FAIL \(strict\)/);
	});

	test("an empty list is not a pass", () => {
		expect(report([], { strict: false }).exitCode).toBe(1);
	});
});
