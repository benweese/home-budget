import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ACCESS_JWT_HEADER } from "../../src/api/auth.ts";
import { clearKeyCache } from "../../src/api/access-jwt.ts";
import { stubToken } from "../../src/dev/stub-token.ts";
import { AUD, TEAM, accessToken as tokenAt, jwks, makeKey, type TestKey } from "./jwt-helpers.ts";
import { call, refused, seedApi, sql, withToken } from "./helpers.ts";

seedApi();

const key = await makeKey("route-key");
const forgeryKey = await makeKey("route-key"); // a different pair claiming the same kid
const KEYS_URL = `${TEAM}/cdn-cgi/access/certs`;

/** What a deployed environment has: no AUTH_MODE, no X-Now override, the two Access settings. */
const deployed = { AUTH_MODE: undefined, NOW_OVERRIDE: undefined, TEAM_DOMAIN: TEAM, POLICY_AUD: AUD };

/** A token that is good right now (the Worker checks the real clock). */
const accessToken = (signer: TestKey, sub: string | undefined, overrides: Record<string, unknown> = {}) =>
	tokenAt(signer, sub, overrides, Math.floor(Date.now() / 1000));

let fetched: string[];

/** What the key endpoint sends back. */
type KeyAnswer = () => Response;

/** Replaces the network: Access's key list answers with `answer`, anything else fails the test. */
function stubKeyEndpoint(answer: KeyAnswer): void {
	fetched = [];
	vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
		const url = input instanceof Request ? input.url : String(input);
		fetched.push(url);
		// Any team's key list answers, so a wrongly accepted TEAM_DOMAIN would show up as a signed-in person.
		if (!url.endsWith("/cdn-cgi/access/certs"))
			return Promise.reject(new Error(`unexpected request to ${url}`));
		return Promise.resolve(answer());
	});
}

/** Access's key list answers with `published`. */
const publishKeys = (...published: TestKey[]): void => {
	stubKeyEndpoint(() => Response.json(jwks(...published)));
};

beforeEach(() => {
	clearKeyCache();
	publishKeys(key);
});
afterEach(() => {
	vi.restoreAllMocks();
});

const me = (token: string, bindings: Record<string, string | undefined> = {}) =>
	withToken("/api/me", token, { now: null, bindings: { ...deployed, ...bindings } });

describe("deployed sign-in (no AUTH_MODE): the Access token is verified", () => {
	test("a verified token signs the person in, and the keys come from the team domain's certs URL", async () => {
		const res = await me(await accessToken(key, "dev-gomez"));
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ person: { id: "gomez" }, role: "admin" });
		expect(fetched).toEqual([KEYS_URL]);
	});

	test("the role still comes from the database, never from the token", async () => {
		const token = await accessToken(key, "dev-morticia", { role: "admin", admin: true });
		expect(await (await me(token)).json()).toMatchObject({ person: { id: "morticia" }, role: "member" });
	});

	test("the keys are fetched once and kept for the next sign-ins", async () => {
		await me(await accessToken(key, "dev-gomez"));
		await me(await accessToken(key, "dev-morticia"));
		await me(await accessToken(key, "dev-gomez"));
		expect(fetched).toHaveLength(1);
	});

	test("the unsigned stub tokens are refused", async () => {
		for (const subject of ["dev-gomez", "dev-morticia"]) {
			expect(await refused(await me(stubToken(subject)))).toMatchObject({
				status: 401,
				code: "unauthorized",
			});
		}
		expect(fetched).toEqual([]);
	});

	test("a forged token (another key, the real kid) is 401 and says nothing about why", async () => {
		const res = await me(await accessToken(forgeryKey, "dev-gomez"));
		expect(await refused(res)).toEqual({
			status: 401,
			code: "unauthorized",
			message: "Sign in to use the budget.",
			issues: undefined,
		});
	});

	test("every refusal looks the same: bad signature, issuer, audience, expiry, kid, sub", async () => {
		const stranger = await makeKey("not-published");
		const tokens = [
			await accessToken(forgeryKey, "dev-gomez"),
			await accessToken(key, "dev-gomez", { iss: "https://other-team.cloudflareaccess.com" }),
			await accessToken(key, "dev-gomez", { aud: ["someone-else"] }),
			await accessToken(key, "dev-gomez", { exp: Math.floor(Date.now() / 1000) - 7200 }),
			await accessToken(stranger, "dev-gomez"),
			await accessToken(key, undefined),
			"garbage",
			"",
		];
		const answers = [];
		for (const token of tokens) {
			const res = await me(token);
			answers.push({ status: res.status, body: await res.text() });
		}
		expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
		expect(answers.at(0)?.status).toBe(401);
	});

	test("no token is 401", async () => {
		expect((await call("/api/me", { now: null, bindings: deployed })).status).toBe(401);
	});

	test("a login with no person is 403, as in the stub", async () => {
		const res = await me(await accessToken(key, "someone-unknown"));
		expect(await refused(res)).toMatchObject({ status: 403, code: "forbidden" });
	});

	test("an archived person and a person with no role are 403", async () => {
		await sql(
			`INSERT INTO people (id, name, role, tag, access_subject, created_at, archived_at) VALUES ('lurch', 'Lurch', 'member', 'lurch', 'access-lurch', '2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z')`,
		);
		expect((await refused(await me(await accessToken(key, "access-lurch")))).status).toBe(403);
		await sql(`UPDATE people SET access_subject = 'access-wednesday' WHERE id = 'wednesday'`);
		expect((await refused(await me(await accessToken(key, "access-wednesday")))).status).toBe(403);
	});

	test("an unknown kid inside the cooldown does not refetch; after it, exactly one refetch, then quiet again", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		try {
			await me(await accessToken(key, "dev-gomez"));
			expect(fetched).toHaveLength(1);
			const stranger = await makeKey("not-published");
			// Inside the 30 s cooldown: refused, and no new request however many come.
			for (let i = 0; i < 6; i++) {
				expect((await me(await accessToken(stranger, "dev-gomez"))).status).toBe(401);
			}
			expect(fetched).toHaveLength(1);
			vi.setSystemTime(Date.now() + 20_000);
			expect((await me(await accessToken(stranger, "dev-gomez"))).status).toBe(401);
			expect(fetched).toHaveLength(1);
			// Past the cooldown: the first unknown kid refetches (the keys may have rotated), the rest do not.
			vi.setSystemTime(Date.now() + 11_000);
			for (let i = 0; i < 6; i++) {
				expect((await me(await accessToken(stranger, "dev-gomez"))).status).toBe(401);
			}
			expect(fetched).toHaveLength(2);
			// A rotated-in key is picked up by that refetch.
			publishKeys(key, stranger);
			vi.setSystemTime(Date.now() + 31_000);
			expect((await me(await accessToken(stranger, "dev-gomez"))).status).toBe(200);
			expect(fetched).toHaveLength(1);
		} finally {
			vi.useRealTimers();
		}
	});

	test.each<[string, KeyAnswer]>([
		["the network failing", () => Response.error()],
		["a 500", () => new Response("down", { status: 500 })],
		["a 404", () => new Response("{}", { status: 404 })],
		["a 403", () => new Response("{}", { status: 403 })],
		["a body that is not JSON", () => new Response("<html>maintenance</html>", { status: 200 })],
		["an empty body", () => new Response("", { status: 200 })],
		["an empty key list", () => Response.json({ keys: [] })],
		["JSON with no keys", () => Response.json({ public_cert: "x" })],
		["a key list that is not a list", () => Response.json({ keys: "nope" })],
		["a key set with a broken key", () => Response.json({ keys: [{ kty: "RSA", kid: "route-key" }] })],
		[
			"a redirect",
			() => new Response(null, { status: 302, headers: { location: "https://evil.example/keys" } }),
		],
	])(
		"a key endpoint answering with %s refuses the sign-in, the same 401 as any refusal",
		async (_what, answer) => {
			stubKeyEndpoint(answer);
			const res = await me(await accessToken(key, "dev-gomez"));
			expect(await refused(res)).toEqual({
				status: 401,
				code: "unauthorized",
				message: "Sign in to use the budget.",
				issues: undefined,
			});
			expect(fetched).toEqual([KEYS_URL]);
		},
	);

	test("a key endpoint that rejects (offline) refuses the sign-in", async () => {
		vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
		expect((await me(await accessToken(key, "dev-gomez"))).status).toBe(401);
	});

	test("after a failed key fetch, the next sign-in tries again once the cooldown allows it", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		try {
			stubKeyEndpoint(() => new Response("down", { status: 500 }));
			expect((await me(await accessToken(key, "dev-gomez"))).status).toBe(401);
			publishKeys(key);
			expect((await me(await accessToken(key, "dev-gomez"))).status).toBe(200);
			expect(fetched).toEqual([KEYS_URL]);
		} finally {
			vi.useRealTimers();
		}
	});

	test("a trailing slash on TEAM_DOMAIN is ignored: same keys URL, same issuer", async () => {
		const res = await me(await accessToken(key, "dev-gomez"), { TEAM_DOMAIN: `${TEAM}/` });
		expect(res.status).toBe(200);
		expect(fetched).toEqual([KEYS_URL]);
	});

	test("the keys URL never comes from the token", async () => {
		const token = await accessToken(key, "dev-gomez");
		const [header, ...rest] = token.split(".");
		const swapped = JSON.stringify({ ...JSON.parse(atob(header ?? "")), jku: "https://evil.example/keys" });
		await me([btoa(swapped).replaceAll("=", ""), ...rest].join("."));
		expect(fetched.every((url) => url === KEYS_URL)).toBe(true);
	});

	test("nothing is logged: not the token, not the reason", async () => {
		const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) =>
			vi.spyOn(console, name).mockImplementation(() => undefined),
		);
		const token = await accessToken(forgeryKey, "dev-gomez");
		await me(token);
		await me("garbage");
		for (const spy of spies) expect(spy).not.toHaveBeenCalled();
	});

	test("the token is sent in the one header Access uses", () => {
		expect(ACCESS_JWT_HEADER).toBe("Cf-Access-Jwt-Assertion");
	});
});

describe("deployed sign-in fails closed when its settings are missing or odd", () => {
	test.each<[string, Record<string, string | undefined>]>([
		["no TEAM_DOMAIN", { TEAM_DOMAIN: undefined }],
		["an empty TEAM_DOMAIN", { TEAM_DOMAIN: "" }],
		["an http TEAM_DOMAIN", { TEAM_DOMAIN: "http://example-team.cloudflareaccess.com" }],
		["a TEAM_DOMAIN with two trailing slashes", { TEAM_DOMAIN: `${TEAM}//` }],
		["a TEAM_DOMAIN on the wrong host", { TEAM_DOMAIN: "https://example-team.example.com" }],
		["a TEAM_DOMAIN with a path", { TEAM_DOMAIN: `${TEAM}/cdn-cgi` }],
		["a TEAM_DOMAIN with a port", { TEAM_DOMAIN: `${TEAM}:8443` }],
		["no POLICY_AUD", { POLICY_AUD: undefined }],
		["an empty POLICY_AUD", { POLICY_AUD: "" }],
		["a blank POLICY_AUD", { POLICY_AUD: "  " }],
	])("%s: a token that matches those settings is still 401", async (_what, bindings) => {
		// The token names the same issuer and audience the settings do, so only the settings check can refuse it.
		const iss = bindings.TEAM_DOMAIN ?? TEAM;
		const aud = bindings.POLICY_AUD ?? AUD;
		const token = await accessToken(key, "dev-gomez", { iss, aud: [aud] });
		expect(await refused(await me(token, bindings))).toMatchObject({ status: 401, code: "unauthorized" });
		expect(fetched).toEqual([]);
	});

	test("with no settings at all, every route but /api/health is 401 (the off dev routes, 404)", async () => {
		const { API_ROUTES } = await import("../../src/api/access.ts");
		const token = await accessToken(key, "dev-gomez");
		for (const route of API_ROUTES) {
			if (route.access === "public") continue;
			const path = route.path
				.replace(":id", "groceries")
				.replace(":key", "cushion")
				.replace(":date", "2026-12-03");
			const res = await call(path, {
				method: route.method,
				now: null,
				headers: { [ACCESS_JWT_HEADER]: token },
				bindings: { AUTH_MODE: undefined, NOW_OVERRIDE: undefined },
			});
			// The dev routes are off here (no override), so they are a 404 before the login is even read.
			expect(res.status, `${route.method} ${path}`).toBe(path.startsWith("/api/dev/") ? 404 : 401);
		}
		expect(fetched).toEqual([]);
	});

	test("/api/health stays public, with or without settings", async () => {
		for (const bindings of [{}, deployed, { ...deployed, TEAM_DOMAIN: undefined, POLICY_AUD: undefined }]) {
			const res = await call("/api/health", { now: null, bindings: { AUTH_MODE: undefined, ...bindings } });
			expect(res.status).toBe(200);
			expect(await res.json()).toEqual({ status: "ok" });
		}
		expect(fetched).toEqual([]);
	});
});

describe("stub mode is unchanged", () => {
	test("AUTH_MODE=stub still takes the unsigned stub token, and the Access settings do not matter", async () => {
		for (const settings of [{}, deployed]) {
			const res = await withToken("/api/me", stubToken("dev-gomez"), {
				bindings: { ...settings, AUTH_MODE: "stub", NOW_OVERRIDE: "allowed" },
			});
			expect(res.status).toBe(200);
		}
		expect(fetched).toEqual([]);
	});

	test("AUTH_MODE=stub still refuses a token that is not shaped like one", async () => {
		const res = await withToken("/api/me", "garbage", { bindings: { AUTH_MODE: "stub" } });
		expect(res.status).toBe(401);
	});

	test("any AUTH_MODE other than exactly stub verifies for real", async () => {
		for (const mode of ["STUB", "stub ", "off", ""]) {
			const stubbed = await me(stubToken("dev-gomez"), { AUTH_MODE: mode });
			expect(stubbed.status, mode).toBe(401);
			const real = await me(await accessToken(key, "dev-gomez"), { AUTH_MODE: mode });
			expect(real.status, mode).toBe(200);
		}
	});
});
