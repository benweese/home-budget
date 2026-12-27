/**
 * The backup's encryption: AES-256-GCM with a fresh random nonce for every object. Pure (WebCrypto only), so the Worker
 * and the restore script (`scripts/backup-decrypt.mjs`) use this one file and can never drift apart.
 *
 * The dump is gzipped, then encrypted. An encrypted object is `HBB2` (4 bytes, the format and its version) + the backup's
 * day as 10 characters (`YYYY-MM-DD`) + the 12 byte nonce + the ciphertext, which ends with GCM's 16 byte tag. The first
 * 14 bytes (format and day) are also the authenticated "associated data": changing the day in the header, like any other
 * byte, makes decryption fail, so an object can't be passed off as another day's by editing it. Renaming or swapping whole
 * objects is caught the other way round: a caller that knows which day it expects (`expectedDay`, taken from the file or
 * object name) is told when the authentic object is for another day.
 *
 * Nothing is ever returned for a wrong key or a damaged object. A missing or bad key fails before anything is read or
 * written: plaintext never leaves here. Errors are `BackupError`s (`errors.ts`): fixed plain sentences, no key, no data.
 */

import { gunzip, gzip, MAX_DUMP_BYTES } from "./compress.ts";
import { BackupError } from "./errors.ts";

export { BackupError, problemText, type BackupErrorCode } from "./errors.ts";

/** The length of the `BACKUP_KEY` secret once decoded (AES-256). */
export const KEY_BYTES = 32;
/** The length of each backup's random nonce. */
export const NONCE_BYTES = 12;
/** The length of GCM's authentication tag at the end of the ciphertext. */
export const TAG_BYTES = 16;
/** The first four bytes of every encrypted backup: the format, version 2 (gzipped dump, the day authenticated). */
export const MAGIC = "HBB2";
/** The day in the header: `YYYY-MM-DD`. */
export const DAY_BYTES = 10;
/** Format + day: the start of the object, and the associated data GCM authenticates. */
export const HEADER_BYTES = MAGIC.length + DAY_BYTES;

const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/;

// 32 bytes are 43 base64 characters plus one `=`. Standard alphabet only, no spaces inside.
const KEY_TEXT = /^[A-Za-z0-9+/]{43}=$/;

/** The key's 32 bytes from its base64 text (a trailing newline is fine). Throws `key_missing` / `key_invalid`. */
export function parseKey(value: string | undefined): Uint8Array<ArrayBuffer> {
	const text = value?.trim() ?? "";
	if (text === "") throw new BackupError("key_missing");
	if (!KEY_TEXT.test(text)) throw new BackupError("key_invalid");
	const bytes = Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
	// The pattern above allows exactly KEY_BYTES bytes. A key of one repeated byte (all zeros, "AAAA...") is a placeholder.
	if (bytes.every((byte) => byte === bytes.at(0))) throw new BackupError("key_invalid");
	return bytes;
}

const importKey = (value: string | undefined) =>
	crypto.subtle.importKey("raw", parseKey(value), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);

const ENCODER = new TextEncoder();
const MAGIC_BYTES = ENCODER.encode(MAGIC);

/** A fresh random nonce from the platform's random source. */
export function randomNonce(): Uint8Array<ArrayBuffer> {
	return crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
}

/**
 * The day an object says it is for, or undefined when it isn't one of ours. Reads the header only: no key, and what it
 * says is not trusted until `decryptBackup` has authenticated it.
 */
export function backupDay(data: Uint8Array): string | undefined {
	// A shorter object yields a shorter day, which the pattern below refuses.
	if (!MAGIC_BYTES.every((byte, i) => data.at(i) === byte)) return undefined;
	const day = new TextDecoder().decode(data.slice(MAGIC_BYTES.length, HEADER_BYTES));
	return DAY_TEXT.test(day) ? day : undefined;
}

/**
 * Compresses and encrypts `plaintext` (the dump) for storage as the backup of `day`. The key is checked first (a bad one
 * throws before any work). `nonce` is for tests only: the default is a fresh random one per call, and a nonce must never
 * be reused with the same key.
 */
export async function encryptBackup(
	key: string | undefined,
	day: string,
	plaintext: Uint8Array,
	nonce: () => Uint8Array = randomNonce,
): Promise<Uint8Array<ArrayBuffer>> {
	const cryptoKey = await importKey(key);
	if (!DAY_TEXT.test(day)) throw new RangeError("The day must be written YYYY-MM-DD.");
	const iv = new Uint8Array(nonce());
	if (iv.length !== NONCE_BYTES) throw new RangeError("The nonce must be 12 bytes.");
	const header = ENCODER.encode(`${MAGIC}${day}`);
	const sealed = new Uint8Array(
		await crypto.subtle.encrypt(
			{ name: "AES-GCM", iv, additionalData: header },
			cryptoKey,
			new Uint8Array(await gzip(plaintext)),
		),
	);
	const out = new Uint8Array(HEADER_BYTES + NONCE_BYTES + sealed.length);
	out.set(header, 0);
	out.set(iv, HEADER_BYTES);
	out.set(sealed, HEADER_BYTES + NONCE_BYTES);
	return out;
}

/** The checks a restore can ask for on top of decryption. */
export interface DecryptOptions {
	/** The day the caller expects (from the file or object name). An authentic object for another day is `day_mismatch`. */
	readonly expectedDay?: string;
	/** The most the dump may expand to (default {@link MAX_DUMP_BYTES}); more is `expands_too_large`. */
	readonly maxBytes?: number;
}

/**
 * Decrypts and decompresses an object `encryptBackup` made. Throws `not_a_backup`; `wrong_key_or_damaged` for anything
 * wrong with the key, the header or the bytes; `day_mismatch` when it is genuine but for another day than `expectedDay`;
 * `expands_too_large` / `bad_contents` for what is inside. Returns the dump and the (authenticated) day.
 */
export async function decryptBackup(
	key: string | undefined,
	data: Uint8Array,
	options: DecryptOptions = {},
): Promise<{ readonly day: string; readonly plain: Uint8Array }> {
	const cryptoKey = await importKey(key);
	const day = backupDay(data);
	if (day === undefined || data.length < HEADER_BYTES + NONCE_BYTES + TAG_BYTES)
		throw new BackupError("not_a_backup");
	let packed: Uint8Array;
	try {
		packed = new Uint8Array(
			await crypto.subtle.decrypt(
				{
					name: "AES-GCM",
					iv: data.slice(HEADER_BYTES, HEADER_BYTES + NONCE_BYTES),
					additionalData: data.slice(0, HEADER_BYTES),
				},
				cryptoKey,
				data.slice(HEADER_BYTES + NONCE_BYTES),
			),
		);
	} catch {
		throw new BackupError("wrong_key_or_damaged");
	}
	// Only an authenticated header is compared, so this names a swap and never a corrupted object.
	if (options.expectedDay !== undefined && options.expectedDay !== day) throw new BackupError("day_mismatch");
	return { day, plain: await gunzip(packed, options.maxBytes ?? MAX_DUMP_BYTES) };
}
