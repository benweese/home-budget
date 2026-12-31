/**
 * The writes behind the Recurring items page (MR-124): a new item, a change in place, a new rule (the old row ends the day before
 * and a new row starts), an end day, and a removal (archive). A rule change also moves the active debt management plan's link to the
 * new row (MR-508), so the plan keeps showing what really leaves checking. Like `alias-writes.ts`: core decides (`recurringSaveCheck`,
 * `recurringEndCheck`, `recurringRemoveCheck`), this file persists exactly that in one `db.batch`, with an audit line that also keeps
 * the request id, what was asked and the answer, so a repeat of the same request gets the first answer back and writes nothing.
 * Nothing is deleted: a removal sets `archived_at`, a rule change ends a row and adds another.
 *
 * A write goes through only while the row is still as the person read it: the audit line is written only when every field of the
 * row matches what core checked (`rowIs`) and no line has this request id, and the UPDATE (or the new row of a rule change) only
 * when that line exists. A page that went stale between the check and the write therefore writes nothing, and the route answers
 * "stale". A new row's id is made from the request id, so two copies of one press can only insert once (the guard trigger
 * refuses the second insert, and the whole batch with it).
 */

import type { IsoDate, RecurringFields } from "@home-budget/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import type { Db } from "../db/index.ts";
import { kindColumns, recurringRow, scheduleColumns } from "../db/map.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";

/** The id a new item (or a rule change's new row) gets from the request that made it. */
export const recurringIdFor = (requestId: string): string => `recurring-req-${requestId}`;

/** The row's fields as the audit log keeps them: nothing is ever `undefined`. */
export const auditFieldsOf = (fields: RecurringFields) => ({
	name: fields.name,
	amountCents: fields.amountCents,
	kind: fields.kind,
	paycheck: fields.paycheck ?? null,
	schedule: fields.schedule,
});

const USED = "That request id was already used for something else. Make a new request.";

/**
 * The answer a request id got the first time, or undefined when it has none yet. A request id belongs to the person who made it
 * (someone else's repeat is a 409), and to one request: the same id with other changes, another item or another button is a 409
 * too. `request` says what was asked (compared as text).
 */
export async function replayRecurring<S extends z.ZodType>(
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
				eq(t.auditLog.tableName, "recurring"),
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
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'recurring' AND record_id = ${id} AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;

/** No line has this request id yet. */
const requestUnseen = (requestId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'recurring' AND json_extract(after, '$.requestId') = ${requestId})`;

/** The row is active and every field of it is still what core checked (`IS` so a null matches a null). */
const rowIs = (id: string, f: RecurringFields) => {
	const c = scheduleColumns(f.schedule);
	const k = kindColumns(f.kind);
	return sql`EXISTS (SELECT 1 FROM recurring WHERE id = ${id} AND archived_at IS NULL
		AND name IS ${f.name} AND amount_cents IS ${f.amountCents} AND kind IS ${k.kind} AND subkind IS ${k.subkind ?? null} AND paycheck IS ${f.paycheck ?? null}
		AND unit IS ${c.unit} AND every IS ${c.every} AND weekday IS ${c.weekday ?? null} AND day_of_month IS ${c.dayOfMonth ?? null}
		AND last_day IS ${c.lastDay ? 1 : 0} AND start_date IS ${c.startDate} AND end_date IS ${c.endDate ?? null} AND shift IS ${c.shift})`;
};

interface Common {
	readonly requestId: string;
	/** What was asked, as `replayRecurring` compares it. */
	readonly request: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	/** What the person is told; kept with the audit line so a repeat says the same. */
	readonly answer: unknown;
}

const columnsOf = (f: RecurringFields) => ({
	name: f.name,
	amountCents: f.amountCents,
	...kindColumns(f.kind),
	paycheck: f.paycheck ?? null,
	...scheduleColumns(f.schedule),
});

/** One new row to add only while `when` holds (the columns are in the table's order), with its audit line. */
export interface ItemWhen {
	readonly id: string;
	readonly fields: RecurringFields;
	readonly at: string;
	readonly actorId: string;
	/** The audit line's `after`. */
	readonly after: unknown;
}

/**
 * The two statements that add a row inside another write's batch, both guarded by that write's own audit line: a rule change's new
 * row, and the bills the debt management plan's form adds (MR-508).
 */
export function itemInsertWhen(
	db: Db,
	item: ItemWhen,
	when: ReturnType<typeof sql>,
): [BatchItem<"sqlite">, BatchItem<"sqlite">] {
	const { id, at, actorId, after } = item;
	const c = columnsOf(item.fields);
	const subkind = kindColumns(item.fields.kind).subkind;
	return [
		db.insert(t.recurring).select(
			sql`SELECT ${id}, ${c.name}, ${c.amountCents}, ${c.kind}, ${c.paycheck}, ${c.unit}, ${c.every}, ${c.weekday ?? null},
				${c.dayOfMonth ?? null}, ${c.lastDay ? 1 : 0}, ${c.startDate}, ${c.endDate ?? null}, ${c.shift}, ${at}, NULL, ${subkind}
				WHERE ${when}`,
		),
		auditWhen(
			db,
			{ at, actorId, action: "create", table: "recurring", recordId: id, before: null, after },
			sql`${when} AND EXISTS (SELECT 1 FROM recurring WHERE id = ${id})`,
		),
	];
}

/** A new recurring item that core accepted (Admin only, MR-124). */
export interface NewItemWrite extends Common {
	readonly fields: RecurringFields;
}

/** Inserts a new item and its audit line. Returns the new id. A second copy of the request throws (the id is taken). */
export async function persistNewItem(db: Db, write: NewItemWrite): Promise<string> {
	const { requestId, request, viewer, clock, fields, answer } = write;
	const id = recurringIdFor(requestId);
	const at = clock.now.toISOString();
	await db.batch([
		db.insert(t.recurring).values(recurringRow({ id, ...fields }, at)),
		db.insert(t.auditLog).values({
			at,
			actorKind: "person",
			actorId: viewer.id,
			action: "create",
			tableName: "recurring",
			recordId: id,
			before: null,
			after: JSON.stringify({ ...auditFieldsOf(fields), requestId, request, answer }),
		}),
	]);
	return id;
}

/** A change to a recurring item in place (Admin only). */
export interface EditItemWrite extends Common {
	readonly id: string;
	readonly before: RecurringFields;
	readonly fields: RecurringFields;
}

/** Changes an item in place, with its audit line. Returns false when the row isn't as it was read (or the line was already written). */
export async function persistItemEdit(db: Db, write: EditItemWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, fields, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "recurring",
				recordId: id,
				before: auditFieldsOf(before),
				after: { ...auditFieldsOf(fields), requestId, request, answer },
			},
			sql`${rowIs(id, before)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.recurring)
			.set(columnsOf(fields))
			.where(and(eq(t.recurring.id, id), isNull(t.recurring.archivedAt), lineWritten(id, requestId, at)))
			.returning({ id: t.recurring.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const changed = results.at(1);
	return Array.isArray(changed) && changed.length > 0;
}

/** A new rule for an item (Admin only): the old row ends on `endOn` and a new row starts. */
export interface ChangeRuleWrite extends Common {
	readonly id: string;
	readonly before: RecurringFields;
	readonly endOn: IsoDate;
	readonly fields: RecurringFields;
}

/**
 * A new rule: the old row ends on `endOn` (the day before the new rule's first day) and a new row starts, in one batch under
 * one request id. The old row's audit line keeps the request id and the answer; the new row's line says which row it replaced.
 * Returns false when the old row isn't as it was read (nothing is written then, not even the new row).
 */
export async function persistRuleChange(db: Db, write: ChangeRuleWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, endOn, fields, answer } = write;
	const at = clock.now.toISOString();
	const newId = recurringIdFor(requestId);
	const written = lineWritten(id, requestId, at);
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "recurring",
				recordId: id,
				before: { endDate: before.schedule.end ?? null },
				after: { endDate: endOn, replacedBy: newId, requestId, request, answer },
			},
			sql`${rowIs(id, before)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.recurring)
			.set({ endDate: endOn })
			.where(and(eq(t.recurring.id, id), isNull(t.recurring.archivedAt), written))
			.returning({ id: t.recurring.id }),
		// The new row, only when the old row's line was written.
		...itemInsertWhen(
			db,
			{ id: newId, fields, at, actorId: viewer.id, after: { ...auditFieldsOf(fields), replaces: id } },
			written,
		),
		// The active plan's link follows the rule to its new row; its `updated_at` moves, so a page read before this is stale.
		db
			.update(t.debtPlans)
			.set({ recurringId: newId, updatedAt: at })
			.where(and(eq(t.debtPlans.recurringId, id), eq(t.debtPlans.status, "active"), written)),
		db
			.update(t.debtPlans)
			.set({ secondRecurringId: newId, updatedAt: at })
			.where(and(eq(t.debtPlans.secondRecurringId, id), eq(t.debtPlans.status, "active"), written)),
	];
	const results: unknown[] = await db.batch(statements);
	const ended = results.at(1);
	return Array.isArray(ended) && ended.length > 0;
}

/**
 * The rows a bill's rule changes replaced (MR-022), oldest first: a change ends the old row and starts a new one, and the old row's
 * audit line says which. An old row can still be running, when the new rule starts later.
 */
export async function earlierRows(db: Db, id: string): Promise<string[]> {
	const found: string[] = [];
	for (let next = id; ;) {
		const line = await db
			.select({ id: t.auditLog.recordId })
			.from(t.auditLog)
			.where(
				and(
					eq(t.auditLog.tableName, "recurring"),
					sql`json_extract(${t.auditLog.after}, '$.replacedBy') = ${next}`,
				),
			)
			.get();
		if (line === undefined || found.includes(line.id)) return found;
		found.unshift(line.id);
		next = line.id;
	}
}

/** Setting or clearing a recurring item's last day (Admin only). */
export interface EndItemWrite extends Common {
	readonly id: string;
	readonly before: RecurringFields;
	/** The last day, or null to clear it (the item has no end). */
	readonly endOn: IsoDate | null;
}

/** Sets or clears an item's end day, with its audit line. Returns false when the row isn't as it was read (or the line was already written). */
export async function persistItemEnd(db: Db, write: EndItemWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, endOn, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "recurring",
				recordId: id,
				before: { endDate: before.schedule.end ?? null },
				after: { endDate: endOn, requestId, request, answer },
			},
			sql`${rowIs(id, before)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.recurring)
			.set({ endDate: endOn })
			.where(and(eq(t.recurring.id, id), isNull(t.recurring.archivedAt), lineWritten(id, requestId, at)))
			.returning({ id: t.recurring.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const ended = results.at(1);
	return Array.isArray(ended) && ended.length > 0;
}

/** A recurring item to archive (Admin only). */
export interface RemoveItemWrite extends Common {
	readonly id: string;
	readonly before: RecurringFields;
}

/** Archives an item, with its audit line. Returns false when the row isn't as it was read (or the line was already written). */
export async function persistItemRemove(db: Db, write: RemoveItemWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "archive",
				table: "recurring",
				recordId: id,
				before: { archivedAt: null },
				after: { archivedAt: at, requestId, request, answer },
			},
			sql`${rowIs(id, before)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.recurring)
			.set({ archivedAt: at })
			.where(and(eq(t.recurring.id, id), isNull(t.recurring.archivedAt), lineWritten(id, requestId, at)))
			.returning({ id: t.recurring.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const archived = results.at(1);
	return Array.isArray(archived) && archived.length > 0;
}

/**
 * Ends a recurring item by itself (the system, not a person): one audit line and the end day, only while the item is still active and
 * is still exactly as it was read (`rowIs`). Returns whether it ended. The Escrow split uses it to retire the old mortgage set-aside items (MR-181).
 */
export async function persistAutoEnd(
	db: Db,
	id: string,
	endOn: IsoDate,
	before: RecurringFields,
	clock: Clock,
	why: string,
): Promise<boolean> {
	const at = clock.now.toISOString();
	const was = before.schedule.end;
	// Only while the item is exactly as it was read: a person's edit in between wins and nothing is written.
	const stillSo = rowIs(id, before);
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		db.insert(t.auditLog).select(
			sql`SELECT NULL, ${at}, 'system', NULL, 'update', 'recurring', ${id},
				${JSON.stringify({ endDate: was ?? null })}, ${JSON.stringify({ endDate: endOn, auto: true, why })}, NULL WHERE ${stillSo}`,
		),
		db
			.update(t.recurring)
			.set({ endDate: endOn })
			.where(
				and(
					eq(t.recurring.id, id),
					isNull(t.recurring.archivedAt),
					sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'recurring' AND record_id = ${id} AND at = ${at} AND actor_kind = 'system' AND json_extract(after, '$.auto') = 1)`,
				),
			)
			.returning({ id: t.recurring.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const ended = results.at(1);
	return Array.isArray(ended) && ended.length > 0;
}
