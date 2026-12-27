/**
 * The writes behind the Cards page (MR-126): a new row, a change in place, an end day (or none) and a removal (archive). Like
 * `alias-writes.ts`: core decides (`cardSaveCheck`, `cardEndCheck`, `cardRemoveCheck`), this file persists exactly that in one
 * `db.batch`, with an audit line that also keeps the request id, what was asked and the answer, so a repeat of the same request
 * gets the first answer back and writes nothing. Nothing is deleted: a removal sets `archived_at`.
 *
 * A write goes through only while the row is still as the person read it: the audit line is written only when every field of the
 * row matches what core checked (`rowIs`) and no line has this request id, and the UPDATE only when that line exists. A page that
 * went stale between the check and the write therefore writes nothing, and the route answers "stale". A new row's id is made from
 * the request id, so two copies of one press can only insert once.
 *
 * Overlapping days for one card are refused by core's check, and again here, in the same statements (`noClash`): a write whose
 * row would overlap another row for the card, as the database holds it at that moment, writes neither the row nor its audit line,
 * so two admin tabs saving at once cannot leave two rows both ignored by reconcile. There is no database constraint or trigger
 * for it (it would need a migration); the guard is in every statement that can make an overlap (a new row, an edit, an end day).
 */

import type { CardRecordFields, IsoDate } from "@home-budget/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";

/** The id a new card row gets from the request that made it (its own prefix, so it never meets a seeded id). */
export const cardIdFor = (requestId: string): string => `card-req-${requestId}`;

/** The row's fields as the audit log keeps them: nothing is ever `undefined`. */
export const auditFieldsOf = (fields: CardRecordFields) => ({
	last4: fields.last4,
	owner: fields.owner,
	from: fields.from ?? null,
	to: fields.to ?? null,
	notes: fields.notes,
});

const USED = "That request id was already used for something else. Make a new request.";

/**
 * The answer a request id got the first time, or undefined when it has none yet. A request id belongs to the person who made it
 * (someone else's repeat is a 409), and to one request: the same id with other changes, another row or another button is a 409
 * too. `request` says what was asked (compared as text).
 */
export async function replayCard<S extends z.ZodType>(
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
				eq(t.auditLog.tableName, "cards"),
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
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'cards' AND record_id = ${id} AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;

/** No line has this request id yet. */
const requestUnseen = (requestId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'cards' AND json_extract(after, '$.requestId') = ${requestId})`;

/** The row is active and every field of it is still what core checked (`IS` so a null matches a null). */
const rowIs = (id: string, f: CardRecordFields) =>
	sql`EXISTS (SELECT 1 FROM cards WHERE id = ${id} AND archived_at IS NULL
		AND last4 IS ${f.last4} AND owner IS ${f.owner} AND from_date IS ${f.from ?? null} AND to_date IS ${f.to ?? null}
		AND notes IS ${f.notes})`;

/**
 * No other active row for the same card overlaps these days (the rule of core's `cardRowProblems`: open ends overlap anything,
 * days are `YYYY-MM-DD` text so they compare as text). `exceptId` is the row being changed.
 */
const noClash = (
	days: { last4: string; fromDate: string | null; toDate: string | null },
	exceptId?: string,
) =>
	sql`NOT EXISTS (SELECT 1 FROM cards AS other WHERE other.archived_at IS NULL AND other.last4 = ${days.last4}
		AND (${exceptId ?? null} IS NULL OR other.id <> ${exceptId ?? null})
		AND (${days.fromDate} IS NULL OR other.to_date IS NULL OR ${days.fromDate} <= other.to_date)
		AND (other.from_date IS NULL OR ${days.toDate} IS NULL OR other.from_date <= ${days.toDate}))`;

interface Common {
	readonly requestId: string;
	/** What was asked, as `replayCard` compares it. */
	readonly request: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	/** What the person is told; kept with the audit line so a repeat says the same. */
	readonly answer: unknown;
}

const columnsOf = (f: CardRecordFields) => ({
	last4: f.last4,
	owner: f.owner,
	fromDate: f.from ?? null,
	toDate: f.to ?? null,
	notes: f.notes,
});

/** A new card row that core accepted (Cards page, Admin only, MR-126). */
export interface NewCardWrite extends Common {
	readonly fields: CardRecordFields;
}

/**
 * Inserts a new row and its audit line, in one batch, only while no line has this request id and no other row for the card
 * overlaps its days. Returns the new id, or undefined when nothing was written (a copy of the same press already wrote it, or
 * another tab's row now overlaps).
 */
export async function persistNewCard(db: Db, write: NewCardWrite): Promise<string | undefined> {
	const { requestId, request, viewer, clock, fields, answer } = write;
	const id = cardIdFor(requestId);
	const at = clock.now.toISOString();
	const f = columnsOf(fields);
	const results: unknown[] = await db.batch([
		db
			.insert(t.cards)
			.select(
				sql`SELECT ${id}, ${f.last4}, ${f.owner}, ${f.fromDate}, ${f.toDate}, ${f.notes}, ${at}, NULL
					WHERE ${requestUnseen(requestId)} AND ${noClash(f)}`,
			)
			.returning({ id: t.cards.id }),
		// The audit line of a create has no `before` (a real NULL, not the text "null"), so it is written here rather than by `auditWhen`.
		db.insert(t.auditLog).select(
			sql`SELECT NULL, ${at}, 'person', ${viewer.id}, 'create', 'cards', ${id}, NULL,
				${JSON.stringify({ ...auditFieldsOf(fields), requestId, request, answer })}, NULL
				WHERE EXISTS (SELECT 1 FROM cards WHERE id = ${id} AND created_at = ${at}) AND ${requestUnseen(requestId)}`,
		),
	]);
	const inserted = results.at(0);
	return Array.isArray(inserted) && inserted.length > 0 ? id : undefined;
}

/** A change to a card row in place, guarded on the row still matching `before` (Admin only). */
export interface EditCardWrite extends Common {
	readonly id: string;
	readonly before: CardRecordFields;
	readonly fields: CardRecordFields;
}

/** Changes a row in place, with its audit line. Returns false when the row isn't as it was read (or the line was already written). */
export async function persistCardEdit(db: Db, write: EditCardWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, fields, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "cards",
				recordId: id,
				before: auditFieldsOf(before),
				after: { ...auditFieldsOf(fields), requestId, request, answer },
			},
			sql`${rowIs(id, before)} AND ${requestUnseen(requestId)} AND ${noClash(columnsOf(fields), id)}`,
		),
		db
			.update(t.cards)
			.set(columnsOf(fields))
			.where(and(eq(t.cards.id, id), isNull(t.cards.archivedAt), lineWritten(id, requestId, at)))
			.returning({ id: t.cards.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const changed = results.at(1);
	return Array.isArray(changed) && changed.length > 0;
}

/** Setting or clearing a card's last day (Admin only). */
export interface EndCardWrite extends Common {
	readonly id: string;
	readonly before: CardRecordFields;
	/** The last day, or null to clear it (the row has no last day). */
	readonly endOn: IsoDate | null;
}

/** Sets or clears a row's last day, with its audit line. Returns false when the row isn't as it was read (or the line was already written). */
export async function persistCardEnd(db: Db, write: EndCardWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, endOn, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "cards",
				recordId: id,
				before: { to: before.to ?? null },
				after: { to: endOn, requestId, request, answer },
			},
			sql`${rowIs(id, before)} AND ${requestUnseen(requestId)} AND ${noClash({ ...columnsOf(before), toDate: endOn }, id)}`,
		),
		db
			.update(t.cards)
			.set({ toDate: endOn })
			.where(and(eq(t.cards.id, id), isNull(t.cards.archivedAt), lineWritten(id, requestId, at)))
			.returning({ id: t.cards.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const ended = results.at(1);
	return Array.isArray(ended) && ended.length > 0;
}

/** A card row to archive (Admin only). */
export interface RemoveCardWrite extends Common {
	readonly id: string;
	readonly before: CardRecordFields;
}

/** Archives a row, with its audit line. Returns false when the row isn't as it was read (or the line was already written). */
export async function persistCardRemove(db: Db, write: RemoveCardWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "archive",
				table: "cards",
				recordId: id,
				before: { archivedAt: null },
				after: { archivedAt: at, requestId, request, answer },
			},
			sql`${rowIs(id, before)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.cards)
			.set({ archivedAt: at })
			.where(and(eq(t.cards.id, id), isNull(t.cards.archivedAt), lineWritten(id, requestId, at)))
			.returning({ id: t.cards.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const archived = results.at(1);
	return Array.isArray(archived) && archived.length > 0;
}
