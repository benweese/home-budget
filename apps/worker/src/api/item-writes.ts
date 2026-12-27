/**
 * The writes behind Undo (after Add it) and the Reconcile page's buttons. Like `writes.ts`: core decides, this file
 * persists exactly what core's plan says, in one `db.batch`, and nothing is deleted (an entry or a move is archived;
 * a recurring item only gets an end day). Every audit line is written under the same condition as the change it
 * describes, so a change that lost a race leaves neither. The audit line also keeps the request id and the answer,
 * so a repeat of the same request gets the first answer back and writes nothing.
 */

import type { IsoDate } from "@home-budget/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";

const stamp = (clock: Clock): string => clock.now.toISOString();

/**
 * The answer a request id got the first time on an entry, or undefined when it has none yet. Like `replayOf`: a request
 * id belongs to the person who made it (someone else's repeat is a 409), and the same person's repeat gets the first answer.
 */
export async function replayByRequest<S extends z.ZodType>(
	db: Db,
	entryId: string,
	requestId: string,
	viewer: Viewer,
	answer: S,
): Promise<z.output<S> | undefined> {
	const line = await db
		.select({ after: t.auditLog.after, actorId: t.auditLog.actorId, action: t.auditLog.action })
		.from(t.auditLog)
		.where(
			and(
				eq(t.auditLog.recordId, entryId),
				sql`${t.auditLog.tableName} IN ('entries', 'roll_state')`,
				sql`json_extract(${t.auditLog.after}, '$.requestId') = ${requestId}`,
			),
		)
		.get();
	if (line === undefined) return undefined;
	const used = new ApiError(409, "conflict", "That request id was already used. Make a new request.");
	if (line.actorId !== viewer.id) throw used;
	// The request id of the Add it that made this entry: a new request is needed to undo it.
	if (line.action === "create") {
		throw new ApiError(
			409,
			"conflict",
			"That request id was already used to add this entry. Make a new request to undo it.",
		);
	}
	let parsed: unknown;
	try {
		parsed = line.after === null ? undefined : JSON.parse(line.after);
	} catch {
		parsed = undefined;
	}
	const stored =
		typeof parsed === "object" && parsed !== null && "answer" in parsed ? parsed.answer : undefined;
	const result = answer.safeParse(stored);
	if (!result.success) throw used;
	return result.data;
}

/** True when the audit log has a line for the entry after the one that made it (a note save, a reconcile change, ...). */
export async function changedSinceAdd(db: Db, entryId: string): Promise<boolean> {
	const line = await db
		.select({ id: t.auditLog.id })
		.from(t.auditLog)
		.where(
			and(
				eq(t.auditLog.tableName, "entries"),
				eq(t.auditLog.recordId, entryId),
				sql`${t.auditLog.action} <> 'create'`,
			),
		)
		.get();
	return line !== undefined;
}

/** The envelope move Add it made alongside the entry (an accepted pull), from the entry's create line. */
export async function pullMoveOf(db: Db, entryId: string): Promise<string | undefined> {
	const line = await db
		.select({ moveId: sql<string | null>`json_extract(${t.auditLog.after}, '$.moveId')` })
		.from(t.auditLog)
		.where(
			and(
				eq(t.auditLog.tableName, "entries"),
				eq(t.auditLog.recordId, entryId),
				eq(t.auditLog.action, "create"),
			),
		)
		.get();
	return line?.moveId ?? undefined;
}

/** The entry still as it was read: not archived, not changed since, not locked. */
const entryUntouched = (entryId: string, updatedAt: string) =>
	sql`EXISTS (SELECT 1 FROM entries WHERE id = ${entryId} AND archived_at IS NULL AND updated_at = ${updatedAt} AND NOT (status = 'posted' AND confirmed = 1))`;

/** The entry was archived by this write (its stamp is this request's moment). */
const entryArchivedAt = (entryId: string, at: string) =>
	sql`EXISTS (SELECT 1 FROM entries WHERE id = ${entryId} AND archived_at = ${at})`;

/** One audit line, written only when `when` holds (a conditional INSERT ... SELECT; NULL id = the next number). */
export const auditWhen = (
	db: Db,
	line: {
		readonly at: string;
		readonly actorId: string;
		readonly action: string;
		readonly table: string;
		readonly recordId: string;
		readonly before: unknown;
		readonly after: unknown;
	},
	when: ReturnType<typeof sql>,
): BatchItem<"sqlite"> =>
	db.insert(t.auditLog).select(
		sql`SELECT NULL, ${line.at}, 'person', ${line.actorId}, ${line.action}, ${line.table}, ${line.recordId},
			${JSON.stringify(line.before)}, ${JSON.stringify(line.after)}, NULL WHERE ${when}`,
	);

const archiveEntry = (db: Db, entryId: string, updatedAt: string, at: string): BatchItem<"sqlite"> =>
	db
		.update(t.entries)
		.set({ archivedAt: at, updatedAt: at })
		.where(
			and(
				eq(t.entries.id, entryId),
				isNull(t.entries.archivedAt),
				eq(t.entries.updatedAt, updatedAt),
				sql`NOT (${t.entries.status} = 'posted' AND ${t.entries.confirmed} = 1)`,
			),
		)
		.returning({ id: t.entries.id });

/** Undo after Add it: archives the entry, and the envelope move that came with it. */
export interface UndoWrite {
	readonly entryId: string;
	/** The entry's `updated_at` when it was read: the write goes through only while it still holds it. */
	readonly updatedAt: string;
	readonly requestId: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	/** The pull's envelope move to archive with it, when the entry's Add it made one. */
	readonly moveId: string | undefined;
	readonly answer: unknown;
}

/** Archives an entry Add it made (and the move a pull made), with its audit lines. Returns false when it changed first. */
export async function persistUndo(db: Db, write: UndoWrite): Promise<boolean> {
	const { entryId, updatedAt, requestId, viewer, clock, moveId, answer } = write;
	const at = stamp(clock);
	const statements: BatchItem<"sqlite">[] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "archive",
				table: "entries",
				recordId: entryId,
				before: { archivedAt: null },
				after: { archivedAt: at, requestId, undo: true, moveId: moveId ?? null, answer },
			},
			entryUntouched(entryId, updatedAt),
		),
		archiveEntry(db, entryId, updatedAt, at),
		...(moveId === undefined
			? []
			: [
					auditWhen(
						db,
						{
							at,
							actorId: viewer.id,
							action: "archive",
							table: "envelope_moves",
							recordId: moveId,
							before: { archivedAt: null },
							after: { archivedAt: at, requestId },
						},
						sql`${entryArchivedAt(entryId, at)} AND EXISTS (SELECT 1 FROM envelope_moves WHERE id = ${moveId} AND archived_at IS NULL)`,
					),
					db
						.update(t.envelopeMoves)
						.set({ archivedAt: at })
						.where(
							and(
								eq(t.envelopeMoves.id, moveId),
								isNull(t.envelopeMoves.archivedAt),
								entryArchivedAt(entryId, at),
							),
						),
				]),
	];
	const results: unknown[] = await db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
	const archived = results.at(1);
	return Array.isArray(archived) && archived.length > 0;
}

/** What one button on the Reconcile page does to an entry and its recurring item, as core planned it (Admin only). */
export interface ReconcileActionWrite {
	readonly entryId: string;
	readonly updatedAt: string;
	readonly requestId: string;
	readonly itemId: string;
	readonly action: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	/** Archive the entry. */
	readonly archive: boolean;
	/** Start the roll cap over: the day it will read, and the day it read when this was decided. */
	readonly restartRoll?: { readonly on: IsoDate; readonly from: IsoDate };
	/** The item ended on its first occurrence: archive it (it never had an earlier day to end on). */
	readonly archiveRecurring?: { readonly id: string };
	/** End a recurring item on this day (its last day); `before` is the end it had. */
	readonly endRecurring?: { readonly id: string; readonly on: IsoDate; readonly before: IsoDate | null };
	readonly answer: unknown;
}

/**
 * Applies one Reconcile button: archives the entry (Skip / Ended / Drop), restarts its roll cap (Still coming), and for
 * Ended ends the recurring item it came from. Returns false when the entry changed since it was read.
 */
export async function persistReconcileAction(db: Db, write: ReconcileActionWrite): Promise<boolean> {
	const { entryId, updatedAt, requestId, itemId, action, viewer, clock, answer } = write;
	const at = stamp(clock);
	const meta = { requestId, itemId, action, answer };
	if (write.restartRoll !== undefined) {
		const { on, from } = write.restartRoll;
		const [, restarted] = await db.batch([
			auditWhen(
				db,
				{
					at,
					actorId: viewer.id,
					action: "update",
					table: "roll_state",
					recordId: entryId,
					before: { origin: from },
					after: { origin: on, ...meta },
				},
				sql`EXISTS (SELECT 1 FROM roll_state WHERE entry_id = ${entryId} AND origin = ${from} AND vanished_on IS NULL) AND ${entryUntouched(entryId, updatedAt)}`,
			),
			db
				.update(t.rollState)
				.set({ origin: on })
				.where(
					and(
						eq(t.rollState.entryId, entryId),
						eq(t.rollState.origin, from),
						isNull(t.rollState.vanishedOn),
						entryUntouched(entryId, updatedAt),
					),
				)
				.returning({ id: t.rollState.entryId }),
		]);
		return restarted.length > 0;
	}
	const end = write.endRecurring;
	const gone = write.archiveRecurring;
	const statements: BatchItem<"sqlite">[] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "archive",
				table: "entries",
				recordId: entryId,
				before: { archivedAt: null },
				after: { archivedAt: at, ...meta },
			},
			entryUntouched(entryId, updatedAt),
		),
		archiveEntry(db, entryId, updatedAt, at),
		...(gone === undefined
			? []
			: [
					auditWhen(
						db,
						{
							at,
							actorId: viewer.id,
							action: "archive",
							table: "recurring",
							recordId: gone.id,
							before: { archivedAt: null },
							after: { archivedAt: at, requestId },
						},
						sql`${entryArchivedAt(entryId, at)} AND EXISTS (SELECT 1 FROM recurring WHERE id = ${gone.id} AND archived_at IS NULL)`,
					),
					db
						.update(t.recurring)
						.set({ archivedAt: at })
						.where(
							and(eq(t.recurring.id, gone.id), isNull(t.recurring.archivedAt), entryArchivedAt(entryId, at)),
						),
				]),
		...(end === undefined
			? []
			: [
					auditWhen(
						db,
						{
							at,
							actorId: viewer.id,
							action: "update",
							table: "recurring",
							recordId: end.id,
							before: { endDate: end.before },
							after: { endDate: end.on, requestId },
						},
						sql`${entryArchivedAt(entryId, at)} AND EXISTS (SELECT 1 FROM recurring WHERE id = ${end.id} AND archived_at IS NULL AND (end_date IS NULL OR end_date > ${end.on}))`,
					),
					db
						.update(t.recurring)
						.set({ endDate: end.on })
						.where(
							and(
								eq(t.recurring.id, end.id),
								isNull(t.recurring.archivedAt),
								sql`(${t.recurring.endDate} IS NULL OR ${t.recurring.endDate} > ${end.on})`,
								entryArchivedAt(entryId, at),
							),
						),
				]),
	];
	const results: unknown[] = await db.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
	const archived = results.at(1);
	return Array.isArray(archived) && archived.length > 0;
}
