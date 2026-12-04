import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { clearKeyCache } from "../../src/api/access-jwt.ts";
import { buildConfig } from "../../scripts/generate-config-lib.ts";
import { AUD, TEAM, accessToken, jwks, makeKey } from "./jwt-helpers.ts";
import { call, refused, seedApi, withToken } from "./helpers.ts";

seedApi();

/**
 * The settings a generated deploy config gives the Worker (scripts/generate-config.mjs): its `vars`, and nothing else.
 * The local `wrangler.jsonc` adds `AUTH_MODE=stub` and `NOW_OVERRIDE=allowed` on top; a generated one never does, so
 * these tests clear both exactly as a deployed Worker has them.
 */
const generatedVars = buildConfig({
	mode: "demo",
	databaseId: "00000000-0000-4000-8000-000000000000",
	teamDomain: TEAM,
	policyAud: AUD,
}).vars;
const withDomain = buildConfig({
	mode: "demo",
	databaseId: "00000000-0000-4000-8000-000000000000",
	teamDomain: TEAM,
	policyAud: AUD,
	customDomain: "app.example.com",
}).vars;
const deployed = { AUTH_MODE: undefined, NOW_OVERRIDE: undefined, ...generatedVars };

const key = await makeKey("deployed-key");

beforeEach(() => {
	clearKeyCache();
	vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
		const url = input instanceof Request ? input.url : String(input);
		if (url !== `${TEAM}/cdn-cgi/access/certs`)
			return Promise.reject(new Error(`unexpected request to ${url}`));
		return Promise.resolve(Response.json(jwks(key)));
	});
});
afterEach(() => {
	vi.restoreAllMocks();
});

/** A good, verified login for the seeded Admin (the Worker checks the real clock). */
const login = () => accessToken(key, "dev-gomez", {}, Math.floor(Date.now() / 1000));

describe("with the settings a generated deploy config produces, the dev switches are off", () => {
	test("the generated vars are the two Access settings and nothing else", () => {
		expect(Object.keys(deployed).sort()).toEqual(["AUTH_MODE", "NOW_OVERRIDE", "POLICY_AUD", "TEAM_DOMAIN"]);
		expect(deployed.AUTH_MODE).toBeUndefined();
		expect(deployed.NOW_OVERRIDE).toBeUndefined();
	});

	test("a custom domain in the generated config adds no variable", () => {
		expect(withDomain).toEqual(generatedVars);
	});

	test("a verified login works (so the 404s below are the routes, not a failed sign-in)", async () => {
		const res = await withToken("/api/me", await login(), { now: null, bindings: deployed });
		expect(res.status).toBe(200);
	});

	test.each([
		"/api/dev",
		"/api/dev/",
		"/api/dev/login",
		"/api/dev/logins",
		"/api/dev/stub-token",
		"/api/dev/seed",
	])("%s is a 404 for a signed-in Admin", async (path) => {
		for (const method of ["GET", "POST"]) {
			const res = await call(path, {
				method,
				now: null,
				bindings: deployed,
				headers: { "Cf-Access-Jwt-Assertion": await login() },
			});
			expect(await refused(res), `${method} ${path}`).toMatchObject({ status: 404, code: "not_found" });
		}
	});

	test("and a stub token is refused, so the dev logins can't be used", async () => {
		const res = await call("/api/me", { as: "gomez", now: null, bindings: deployed });
		expect(res.status).toBe(401);
	});

	test("an X-Now header is refused on every route, signed in or not", async () => {
		const token = await login();
		for (const path of ["/api/me", "/api/forecast", "/api/dev/logins", "/api/nope"]) {
			for (const headers of [{ "Cf-Access-Jwt-Assertion": token }, {}]) {
				const res = await call(path, { now: "2026-12-03T15:00:00Z", bindings: deployed, headers });
				expect(await refused(res), path).toMatchObject({ status: 400, code: "now_override_not_allowed" });
			}
		}
	});

	test("the clock is the real one, and the answer says it wasn't overridden", async () => {
		const before = Date.now();
		const res = await withToken("/api/me", await login(), { now: null, bindings: deployed });
		expect(await res.json()).toMatchObject({ now: { overridden: false } });
		expect(Date.parse(res.headers.get("X-Server-Now") ?? "")).toBeGreaterThanOrEqual(before);
	});
});
