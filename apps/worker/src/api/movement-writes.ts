/**
 * The writes behind the Money movements page (MR-122): a new row, a changed row, a removed (archived) row. The same pattern as
 * `alias-writes.ts`: core decides (`movementFormCheck`), this file persists exactly that in one `db.batch`, with one audit line
 * that also keeps the request id, what was asked and the answer, so a repeat of the same request gets the first answer back
 * and writes nothing. Nothing is deleted: a removal sets `archived_at`.
 *
 * A new row's id is made from the request id, so two copies of one press can only insert once (the guard trigger refuses the
 * second insert and the route answers from the first). A change or a removal writes its audit line only when no line has this
 * request id yet, and the row's UPDATE goes through only when this request's line was written.
 */

import type { MovementKind, MovementRecord } from "@home-budget/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";

/** The id a new row gets from the request that made it (its own prefix, so it never meets a seeded id). */
export const movementIdFor = (requestId: string): string => `movement-req-${requestId}`;

/** The row's fields as stored: no field is ever `undefined`, a missing choice is `null`. */
export interface MovementFields {
	readonly match: string;
	readonly moneyIn: MovementKind | null;
	readonly moneyOut: MovementKind | null;
	readonly personId: string | null;
}

/** A stored money movement in the shape the checks compare and the audit line keeps (absent values as null). */
export const movementFieldsOf = (row: Omit<MovementRecord, "id">): MovementFields => ({
	match: row.match,
	moneyIn: row.moneyIn ?? null,
	moneyOut: row.moneyOut ?? null,
	personId: row.personId ?? null,
});

const USED = "That request id was already used for something else. Make a new request.";
const TABLE = "money_movements";

/**
 * The answer a request id got the first time, or undefined when it has none yet. A request id belongs to the person who made
 * it (someone else's repeat is a 409), and it belongs to one request: the same id with other changes, another row or the
 * other button is a 409 too. `request` says what was asked (compared as text).
 */
export async function replayMovement<S extends z.ZodType>(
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
				eq(t.auditLog.tableName, TABLE),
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
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = ${TABLE} AND record_id = ${id} AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;

/** No line has this request id yet. */
const requestUnseen = (requestId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = ${TABLE} AND json_extract(after, '$.requestId') = ${requestId})`;

const activeRow = (id: string) =>
	sql`EXISTS (SELECT 1 FROM money_movements WHERE id = ${id} AND archived_at IS NULL)`;

interface Common {
	readonly requestId: string;
	/** What was asked, as `replayMovement` compares it. */
	readonly request: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	/** What the person is told; kept with the audit line so a repeat says the same. */
	readonly answer: unknown;
}

/** A new money-movement rule that core accepted (Admin only, MR-122). */
export interface NewMovementWrite extends Common {
	readonly fields: MovementFields;
}

/** Inserts a new row and its audit line. Returns the new id. A second copy of the request throws (the id is taken). */
export async function persistNewMovement(db: Db, write: NewMovementWrite): Promise<string> {
	const { requestId, request, viewer, clock, fields, answer } = write;
	const id = movementIdFor(requestId);
	const at = clock.now.toISOString();
	await db.batch([
		db.insert(t.moneyMovements).values({ id, ...fields, createdAt: at }),
		db.insert(t.auditLog).values({
			at,
			actorKind: "person",
			actorId: viewer.id,
			action: "create",
			tableName: TABLE,
			recordId: id,
			before: null,
			after: JSON.stringify({ ...fields, requestId, request, answer }),
		}),
	]);
	return id;
}

/** A changed money-movement rule (Admin only). */
export interface ChangeMovementWrite extends Common {
	readonly id: string;
	readonly before: MovementFields;
	readonly fields: MovementFields;
}

/** Changes an active row, with its audit line. Returns false when the row isn't active any more (or the line was already written). */
export async function persistMovementChange(db: Db, write: ChangeMovementWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, fields, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: TABLE,
				recordId: id,
				before,
				after: { ...fields, requestId, request, answer },
			},
			sql`${activeRow(id)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.moneyMovements)
			.set(fields)
			.where(
				and(eq(t.moneyMovements.id, id), isNull(t.moneyMovements.archivedAt), lineWritten(id, requestId, at)),
			)
			.returning({ id: t.moneyMovements.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const changed = results.at(1);
	return Array.isArray(changed) && changed.length > 0;
}

/** A money-movement rule to archive (Admin only). */
export interface RemoveMovementWrite extends Common {
	readonly id: string;
}

/** Archives an active row, with its audit line. Returns false when the row isn't active any more (or the line was already written). */
export async function persistMovementRemove(db: Db, write: RemoveMovementWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "archive",
				table: TABLE,
				recordId: id,
				before: { archivedAt: null },
				after: { archivedAt: at, requestId, request, answer },
			},
			sql`${activeRow(id)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.moneyMovements)
			.set({ archivedAt: at })
			.where(
				and(eq(t.moneyMovements.id, id), isNull(t.moneyMovements.archivedAt), lineWritten(id, requestId, at)),
			)
			.returning({ id: t.moneyMovements.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const archived = results.at(1);
	return Array.isArray(archived) && archived.length > 0;
}
