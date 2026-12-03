/**
 * The backup's encryption: AES-256-GCM with a fresh random nonce for every object. Pure (WebCrypto only, no imports), so
 * the Worker and the restore script (`scripts/backup-decrypt.mjs`) use this one file and can never drift apart.
 *
 * An encrypted object is `HBB1` (4 bytes, also authenticated as the associated data) + the 12 byte nonce + the ciphertext,
 * which ends with GCM's 16 byte tag. Any change to any byte makes decryption fail; nothing is ever returned for a wrong
 * key or a damaged object. A missing or bad key fails before anything is read or written: plaintext never leaves here.
 *
 * Errors are `BackupError`s with a short `code`. Their messages are fixed plain sentences: they never contain the key, a
 * value from the database or anything a caller passed in, so they are safe to log.
 */

export const KEY_BYTES = 32;
export const NONCE_BYTES = 12;
export const TAG_BYTES = 16;
/** The first four bytes of every encrypted backup: the format, version 1. */
export const MAGIC = "HBB1";

export type BackupErrorCode =
	| "key_missing"
	| "key_invalid"
	| "not_a_backup"
	| "wrong_key_or_damaged"
	| "bucket_missing"
	| "too_large"
	| "table_list_changed"
	| "unsupported_value";

/** A plain sentence for each code: what went wrong and what to do. Never a value from the key or the data. */
export function problemText(code: BackupErrorCode): string {
	switch (code) {
		case "key_missing":
			return "No backup key is set (the BACKUP_KEY secret). Nothing was written.";
		case "key_invalid":
			return "The backup key (BACKUP_KEY) is not 32 random bytes written in base64, as `openssl rand -base64 32` prints. Nothing was written.";
		case "not_a_backup":
			return "This is not an encrypted backup from this app (the start of the file is wrong).";
		case "wrong_key_or_damaged":
			return "The backup could not be decrypted: the key is wrong, or the file is damaged or was changed.";
		case "bucket_missing":
			return "No backup bucket is connected to the Worker (the BACKUPS binding). Nothing was written.";
		case "too_large":
			return "The backup is bigger than this job allows, so nothing was written.";
		case "table_list_changed":
			return "The database has a table the backup does not know about, so nothing was written. Add it to the table list.";
		case "unsupported_value":
			return "The database holds a value of a kind the backup cannot write, so nothing was written.";
	}
}

export class BackupError extends Error {
	override readonly name = "BackupError";
	readonly code: BackupErrorCode;
	constructor(code: BackupErrorCode) {
		super(problemText(code));
		this.code = code;
	}
}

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

const MAGIC_BYTES = new TextEncoder().encode(MAGIC);

/** A fresh random nonce from the platform's random source. */
export function randomNonce(): Uint8Array<ArrayBuffer> {
	return crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
}

/**
 * Encrypts `plaintext` for storage. The key is checked first (a bad one throws before any work). `nonce` is for tests
 * only: the default is a fresh random one per call, and a nonce must never be reused with the same key.
 */
export async function encryptBackup(
	key: string | undefined,
	plaintext: Uint8Array,
	nonce: () => Uint8Array = randomNonce,
): Promise<Uint8Array<ArrayBuffer>> {
	const cryptoKey = await importKey(key);
	const iv = new Uint8Array(nonce());
	if (iv.length !== NONCE_BYTES) throw new RangeError("The nonce must be 12 bytes.");
	const sealed = new Uint8Array(
		await crypto.subtle.encrypt(
			{ name: "AES-GCM", iv, additionalData: MAGIC_BYTES },
			cryptoKey,
			new Uint8Array(plaintext),
		),
	);
	const out = new Uint8Array(MAGIC_BYTES.length + NONCE_BYTES + sealed.length);
	out.set(MAGIC_BYTES, 0);
	out.set(iv, MAGIC_BYTES.length);
	out.set(sealed, MAGIC_BYTES.length + NONCE_BYTES);
	return out;
}

/** Decrypts an object `encryptBackup` made. Throws `not_a_backup`, or `wrong_key_or_damaged` for anything else wrong. */
export async function decryptBackup(
	key: string | undefined,
	data: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
	const cryptoKey = await importKey(key);
	const head = MAGIC_BYTES.length;
	if (data.length < head + NONCE_BYTES + TAG_BYTES || !MAGIC_BYTES.every((byte, i) => data.at(i) === byte))
		throw new BackupError("not_a_backup");
	const iv = data.slice(head, head + NONCE_BYTES);
	try {
		return new Uint8Array(
			await crypto.subtle.decrypt(
				{ name: "AES-GCM", iv, additionalData: MAGIC_BYTES },
				cryptoKey,
				data.slice(head + NONCE_BYTES),
			),
		);
	} catch {
		throw new BackupError("wrong_key_or_damaged");
	}
}
