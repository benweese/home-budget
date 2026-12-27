/**
 * The writes behind the Christmas page (MR-491 to MR-495): a gift saved or removed, a budget set, a season closed. Like
 * `planned-writes.ts`: core decides (`christmasSaveCheck` and the others), this file persists exactly that in one `db.batch`, with an
 * audit line that also keeps the request id, what was asked and the answer, so a repeat of the same request gets the first answer back
 * and writes nothing. Nothing is deleted: a remove sets `archived_at`, a close archives the gifts not bought.
 *
 * A write goes through only while the gift is still as core checked it (`giftIs`), the season is open and no audit line has this request
 * id; the change itself only when that line exists. A new gift's id is made from the request id, so two copies of one press insert once.
 */

import {
	CHRISTMAS_BUYERS_MAX,
	christmasEntryLimit,
	CHRISTMAS_MAX_GIFTS,
	isByYear,
	type ChristmasBuyer,
	type ChristmasEntry,
	type ChristmasFields,
	type ChristmasList,
} from "@home-budget/core";
import { and, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import type { z } from "zod";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";

/** The id a new gift gets from the request that made it (its own prefix, so it never meets a seeded id). */
export const giftIdFor = (requestId: string): string => `xmas-${requestId}`;

const USED = "That request id was already used for something else. Make a new request.";
const TABLES = sql`table_name IN ('christmas_buyers', 'christmas_gifts', 'christmas_budgets', 'christmas_seasons', 'christmas_people', 'christmas_cards', 'christmas_plans')`;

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
		AND item IS ${f.item} AND links IS ${JSON.stringify(f.links)} AND planned_cents IS ${f.plannedCents} AND actual_cents IS ${f.actualCents}
		AND buyer IS ${f.buyer} AND store IS ${f.store} AND purchased_on IS ${f.purchasedOn} AND wrapped IS ${Number(f.wrapped)}
		AND sent IS ${Number(f.sent)} AND note IS ${f.note} AND fund_id IS ${f.fundId})`;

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
	wrappedChanged: before.wrapped !== after.wrapped,
	sentChanged: before.sent !== after.sent,
});

/** A new Christmas gift that core accepted; anyone signed in, while the season is open. */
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
				sql`SELECT ${id}, ${fields.year}, ${fields.recipient}, ${fields.item}, ${JSON.stringify(fields.links)}, ${fields.plannedCents},
					${fields.actualCents}, ${fields.buyer}, ${fields.store}, ${fields.purchasedOn}, ${Number(fields.wrapped)}, ${Number(fields.sent)},
					${fields.note}, ${fields.fundId}, ${viewer.id}, ${at}, NULL, NULL, NULL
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

/** A change to a gift, guarded on it still matching `before`. */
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
				links: JSON.stringify(fields.links),
				plannedCents: fields.plannedCents,
				actualCents: fields.actualCents,
				buyer: fields.buyer,
				store: fields.store,
				purchasedOn: fields.purchasedOn,
				wrapped: fields.wrapped,
				sent: fields.sent,
				note: fields.note,
				fundId: fields.fundId,
				// Un-ticking bought forgets the receipt it was marked from.
				...(fields.purchasedOn === null ? { receiptId: null, receiptLine: null } : {}),
			})
			.where(and(eq(t.christmasGifts.id, id), lineWritten("christmas_gifts", id, requestId, at)))
			.returning({ id: t.christmasGifts.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const done = results.at(1);
	return Array.isArray(done) && done.length > 0;
}

/** A gift to archive. */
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

/** One buyer's budget for a year's season. */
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

/**
 * Closing a season (Admin only): the gifts not bought are archived. The counts go in the answer and the audit
 * line.
 */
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

// ---------------------------------------------------------------------------------------------------------------
// The other lists (MR-498, MR-520, MR-521): one row each, added, changed or archived the same way. The table and column names below are fixed words.

type Column = string | number | null;

type AnyListTable = typeof t.christmasPeople | typeof t.christmasCards | typeof t.christmasPlans;

interface ListTable {
	readonly name: "christmas_people" | "christmas_cards" | "christmas_plans";
	readonly table: AnyListTable;
	/** The most live rows: per season when the list is by season. */
	readonly max: number;
	/** The table's columns in its own order: the schema's property name and the column's name. */
	readonly columns: readonly ListColumn[];
}

interface ListColumn {
	readonly property: string;
	readonly name: string;
}

const listTable = (name: ListTable["name"], table: AnyListTable, list: ChristmasList): ListTable => {
	const columns: SQLiteTable = table;
	return {
		name,
		table,
		max: christmasEntryLimit(list),
		columns: Object.entries(getTableColumns(columns)).map(([property, column]) => ({
			property,
			name: column.name,
		})),
	};
};

/**
 * The table behind each of the Christmas page's lists (people, cards, plans), so one set of writes serves all
 * three.
 */
export const LIST_TABLES: Readonly<Record<ChristmasList, ListTable>> = {
	person: listTable("christmas_people", t.christmasPeople, "person"),
	card: listTable("christmas_cards", t.christmasCards, "card"),
	plan: listTable("christmas_plans", t.christmasPlans, "plan"),
};

/** An entry as its table's columns hold it. A card keeps the year it was sent for, not a yes or no. */
function columnsOf(entry: ChristmasEntry, sentYear: number | null): Readonly<Record<string, Column>> {
	switch (entry.list) {
		case "person":
			return { name: entry.name };
		case "card":
			return {
				name: entry.name,
				delivery: entry.delivery,
				address: entry.address,
				from_buyer: entry.fromBuyer,
				note: entry.note,
				sent_year: sentYear,
			};
		case "plan":
			return { day: entry.day, time: entry.time, what: entry.what, done: Number(entry.done) };
	}
}

/** The id a new entry gets from the request that made it. */
export const entryIdFor = (requestId: string): string => `xmas-entry-${requestId}`;

/** A new line on one of the Christmas lists (people, cards or plans). */
export interface NewEntryWrite extends Common {
	readonly year: number;
	readonly entry: ChristmasEntry;
	readonly sentYear: number | null;
}

/** Inserts an entry and its audit line, only while no line has this request id, the season is open and the list is below its limit. */
export async function persistNewEntry(db: Db, write: NewEntryWrite): Promise<string | undefined> {
	const { requestId, request, viewer, clock, year, entry, sentYear, answer } = write;
	const { name, table, max, columns: order } = LIST_TABLES[entry.list];
	const yearBound = isByYear(entry.list);
	const id = entryIdFor(requestId);
	const at = clock.now.toISOString();
	const columns: Readonly<Record<string, Column>> = {
		...columnsOf(entry, sentYear),
		id,
		year,
		created_by: viewer.id,
		created_at: at,
	};
	// An insert from a select takes the columns in the table's own order.
	const values = sql.join(
		order.map((column) => sql`${columns[column.name] ?? null}`),
		sql`, `,
	);
	const inYear = yearBound ? sql`year = ${year} AND` : sql``;
	const results: unknown[] = await db.batch([
		db
			.insert(table)
			.select(
				sql`SELECT ${values}
					WHERE ${requestUnseen(requestId)} AND ${yearBound ? seasonOpen(year) : sql`1`}
					AND (SELECT count(*) FROM ${sql.raw(name)} WHERE ${inYear} archived_at IS NULL) < ${max}`,
			)
			.returning({ id: table.id }),
		// An entry's words (a name, an address, a plan) never go in the audit line.
		db.insert(t.auditLog).select(
			sql`SELECT NULL, ${at}, 'person', ${viewer.id}, 'create', ${name}, ${id}, NULL,
				${JSON.stringify({ requestId, request, answer })}, NULL
				WHERE EXISTS (SELECT 1 FROM ${sql.raw(name)} WHERE id = ${id} AND created_at = ${at}) AND ${requestUnseen(requestId)}`,
		),
	]);
	const inserted = results.at(0);
	return Array.isArray(inserted) && inserted.length > 0 ? id : undefined;
}

/** A change to a list line, guarded on it still matching what was read. */
export interface EditEntryWrite extends Common {
	readonly id: string;
	readonly year: number;
	readonly before: ChristmasEntry;
	readonly entry: ChristmasEntry;
	readonly sentYearBefore: number | null;
	readonly sentYear: number | null;
}

/** The entry is live and as core checked it. */
const entryIs = (id: string, entry: ChristmasEntry, sentYear: number | null) => {
	const same = sql.join(
		Object.entries(columnsOf(entry, sentYear)).map(([column, value]) => sql`${sql.raw(column)} IS ${value}`),
		sql` AND `,
	);
	const { name } = LIST_TABLES[entry.list];
	return sql`EXISTS (SELECT 1 FROM ${sql.raw(name)} WHERE id = ${id} AND archived_at IS NULL AND ${same})`;
};

const openFor = (entry: ChristmasEntry, year: number) => (isByYear(entry.list) ? seasonOpen(year) : sql`1`);

/** Changes an entry in place, with its audit line. False when it isn't as it was read, or the season closed. */
export async function persistEntryEdit(db: Db, write: EditEntryWrite): Promise<boolean> {
	const { id, year, requestId, request, viewer, clock, before, entry, answer } = write;
	const { name } = LIST_TABLES[entry.list];
	const at = clock.now.toISOString();
	const { table, columns: order } = LIST_TABLES[entry.list];
	// Drizzle's `set` takes the schema's own property names, not the column names.
	const columns = columnsOf(entry, write.sentYear);
	const set = Object.fromEntries(
		order.flatMap((column) => {
			const value = columns[column.name];
			return value === undefined ? [] : [[column.property, value]];
		}),
	);
	const results: unknown[] = await db.batch([
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: name,
				recordId: id,
				before: {},
				after: { requestId, request, answer },
			},
			sql`${entryIs(id, before, write.sentYearBefore)} AND ${requestUnseen(requestId)} AND ${openFor(before, year)}`,
		),
		db
			.update(table)
			.set(set)
			.where(and(eq(table.id, id), lineWritten(name, id, requestId, at)))
			.returning({ id: table.id }),
	]);
	const done = results.at(1);
	return Array.isArray(done) && done.length > 0;
}

/** A list line to archive. */
export interface RemoveEntryWrite extends Common {
	readonly id: string;
	readonly year: number;
	readonly before: ChristmasEntry;
	readonly sentYear: number | null;
}

/** Removes (archives) an entry, with its audit line. False when it isn't as it was read, or the season closed. */
export async function persistEntryRemove(db: Db, write: RemoveEntryWrite): Promise<boolean> {
	const { id, year, requestId, request, viewer, clock, before, sentYear, answer } = write;
	const { name, table } = LIST_TABLES[before.list];
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "archive",
				table: name,
				recordId: id,
				before: { archivedAt: null },
				after: { archivedAt: at, requestId, request, answer },
			},
			sql`${entryIs(id, before, sentYear)} AND ${requestUnseen(requestId)} AND ${openFor(before, year)}`,
		),
		db
			.update(table)
			.set({ archivedAt: at })
			.where(and(eq(table.id, id), lineWritten(name, id, requestId, at)))
			.returning({ id: table.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const done = results.at(1);
	return Array.isArray(done) && done.length > 0;
}

// ---------------------------------------------------------------------------------------------------------------
// The buyer list (MR-580, MR-581). A name or tag is never two buyers': the write checks it again, so two presses at once can't
// both pass. The audit line keeps ids and what kind of change it was, never a name or a tag.

/** The id a new buyer gets from the request that made it. */
export const buyerIdFor = (requestId: string): string => `buyer-${requestId}`;

/** No other buyer has this name (in any capitals) or this tag. */
const buyerFree = (id: string, name: string, tag: string | null) =>
	sql`NOT EXISTS (SELECT 1 FROM christmas_buyers WHERE id <> ${id} AND (lower(name) = lower(${name}) OR tag = ${tag}))`;

/** A new Christmas buyer (Admin only). */
export interface NewBuyerWrite extends Common {
	readonly name: string;
	readonly tag: string | null;
}

/** Adds a buyer at the end of the list, with its audit line. False when nothing was written. */
export async function persistNewBuyer(db: Db, write: NewBuyerWrite): Promise<boolean> {
	const { requestId, request, viewer, clock, name, tag, answer } = write;
	const id = buyerIdFor(requestId);
	const at = clock.now.toISOString();
	const results: unknown[] = await db.batch([
		db
			.insert(t.christmasBuyers)
			.select(
				sql`SELECT ${id}, ${name}, ${tag}, (SELECT COALESCE(max(sort_order), -1) + 1 FROM christmas_buyers), ${viewer.id}, ${at}, NULL
					WHERE ${requestUnseen(requestId)} AND ${buyerFree(id, name, tag)}
					AND (SELECT count(*) FROM christmas_buyers) < ${CHRISTMAS_BUYERS_MAX}`,
			)
			.returning({ id: t.christmasBuyers.id }),
		db.insert(t.auditLog).select(
			sql`SELECT NULL, ${at}, 'person', ${viewer.id}, 'create', 'christmas_buyers', ${id}, NULL,
				${JSON.stringify({ requestId, request, answer })}, NULL
				WHERE EXISTS (SELECT 1 FROM christmas_buyers WHERE id = ${id} AND created_at = ${at}) AND ${requestUnseen(requestId)}`,
		),
	]);
	const inserted = results.at(0);
	return Array.isArray(inserted) && inserted.length > 0;
}

/** A change to a buyer's name or tag (Admin only). */
export interface EditBuyerWrite extends Common {
	readonly id: string;
	readonly before: { readonly name: string; readonly tag: string | null };
	readonly name: string;
	readonly tag: string | null;
}

/** Renames a buyer or changes its tag, with its audit line. False when it isn't as it was read, or the name or tag was just taken. */
export async function persistBuyerEdit(db: Db, write: EditBuyerWrite): Promise<boolean> {
	const { id, requestId, request, viewer, clock, before, name, tag, answer } = write;
	const at = clock.now.toISOString();
	const results: unknown[] = await db.batch([
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "christmas_buyers",
				recordId: id,
				before: {},
				after: {
					nameChanged: before.name !== name,
					tagChanged: before.tag !== tag,
					requestId,
					request,
					answer,
				},
			},
			sql`EXISTS (SELECT 1 FROM christmas_buyers WHERE id = ${id} AND archived_at IS NULL AND name IS ${before.name} AND tag IS ${before.tag})
				AND ${requestUnseen(requestId)} AND ${buyerFree(id, name, tag)}`,
		),
		db
			.update(t.christmasBuyers)
			.set({ name, tag })
			.where(and(eq(t.christmasBuyers.id, id), lineWritten("christmas_buyers", id, requestId, at)))
			.returning({ id: t.christmasBuyers.id }),
	]);
	const done = results.at(1);
	return Array.isArray(done) && done.length > 0;
}

/** Archiving a buyer, or bringing one back (Admin only). */
export interface ArchiveBuyerWrite extends Common {
	readonly id: string;
	readonly archived: boolean;
}

/** Removes (archives) or restores a buyer, with its audit line. False when it was already that way. */
export async function persistBuyerArchive(db: Db, write: ArchiveBuyerWrite): Promise<boolean> {
	const { id, archived, requestId, request, viewer, clock, answer } = write;
	const at = clock.now.toISOString();
	const was = archived ? sql`archived_at IS NULL` : sql`archived_at IS NOT NULL`;
	const results: unknown[] = await db.batch([
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: archived ? "archive" : "update",
				table: "christmas_buyers",
				recordId: id,
				before: { archived: !archived },
				after: { archived, requestId, request, answer },
			},
			sql`EXISTS (SELECT 1 FROM christmas_buyers WHERE id = ${id} AND ${was}) AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.christmasBuyers)
			.set({ archivedAt: archived ? at : null })
			.where(and(eq(t.christmasBuyers.id, id), lineWritten("christmas_buyers", id, requestId, at)))
			.returning({ id: t.christmasBuyers.id }),
	]);
	const done = results.at(1);
	return Array.isArray(done) && done.length > 0;
}
