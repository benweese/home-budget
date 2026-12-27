/**
 * The writes behind the Reminders page (MR-471 to MR-474): a new reminder, a change to one, a tick (or un-tick) and a remove. Like
 * `planned-writes.ts`: core decides (`reminderSaveCheck`, `reminderDoneCheck`, `reminderRemoveCheck`), this file persists exactly that in
 * one `db.batch`, with an audit line that also keeps the request id, what was asked and the answer, so a repeat of the same request gets
 * the first answer back and writes nothing. Nothing is deleted: a remove sets `archived_at`.
 *
 * A write goes through only while the row is still as core checked it (`rowIs`, not removed) and no audit line has this request id; the
 * UPDATE only when that line exists. A new row's id is made from the request id, so two copies of one press can only insert once. A change
 * of the day clears `notified_at`, so Bob pings again on the new day (MR-474).
 */

import { REMINDER_MAX_ACTIVE, type ReminderFields } from "@home-budget/core";
import { and, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";

/** The id a new row gets from the request that made it (its own prefix, so it never meets a seeded id). */
export const reminderIdFor = (requestId: string): string => `reminder-${requestId}`;

const USED = "That request id was already used for something else. Make a new request.";

/**
 * The answer a request id got the first time, or undefined when it has none yet. A request id belongs to the person who made it
 * (someone else's repeat is a 409), and to one request: the same id with other changes or another button is a 409 too.
 */
export async function replayReminder<S extends z.ZodType>(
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
				eq(t.auditLog.tableName, "reminders"),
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

/** This request's audit line for the row, written at this moment. */
const lineWritten = (id: string, requestId: string, at: string) =>
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'reminders' AND record_id = ${id} AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;

/** No line has this request id yet. */
const requestUnseen = (requestId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'reminders' AND json_extract(after, '$.requestId') = ${requestId})`;

/** The row is as core checked, and not removed (`IS` so a null matches a null). */
const rowIs = (id: string, f: ReminderFields) =>
	sql`EXISTS (SELECT 1 FROM reminders WHERE id = ${id} AND archived_at IS NULL AND text IS ${f.text} AND due_on IS ${f.date})`;

interface Common {
	readonly requestId: string;
	/** What was asked, as `replayReminder` compares it. */
	readonly request: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	/** What the person is told; kept with the audit line so a repeat says the same. */
	readonly answer: unknown;
}

/** A new reminder that core accepted; anyone signed in (MR-471). */
export interface NewReminderWrite extends Common {
	readonly fields: ReminderFields;
}

/**
 * Inserts a new row and its audit line, in one batch, only while no line has this request id and the list is below its limit (core checked
 * the limit too, but two presses at once can both pass that check). Returns the new id, or undefined when nothing was written.
 */
export async function persistNewReminder(db: Db, write: NewReminderWrite): Promise<string | undefined> {
	const { requestId, request, viewer, clock, fields, answer } = write;
	const id = reminderIdFor(requestId);
	const at = clock.now.toISOString();
	const results: unknown[] = await db.batch([
		db
			.insert(t.reminders)
			.select(
				sql`SELECT ${id}, ${fields.text}, ${fields.date}, NULL, NULL, ${viewer.id}, ${at}, NULL
					WHERE ${requestUnseen(requestId)}
					AND (SELECT count(*) FROM reminders WHERE archived_at IS NULL) < ${REMINDER_MAX_ACTIVE}`,
			)
			.returning({ id: t.reminders.id }),
		// The audit line of a create has no `before` (a real NULL, not the text "null"), so it is written here rather than by `auditWhen`.
		db.insert(t.auditLog).select(
			sql`SELECT NULL, ${at}, 'person', ${viewer.id}, 'create', 'reminders', ${id}, NULL,
				${JSON.stringify({ requestId, request, answer })}, NULL
				WHERE EXISTS (SELECT 1 FROM reminders WHERE id = ${id} AND created_at = ${at}) AND ${requestUnseen(requestId)}`,
		),
	]);
	const inserted = results.at(0);
	return Array.isArray(inserted) && inserted.length > 0 ? id : undefined;
}

/** A change to a reminder; moving its day makes Bob ping again (MR-474). */
export interface EditReminderWrite extends Common {
	readonly id: string;
	readonly before: ReminderFields;
	readonly fields: ReminderFields;
}

/** Changes a row in place, with its audit line. Returns false when the row isn't as it was read (or the line was already written). */
export async function persistReminderEdit(db: Db, write: EditReminderWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, fields, answer } = write;
	const at = clock.now.toISOString();
	const dayChanged = before.date !== fields.date;
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "reminders",
				recordId: id,
				before: { textChanged: false },
				after: { textChanged: before.text !== fields.text, dayChanged, requestId, request, answer },
			},
			sql`${rowIs(id, before)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.reminders)
			.set({ text: fields.text, dueOn: fields.date, ...(dayChanged ? { notifiedAt: null } : {}) })
			.where(and(eq(t.reminders.id, id), lineWritten(id, requestId, at)))
			.returning({ id: t.reminders.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const done = results.at(1);
	return Array.isArray(done) && done.length > 0;
}

/** Ticking a reminder off, or unticking it. */
export interface DoneReminderWrite extends Common {
	readonly id: string;
	/** The state asked for. */
	readonly done: boolean;
}

/** Ticks a row off or puts it back, with its audit line. Returns false when the row is gone or already in that state (or the line was already written). */
export async function persistReminderDone(db: Db, write: DoneReminderWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, done, answer } = write;
	const at = clock.now.toISOString();
	const differs = done
		? sql`EXISTS (SELECT 1 FROM reminders WHERE id = ${id} AND archived_at IS NULL AND done_at IS NULL)`
		: sql`EXISTS (SELECT 1 FROM reminders WHERE id = ${id} AND archived_at IS NULL AND done_at IS NOT NULL)`;
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "reminders",
				recordId: id,
				before: { done: !done },
				after: { done, requestId, request, answer },
			},
			sql`${differs} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.reminders)
			.set({ doneAt: done ? at : null })
			.where(and(eq(t.reminders.id, id), lineWritten(id, requestId, at)))
			.returning({ id: t.reminders.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const changed = results.at(1);
	return Array.isArray(changed) && changed.length > 0;
}

/** A reminder to archive. */
export interface RemoveReminderWrite extends Common {
	readonly id: string;
}

/** Removes (archives) a row, with its audit line. Returns false when the row is gone (or the line was already written). */
export async function persistReminderRemove(db: Db, write: RemoveReminderWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "archive",
				table: "reminders",
				recordId: id,
				before: { archivedAt: null },
				after: { archivedAt: at, requestId, request, answer },
			},
			sql`EXISTS (SELECT 1 FROM reminders WHERE id = ${id} AND archived_at IS NULL) AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.reminders)
			.set({ archivedAt: at })
			.where(and(eq(t.reminders.id, id), lineWritten(id, requestId, at)))
			.returning({ id: t.reminders.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const done = results.at(1);
	return Array.isArray(done) && done.length > 0;
}
