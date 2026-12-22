/**
 * The writes behind the Christmas page (MR-488 to MR-492): a gift saved or removed, a budget set, a season closed. Like
 * `planned-writes.ts`: core decides (`christmasSaveCheck` and the others), this file persists exactly that in one `db.batch`, with an
 * audit line that also keeps the request id, what was asked and the answer, so a repeat of the same request gets the first answer back
 * and writes nothing. Nothing is deleted: a remove sets `archived_at`, a close archives the gifts not bought.
 *
 * A write goes through only while the gift is still as core checked it (`giftIs`), the season is open and no audit line has this request
 * id; the change itself only when that line exists. A new gift's id is made from the request id, so two copies of one press insert once.
 */

import { CHRISTMAS_MAX_GIFTS, type ChristmasBuyer, type ChristmasFields } from "@home-budget/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";

/** The id a new gift gets from the request that made it (its own prefix, so it never meets a seeded id). */
export const giftIdFor = (requestId: string): string => `xmas-${requestId}`;

const USED = "That request id was already used for something else. Make a new request.";
const TABLES = sql`table_name IN ('christmas_gifts', 'christmas_budgets', 'christmas_seasons')`;

/**
 * The answer a request id got the first time, or undefined when it has none yet. A request id belongs to the person who made it
 * (someone else's repeat is a 409), and to one request: the same id with other changes or another button is a 409 too.
 */
export async function replayChristmas<S extends z.ZodType>(
	db: Db,
	requestId: string,
	viewer: Viewer,
	request: string,
	answer: S,
): Promise<z.output<S> | undefined> {
	const line = await db
		.select({ after: t.auditLog.after, actorId: t.auditLog.actorId })
		.from(t.auditLog)
		.where(and(TABLES, sql`json_extract(${t.auditLog.after}, '$.requestId') = ${requestId}`))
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

/** This request's audit line, written at this moment. */
const lineWritten = (table: string, id: string, requestId: string, at: string) =>
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = ${table} AND record_id = ${id} AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;

/** No line has this request id yet. */
const requestUnseen = (requestId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE ${TABLES} AND json_extract(after, '$.requestId') = ${requestId})`;

/** The season is open (a closed one has a row). */
const seasonOpen = (year: number) => sql`NOT EXISTS (SELECT 1 FROM christmas_seasons WHERE year = ${year})`;

/** The gift is as core checked, and not removed (`IS` so a null matches a null). */
const giftIs = (id: string, f: ChristmasFields) =>
	sql`EXISTS (SELECT 1 FROM christmas_gifts WHERE id = ${id} AND archived_at IS NULL AND year IS ${f.year} AND recipient IS ${f.recipient}
		AND item IS ${f.item} AND planned_cents IS ${f.plannedCents} AND actual_cents IS ${f.actualCents} AND buyer IS ${f.buyer}
		AND purchased_on IS ${f.purchasedOn} AND note IS ${f.note} AND fund_id IS ${f.fundId})`;

interface Common {
	readonly requestId: string;
	/** A hash of what was asked, as `replayChristmas` compares it: never the words themselves. */
	readonly request: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	/** What the person is told; kept with the audit line so a repeat says the same. */
	readonly answer: unknown;
}

/** The audit line keeps ids, the buyer and what kind of change it was, never the words of a recipient or an item. */
const changed = (before: ChristmasFields, after: ChristmasFields) => ({
	buyer: after.buyer,
	priceChanged: before.plannedCents !== after.plannedCents || before.actualCents !== after.actualCents,
	purchasedChanged: before.purchasedOn !== after.purchasedOn,
});

export interface NewGiftWrite extends Common {
	readonly fields: ChristmasFields;
}

/**
 * Inserts a new gift and its audit line, in one batch, only while no line has this request id, the season is open and the list is below
 * its limit (core checked all three, but two presses at once can both pass). Returns the new id, or undefined when nothing was written.
 */
export async function persistNewGift(db: Db, write: NewGiftWrite): Promise<string | undefined> {
	const { requestId, request, viewer, clock, fields, answer } = write;
	const id = giftIdFor(requestId);
	const at = clock.now.toISOString();
	const results: unknown[] = await db.batch([
		db
			.insert(t.christmasGifts)
			.select(
				sql`SELECT ${id}, ${fields.year}, ${fields.recipient}, ${fields.item}, ${fields.plannedCents}, ${fields.actualCents}, ${fields.buyer},
					${fields.purchasedOn}, ${fields.note}, ${fields.fundId}, ${viewer.id}, ${at}, NULL
					WHERE ${requestUnseen(requestId)} AND ${seasonOpen(fields.year)}
					AND (SELECT count(*) FROM christmas_gifts WHERE year = ${fields.year} AND archived_at IS NULL) < ${CHRISTMAS_MAX_GIFTS}`,
			)
			.returning({ id: t.christmasGifts.id }),
		// The audit line of a create has no `before` (a real NULL, not the text "null").
		db.insert(t.auditLog).select(
			sql`SELECT NULL, ${at}, 'person', ${viewer.id}, 'create', 'christmas_gifts', ${id}, NULL,
				${JSON.stringify({ buyer: fields.buyer, requestId, request, answer })}, NULL
				WHERE EXISTS (SELECT 1 FROM christmas_gifts WHERE id = ${id} AND created_at = ${at}) AND ${requestUnseen(requestId)}`,
		),
	]);
	const inserted = results.at(0);
	return Array.isArray(inserted) && inserted.length > 0 ? id : undefined;
}

export interface EditGiftWrite extends Common {
	readonly id: string;
	readonly before: ChristmasFields;
	readonly fields: ChristmasFields;
}

/** Changes a gift in place, with its audit line. Returns false when the gift isn't as it was read, or the season closed. */
export async function persistGiftEdit(db: Db, write: EditGiftWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, fields, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "christmas_gifts",
				recordId: id,
				before: { buyer: before.buyer },
				after: { ...changed(before, fields), requestId, request, answer },
			},
			sql`${giftIs(id, before)} AND ${requestUnseen(requestId)} AND ${seasonOpen(before.year)}`,
		),
		db
			.update(t.christmasGifts)
			.set({
				recipient: fields.recipient,
				item: fields.item,
				plannedCents: fields.plannedCents,
				actualCents: fields.actualCents,
				buyer: fields.buyer,
				purchasedOn: fields.purchasedOn,
				note: fields.note,
				fundId: fields.fundId,
			})
			.where(and(eq(t.christmasGifts.id, id), lineWritten("christmas_gifts", id, requestId, at)))
			.returning({ id: t.christmasGifts.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const done = results.at(1);
	return Array.isArray(done) && done.length > 0;
}

export interface RemoveGiftWrite extends Common {
	readonly id: string;
	readonly before: ChristmasFields;
}

/** Removes (archives) a gift, with its audit line. Returns false when the gift isn't as it was read, or the season closed. */
export async function persistGiftRemove(db: Db, write: RemoveGiftWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, answer } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "archive",
				table: "christmas_gifts",
				recordId: id,
				before: { archivedAt: null, buyer: before.buyer },
				after: { archivedAt: at, requestId, request, answer },
			},
			sql`${giftIs(id, before)} AND ${requestUnseen(requestId)} AND ${seasonOpen(before.year)}`,
		),
		db
			.update(t.christmasGifts)
			.set({ archivedAt: at })
			.where(and(eq(t.christmasGifts.id, id), lineWritten("christmas_gifts", id, requestId, at)))
			.returning({ id: t.christmasGifts.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const done = results.at(1);
	return Array.isArray(done) && done.length > 0;
}

export interface BudgetWrite extends Common {
	readonly year: number;
	readonly buyer: ChristmasBuyer;
	readonly cents: number;
}

/** Sets a season's budget for a buyer (a new row, or the amount changed in place), with its audit line. False when the season closed. */
export async function persistBudget(db: Db, write: BudgetWrite): Promise<boolean> {
	const { year, buyer, cents, requestId, request, viewer, clock, answer } = write;
	const at = clock.now.toISOString();
	const recordId = `${String(year)}-${buyer}`;
	const written = lineWritten("christmas_budgets", recordId, requestId, at);
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "christmas_budgets",
				recordId,
				before: { buyer },
				after: { buyer, requestId, request, answer },
			},
			sql`${requestUnseen(requestId)} AND ${seasonOpen(year)}`,
		),
		db
			.update(t.christmasBudgets)
			.set({ cents, setBy: viewer.id, updatedAt: at })
			.where(and(eq(t.christmasBudgets.year, year), eq(t.christmasBudgets.buyer, buyer), written))
			.returning({ year: t.christmasBudgets.year }),
		db
			.insert(t.christmasBudgets)
			.select(
				sql`SELECT ${year}, ${buyer}, ${cents}, ${viewer.id}, ${at}
					WHERE ${written} AND NOT EXISTS (SELECT 1 FROM christmas_budgets WHERE year = ${year} AND buyer = ${buyer})`,
			)
			.returning({ year: t.christmasBudgets.year }),
	];
	const results: unknown[] = await db.batch(statements);
	return [results.at(1), results.at(2)].some((r) => Array.isArray(r) && r.length > 0);
}

export interface CloseWrite extends Common {
	readonly year: number;
	readonly keptCount: number;
	readonly archivedCount: number;
}

/**
 * Closes a season: the gifts not bought are archived, the season's row is written (it stays closed), and one audit line keeps the
 * counts. The archive comes first, because a closed season takes no change. Returns false when the season was already closed.
 */
export async function persistClose(db: Db, write: CloseWrite): Promise<boolean> {
	const { year, keptCount, archivedCount, requestId, request, viewer, clock, answer } = write;
	const at = clock.now.toISOString();
	const written = lineWritten("christmas_seasons", String(year), requestId, at);
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "close",
				table: "christmas_seasons",
				recordId: String(year),
				before: { closed: false },
				after: { keptCount, archivedCount, requestId, request, answer },
			},
			sql`${requestUnseen(requestId)} AND ${seasonOpen(year)}`,
		),
		db
			.update(t.christmasGifts)
			.set({ archivedAt: at })
			.where(
				and(
					eq(t.christmasGifts.year, year),
					isNull(t.christmasGifts.archivedAt),
					isNull(t.christmasGifts.purchasedOn),
					written,
				),
			),
		db
			.insert(t.christmasSeasons)
			.select(sql`SELECT ${year}, ${clock.today}, ${viewer.id}, ${at} WHERE ${written}`)
			.returning({ year: t.christmasSeasons.year }),
	];
	const results: unknown[] = await db.batch(statements);
	const done = results.at(2);
	return Array.isArray(done) && done.length > 0;
}
