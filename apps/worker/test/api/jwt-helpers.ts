/** Makes RSA keys and signs Access-shaped tokens for the verification tests. Fictional team, audience and people. */

import { createLocalJWKSet, type JWK, type JWTVerifyGetKey } from "jose";

export const TEAM = "https://example-team.cloudflareaccess.com";
export const AUD = "example-policy-aud-tag";
/** The instant the unit tests pretend it is. */
export const NOW_DATE = new Date("2026-12-03T15:00:00Z");
export const NOW_SEC = Math.floor(NOW_DATE.getTime() / 1000);

const encoder = new TextEncoder();

export function b64url(data: string | Uint8Array<ArrayBuffer>): string {
	const bytes = typeof data === "string" ? encoder.encode(data) : data;
	return btoa(String.fromCharCode(...bytes))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replaceAll("=", "");
}

export interface TestKey {
	readonly kid: string;
	readonly privateKey: CryptoKey;
	/** The public half, as published in Access's key list. */
	readonly jwk: JWK;
}

/** A fresh RSA key pair. `hash` is the signing hash (RS256 = SHA-256); `alg` says what the published JWK claims. */
export async function makeKey(
	kid: string,
	options: { hash?: "SHA-256" | "SHA-384"; alg?: string | null } = {},
): Promise<TestKey> {
	const { hash = "SHA-256", alg = "RS256" } = options;
	const pair = await crypto.subtle.generateKey(
		{ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash },
		true,
		["sign", "verify"],
	);
	if (!("privateKey" in pair)) throw new Error("expected a key pair");
	const exported = await crypto.subtle.exportKey("jwk", pair.publicKey);
	if (exported instanceof ArrayBuffer) throw new Error("expected a JWK");
	const jwk: JWK = { ...exported, kid, use: "sig" };
	if (alg !== null) jwk.alg = alg;
	return { kid, privateKey: pair.privateKey, jwk };
}

/** The key list Access publishes: `{ keys: [...] }`. */
export const jwks = (...keys: TestKey[]): { keys: JWK[] } => ({ keys: keys.map((key) => key.jwk) });

/** A key source over these keys that never touches the network. */
export const localKeys = (...keys: TestKey[]): JWTVerifyGetKey => createLocalJWKSet(jwks(...keys));

/** A good set of claims for `sub` (Access sends `aud` as an array), with overrides (`undefined` removes one). */
export function claims(
	sub: string | undefined,
	overrides: Record<string, unknown> = {},
	nowSec = NOW_SEC,
): Record<string, unknown> {
	const merged: Record<string, unknown> = {
		iss: TEAM,
		aud: [AUD],
		sub,
		iat: nowSec - 10,
		nbf: nowSec - 10,
		exp: nowSec + 3600,
		...overrides,
	};
	// An undefined value drops out of the JSON, so a claim is removed by overriding it with undefined.
	return merged;
}

/** header.payload signed with RS256-style PKCS1 v1.5 by `key` (the hash is the key's own). */
export async function sign(key: TestKey, header: unknown, payload: unknown): Promise<string> {
	const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
	const signature = await crypto.subtle.sign(
		"RSASSA-PKCS1-v1_5",
		key.privateKey,
		encoder.encode(signingInput),
	);
	return `${signingInput}.${b64url(new Uint8Array(signature))}`;
}

/** A token Access would send: RS256, the key's `kid`, good claims unless overridden. */
export function accessToken(
	key: TestKey,
	sub: string | undefined,
	overrides: Record<string, unknown> = {},
	nowSec = NOW_SEC,
): Promise<string> {
	return sign(key, { alg: "RS256", typ: "JWT", kid: key.kid }, claims(sub, overrides, nowSec));
}
