/**
 * The nightly backup job's body: dump every table, encrypt, write one object per household day to R2, then thin out the
 * old copies. Needs the `DB` and `BACKUPS` (R2) bindings and the `BACKUP_KEY` secret.
 *
 * The order is the safety:
 * 1. The key is checked first. A missing or bad key (or no bucket) throws before the database is read: nothing is ever
 *    written in plaintext, and nothing is written at all.
 * 2. Idempotent per day: an object for the day already there means "done" (one `head`, no dump). The write itself is
 *    conditional (`onlyIf` etag does not match anything), so two runs at once can't overwrite each other. If a night
 *    fails after the daily write (the weekly copy or the thinning), the retry stops here and does not repair it: the
 *    next night does, because it is the week's first write (its weekly copy) and thins the old copies.
 * 3. The dump is checked against a size limit, compressed and encrypted (`crypto.ts`; the day is authenticated in the
 *    header) and written in Standard storage.
 * 4. The weekly copy (the first backup of each Monday-to-Sunday week) is the same bytes under the weekly name.
 * 5. Only then does retention delete, and only the keys `names.ts` selects: its own names, beyond the keep counts. A
 *    failed write returns before this step, so a bad night never costs an older copy.
 *
 * It logs nothing (no key, no row); the dispatcher records a failure as its class and code.
 */

import type { IsoDate } from "@home-budget/core";
import { BackupError, encryptBackup, parseKey } from "./crypto.ts";
import { readMigrations, readTables } from "./dump.ts";
import { MAX_DUMP_BYTES, renderDump } from "./format.ts";
import {
	DAILY_PREFIX,
	WEEKLY_PREFIX,
	backupKey,
	parseBackupKey,
	selectDeletions,
	weeklyDue,
} from "./names.ts";
import type { BackupBucket, BackupDb } from "./types.ts";

/** What the job needs from the Worker's bindings. */
export interface BackupEnv {
	readonly DB: BackupDb;
	/** The R2 bucket the backups go in. */
	readonly BACKUPS?: BackupBucket | undefined;
	/** The encryption key: 32 random bytes in base64. A Worker secret, never a plain variable. */
	readonly BACKUP_KEY?: string | undefined;
}

/** What a backup run did; `skipped` means the day already had its copy. */
export type BackupOutcome =
	| {
			readonly status: "written";
			readonly day: IsoDate;
			readonly tables: number;
			readonly rows: number;
			/** The dump as text, before it is compressed. */
			readonly dumpBytes: number;
			/** What is stored: the dump compressed, then encrypted. */
			readonly bytes: number;
			readonly weekly: boolean;
			readonly removed: number;
	  }
	| { readonly status: "skipped"; readonly day: IsoDate };

/** One plain line about what happened: counts and the day, never a value. */
export function describeOutcome(outcome: BackupOutcome): string {
	if (outcome.status === "skipped") return `Backup for ${outcome.day} already exists: nothing written.`;
	return `Backup written for ${outcome.day}: ${String(outcome.tables)} tables, ${String(outcome.rows)} rows, ${String(outcome.dumpBytes)} bytes of dump, ${String(outcome.bytes)} bytes stored (compressed, encrypted)${outcome.weekly ? ", weekly copy kept" : ""}${outcome.removed > 0 ? `, ${String(outcome.removed)} old copies removed` : ""}.`;
}

/** Every key under `prefix`, across all pages of the listing. */
async function listKeys(bucket: BackupBucket, prefix: string): Promise<string[]> {
	const keys: string[] = [];
	let cursor: string | undefined;
	do {
		const page = await bucket.list({ prefix, ...(cursor === undefined ? {} : { cursor }) });
		keys.push(...page.objects.map((object) => object.key));
		cursor = page.truncated ? page.cursor : undefined;
	} while (cursor !== undefined);
	return keys;
}

// R2 deletes up to 1,000 keys in one call.
const DELETE_BATCH = 1000;

/** Writes the backup for `day` (the household's local day the slot belongs to). `now` is only stamped in the header. */
export async function runBackup(
	env: BackupEnv,
	day: IsoDate,
	now: Date,
	limits: { readonly maxBytes: number } = { maxBytes: MAX_DUMP_BYTES },
): Promise<BackupOutcome> {
	parseKey(env.BACKUP_KEY); // before anything else: a bad key means nothing is read and nothing is written
	const bucket = env.BACKUPS;
	if (bucket === undefined) throw new BackupError("bucket_missing");

	const dailyKey = backupKey("daily", day);
	if ((await bucket.head(dailyKey)) !== null) return { status: "skipped", day };

	const tables = await readTables(env.DB);
	const text = renderDump(
		{ day, createdAt: now.toISOString(), migrations: await readMigrations(env.DB) },
		tables,
	);
	const plain = new TextEncoder().encode(text);
	if (plain.length > limits.maxBytes) throw new BackupError("too_large");
	const sealed = await encryptBackup(env.BACKUP_KEY, day, plain);

	// Standard storage (no minimum storage period, nothing to pay to read it back); never over an existing object.
	const options = { storageClass: "Standard", onlyIf: { etagDoesNotMatch: "*" } };
	if ((await bucket.put(dailyKey, sealed, options)) === null) return { status: "skipped", day };

	const weeklyDays = (await listKeys(bucket, WEEKLY_PREFIX)).flatMap((key) => parseBackupKey(key)?.day ?? []);
	const weekly = weeklyDue(day, weeklyDays);
	if (weekly) await bucket.put(backupKey("weekly", day), sealed, options);

	const all = [...(await listKeys(bucket, DAILY_PREFIX)), ...(await listKeys(bucket, WEEKLY_PREFIX))];
	const doomed = selectDeletions(all, day);
	for (let i = 0; i < doomed.length; i += DELETE_BATCH)
		await bucket.delete(doomed.slice(i, i + DELETE_BATCH));

	return {
		status: "written",
		day,
		tables: tables.length,
		rows: tables.reduce((sum, table) => sum + table.rows.length, 0),
		dumpBytes: plain.length,
		bytes: sealed.length,
		weekly,
		removed: doomed.length,
	};
}
