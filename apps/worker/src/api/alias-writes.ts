/**
 * The writes behind the Aliases page (MR-118): a new row, a changed row, a removed (archived) row. Like `writes.ts` and
 * `item-writes.ts`: core decides (`aliasFormCheck`), this file persists exactly that in one `db.batch`, with one audit line
 * that also keeps the request id, what was asked and the answer, so a repeat of the same request gets the first answer
 * back and writes nothing. Nothing is deleted: a removal sets `archived_at`.
 *
 * A new row's id is made from the request id, so two copies of one press can only insert once (the guard trigger refuses
 * the second insert and the route answers from the first). A change or a removal writes its audit line only when no line
 * has this request id yet, and the row's UPDATE goes through only when this request's line was written.
 */

import type { AliasRecord } from "@home-budget/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";

/** The id a new alias gets from the request that made it (its own prefix, so it never meets a seeded id). */
export const aliasIdFor = (requestId: string): string => `alias-req-${requestId}`;

/** The row's fields as stored: no field is ever `undefined`, a missing choice is `null`. */
export interface AliasFields {
	readonly match: string;
	readonly merchant: string;
	readonly envelopeId: string | null;
	readonly owner: string | null;
	readonly cardPayment: boolean;
	readonly notes: string;
}

export const fieldsOf = (row: Omit<AliasRecord, "id">): AliasFields => ({
	match: row.match,
	merchant: row.merchant,
	envelopeId: row.envelopeId ?? null,
	owner: row.owner ?? null,
	cardPayment: row.cardPayment === true,
	notes: row.notes,
});

const USED = "That request id was already used for something else. Make a new request.";

/**
 * The answer a request id got the first time, or undefined when it has none yet. A request id belongs to the person who
 * made it (someone else's repeat is a 409), and it belongs to one request: the same id with other changes, another
 * row or the other button is a 409 too. `request` says what was asked (compared as text).
 */
export async function replayAlias<S extends z.ZodType>(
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
				eq(t.auditLog.tableName, "aliases"),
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
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'aliases' AND record_id = ${id} AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;

/** No line has this request id yet. */
const requestUnseen = (requestId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'aliases' AND json_extract(after, '$.requestId') = ${requestId})`;

const activeRow = (id: string) =>
	sql`EXISTS (SELECT 1 FROM aliases WHERE id = ${id} AND archived_at IS NULL)`;

interface Common {
	readonly requestId: string;
	/** What was asked, as `replayAlias` compares it. */
	readonly request: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	/** What the person is told; kept with the audit line so a repeat says the same. */
	readonly answer: unknown;
}

export interface NewAliasWrite extends Common {
	readonly fields: AliasFields;
}

/** Inserts a new alias and its audit line. Returns the new id. A second copy of the request throws (the id is taken). */
export async function persistNewAlias(db: Db, write: NewAliasWrite): Promise<string> {
	const { requestId, request, viewer, clock, fields, answer } = write;
	const id = aliasIdFor(requestId);
	const at = clock.now.toISOString();
	await db.batch([
		db.insert(t.aliases).values({ id, ...fields, createdAt: at }),
		db.insert(t.auditLog).values({
			at,
			actorKind: "person",
			actorId: viewer.id,
			action: "create",
			tableName: "aliases",
			recordId: id,
			before: null,
			after: JSON.stringify({ ...fields, requestId, request, answer }),
		}),
	]);
	return id;
}

export interface ChangeAliasWrite extends Common {
	readonly id: string;
	readonly before: AliasFields;
	readonly fields: AliasFields;
}

/** Changes an active alias, with its audit line. Returns false when the row isn't active any more (or the line was already written). */
export async function persistAliasChange(db: Db, write: ChangeAliasWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, fields, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "aliases",
				recordId: id,
				before,
				after: { ...fields, requestId, request, answer },
			},
			sql`${activeRow(id)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.aliases)
			.set(fields)
			.where(and(eq(t.aliases.id, id), isNull(t.aliases.archivedAt), lineWritten(id, requestId, at)))
			.returning({ id: t.aliases.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const changed = results.at(1);
	return Array.isArray(changed) && changed.length > 0;
}

export interface RemoveAliasWrite extends Common {
	readonly id: string;
}

/** Archives an active alias, with its audit line. Returns false when the row isn't active any more (or the line was already written). */
export async function persistAliasRemove(db: Db, write: RemoveAliasWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "archive",
				table: "aliases",
				recordId: id,
				before: { archivedAt: null },
				after: { archivedAt: at, requestId, request, answer },
			},
			sql`${activeRow(id)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.aliases)
			.set({ archivedAt: at })
			.where(and(eq(t.aliases.id, id), isNull(t.aliases.archivedAt), lineWritten(id, requestId, at)))
			.returning({ id: t.aliases.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const archived = results.at(1);
	return Array.isArray(archived) && archived.length > 0;
}
