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

import { aliasApplyResultWords, type AliasRecord } from "@home-budget/core";
import type { AliasApplied } from "@home-budget/core/wire";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { z } from "zod";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";

/** The id a new alias gets from the request that made it (its own prefix, so it never meets a seeded id). */
export const aliasIdFor = (requestId: string): string => `alias-req-${requestId}`;

/** What the alias's audit line keeps about an apply, so a repeat of the answer can be worked out from the log. */
const applyNoteSchema = z.object({ apply: z.object({ expected: z.number(), rest: z.number() }) });

/**
 * The audit line's record of an "apply to earlier entries" answer; nothing for a plain save. {@link appliedFor}
 * reads it back.
 */
export const applyNote = (
	apply: AliasApplyWrite | undefined,
): { apply?: { expected: number; rest: number } } =>
	apply === undefined ? {} : { apply: { expected: apply.expected, rest: apply.rest } };

/** The row's fields as stored: no field is ever `undefined`, a missing choice is `null`. */
export interface AliasFields {
	readonly match: string;
	readonly merchant: string;
	readonly envelopeId: string | null;
	readonly owner: string | null;
	readonly cardPayment: boolean;
	readonly notes: string;
}

/** A stored alias in the shape the checks compare and the audit line keeps (absent values as null). */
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
export const lineWritten = (id: string, requestId: string, at: string) =>
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'aliases' AND record_id = ${id} AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;

/** No line has this request id yet. */
export const requestUnseen = (requestId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'aliases' AND json_extract(after, '$.requestId') = ${requestId})`;

/** SQL condition: the alias is still there and not archived, so a write to it may go ahead. */
export const activeRow = (id: string) =>
	sql`EXISTS (SELECT 1 FROM aliases WHERE id = ${id} AND archived_at IS NULL)`;

/** What every write on the Aliases page carries. */
export interface Common {
	readonly requestId: string;
	/** What was asked, as `replayAlias` compares it. */
	readonly request: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	/** What the person is told; kept with the audit line so a repeat says the same. */
	readonly answer: unknown;
}

/** One earlier entry the alias is applied to: what it was read as (the guard) and what it becomes. */
export interface EntryApply {
	readonly entryId: string;
	/** The entry's `updated_at` as read: the write goes through only while it is still this. */
	readonly updatedAt: string;
	readonly amountCents: number;
	readonly before: {
		readonly merchant: string | null;
		readonly owner: string;
		/** The one envelope part it had, if any. */
		readonly envelopeId: string | null;
	};
	readonly merchant?: string;
	readonly owner?: string;
	/** The envelope to put it in (`null` = none). Left out = leave the envelope alone. */
	readonly envelopeId?: string | null;
}

/** "Also apply to earlier entries" (MR-123): the entries to change in the same write, and what the answer will say about them. */
export interface AliasApplyWrite {
	/** How many the admin said yes to: what a repeat of the answer measures the entries applied against. */
	readonly expected: number;
	/** How many more are waiting after this (the cap held them back). */
	readonly rest: number;
	readonly entries: readonly EntryApply[];
}

/** For a write that may also apply the alias to earlier entries; left out when the admin said No. */
export interface Applies {
	readonly apply?: AliasApplyWrite;
}

/** A new alias that core accepted, as {@link persistNewAlias} saves it (Admin only). */
export interface NewAliasWrite extends Common, Applies {
	readonly fields: AliasFields;
}

/** Inside the alias's own batch: this request's alias line was written at this moment (so its entries may follow). */
const entryTouched = (entryId: string, at: string) =>
	sql`EXISTS (SELECT 1 FROM entries WHERE id = ${entryId} AND updated_at = ${at})`;

/**
 * The statements that apply the alias to its earlier entries, after the alias's own two. Each entry: its UPDATE (merchant, owner,
 * the change moment), guarded on the `updated_at` it was read at, on not being archived or locked, and on this request's alias
 * line having been written; then its envelope part and its audit line, only while that UPDATE landed. An entry that changed
 * meanwhile is skipped whole, leaving nothing behind; the whole batch is atomic.
 */
export function applyStatements(
	db: Db,
	aliasId: string,
	write: Common,
	apply: AliasApplyWrite,
): BatchItem<"sqlite">[] {
	const { requestId, viewer, clock } = write;
	const at = clock.now.toISOString();
	const out: BatchItem<"sqlite">[] = [];
	for (const e of apply.entries) {
		const landed = entryTouched(e.entryId, at);
		out.push(
			db
				.update(t.entries)
				.set({
					...(e.merchant === undefined ? {} : { merchant: e.merchant }),
					...(e.owner === undefined ? {} : { owner: e.owner }),
					updatedAt: at,
				})
				.where(
					and(
						eq(t.entries.id, e.entryId),
						isNull(t.entries.archivedAt),
						eq(t.entries.updatedAt, e.updatedAt),
						sql`NOT (${t.entries.status} = 'posted' AND ${t.entries.confirmed} = 1)`,
						lineWritten(aliasId, requestId, at),
					),
				),
		);
		if (e.envelopeId !== undefined) {
			if (e.envelopeId === null) {
				out.push(
					db
						.delete(t.entryParts)
						.where(and(eq(t.entryParts.entryId, e.entryId), eq(t.entryParts.position, 0), landed)),
				);
			} else if (e.before.envelopeId === null) {
				out.push(
					db
						.insert(t.entryParts)
						.select(sql`SELECT ${e.entryId}, 0, ${e.envelopeId}, ${-e.amountCents} WHERE ${landed}`),
				);
			} else {
				out.push(
					db
						.update(t.entryParts)
						.set({ envelopeId: e.envelopeId })
						.where(and(eq(t.entryParts.entryId, e.entryId), eq(t.entryParts.position, 0), landed)),
				);
			}
		}
		out.push(
			db.insert(t.auditLog).select(
				sql`SELECT NULL, ${at}, 'person', ${viewer.id}, 'update', 'entries', ${e.entryId},
					${JSON.stringify(e.before)},
					${JSON.stringify({
						what: "Alias applied.",
						viaAlias: aliasId,
						requestId,
						merchant: e.merchant ?? null,
						owner: e.owner ?? null,
						envelopeId: e.envelopeId,
					})}, NULL WHERE ${landed}`,
			),
		);
	}
	return out;
}

/**
 * What an apply did, from the audit log (so a repeat of the request says the same as the first answer): the entries whose
 * lines carry this request id were changed, the others the admin said yes to were skipped.
 */
export async function appliedFor(
	db: Db,
	aliasId: string,
	requestId: string,
): Promise<AliasApplied | undefined> {
	const line = await db
		.select({ after: t.auditLog.after })
		.from(t.auditLog)
		.where(
			and(
				eq(t.auditLog.tableName, "aliases"),
				eq(t.auditLog.recordId, aliasId),
				sql`json_extract(${t.auditLog.after}, '$.requestId') = ${requestId}`,
			),
		)
		.get();
	// The line was written by `applyNote`; one without an apply (a plain save) says nothing was asked.
	const noted = applyNoteSchema.safeParse(line?.after == null ? undefined : JSON.parse(line.after));
	if (!noted.success) return undefined;
	const { expected, rest } = noted.data.apply;
	const done = await db
		.select({ n: sql<number>`count(*)` })
		.from(t.auditLog)
		.where(
			and(
				eq(t.auditLog.tableName, "entries"),
				sql`json_extract(${t.auditLog.after}, '$.viaAlias') = ${aliasId}`,
				sql`json_extract(${t.auditLog.after}, '$.requestId') = ${requestId}`,
			),
		)
		.get();
	const applied = done?.n ?? 0;
	const skipped = Math.max(0, expected - applied);
	return { applied, skipped, rest, words: aliasApplyResultWords(applied, skipped, rest) };
}

/** Inserts a new alias and its audit line. Returns the new id. A second copy of the request throws (the id is taken). */
export async function persistNewAlias(db: Db, write: NewAliasWrite): Promise<string> {
	const { requestId, request, viewer, clock, fields, answer, apply } = write;
	const id = aliasIdFor(requestId);
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		db.insert(t.aliases).values({ id, ...fields, createdAt: at }),
		db.insert(t.auditLog).values({
			at,
			actorKind: "person",
			actorId: viewer.id,
			action: "create",
			tableName: "aliases",
			recordId: id,
			before: null,
			after: JSON.stringify({ ...fields, requestId, request, answer, ...applyNote(apply) }),
		}),
		...(apply === undefined ? [] : applyStatements(db, id, write, apply)),
	];
	await db.batch(statements);
	return id;
}

/** A changed alias that core accepted, as {@link persistAliasChange} saves it (Admin only). */
export interface ChangeAliasWrite extends Common, Applies {
	readonly id: string;
	readonly before: AliasFields;
	readonly fields: AliasFields;
}

/** Changes an active alias, with its audit line. Returns false when the row isn't active any more (or the line was already written). */
export async function persistAliasChange(db: Db, write: ChangeAliasWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, fields, answer, apply } = write;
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
				after: { ...fields, requestId, request, answer, ...applyNote(apply) },
			},
			sql`${activeRow(id)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.aliases)
			.set(fields)
			.where(and(eq(t.aliases.id, id), isNull(t.aliases.archivedAt), lineWritten(id, requestId, at)))
			.returning({ id: t.aliases.id }),
		...(apply === undefined ? [] : applyStatements(db, id, write, apply)),
	];
	const results: unknown[] = await db.batch(statements);
	const changed = results.at(1);
	return Array.isArray(changed) && changed.length > 0;
}

/** A removal of an alias, which archives it (Admin only). */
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
