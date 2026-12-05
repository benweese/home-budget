/**
 * The write behind the Settings editor (MR-119): one new row for a key from a day, with one audit line. Core decides
 * (`settingFormCheck`); this file persists exactly that in one `db.batch`.
 *
 * - **A new row, never an edit:** a plain INSERT (the Worker never replaces a row: a test reads this folder for it). The primary
 *   key (key, day) makes a second row for the same day impossible, and the statement is guarded on the key's rows being what
 *   the check saw (how many, and the newest day), so a save that lost a race to another save writes nothing.
 * - **One audit line** (table `settings`, record `<key>@<day>`) is written first, under the same guard and only while no line
 *   has this request id; the row is inserted only when this request's line was written. The line keeps the request id and the
 *   answer, so a repeat gets the first answer back and writes nothing.
 * - **The admin's phone number is sensitive:** its line says only that a number was set (never the digits), its request
 *   fingerprint leaves the value out (a repeat is compared with the stored row instead), and nothing here logs a value.
 */

import { and, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";

const USED = "That request id was already used for something else. Make a new request.";

/** The audit line's record id for a row. */
export const settingRecordId = (key: string, day: string): string => `${key}@${day}`;

/**
 * The answer a request id got the first time, or undefined when it has none yet. A request id belongs to the person who made it
 * (someone else's repeat is a 409) and to one request: the same id for other changes is a 409 too. `request` says what was
 * asked (compared as text).
 */
export async function replaySetting<S extends z.ZodType>(
	db: Db,
	requestId: string,
	viewer: Viewer,
	request: string,
	answer: S,
): Promise<z.output<S> | undefined> {
	const line = await db
		.select({ after: t.auditLog.after, actorId: t.auditLog.actorId })
		.from(t.auditLog)
		.where(
			and(
				eq(t.auditLog.tableName, "settings"),
				sql`json_extract(${t.auditLog.after}, '$.requestId') = ${requestId}`,
			),
		)
		.get();
	if (line === undefined) return undefined;
	const used = new ApiError(409, "conflict", USED);
	if (line.actorId !== viewer.id) throw used;
	let parsed: unknown;
	try {
		parsed = line.after === null ? undefined : JSON.parse(line.after);
	} catch {
		parsed = undefined;
	}
	if (typeof parsed !== "object" || parsed === null) throw used;
	if (!("request" in parsed) || parsed.request !== request) throw used;
	const result = answer.safeParse("answer" in parsed ? parsed.answer : undefined);
	if (!result.success) throw used;
	return result.data;
}

export interface SettingWrite {
	readonly key: string;
	readonly day: string;
	/** What is stored in `value`. */
	readonly value: string;
	readonly label: string;
	/** The value in force on the day before the change (none when there was none): kept in the audit line, never for a sensitive key. */
	readonly before: string | null;
	readonly sensitive: boolean;
	/** How many rows the key had when the check ran, and the newest day (`none` for no row). */
	readonly rowCount: number;
	readonly newest: string;
	readonly requestId: string;
	readonly request: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	readonly answer: unknown;
}

/** Inserts the new row and its audit line. Returns false when nothing was written (the key changed since the check, or the line was already there). */
export async function persistSetting(db: Db, write: SettingWrite): Promise<boolean> {
	const { key, day, value, label, requestId, request, viewer, clock, answer, sensitive } = write;
	const at = clock.now.toISOString();
	const recordId = settingRecordId(key, day);
	const unchanged = sql`(SELECT count(*) FROM settings WHERE key = ${key}) = ${write.rowCount}
		AND coalesce((SELECT max(effective_from) FROM settings WHERE key = ${key}), 'none') = ${write.newest}
		AND NOT EXISTS (SELECT 1 FROM settings WHERE key = ${key} AND effective_from = ${day})`;
	const unseen = sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'settings' AND json_extract(after, '$.requestId') = ${requestId})`;
	const lineWritten = sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'settings' AND record_id = ${recordId} AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;
	const results: unknown[] = await db.batch([
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "create",
				table: "settings",
				recordId,
				before: sensitive ? { set: write.before !== null } : { value: write.before },
				after: sensitive
					? { changed: true, effectiveFrom: day, requestId, request, answer }
					: { value, effectiveFrom: day, requestId, request, answer },
			},
			sql`${unchanged} AND ${unseen}`,
		),
		// Columns in table order: key, effective_from, value, label, notes, then the sealed column (NULL, never set here).
		db
			.insert(t.settings)
			.select(sql`SELECT ${key}, ${day}, ${value}, ${label}, '', NULL WHERE ${lineWritten}`)
			.returning({ key: t.settings.key }),
	]);
	const inserted = results.at(1);
	return Array.isArray(inserted) && inserted.length > 0;
}
