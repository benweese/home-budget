/**
 * The writes behind the Sale events section (MR-440): a new event, and a change to an event's name, days or budget. Like
 * `tag-writes.ts`: core decides (`saleEventSaveCheck`), this file persists exactly that in one `db.batch`, with an audit line that also
 * keeps the request id, what was asked and the answer, so a repeat of the same request gets the first answer back and writes
 * nothing. Nothing is deleted, and an event's word never changes (a trigger holds it).
 *
 * A write goes through only while the row is still as the person read it (`rowIs`), no audit line has this request id, and no other
 * event has the same word (hyphens ignored, as the note reader does) on any of the same days (`noOverlap`); the UPDATE only when that
 * line exists. A new row's id is made from the request id, so two copies of one press can only insert once.
 */

import type { SaleEventFields } from "@home-budget/core";
import { and, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";

/** The id a new row gets from the request that made it (its own prefix, so it never meets a seeded id). */
export const saleEventIdFor = (requestId: string): string => `sale-req-${requestId}`;

const USED = "That request id was already used for something else. Make a new request.";

/** The answer a request id got the first time, or undefined when it has none yet (another person's repeat, or another request, is a 409). */
export async function replaySaleEvent<S extends z.ZodType>(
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
				eq(t.auditLog.tableName, "sale_events"),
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
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'sale_events' AND record_id = ${id} AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;

/** No line has this request id yet. */
const requestUnseen = (requestId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'sale_events' AND json_extract(after, '$.requestId') = ${requestId})`;

/** The row is as core checked, field by field (`IS` so a null matches a null). */
const rowIs = (id: string, f: SaleEventFields) =>
	sql`EXISTS (SELECT 1 FROM sale_events WHERE id = ${id} AND name IS ${f.name} AND tag IS ${f.tag} AND start_date IS ${f.start}
		AND end_date IS ${f.end} AND budget_cents IS ${f.budgetCents})`;

/** No other event has this word (hyphens ignored) on any of these days. */
const noOverlap = (id: string, f: SaleEventFields) =>
	sql`NOT EXISTS (SELECT 1 FROM sale_events AS other WHERE other.id <> ${id}
		AND replace(other.tag, '-', '') = ${f.tag.replaceAll("-", "")}
		AND other.start_date <= ${f.end} AND ${f.start} <= other.end_date)`;

interface Common {
	readonly requestId: string;
	/** What was asked, as `replaySaleEvent` compares it. */
	readonly request: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	/** What the person is told; kept with the audit line so a repeat says the same. */
	readonly answer: unknown;
}

/** The row's fields as the audit log keeps them. */
export const auditFieldsOf = (f: SaleEventFields) => ({
	name: f.name,
	tag: f.tag,
	start: f.start,
	end: f.end,
	budgetCents: f.budgetCents,
});

/** A new sale event that core accepted (Admin only, MR-440). */
export interface NewSaleEventWrite extends Common {
	readonly fields: SaleEventFields;
}

/**
 * Inserts a new row and its audit line, in one batch, only while no line has this request id and no other event has the word on the
 * same days. Returns the new id, or undefined when nothing was written.
 */
export async function persistNewSaleEvent(db: Db, write: NewSaleEventWrite): Promise<string | undefined> {
	const { requestId, request, viewer, clock, fields, answer } = write;
	const id = saleEventIdFor(requestId);
	const at = clock.now.toISOString();
	const results: unknown[] = await db.batch([
		db
			.insert(t.saleEvents)
			.select(
				sql`SELECT ${id}, ${fields.name}, ${fields.tag}, ${fields.start}, ${fields.end}, ${fields.budgetCents}, ${at}
					WHERE ${requestUnseen(requestId)} AND ${noOverlap(id, fields)}`,
			)
			.returning({ id: t.saleEvents.id }),
		// The audit line of a create has no `before` (a real NULL, not the text "null"), so it is written here rather than by `auditWhen`.
		db.insert(t.auditLog).select(
			sql`SELECT NULL, ${at}, 'person', ${viewer.id}, 'create', 'sale_events', ${id}, NULL,
				${JSON.stringify({ ...auditFieldsOf(fields), requestId, request, answer })}, NULL
				WHERE EXISTS (SELECT 1 FROM sale_events WHERE id = ${id} AND created_at = ${at}) AND ${requestUnseen(requestId)}`,
		),
	]);
	const inserted = results.at(0);
	return Array.isArray(inserted) && inserted.length > 0 ? id : undefined;
}

/** A change to a sale event's name, days or budget (Admin only). */
export interface EditSaleEventWrite extends Common {
	readonly id: string;
	readonly before: SaleEventFields;
	readonly fields: SaleEventFields;
}

/** Changes a row's name, days and budget in place, with its audit line. Returns false when the row isn't as it was read (or the line was already written). */
export async function persistSaleEventEdit(db: Db, write: EditSaleEventWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, fields, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "sale_events",
				recordId: id,
				before: auditFieldsOf(before),
				after: { ...auditFieldsOf(fields), requestId, request, answer },
			},
			sql`${rowIs(id, before)} AND ${requestUnseen(requestId)} AND ${noOverlap(id, fields)}`,
		),
		db
			.update(t.saleEvents)
			.set({
				name: fields.name,
				startDate: fields.start,
				endDate: fields.end,
				budgetCents: fields.budgetCents,
			})
			.where(and(eq(t.saleEvents.id, id), lineWritten(id, requestId, at)))
			.returning({ id: t.saleEvents.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const changed = results.at(1);
	return Array.isArray(changed) && changed.length > 0;
}

/** Whether the row is still exactly as the page read it, so a refused edit is a word clash and not an old read. */
export async function saleEventStillAsRead(db: Db, id: string, before: SaleEventFields): Promise<boolean> {
	const rows = await db
		.select({ id: t.saleEvents.id })
		.from(t.saleEvents)
		.where(
			and(
				eq(t.saleEvents.id, id),
				eq(t.saleEvents.name, before.name),
				eq(t.saleEvents.tag, before.tag),
				eq(t.saleEvents.startDate, before.start),
				eq(t.saleEvents.endDate, before.end),
				eq(t.saleEvents.budgetCents, before.budgetCents),
			),
		)
		.limit(1);
	return rows.length > 0;
}
