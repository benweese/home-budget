import { describe, expect, test } from "vitest";
import {
	API_BUILD_MARKER,
	API_PATHS,
	DEMO_MARKER,
	MAX_FILES,
	MAX_FILE_BYTES,
	OTHER_ORIGIN,
	runPublicChecks,
	scriptPaths,
} from "./public-demo-check-lib.ts";
import { report, type CheckResult, type Fetcher } from "./security-check-lib.ts";

const ORIGIN = "https://demo.example.com";
const LOGIN = "https://example-team.cloudflareaccess.com/cdn-cgi/access/login/demo.example.com?kid=abc";

/** What apps/web/public/_headers sends on every static file. */
const GOOD: Record<string, string> = {
	"strict-transport-security": "max-age=63072000; includeSubDomains",
	"content-security-policy":
		"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
	"x-frame-options": "DENY",
	"x-content-type-options": "nosniff",
	"referrer-policy": "no-referrer",
	"permissions-policy": "camera=(), microphone=(), geolocation=()",
	"cross-origin-opener-policy": "same-origin",
};

const PAGE = `<!doctype html><html><head><script type="module" crossorigin src="/assets/index-AAA.js"></script></head><body></body></html>`;
const INDEX_JS = `import("./mock-data-source-BBB.js"); const x = "${DEMO_MARKER}. You are Gomez.";`;
const MOCK_JS = `export const household = "Addams";`;

const html = (body: string, headers: Record<string, string> = GOOD, status = 200): Response =>
	new Response(body, { status, headers: { ...headers, "content-type": "text/html; charset=utf-8" } });
const js = (body: string, headers: Record<string, string> = GOOD): Response =>
	new Response(body, { status: 200, headers: { ...headers, "content-type": "text/javascript" } });

interface Seen {
	readonly url: string;
	readonly init: RequestInit;
}

function site(answer: (path: string, headers: Headers) => Response | Error): {
	fetcher: Fetcher;
	seen: Seen[];
} {
	const seen: Seen[] = [];
	const fetcher: Fetcher = (url, init) => {
		seen.push({ url, init });
		const result = answer(new URL(url).pathname, new Headers(init.headers));
		return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
	};
	return { fetcher, seen };
}

/** The assets-only public demo, as a stranger sees it: the page for every path that isn't a file. */
function publicDemo(over: Partial<Record<string, () => Response | Error>> = {}) {
	return (path: string): Response | Error => {
		const custom = over[path];
		if (custom !== undefined) return custom();
		if (path === "/assets/index-AAA.js") return js(INDEX_JS);
		if (path === "/assets/mock-data-source-BBB.js") return js(MOCK_JS);
		return html(PAGE);
	};
}

const run = (answer: (path: string, headers: Headers) => Response | Error) => {
	const { fetcher, seen } = site(answer);
	return runPublicChecks(ORIGIN, fetcher).then((results) => ({ results, seen }));
};

const byName = (results: readonly CheckResult[], part: string): CheckResult => {
	const found = results.filter((r) => r.name.includes(part));
	const [only] = found;
	if (only === undefined || found.length !== 1)
		throw new Error(`expected one check named ${part}, got ${String(found.length)}`);
	return only;
};

describe("the public demo as it should be", () => {
	test("every check passes", async () => {
		const { results } = await run(publicDemo());
		expect(results.filter((r) => r.status !== "pass")).toEqual([]);
		expect(report(results, { strict: true })).toMatchObject({ exitCode: 0 });
		expect(results.length).toBe(7 + 1 + API_PATHS.length + 6);
	});

	test("it asks as a stranger: GET only, no cookie, no token, no redirect followed, nothing but the listed headers", async () => {
		const { seen } = await run(publicDemo());
		for (const { init } of seen) {
			expect(init.method).toBe("GET");
			expect(init.redirect).toBe("manual");
			expect(init.credentials).toBe("omit");
			const names = Object.keys(init.headers ?? {}).map((n) => n.toLowerCase());
			expect(names.filter((n) => n !== "accept" && n !== "origin")).toEqual([]);
		}
		const urls = seen.map((s) => s.url);
		expect(urls).toContain(`${ORIGIN}/`);
		expect(urls).toContain(`${ORIGIN}/assets/mock-data-source-BBB.js`);
		for (const path of API_PATHS) expect(urls).toContain(`${ORIGIN}${path}`);
		expect(seen.some((s) => new Headers(s.init.headers).get("origin") === OTHER_ORIGIN)).toBe(true);
		// The /api probes ask the way the real app's client does (JSON), so a Worker that is still there would answer in JSON.
		for (const path of API_PATHS) {
			const probe = seen.find((s) => new URL(s.url).pathname === path);
			expect(new Headers(probe?.init.headers).get("accept"), path).toBe("application/json");
		}
	});

	test("it reads the page's scripts and the scripts those load", async () => {
		const { seen } = await run(publicDemo());
		expect(seen.filter((s) => s.url.endsWith(".js")).map((s) => new URL(s.url).pathname)).toEqual([
			"/assets/index-AAA.js",
			"/assets/mock-data-source-BBB.js",
		]);
	});
});

describe("the demo is not open yet, or not the demo", () => {
	test("Access still in front (a redirect to its login): fails, and says so", async () => {
		const { results } = await run(() => new Response(null, { status: 302, headers: { location: LOGIN } }));
		expect(results).toHaveLength(1);
		expect(results[0]).toMatchObject({ status: "fail" });
		expect(results[0]?.detail).toMatch(/Access is still in front/);
		expect(report(results, { strict: true }).exitCode).toBe(1);
	});

	test("Access's own denial page (a 403 HTML) is recognised too", async () => {
		const { results } = await run(() =>
			html("<title>Cloudflare Access</title> cdn-cgi/access/login", {}, 403),
		);
		expect(results[0]?.detail).toMatch(/Access is still in front/);
	});

	test("a redirect somewhere else, a 404 and a JSON answer are not the page", async () => {
		for (const response of [
			new Response(null, { status: 301, headers: { location: "https://elsewhere.example/" } }),
			html("no", {}, 404),
			new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
			new Response("plain", { status: 200 }),
		]) {
			const { results } = await run(() => response.clone());
			expect(results).toHaveLength(1);
			expect(results[0]?.status).toBe("fail");
		}
	});

	test("a 401 Access page, a 3xx redirect with an Access address and a 300 are all told apart from a working page", async () => {
		const denied = await run(() => html("cloudflareaccess.com sign in", {}, 401));
		expect(denied.results[0]?.detail).toMatch(/Access is still in front/);
		const multiple = await run(() => new Response(null, { status: 300, headers: { location: LOGIN } }));
		expect(multiple.results[0]?.detail).toMatch(/Access is still in front/);
		const plain401 = await run(() => html("nothing to see", {}, 401));
		expect(plain401.results[0]?.detail).not.toMatch(/Access/);
		expect(plain401.results[0]?.status).toBe("fail");
	});

	test("an unreachable site fails once, in plain words", async () => {
		const { results } = await run(() => new Error("getaddrinfo ENOTFOUND demo.example.com\u001b[31m"));
		expect(results).toHaveLength(1);
		expect(results[0]).toMatchObject({ status: "fail" });
		expect(results[0]?.detail).toContain("could not reach it");
		expect(results[0]?.detail).not.toContain("\u001b");
	});
});

describe("each check can fail", () => {
	const headerFails: [string, string, string | undefined][] = [
		["strict-transport-security", "Strict-Transport-Security", undefined],
		["strict-transport-security", "Strict-Transport-Security", "max-age=60; includeSubDomains"],
		["content-security-policy", "Content-Security-Policy", undefined],
		[
			"content-security-policy",
			"Content-Security-Policy",
			GOOD["content-security-policy"]?.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'") ??
				"",
		],
		[
			"content-security-policy",
			"Content-Security-Policy",
			GOOD["content-security-policy"]?.replace("connect-src 'self'", "connect-src *") ?? "",
		],
		[
			"content-security-policy",
			"Content-Security-Policy",
			GOOD["content-security-policy"]?.replace("frame-ancestors 'none'", "frame-ancestors *") ?? "",
		],
		[
			"content-security-policy",
			"Content-Security-Policy",
			GOOD["content-security-policy"]?.replace("object-src 'none'", "") ?? "",
		],
		[
			"content-security-policy",
			"Content-Security-Policy",
			GOOD["content-security-policy"]?.replace("default-src 'self'", "default-src 'none'") ?? "",
		],
		["x-frame-options", "X-Frame-Options", "SAMEORIGIN"],
		["x-content-type-options", "X-Content-Type-Options", undefined],
		["referrer-policy", "Referrer-Policy", "origin"],
		["permissions-policy", "Permissions-Policy", "camera=()"],
		["cross-origin-opener-policy", "Cross-Origin-Opener-Policy", "unsafe-none"],
	];

	test.each(headerFails)("the home page's %s as %j fails %s", async (header, title, value) => {
		const headers = Object.fromEntries(
			Object.entries(GOOD).flatMap(([name, own]): [string, string][] =>
				name !== header ? [[name, own]] : value === undefined ? [] : [[name, value]],
			),
		);
		const { results } = await run(publicDemo({ "/": () => html(PAGE, headers) }));
		expect(byName(results, title).status).toBe("fail");
		expect(results.filter((r) => r.status === "fail")).toHaveLength(1);
	});

	test.each(["script-src", "style-src", "frame-ancestors", "base-uri", "object-src", "default-src"])(
		"a policy with no %s fails, and so does one that names another origin there",
		async (directive) => {
			const policy = GOOD["content-security-policy"] ?? "";
			const without = policy
				.split("; ")
				.filter((d) => !d.startsWith(`${directive} `))
				.join("; ");
			const other = policy
				.split("; ")
				.map((d) => (d.startsWith(`${directive} `) ? `${directive} https://other.example` : d))
				.join("; ");
			for (const changed of [without, other]) {
				const headers = { ...GOOD, "content-security-policy": changed };
				const { results } = await run(publicDemo({ "/": () => html(PAGE, headers) }));
				expect(byName(results, "Content-Security-Policy").status, changed).toBe("fail");
			}
		},
	);

	test("the analytics beacon's host is allowed in script-src, and nothing beside it", async () => {
		const policy = GOOD["content-security-policy"] ?? "";
		const beacon = "script-src 'self' https://static.cloudflareinsights.com";
		for (const [scripts, status] of [
			[beacon, "pass"],
			[`${beacon} https://other.example`, "fail"],
			["script-src https://static.cloudflareinsights.com", "fail"],
			["script-src 'self' https://static.cloudflareinsights.com.other.example", "fail"],
		] as const) {
			const headers = {
				...GOOD,
				"content-security-policy": policy.replace("script-src 'self'", scripts),
			};
			const { results } = await run(publicDemo({ "/": () => html(PAGE, headers) }));
			expect(byName(results, "Content-Security-Policy").status, scripts).toBe(status);
		}
	});

	test("an unsafe keyword anywhere in the policy fails, not only in script-src", async () => {
		const policy = GOOD["content-security-policy"] ?? "";
		for (const keyword of ["'unsafe-inline'", "'unsafe-eval'"]) {
			const headers = {
				...GOOD,
				"content-security-policy": policy.replace("img-src 'self'", `img-src 'self' ${keyword}`),
			};
			const { results } = await run(publicDemo({ "/": () => html(PAGE, headers) }));
			expect(byName(results, "Content-Security-Policy").status, keyword).toBe("fail");
		}
	});

	test.each(API_PATHS)("%s answering with JSON data fails that path only", async (path) => {
		const { results } = await run(
			publicDemo({
				[path]: () => new Response('{"name":"x"}', { headers: { "content-type": "application/json" } }),
			}),
		);
		const failed = results.filter((r) => r.status === "fail");
		expect(failed).toHaveLength(1);
		expect(failed[0]?.name).toContain(path);
	});

	test.each([
		[
			"a 200 text/plain (a Worker still answering)",
			() => new Response("id,amount\n1,2", { headers: { "content-type": "text/plain" } }),
		],
		["a 200 CSV", () => new Response("a,b", { headers: { "content-type": "text/csv" } })],
		["a 200 with no content type", () => new Response("x")],
		["a 401 page", () => html("sign in", GOOD, 401)],
		["a 500 page", () => html("oops", GOOD, 500)],
		[
			"a 404 that is JSON",
			() => new Response("{}", { status: 404, headers: { "content-type": "application/json" } }),
		],
		["a redirect", () => new Response(null, { status: 302, headers: { location: "/login" } })],
	])("%s on an /api address fails (only a 404 or the home page is right)", async (_name, answer) => {
		const { results } = await run(publicDemo({ "/api/entries": answer }));
		expect(byName(results, "GET /api/entries").status).toBe("fail");
	});

	test("a plain 404 on an /api address passes (what a script's fetch gets from the files)", async () => {
		const { results } = await run(
			publicDemo({
				"/api/me": () =>
					new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } }),
			}),
		);
		expect(byName(results, "GET /api/me")).toMatchObject({ status: "pass", detail: "404, no data" });
	});

	test("a JSON error from a Worker that is still there fails too (this is not the assets-only demo)", async () => {
		const { results } = await run(
			publicDemo({
				"/api/me": () =>
					new Response('{"error":{"code":"unauthorized"}}', {
						status: 401,
						headers: { "content-type": "application/json" },
					}),
			}),
		);
		expect(byName(results, "GET /api/me").status).toBe("fail");
	});

	test("a cookie on any answer fails", async () => {
		for (const path of ["/", "/api/entries"]) {
			const { results } = await run(
				publicDemo({ [path]: () => html(PAGE, { ...GOOD, "set-cookie": "CF_Authorization=abc; Path=/" }) }),
			);
			expect(byName(results, "No cookie").status).toBe("fail");
			expect(byName(results, "No cookie").detail).toContain(path);
		}
	});

	test.each(["*", "null", OTHER_ORIGIN])("Access-Control-Allow-Origin %s fails", async (value) => {
		const { results } = await run(
			publicDemo({ "/": () => html(PAGE, { ...GOOD, "access-control-allow-origin": value }) }),
		);
		expect(byName(results, "Access-Control-Allow-Origin").status).toBe("fail");
	});

	test("an Allow-Origin for the site's own origin is fine", async () => {
		const { results } = await run(
			publicDemo({ "/": () => html(PAGE, { ...GOOD, "access-control-allow-origin": ORIGIN }) }),
		);
		expect(byName(results, "Access-Control-Allow-Origin").status).toBe("pass");
	});

	test("an email address in the page or in a script fails, and names the file but not the address", async () => {
		for (const [path, body] of [
			["/", `${PAGE}<!-- gomez@example.com -->`],
			["/assets/index-AAA.js", `${INDEX_JS}; const e = "morticia@example.org";`],
			["/assets/mock-data-source-BBB.js", `${MOCK_JS}; const e = "thing.hand+x@mail.example.co";`],
		] as const) {
			const answer = path === "/" ? () => html(body) : () => js(body);
			const { results } = await run(publicDemo({ [path]: answer }));
			const email = byName(results, "No email address");
			expect(email.status, path).toBe("fail");
			expect(email.detail).toContain(path === "/" ? "/" : path);
			expect(JSON.stringify(results)).not.toMatch(/example\.(com|org|co)\b/);
		}
	});

	test.each([
		"https://example-team.cloudflareaccess.com/x",
		"/cdn-cgi/access/logout",
		"CF_Authorization",
		"Cf-Access-Jwt-Assertion",
	])("%s in a script fails the Access-words check", async (word) => {
		const { results } = await run(
			publicDemo({ "/assets/mock-data-source-BBB.js": () => js(`${MOCK_JS}; "${word}"`) }),
		);
		expect(byName(results, "No Cloudflare Access").status).toBe("fail");
	});

	test("the API build is refused: it would talk to a server that isn't there", async () => {
		const { results } = await run(
			publicDemo({ "/assets/index-AAA.js": () => js(`${INDEX_JS}; h("${API_BUILD_MARKER}")`) }),
		);
		const build = byName(results, "It is the demo build");
		expect(build.status).toBe("fail");
		expect(build.detail).toMatch(/API build/);
	});

	test("a build without the demo's words is refused", async () => {
		const { results } = await run(
			publicDemo({ "/assets/index-AAA.js": () => js(`import("./mock-data-source-BBB.js")`) }),
		);
		expect(byName(results, "It is the demo build").status).toBe("fail");
	});

	test("the demo's words in the lazily loaded script count (the check reads every script it can reach)", async () => {
		const { results } = await run(
			publicDemo({
				"/assets/index-AAA.js": () => js(`import("./mock-data-source-BBB.js")`),
				"/assets/mock-data-source-BBB.js": () => js(`"${DEMO_MARKER}"`),
			}),
		);
		expect(byName(results, "It is the demo build").status).toBe("pass");
	});

	test("a script that doesn't answer 2xx fails the read check", async () => {
		const { results } = await run(
			publicDemo({ "/assets/mock-data-source-BBB.js": () => html("gone", GOOD, 404) }),
		);
		expect(byName(results, "scripts could all be read").status).toBe("fail");
		expect(byName(results, "scripts could all be read").detail).toContain("/assets/mock-data-source-BBB.js");
	});

	test("a script that answers 300 is not a good answer", async () => {
		const { results } = await run(
			publicDemo({ "/assets/mock-data-source-BBB.js": () => new Response("x", { status: 300 }) }),
		);
		expect(byName(results, "scripts could all be read").status).toBe("fail");
	});

	test("a page that loads no script has nothing to check, and fails", async () => {
		const { results } = await run(publicDemo({ "/": () => html("<!doctype html><body>hi</body>") }));
		expect(byName(results, "scripts could all be read").status).toBe("fail");
	});

	test("a request that throws midway is a failed check, never a crash", async () => {
		const { results } = await run(publicDemo({ "/api/me": () => new Error("socket hang up") }));
		expect(byName(results, "GET /api/me")).toMatchObject({ status: "fail" });
		expect(byName(results, "GET /api/me").detail).toContain("could not reach it");
	});
});

describe("the work is bounded", () => {
	test(`at most ${String(MAX_FILES)} scripts are read, each once, even when they load each other in a ring`, async () => {
		const asked = new Map<string, number>();
		const { results } = await run((path) => {
			if (path === "/") return html(PAGE);
			if (path.startsWith("/assets/")) {
				asked.set(path, (asked.get(path) ?? 0) + 1);
				const n = Number(/(\d+)/.exec(path)?.[1] ?? "0");
				return js(`import("./f${String(n + 1)}.js"); import("./f${String(n + 2)}.js"); "${DEMO_MARKER}"`);
			}
			return html(PAGE);
		});
		expect(asked.size).toBe(MAX_FILES);
		expect([...asked.values()].every((n) => n === 1)).toBe(true);
		expect(results.length).toBeGreaterThan(0);
	});

	test("a file is read only up to a size cap, and the stream is cancelled there (a hostile answer can't fill the memory)", async () => {
		let sent = 0;
		let cancelled = false;
		const endless = new ReadableStream<Uint8Array>({
			pull(controller) {
				sent += 1_000_000;
				controller.enqueue(new TextEncoder().encode("x".repeat(1_000_000)));
			},
			cancel() {
				cancelled = true;
			},
		});
		const { results } = await run(
			publicDemo({
				"/assets/index-AAA.js": () =>
					new Response(endless, { status: 200, headers: { ...GOOD, "content-type": "text/javascript" } }),
			}),
		);
		expect(cancelled).toBe(true);
		expect(sent).toBeLessThanOrEqual(MAX_FILE_BYTES + 2_000_000);
		expect(results.length).toBeGreaterThan(0);
	});

	test("an address past the cap is not seen: the cap is a bound, not a promise to read everything", async () => {
		const huge = `${INDEX_JS}${"x".repeat(MAX_FILE_BYTES)}gomez@example.com`;
		const { results } = await run(publicDemo({ "/assets/index-AAA.js": () => js(huge) }));
		expect(byName(results, "No email address").status).toBe("pass");
	});
});

describe("scriptPaths", () => {
	test("finds script tags, module preloads and dynamic imports, same origin only, each once", () => {
		const text = `
			<script type="module" crossorigin src="/assets/a.js"></script>
			<script src="https://cdn.example.net/evil.js"></script>
			<script src="//cdn.example.net/evil2.js"></script>
			<link rel="modulepreload" crossorigin href="/assets/b.js">
			<link rel="stylesheet" href="/assets/c.css">
			import("./d.js"); import('/assets/e.js'); import("./d.js"); import("https://evil.example/f.js")`;
		expect(scriptPaths(text, ORIGIN).sort()).toEqual(
			["/assets/a.js", "/assets/b.js", "/assets/d.js", "/assets/e.js"].sort(),
		);
	});

	test("a malformed address is skipped, not thrown", () => {
		expect(scriptPaths(`<script src="http://[bad"></script>`, ORIGIN)).toEqual([]);
	});

	test("a page with nothing finds nothing", () => {
		expect(scriptPaths("", ORIGIN)).toEqual([]);
	});
});

describe("what it prints", () => {
	test("never a body, and nothing the server chose reaches the terminal raw", async () => {
		const { results } = await run(
			publicDemo({
				"/": () =>
					new Response("SECRET-BODY\u001b[2J", {
						status: 200,
						headers: { "content-type": "text/html", "x-frame-options": "evil\u001b[31mvalue" },
					}),
			}),
		);
		const text = JSON.stringify(report(results, { strict: true }).lines);
		expect(text).not.toContain("SECRET-BODY");
		expect(text).not.toContain("\\u001b");
	});
});
