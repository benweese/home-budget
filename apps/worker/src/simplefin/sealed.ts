/**
 * Keeping a secret in the database: AES-256-GCM with the `SETTINGS_KEY` Worker secret. Every write gets its own random
 * 12-byte nonce, and the stored text is authenticated: a changed byte, another key or another `context` (what the value
 * is for, bound in as additional data, so a sealed value can't be moved into another row) fails to open.
 *
 * Stored form: `v1.<nonce, base64>.<ciphertext and tag, base64>`. Nothing here logs or throws a value: a value that
 * can't be opened is `undefined`, and a key that can't be used is a named problem, never its text.
 */

export const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const VERSION = "v1";

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Bytes as base64, for the stored form of a sealed value. */
export function toBase64(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary);
}

/** Strict standard base64 (padding required, no whitespace); undefined for anything else. */
export function fromBase64(text: string): Uint8Array<ArrayBuffer> | undefined {
	if (text.length === 0 || text.length % 4 !== 0 || !BASE64.test(text)) return undefined;
	try {
		return Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0));
	} catch {
		return undefined;
	}
}

/** The usable `SETTINGS_KEY`, or whether it is missing or invalid. */
export type KeyOutcome =
	| { readonly ok: true; readonly key: CryptoKey }
	| { readonly ok: false; readonly problem: "missing" | "invalid" };

/**
 * The key from the `SETTINGS_KEY` secret: 32 bytes written in base64 (`openssl rand -base64 32`). Nothing, or only spaces,
 * is `missing`; anything that isn't exactly 32 bytes of base64, or is one byte repeated (all zeros, all 0xFF, ...), is `invalid`.
 */
export async function loadSettingsKey(secret: string | undefined): Promise<KeyOutcome> {
	const text = secret?.trim() ?? "";
	if (text === "") return { ok: false, problem: "missing" };
	const bytes = fromBase64(text);
	if (bytes === undefined || bytes.length !== KEY_BYTES || bytes.every((byte) => byte === bytes[0]))
		return { ok: false, problem: "invalid" };
	const key = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
	return { ok: true, key };
}

const aad = (context: string) => new TextEncoder().encode(context);

/** Encrypts `plaintext` under a fresh random nonce. `context` names what it is for and must be the same to open it. */
export async function sealText(key: CryptoKey, plaintext: string, context: string): Promise<string> {
	const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
	const sealed = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv: nonce, additionalData: aad(context) },
		key,
		new TextEncoder().encode(plaintext),
	);
	return `${VERSION}.${toBase64(nonce)}.${toBase64(new Uint8Array(sealed))}`;
}

/** The text, or undefined when it isn't a sealed value, the key or context differ, or anything was changed. */
export async function openText(key: CryptoKey, sealed: string, context: string): Promise<string | undefined> {
	const parts = sealed.split(".");
	if (parts.length !== 3 || parts[0] !== VERSION) return undefined;
	const nonce = fromBase64(parts[1] ?? "");
	const data = fromBase64(parts[2] ?? "");
	if (nonce === undefined || nonce.length !== NONCE_BYTES || data === undefined) return undefined;
	try {
		const plain = await crypto.subtle.decrypt(
			{ name: "AES-GCM", iv: nonce, additionalData: aad(context) },
			key,
			data,
		);
		return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(plain);
	} catch {
		return undefined;
	}
}
