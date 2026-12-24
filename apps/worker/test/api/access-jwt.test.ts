import { describe, expect, test } from "vitest";
import {
	CLOCK_TOLERANCE_SECONDS,
	parsePolicyAud,
	parseTeamDomain,
	verifyAccessToken,
} from "../../src/api/access-jwt.ts";
import {
	AUD,
	NOW_DATE,
	NOW_SEC,
	TEAM,
	accessToken,
	b64url,
	claims,
	localKeys,
	makeKey,
	sign,
} from "./jwt-helpers.ts";

const key = await makeKey("key-1");
const otherKey = await makeKey("key-1"); // a different key pair with the same kid
const keys = localKeys(key);

const verify = (token: string, over: { teamDomain?: string; policyAud?: string } = {}) =>
	verifyAccessToken(token, { teamDomain: TEAM, policyAud: AUD, keys, now: NOW_DATE, ...over });

describe("verifyAccessToken", () => {
	test("a good token gives its sub", async () => {
		expect(await verify(await accessToken(key, "dev-gomez"))).toBe("dev-gomez");
	});

	test("a token Access signed with a different key (same kid) is refused", async () => {
		expect(await verify(await accessToken(otherKey, "dev-gomez"))).toBeUndefined();
	});

	test("a changed payload (signature no longer matches) is refused", async () => {
		const [header, , signature] = (await accessToken(key, "dev-morticia")).split(".");
		const forged = `${header ?? ""}.${b64url(JSON.stringify(claims("dev-gomez")))}.${signature ?? ""}`;
		expect(await verify(forged)).toBeUndefined();
	});

	test("the wrong issuer is refused", async () => {
		const token = await accessToken(key, "dev-gomez", { iss: "https://other-team.cloudflareaccess.com" });
		expect(await verify(token)).toBeUndefined();
	});

	test("an issuer that only starts or ends like ours is refused", async () => {
		for (const iss of [`${TEAM}/`, `${TEAM}x`, `x${TEAM}`, TEAM.toUpperCase()]) {
			expect(await verify(await accessToken(key, "dev-gomez", { iss })), iss).toBeUndefined();
		}
	});

	test("no issuer is refused", async () => {
		expect(await verify(await accessToken(key, "dev-gomez", { iss: undefined }))).toBeUndefined();
	});

	test("the wrong audience is refused", async () => {
		expect(await verify(await accessToken(key, "dev-gomez", { aud: ["other-aud"] }))).toBeUndefined();
		expect(await verify(await accessToken(key, "dev-gomez", { aud: "other-aud" }))).toBeUndefined();
	});

	test("no audience, or an empty list, is refused", async () => {
		expect(await verify(await accessToken(key, "dev-gomez", { aud: undefined }))).toBeUndefined();
		expect(await verify(await accessToken(key, "dev-gomez", { aud: [] }))).toBeUndefined();
	});

	test("an audience list with ours among others is accepted", async () => {
		const token = await accessToken(key, "dev-gomez", { aud: ["other-aud", AUD, "third-aud"] });
		expect(await verify(token)).toBe("dev-gomez");
	});

	test("our audience as a plain string is accepted", async () => {
		expect(await verify(await accessToken(key, "dev-gomez", { aud: AUD }))).toBe("dev-gomez");
	});

	test("an audience that only contains ours as part of a longer text is refused", async () => {
		expect(await verify(await accessToken(key, "dev-gomez", { aud: [`${AUD}0`] }))).toBeUndefined();
	});

	test("an expired token is refused", async () => {
		expect(await verify(await accessToken(key, "dev-gomez", { exp: NOW_SEC - 3600 }))).toBeUndefined();
	});

	test("a token with no exp is refused", async () => {
		expect(await verify(await accessToken(key, "dev-gomez", { exp: undefined }))).toBeUndefined();
	});

	test("a token that is not valid yet (nbf in the future) is refused", async () => {
		const token = await accessToken(key, "dev-gomez", { nbf: NOW_SEC + 3600 });
		expect(await verify(token)).toBeUndefined();
	});

	test("a token with no nbf is accepted (Access sends one, but it is optional)", async () => {
		expect(await verify(await accessToken(key, "dev-gomez", { nbf: undefined }))).toBe("dev-gomez");
	});

	test("the clock tolerance is 60 seconds", () => {
		expect(CLOCK_TOLERANCE_SECONDS).toBe(60);
	});

	test("an exp up to 59 seconds in the past is accepted, 61 is refused", async () => {
		expect(await verify(await accessToken(key, "dev-gomez", { exp: NOW_SEC - 59 }))).toBe("dev-gomez");
		expect(await verify(await accessToken(key, "dev-gomez", { exp: NOW_SEC - 61 }))).toBeUndefined();
	});

	test("an nbf up to 59 seconds in the future is accepted, 61 is refused", async () => {
		expect(await verify(await accessToken(key, "dev-gomez", { nbf: NOW_SEC + 59 }))).toBe("dev-gomez");
		expect(await verify(await accessToken(key, "dev-gomez", { nbf: NOW_SEC + 61 }))).toBeUndefined();
	});

	test("the real clock is used when none is given", async () => {
		const real = Math.floor(Date.now() / 1000);
		const fresh = await accessToken(key, "dev-gomez", { exp: real + 600, nbf: real - 10 }, real);
		expect(await verifyAccessToken(fresh, { teamDomain: TEAM, policyAud: AUD, keys })).toBe("dev-gomez");
		const stale = await accessToken(key, "dev-gomez", { exp: real - 600 }, real);
		expect(await verifyAccessToken(stale, { teamDomain: TEAM, policyAud: AUD, keys })).toBeUndefined();
	});

	test("alg none (unsigned) is refused", async () => {
		const unsigned = `${b64url(JSON.stringify({ alg: "none", typ: "JWT", kid: "key-1" }))}.${b64url(JSON.stringify(claims("dev-gomez")))}.`;
		expect(await verify(unsigned)).toBeUndefined();
		expect(await verify(`${unsigned}c2ln`)).toBeUndefined();
	});

	test("an HS256 token signed with the public key as the secret is refused", async () => {
		const secret = new TextEncoder().encode(JSON.stringify(key.jwk));
		const hmacKey = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, [
			"sign",
		]);
		const input = `${b64url(JSON.stringify({ alg: "HS256", typ: "JWT", kid: "key-1" }))}.${b64url(JSON.stringify(claims("dev-gomez")))}`;
		const mac = await crypto.subtle.sign("HMAC", hmacKey, new TextEncoder().encode(input));
		expect(await verify(`${input}.${b64url(new Uint8Array(mac))}`)).toBeUndefined();
	});

	test("a good RS256 signature under a header that says another algorithm is refused", async () => {
		const input = (alg: string) =>
			`${b64url(JSON.stringify({ alg, typ: "JWT", kid: "key-1" }))}.${b64url(JSON.stringify(claims("dev-gomez")))}`;
		const signature = (await accessToken(key, "dev-gomez")).split(".").at(2) ?? "";
		for (const alg of ["RS384", "RS512", "PS256", "ES256", "HS256", "none", "rs256", ""]) {
			expect(await verify(`${input(alg)}.${signature}`), alg).toBeUndefined();
		}
	});

	test("a token properly signed with another RSA algorithm (RS384) is refused", async () => {
		// The published key claims no algorithm, so only our allow-list stands in the way.
		const key384 = await makeKey("key-384", { hash: "SHA-384", alg: null });
		const token = await sign(key384, { alg: "RS384", typ: "JWT", kid: "key-384" }, claims("dev-gomez"));
		const result = await verifyAccessToken(token, {
			teamDomain: TEAM,
			policyAud: AUD,
			keys: localKeys(key384),
			now: NOW_DATE,
		});
		expect(result).toBeUndefined();
	});

	test("an unknown kid is refused, and so is a missing one", async () => {
		const stranger = await makeKey("key-unknown");
		expect(await verify(await accessToken(stranger, "dev-gomez"))).toBeUndefined();
		const noKid = await sign(key, { alg: "RS256", typ: "JWT" }, claims("dev-gomez"));
		// With two keys in the set, a token that names none cannot pick one.
		const second = await makeKey("key-2");
		const result = await verifyAccessToken(noKid, {
			teamDomain: TEAM,
			policyAud: AUD,
			keys: localKeys(key, second),
			now: NOW_DATE,
		});
		expect(result).toBeUndefined();
	});

	test("a token with no sub, an empty sub or a non-string sub is refused", async () => {
		expect(await verify(await accessToken(key, undefined))).toBeUndefined();
		expect(await verify(await accessToken(key, ""))).toBeUndefined();
		for (const sub of [7, ["dev-gomez"], { id: "dev-gomez" }, null, true]) {
			expect(await verify(await accessToken(key, "x", { sub })), JSON.stringify(sub)).toBeUndefined();
		}
	});

	test.each([
		["not a token", "garbage"],
		["empty", ""],
		["two parts", "a.b"],
		["four parts", "a.b.c.d"],
		["a header that isn't JSON", `${b64url("nope")}.${b64url("{}")}.c2ln`],
		["standard base64 characters", "ab+/.cd+/.ef"],
	])("%s is refused without an error", async (_what, token) => {
		expect(await verify(token)).toBeUndefined();
	});

	test("a key source that fails (network down) refuses instead of throwing", async () => {
		const token = await accessToken(key, "dev-gomez");
		const failing = () => Promise.reject(new Error("offline"));
		const result = await verifyAccessToken(token, {
			teamDomain: TEAM,
			policyAud: AUD,
			keys: failing,
			now: NOW_DATE,
		});
		expect(result).toBeUndefined();
	});
});

describe("parseTeamDomain", () => {
	test.each([TEAM, "https://a.cloudflareaccess.com", "https://a-b-1.cloudflareaccess.com"])(
		"accepts %s",
		(value) => {
			expect(parseTeamDomain(value)).toBe(value);
		},
	);

	test.each([
		["missing", undefined],
		["not a string", 7],
		["empty", ""],
		["http", "http://example-team.cloudflareaccess.com"],
		["two trailing slashes", `${TEAM}//`],
		["a slash and a space", `${TEAM}/ `],
		["a path", `${TEAM}/cdn-cgi/access/certs`],
		["a port", "https://example-team.cloudflareaccess.com:8443"],
		["a query", `${TEAM}?x=1`],
		["a fragment", `${TEAM}#x`],
		["user info", "https://user@example-team.cloudflareaccess.com"],
		["user info that hides the host", "https://example-team.cloudflareaccess.com@evil.example"],
		["the wrong host", "https://example-team.example.com"],
		["a longer host that ends the same", "https://example-team.cloudflareaccess.com.evil.example"],
		["a lookalike host", "https://example-team.cloudflareaccess.org"],
		["no team name", "https://.cloudflareaccess.com"],
		["the bare domain", "https://cloudflareaccess.com"],
		["a nested name", "https://a.b.cloudflareaccess.com"],
		["a name starting with a dash", "https://-a.cloudflareaccess.com"],
		["a name ending with a dash", "https://a-.cloudflareaccess.com"],
		["capital letters", "https://Example-Team.cloudflareaccess.com"],
		["surrounding spaces", ` ${TEAM} `],
		["a trailing newline", `${TEAM}\n`],
		["a leading line", `x\n${TEAM}`],
		["a name over 63 characters", `https://${"a".repeat(64)}.cloudflareaccess.com`],
	])("refuses %s", (_what, value) => {
		expect(parseTeamDomain(value)).toBeUndefined();
	});

	test("ignores one trailing slash, and gives the address without it", () => {
		expect(parseTeamDomain(`${TEAM}/`)).toBe(TEAM);
	});

	test("accepts a name of 63 characters", () => {
		const value = `https://${"a".repeat(63)}.cloudflareaccess.com`;
		expect(parseTeamDomain(value)).toBe(value);
	});
});

describe("parsePolicyAud", () => {
	test("accepts a non-empty string", () => {
		expect(parsePolicyAud(AUD)).toBe(AUD);
	});

	test.each([undefined, null, "", "   ", "\n", 7, ["x"]])("refuses %j", (value) => {
		expect(parsePolicyAud(value)).toBeUndefined();
	});
});
