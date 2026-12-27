/**
 * The two Cloudflare bindings the backup uses, as the small interfaces it actually calls. A `D1Database` and an
 * `R2Bucket` fit them, tests can pass a plain object that watches the calls, and the front end (which type-checks the
 * Worker's route types without the Workers globals) can read this code without them.
 */

/** A prepared statement, opaque to the backup: it only hands it back to `batch`. */
export type BackupStatement = object;

/** The part of D1 the backup calls, so tests and the front end's type check need no Workers globals. */
export interface BackupDb {
	prepare(query: string): BackupStatement;
	/** The statements run in one SQL transaction (D1 documents `batch()` that way). */
	batch(statements: BackupStatement[]): Promise<{ readonly results: Record<string, unknown>[] }[]>;
}

/** The four R2 calls the job makes. */
export interface BackupBucket {
	head(key: string): Promise<unknown>;
	/** Resolves null when the write's precondition fails (an object with that name is already there). */
	put(
		key: string,
		value: Uint8Array,
		options: { readonly storageClass: string; readonly onlyIf: { readonly etagDoesNotMatch: string } },
	): Promise<unknown>;
	list(options: { readonly prefix: string; readonly cursor?: string }): Promise<{
		readonly objects: readonly { readonly key: string }[];
		readonly truncated: boolean;
		readonly cursor?: string;
	}>;
	delete(keys: string[]): Promise<void>;
}
