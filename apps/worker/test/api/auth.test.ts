import { exports } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { ACCESS_JWT_HEADER, stubSubject } from "../../src/api/auth.ts";
import { stubToken } from "../../src/dev/stub-token.ts";
import { client, call, json, ok, rawToken, refused, seedApi, sql, withToken, NOW } from "./helpers.ts";

seedApi();

describe("stubSubject (reads a token's subject without checking its signature)", () => {
	test("reads the sub of a well-formed token", () => {
		expect(stubSubject(stubToken("dev-gomez"))).toBe("dev-gomez");
		expect(stubSubject(rawToken({ alg: "RS256" }, { sub: "abc-123", extra: 1 }, "anything"))).toBe("abc-123");
	});

	test("reads a subject with non-ASCII text", () => {
		expect(stubSubject(stubToken("dév-ñ"))).toBe("dév-ñ");
	});

	test.each([
		["not three parts", "a.b"],
		["four parts", "a.b.c.d"],
		["empty", ""],
		["an empty part", "..c"],
		["standard base64 characters", "ab+/.cd+/.ef"],
		["padding", "YQ==.YQ==.YQ=="],
		["a header that isn't JSON", `${btoa("nope")}.${btoa("{}")}.c2ln`],
		["a payload that isn't JSON", `${btoa("{}")}.${btoa("nope")}.c2ln`],
		["a header that is an array", rawToken([], { sub: "x" })],
		["a payload that is an array", rawToken({}, ["sub"])],
		["a payload that is null", rawToken({}, null)],
		["a header that is null", rawToken(null, { sub: "x" })],
		["no sub", rawToken({}, { email: "x" })],
		["a numeric sub", rawToken({}, { sub: 7 })],
		["an empty sub", rawToken({}, { sub: "" })],
		["an array for a sub", rawToken({}, { sub: ["dev-gomez"] })],
		[
			"two well-formed parts and no signature",
			rawToken({}, { sub: "dev-gomez" }).split(".").slice(0, 2).join("."),
		],
		["four well-formed parts", `${rawToken({}, { sub: "dev-gomez" })}.c2ln`],
		["a plus sign in the signature", rawToken({}, { sub: "dev-gomez" }, "ab+")],
	])("refuses a token with %s", (_what, token) => {
		expect(stubSubject(token)).toBeUndefined();
	});
});

describe("signing in", () => {
	test("no token is 401 in the one error shape, never cached", async () => {
		const res = await call("/api/me");
		expect(await refused(res.clone())).toMatchObject({ status: 401, code: "unauthorized" });
		expect(res.headers.get("cache-control")).toBe("no-store");
		expect(res.headers.get("content-type")).toMatch(/^application\/json/);
	});

	test.each(["", "garbage", "a.b.c", "Bearer abc.def.ghi", rawToken({}, { sub: "" })])(
		"a token that isn't a token (%j) is 401",
		async (token) => {
			expect((await refused(await withToken("/api/me", token))).status).toBe(401);
		},
	);

	test("a valid stub token signs the person in, and the signature is never checked", async () => {
		const res = await withToken(
			"/api/me",
			rawToken({ alg: "none" }, { sub: "dev-gomez" }, "not-a-real-signature"),
		);
		expect(res.status).toBe(200);
	});

	test("the role comes from the database, never from the token", async () => {
		const sneaky = rawToken({}, { sub: "dev-morticia", role: "admin", roles: ["admin"], admin: true });
		const res = await withToken("/api/me", sneaky);
		expect(await res.json()).toMatchObject({ person: { id: "morticia" }, role: "member" });
	});

	test("the login is the token's sub: an email claim is ignored, and an email alone opens nothing", async () => {
		const withEmail = rawToken({}, { sub: "dev-morticia", email: "dev-gomez" });
		expect(await (await withToken("/api/me", withEmail)).json()).toMatchObject({
			person: { id: "morticia" },
		});
		for (const payload of [{ email: "dev-gomez" }, { email: "dev-gomez", sub: "dev-stranger" }]) {
			const res = await withToken("/api/me", rawToken({}, payload));
			expect([401, 403]).toContain(res.status);
		}
	});

	test("an unknown login is 403, not 401: it is known, and has nothing to open", async () => {
		const answer = await refused(await withToken("/api/me", stubToken("dev-stranger")));
		expect(answer).toMatchObject({ status: 403, code: "forbidden" });
		expect(answer.message).toBe("This login doesn't have access to the budget.");
	});

	test("a person with no role (a child) and an archived person have nothing to open", async () => {
		await sql(`UPDATE people SET access_subject = 'dev-wednesday' WHERE id = 'wednesday'`);
		expect((await refused(await withToken("/api/me", stubToken("dev-wednesday")))).status).toBe(403);
		await sql(
			`INSERT INTO people (id, name, role, tag, access_subject, created_at, archived_at) VALUES ('uncle', 'Uncle', 'member', 'uncle', 'dev-uncle', '2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z')`,
		);
		expect((await refused(await withToken("/api/me", stubToken("dev-uncle")))).status).toBe(403);
	});

	test("the person's own role shows in /api/me", async () => {
		const gomez = client("gomez");
		const res = await gomez.api.me.$get({ query: {} });
		expect(ok(res, await res.json())).toMatchObject({
			person: { id: "gomez", name: "Gomez" },
			role: "admin",
		});
		const morticia = client("morticia");
		const res2 = await morticia.api.me.$get({ query: {} });
		expect(ok(res2, await res2.json())).toMatchObject({ person: { id: "morticia" }, role: "member" });
	});
});

describe("the stub fails closed", () => {
	// Anything but exactly "stub" refuses every sign-in, with the same answer as no token.
	test.each([undefined, "", "STUB", "Stub", "stub ", " stub", "true", "1", "off", "prod", "production"])(
		"AUTH_MODE %j refuses a valid token (401)",
		async (mode) => {
			const res = await call("/api/me", { as: "gomez", bindings: { AUTH_MODE: mode } });
			expect(await refused(res)).toMatchObject({ status: 401, code: "unauthorized" });
		},
	);

	test("every API route but /api/health is refused when the stub is off", async () => {
		const { API_ROUTES } = await import("../../src/api/access.ts");
		for (const route of API_ROUTES) {
			if (route.access === "public") continue;
			const path = route.path
				.replace(":id", "groceries")
				.replace(":key", "cushion")
				.replace(":date", "2026-12-03");
			const res = await call(path, { as: "gomez", method: route.method, bindings: { AUTH_MODE: "off" } });
			expect(res.status, `${route.method} ${path}`).toBe(401);
		}
	});

	test("/api/health needs no login, even with the stub off", async () => {
		const res = await call("/api/health", { bindings: { AUTH_MODE: "off" } });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ status: "ok" });
	});

	test("the real Worker entry point reads the local config's switches (wrangler.jsonc vars)", async () => {
		const signedIn = await exports.default.fetch("https://example.com/api/me", {
			headers: { [ACCESS_JWT_HEADER]: stubToken("dev-gomez"), "X-Now": NOW },
		});
		expect(signedIn.status).toBe(200);
		const noToken = await exports.default.fetch("https://example.com/api/me");
		expect(noToken.status).toBe(401);
	});

	test("an unknown path is 401 for no one, 404 in the error shape for a signed-in person", async () => {
		expect((await call("/api/nope")).status).toBe(401);
		const res = await call("/api/nope", { as: "gomez" });
		expect(await refused(res)).toMatchObject({ status: 404, code: "not_found" });
		expect((await json("/api/nope", { as: "morticia", method: "POST" })).status).toBe(404);
	});
});
