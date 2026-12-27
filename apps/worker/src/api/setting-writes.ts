/**
 * The write behind the Settings editor (MR-121): one new row for a key from a day, with one audit line. Core decides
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

/** A new effective-dated Settings row that core accepted (Admin only, MR-121). */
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

// ---------------------------------------------------------------------------------------------------------------
// Edit and remove: a change that waits for a LATER day (MR-121)
// ---------------------------------------------------------------------------------------------------------------

/**
 * "Nothing about this key changed since the check": its rows, oldest first, read as `day=value` lines, are exactly the lines
 * the check saw. Stronger than the count and the newest day (an edit of a waiting row moves neither).
 */
export const rowsText = (
	rows: readonly { readonly effectiveFrom: string; readonly value: string }[],
): string => rows.map((r) => `${r.effectiveFrom}=${r.value}`).join("\n");

const keyUnchanged = (key: string, text: string) =>
	sql`coalesce((SELECT group_concat(effective_from || '=' || value, char(10)) FROM (SELECT effective_from, value FROM settings WHERE key = ${key} ORDER BY effective_from)), '') = ${text}`;

/** What an edit or a remove needs besides the request itself. */
export interface SettingRowWrite {
	readonly key: string;
	readonly day: string;
	readonly label: string;
	/** The row's value as stored now (kept in the audit line, never for a sensitive key). */
	readonly before: string;
	readonly sensitive: boolean;
	/** The key's rows as the check saw them ({@link rowsText}). */
	readonly stamp: string;
	/** Today in the household's zone: only a row strictly after it is touched. */
	readonly today: string;
	readonly requestId: string;
	readonly request: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	readonly answer: unknown;
}

const lineOf = (w: SettingRowWrite, recordId: string, at: string) =>
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'settings' AND record_id = ${recordId} AND at = ${at} AND json_extract(after, '$.requestId') = ${w.requestId})`;

const unseenId = (requestId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'settings' AND json_extract(after, '$.requestId') = ${requestId})`;

/** Changes the value of a waiting row (its key and day never change), with one audit line. False when nothing was written. */
export async function persistSettingEdit(
	db: Db,
	write: SettingRowWrite & { readonly value: string },
): Promise<boolean> {
	const { key, day, value, requestId, request, viewer, answer, sensitive } = write;
	const at = write.clock.now.toISOString();
	const recordId = settingRecordId(key, day);
	const waiting = sql`EXISTS (SELECT 1 FROM settings WHERE key = ${key} AND effective_from = ${day} AND effective_from > ${write.today})`;
	const results: unknown[] = await db.batch([
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "settings",
				recordId,
				before: sensitive ? { set: true } : { value: write.before },
				after: sensitive
					? { changed: true, effectiveFrom: day, requestId, request, answer }
					: { value, effectiveFrom: day, requestId, request, answer },
			},
			sql`${keyUnchanged(key, write.stamp)} AND ${waiting} AND ${unseenId(requestId)}`,
		),
		db
			.update(t.settings)
			.set({ value })
			.where(
				and(
					eq(t.settings.key, key),
					eq(t.settings.effectiveFrom, day),
					sql`${t.settings.effectiveFrom} > ${write.today}`,
					keyUnchanged(key, write.stamp),
					lineOf(write, recordId, at),
				),
			)
			.returning({ key: t.settings.key }),
	]);
	const changed = results.at(1);
	return Array.isArray(changed) && changed.length > 0;
}

/**
 * Takes back a waiting row. The audit line (`archive`, with the whole row in `before`) is written first; the database refuses
 * the DELETE unless that line is the newest in the log and names this row (migration 0009), so the row is kept in the log
 * and nothing else can be deleted. False when nothing was written.
 */
export async function persistSettingRemove(db: Db, write: SettingRowWrite): Promise<boolean> {
	const { key, day, requestId, request, viewer, answer, sensitive } = write;
	const at = write.clock.now.toISOString();
	const recordId = settingRecordId(key, day);
	const waiting = sql`EXISTS (SELECT 1 FROM settings WHERE key = ${key} AND effective_from = ${day} AND effective_from > ${write.today})`;
	const results: unknown[] = await db.batch([
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "archive",
				table: "settings",
				recordId,
				before: sensitive
					? { key, effectiveFrom: day, set: true }
					: { key, effectiveFrom: day, value: write.before, label: write.label },
				after: { archived: true, effectiveFrom: day, requestId, request, answer },
			},
			sql`${keyUnchanged(key, write.stamp)} AND ${waiting} AND ${unseenId(requestId)}`,
		),
		db
			.delete(t.settings)
			.where(
				and(
					eq(t.settings.key, key),
					eq(t.settings.effectiveFrom, day),
					sql`${t.settings.effectiveFrom} > ${write.today}`,
					keyUnchanged(key, write.stamp),
					lineOf(write, recordId, at),
				),
			)
			.returning({ key: t.settings.key }),
	]);
	const removed = results.at(1);
	return Array.isArray(removed) && removed.length > 0;
}
