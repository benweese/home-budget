/**
 * A made-up Discord app key pair for the tests, and a signer that works like Discord does (the signature covers the
 * timestamp followed by the raw body). Generated fresh in each test file; nothing here is a real key.
 */

export interface TestKeys {
	/** The public key as 64 hex characters: what `DISCORD_PUBLIC_KEY` holds. */
	readonly publicKeyHex: string;
	/** Signs `timestamp + body` and returns the signature as 128 hex characters. */
	readonly sign: (timestamp: string, body: string) => Promise<string>;
}

export const toHex = (bytes: Uint8Array): string =>
	Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

export async function makeKeys(): Promise<TestKeys> {
	const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
	if (!("privateKey" in pair)) throw new Error("no key pair");
	const raw = await crypto.subtle.exportKey("raw", pair.publicKey);
	if (!(raw instanceof ArrayBuffer)) throw new Error("no raw key");
	const publicKeyHex = toHex(new Uint8Array(raw));
	return {
		publicKeyHex,
		sign: async (timestamp, body) =>
			toHex(
				new Uint8Array(
					await crypto.subtle.sign(
						{ name: "Ed25519" },
						pair.privateKey,
						new TextEncoder().encode(timestamp + body),
					),
				),
			),
	};
}

/** The current moment as Discord stamps it: whole seconds since 1970, as text. */
export const stampNow = (offsetSeconds = 0): string => String(Math.floor(Date.now() / 1000) + offsetSeconds);
