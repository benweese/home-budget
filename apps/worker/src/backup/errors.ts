/**
 * What can go wrong in the backup, as `BackupError`s with a short `code`. Their messages are fixed plain sentences: they
 * never contain the key, a value from the database, a file name or anything a caller passed in, so they are safe to log.
 * No imports: the Worker and the restore script share this file.
 */

export type BackupErrorCode =
	| "key_missing"
	| "key_invalid"
	| "not_a_backup"
	| "wrong_key_or_damaged"
	| "day_mismatch"
	| "expands_too_large"
	| "bad_contents"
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
		case "day_mismatch":
			return "This is a genuine backup, but for a different day than the one expected: the file was renamed or swapped.";
		case "expands_too_large":
			return "The backup decrypted, but it expands to more than this app ever writes, so it was not opened.";
		case "bad_contents":
			return "The backup decrypted, but what is inside is not a valid compressed dump.";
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

/** A backup or restore failure: a fixed code and sentence, never a key or data, so it is safe to log. */
export class BackupError extends Error {
	override readonly name = "BackupError";
	readonly code: BackupErrorCode;
	constructor(code: BackupErrorCode) {
		super(problemText(code));
		this.code = code;
	}
}
