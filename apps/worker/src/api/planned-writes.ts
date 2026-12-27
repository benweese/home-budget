/**
 * The writes behind the Planned costs page (MR-430 to MR-435): a new row, a change to one, and a remove. Like `tag-writes.ts`: core
 * decides (`plannedSaveCheck`, `plannedRemoveCheck`), this file persists exactly that in one `db.batch`, with an audit line that also
 * keeps the request id, what was asked and the answer, so a repeat of the same request gets the first answer back and writes nothing.
 * Nothing is deleted: a remove sets `archived_at`.
 *
 * A write goes through only while the row is still as core checked it (`rowIs`) and no audit line has this request id; the UPDATE only
 * when that line exists. A new row's id is made from the request id, so two copies of one press can only insert once.
 */

import { PLANNED_MAX_ACTIVE, type PlannedFields } from "@home-budget/core";
import { and, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";

/** The id a new row gets from the request that made it (its own prefix, so it never meets a seeded id). */
export const plannedIdFor = (requestId: string): string => `planned-${requestId}`;

const USED = "That request id was already used for something else. Make a new request.";

/**
 * The answer a request id got the first time, or undefined when it has none yet. A request id belongs to the person who made it
 * (someone else's repeat is a 409), and to one request: the same id with other changes or another button is a 409 too.
 */
export async function replayPlanned<S extends z.ZodType>(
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
				eq(t.auditLog.tableName, "planned_costs"),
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
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'planned_costs' AND record_id = ${id} AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;

/** No line has this request id yet. */
const requestUnseen = (requestId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'planned_costs' AND json_extract(after, '$.requestId') = ${requestId})`;

/** The row is as core checked, and not removed (`IS` so a null matches a null). */
const rowIs = (id: string, f: PlannedFields) =>
	sql`EXISTS (SELECT 1 FROM planned_costs WHERE id = ${id} AND archived_at IS NULL AND name IS ${f.name} AND amount_cents IS ${f.amountCents}
		AND kind IS ${f.kind} AND planned_on IS ${f.date} AND event IS ${f.event})`;

interface Common {
	readonly requestId: string;
	/** What was asked, as `replayPlanned` compares it. */
	readonly request: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	/** What the person is told; kept with the audit line so a repeat says the same. */
	readonly answer: unknown;
}

/**
 * The audit line keeps ids, the kind and the request, never the words of a name or an event: the same fixed-words rule as the other
 * page editors. (The request string it keeps for a repeat holds them, as the tag editor's does; the log is the admin's own.)
 */
const changed = (before: PlannedFields, after: PlannedFields) => ({
	kind: before.kind === after.kind ? after.kind : `${before.kind} to ${after.kind}`,
	amountChanged: before.amountCents !== after.amountCents,
	dayChanged: before.date !== after.date,
});

/** A new planned cost that core accepted; anyone signed in may add one (MR-430). */
export interface NewPlannedWrite extends Common {
	readonly fields: PlannedFields;
}

/**
 * Inserts a new row and its audit line, in one batch, only while no line has this request id and the list is below its limit (core checked the
 * limit too, but two presses at once can both pass that check). Returns the new id, or undefined when nothing was written.
 */
export async function persistNewPlanned(db: Db, write: NewPlannedWrite): Promise<string | undefined> {
	const { requestId, request, viewer, clock, fields, answer } = write;
	const id = plannedIdFor(requestId);
	const at = clock.now.toISOString();
	const results: unknown[] = await db.batch([
		db
			.insert(t.plannedCosts)
			.select(
				sql`SELECT ${id}, ${fields.name}, ${fields.amountCents}, ${fields.kind}, ${fields.date}, ${fields.event}, ${viewer.id}, ${at}, NULL
					WHERE ${requestUnseen(requestId)}
					AND (SELECT count(*) FROM planned_costs WHERE archived_at IS NULL) < ${PLANNED_MAX_ACTIVE}`,
			)
			.returning({ id: t.plannedCosts.id }),
		// The audit line of a create has no `before` (a real NULL, not the text "null"), so it is written here rather than by `auditWhen`.
		db.insert(t.auditLog).select(
			sql`SELECT NULL, ${at}, 'person', ${viewer.id}, 'create', 'planned_costs', ${id}, NULL,
				${JSON.stringify({ kind: fields.kind, requestId, request, answer })}, NULL
				WHERE EXISTS (SELECT 1 FROM planned_costs WHERE id = ${id} AND created_at = ${at}) AND ${requestUnseen(requestId)}`,
		),
	]);
	const inserted = results.at(0);
	return Array.isArray(inserted) && inserted.length > 0 ? id : undefined;
}

/** A change to a planned cost (its adder or the Admin). */
export interface EditPlannedWrite extends Common {
	readonly id: string;
	readonly before: PlannedFields;
	readonly fields: PlannedFields;
}

/** Changes a row in place, with its audit line. Returns false when the row isn't as it was read (or the line was already written). */
export async function persistPlannedEdit(db: Db, write: EditPlannedWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, fields, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "planned_costs",
				recordId: id,
				before: { kind: before.kind },
				after: { ...changed(before, fields), requestId, request, answer },
			},
			sql`${rowIs(id, before)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.plannedCosts)
			.set({
				name: fields.name,
				amountCents: fields.amountCents,
				kind: fields.kind,
				plannedOn: fields.date,
				event: fields.event,
			})
			.where(and(eq(t.plannedCosts.id, id), lineWritten(id, requestId, at)))
			.returning({ id: t.plannedCosts.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const done = results.at(1);
	return Array.isArray(done) && done.length > 0;
}

/** A planned cost to archive (its adder or the Admin). */
export interface RemovePlannedWrite extends Common {
	readonly id: string;
	readonly before: PlannedFields;
}

/** Removes (archives) a row, with its audit line. Returns false when the row isn't as it was read (or the line was already written). */
export async function persistPlannedRemove(db: Db, write: RemovePlannedWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "archive",
				table: "planned_costs",
				recordId: id,
				before: { archivedAt: null, kind: before.kind },
				after: { archivedAt: at, requestId, request, answer },
			},
			sql`${rowIs(id, before)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.plannedCosts)
			.set({ archivedAt: at })
			.where(and(eq(t.plannedCosts.id, id), lineWritten(id, requestId, at)))
			.returning({ id: t.plannedCosts.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const done = results.at(1);
	return Array.isArray(done) && done.length > 0;
}
