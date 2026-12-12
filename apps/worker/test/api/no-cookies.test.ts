import { describe, expect, test } from "vitest";
import { API_ROUTES } from "../../src/api/access.ts";
import { DEV_LOGINS } from "../../src/dev/logins.ts";
import { stubToken } from "../../src/dev/stub-token.ts";
import { call, seedApi } from "./helpers.ts";

seedApi();

/**
 * The app sets no cookie of its own, and it doesn't read one. Sign-in is the `Cf-Access-Jwt-Assertion` header that Cloudflare
 * Access adds in front of the Worker; there is no session, no preferences cookie and nothing to forge or toss from a
 * parent domain. If a cookie is ever added it must be `__Host-` (Secure, `Path=/`, no `Domain`), and this test is the one to
 * change on purpose (docs/security/hardening.md, "Cookies").
 */
describe("no cookies", () => {
	test("no route, read or write, sets one, whoever asks and whatever the answer", async () => {
		const paths = API_ROUTES.map((route) => ({
			method: route.method,
			path: route.path.replace(/:[A-Za-z]+/g, "x"),
		}));
		expect(paths.length).toBeGreaterThan(50);
		for (const { method, path } of paths) {
			for (const as of ["gomez", "morticia", "nobody"] as const) {
				const res = await call(path, {
					as,
					method,
					...(method === "GET" ? {} : { body: { nonsense: true } }),
				});
				expect(res.headers.get("set-cookie"), `${as} ${method} ${path} (${String(res.status)})`).toBeNull();
			}
		}
	});

	test("a login carried in a cookie is not a login (Access's own CF_Authorization cookie, or one made up)", async () => {
		const token = stubToken(DEV_LOGINS.gomez);
		for (const cookie of [
			`CF_Authorization=${token}`,
			`__Host-session=${token}`,
			`session=${token}; theme=dark`,
		]) {
			const res = await call("/api/me", { headers: { Cookie: cookie } });
			expect(res.status, cookie.split("=").at(0)).toBe(401);
		}
	});

	test("a cookie sent along changes nothing for a signed-in person", async () => {
		const plain = await call("/api/me", { as: "morticia" });
		const withCookie = await call("/api/me", {
			as: "morticia",
			headers: { Cookie: "theme=dark; role=admin" },
		});
		expect(withCookie.status).toBe(200);
		expect(await withCookie.json()).toEqual(await plain.json());
	});
});

describe("the Worker's source", () => {
	const sources = import.meta.glob("../../src/**/*.ts", { query: "?raw", import: "default", eager: true });

	test("never writes or reads a cookie", () => {
		const hits = Object.entries(sources).flatMap(([file, text]) =>
			typeof text === "string"
				? text
						.split("\n")
						.filter(
							(line) =>
								/set-cookie|hono\/cookie|\bsetCookie\b|\bgetCookie\b|\bdocument\.cookie\b/i.test(line) ||
								/headers?\.(?:get|has)\(\s*["'`]cookie["'`]/i.test(line) ||
								/\.header\(\s*["'`]cookie["'`]/i.test(line),
						)
						.map((line) => `${file.replace("../../src/", "")}: ${line.trim()}`)
				: [],
		);
		expect(hits).toEqual([]);
	});
});
