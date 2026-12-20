/**
 * The writes behind the Taxes page (MR-446 to MR-454): start a year (copied from the newest earlier one), change its appointment, type its result, add,
 * change, move, fill in and remove a form. Admin only (the route calls `requireAdmin` first). Core decides everything a year, a form
 * and its numbers may be (`taxYearCheck`, `taxItemCheck`, `taxValuesCheck`, `moveTaxStatus`, `buildChecklist`, run again here on the
 * Worker's own words; the tables' CHECKs say the same); this file persists exactly that, in one `db.batch`, the way Debts does:
 * a guarded audit line first, then the change only while that line exists. A repeat of one press (same request id) gets the first
 * answer and writes nothing; the same id for something else, or from someone else, is a 409. A page that went stale between the check and the write
 * writes nothing and is told `stale`; a form removed meanwhile is `gone`. Neither is an error.
 *
 * **The audit lines are content-free.** They hold ids, the form's kind, the status words, counts and whether a number is saved, never a
 * box value, never a label or a "where it lives" note, and the request's fingerprint covers only ids, kinds, statuses and the basis (a
 * fingerprint of the numbers would let anyone with the log guess them). The cost: the same request id with other words but the same
 * form replays the first answer. Nothing is logged.
 *
 * Nothing is deleted except a tax year that is set aside and more than 4 tax years old (`deleteTaxYear`): Remove sets `archived_at` once.
 */

import {
	buildChecklist,
	moveTaxStatus,
	parseIsoDate,
	taxItemCheck,
	taxResultCheck,
	taxValuesCheck,
	taxYearAsideCheck,
	taxYearCheck,
	TAX_DELETE_AFTER_YEARS,
	taxYearDeleteCheck,
	TAX_ITEMS_MAX,
	TAX_YEAR_ASIDE_WORDS,
	valuesFitItem,
	type TaxItemInput,
	type TaxItemStatus,
	type TaxValues,
} from "@home-budget/core";
import {
	TAX_GONE_WORDS,
	TAX_REFUSED_WORDS,
	TAX_STALE_WORDS,
	TAX_YEAR_GONE_WORDS,
	taxWriteResultSchema,
	type TaxWriteField,
	type TaxWriteResult,
} from "@home-budget/core/wire";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";
import {
	earlierYearOf,
	loadTaxItemRows,
	loadTaxPeople,
	loadTaxYearRows,
	taxItemIdFor,
	taxItemOfRow,
	taxYearIdFor,
} from "./tax-data.ts";

const USED = "That request id was already used for something else. Make a new request.";
const SAVED = "Saved.";
const TABLES = "('tax_years', 'tax_items')";

type ItemRow = typeof t.taxItems.$inferSelect;
type YearRow = typeof t.taxYears.$inferSelect;

async function sha256(text: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The first answer a request id got, or undefined when it has none yet. */
async function replayOf(
	db: Db,
	requestId: string,
	viewer: Viewer,
	requestHash: string,
): Promise<TaxWriteResult | undefined> {
	const line = await db
		.select({ after: t.auditLog.after, actorId: t.auditLog.actorId })
		.from(t.auditLog)
		.where(
			and(
				sql`${t.auditLog.tableName} IN ${sql.raw(TABLES)}`,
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
	if (!("request" in parsed) || parsed.request !== requestHash) throw used;
	const result = taxWriteResultSchema.safeParse("answer" in parsed ? parsed.answer : undefined);
	if (!result.success) throw used;
	return result.data;
}

/** The year is not set aside (checked inside the write, so a year set aside meanwhile stops it). */
const yearOpen = (yearId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM tax_years WHERE id = ${yearId} AND archived_at IS NOT NULL)`;

const requestUnseen = (requestId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name IN ${sql.raw(TABLES)} AND json_extract(after, '$.requestId') = ${requestId})`;

/** This request's audit line for the row, written at this moment. */
const lineWritten = (table: "tax_years" | "tax_items", id: string, requestId: string, at: string) =>
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = ${table} AND record_id = ${id} AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;

/** A "create" audit line (no row before it: `before` is SQL NULL), written only when `when` holds. */
const auditCreate = (
	db: Db,
	line: {
		readonly at: string;
		readonly actorId: string;
		readonly table: string;
		readonly recordId: string;
		readonly after: unknown;
	},
	when: ReturnType<typeof sql>,
): BatchItem<"sqlite"> =>
	db
		.insert(t.auditLog)
		.select(
			sql`SELECT NULL, ${line.at}, 'person', ${line.actorId}, 'create', ${line.table}, ${line.recordId}, NULL, ${JSON.stringify(line.after)}, NULL WHERE ${when}`,
		);

interface Common {
	readonly db: Db;
	readonly clock: Clock;
	readonly viewer: Viewer;
	readonly requestId: string;
}

const isResult = (value: unknown[] | TaxWriteResult): value is TaxWriteResult => !Array.isArray(value);

/** Runs a batch; a second copy of one press (or a lost race) answers with the first answer, else the error stands. */
async function runBatch(
	c: Common,
	hash: string,
	statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]],
): Promise<unknown[] | TaxWriteResult> {
	try {
		return await c.db.batch(statements);
	} catch (error) {
		const raced = await replayOf(c.db, c.requestId, c.viewer, hash);
		if (raced === undefined) throw error;
		return raced;
	}
}

const refused = (
	errors: Readonly<Partial<Record<TaxWriteField, string>>>,
	first: TaxWriteField | null,
): TaxWriteResult => ({ result: "refused", message: TAX_REFUSED_WORDS, errors, first });

const stale = (): TaxWriteResult => ({ result: "stale", message: TAX_STALE_WORDS });
/** A change aimed at a year that is set aside: nothing is written, and the words say how to change it. */
const setAside = (): TaxWriteResult => ({
	result: "refused",
	message: TAX_YEAR_ASIDE_WORDS,
	errors: {},
	first: null,
});
const itemGone = (): TaxWriteResult => ({ result: "gone", message: TAX_GONE_WORDS });
const yearGone = (): TaxWriteResult => ({ result: "gone", message: TAX_YEAR_GONE_WORDS });

/** The year's row, set aside or not (undefined when that tax year was never started or has been deleted). */
async function yearRow(db: Db, taxYear: number): Promise<YearRow | undefined> {
	return (await loadTaxYearRows(db)).find((r) => r.year === taxYear);
}

/** True when this year is set aside, so none of its forms may change. */
async function yearIsAside(db: Db, yearId: string): Promise<boolean> {
	const row = await db
		.select({ archivedAt: t.taxYears.archivedAt })
		.from(t.taxYears)
		.where(eq(t.taxYears.id, yearId))
		.get();
	return row !== undefined && row.archivedAt !== null;
}

/** The live item with this id, as saved (undefined when it is not there or was removed). */
async function liveItem(db: Db, id: string): Promise<ItemRow | undefined> {
	const row = await db.select().from(t.taxItems).where(eq(t.taxItems.id, id)).get();
	return row === undefined || row.archivedAt !== null ? undefined : row;
}

// ---------------------------------------------------------------------------------------------------------------
// A year
// ---------------------------------------------------------------------------------------------------------------

/**
 * Starts a tax year. Its checklist is copied from the newest earlier year with core's `buildChecklist` (kind, label, holder and note,
 * all as expected; never the numbers); the first year starts empty. The year's id comes from the request id, and the year is unique.
 */
export async function createTaxYear(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	requestId: string,
	input: { readonly taxYear: number; readonly appointmentDate?: string | undefined },
): Promise<TaxWriteResult> {
	const hash = await sha256(JSON.stringify(["year", input.taxYear, input.appointmentDate ?? ""]));
	const first = await replayOf(db, requestId, viewer, hash);
	if (first !== undefined) return first;
	const rows = await loadTaxYearRows(db);
	const checked = taxYearCheck(
		input,
		rows.map((row) => row.year),
		clock.today,
	);
	if (!checked.ok) return refused(checked.errors, checked.first);
	const earlier = earlierYearOf(rows, checked.taxYear);
	const carried =
		earlier === undefined ? [] : buildChecklist((await loadTaxItemRows(db, [earlier.id])).map(taxItemOfRow));
	const id = taxYearIdFor(requestId);
	const at = clock.now.toISOString();
	const answer: TaxWriteResult = { result: "saved", message: SAVED, taxYear: checked.taxYear };
	const common: Common = { db, clock, viewer, requestId };
	const made = JSON.stringify(
		carried.map((item, position) => ({
			id: taxItemIdFor(requestId, position),
			position,
			formKind: item.formKind,
			label: item.label,
			holder: item.holder,
			whereItLives: item.whereItLives,
		})),
	);
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditCreate(
			db,
			{
				at,
				actorId: viewer.id,
				table: "tax_years",
				recordId: id,
				after: {
					taxYear: checked.taxYear,
					copiedFromYear: earlier?.year ?? null,
					itemCount: carried.length,
					hasAppointment: checked.appointmentDate !== undefined,
					requestId,
					request: hash,
					answer,
				},
			},
			requestUnseen(requestId),
		),
		// The columns are in the table's order (a new year has no result and is not archived).
		db.insert(t.taxYears).select(
			sql`SELECT ${id}, ${checked.taxYear}, ${checked.appointmentDate ?? null}, NULL, NULL, NULL, ${viewer.id}, ${at}, ${at}
				WHERE ${lineWritten("tax_years", id, requestId, at)}`,
		),
		db.insert(t.taxItems).select(
			sql`SELECT json_extract(j.value, '$.id'), ${id}, json_extract(j.value, '$.formKind'), json_extract(j.value, '$.label'),
				json_extract(j.value, '$.holder'), 'expected', json_extract(j.value, '$.whereItLives'), NULL, 1,
				json_extract(j.value, '$.position'), NULL, ${viewer.id}, ${at}, ${at}
				FROM json_each(${made}) AS j WHERE ${lineWritten("tax_years", id, requestId, at)}`,
		),
	];
	try {
		const done = await runBatch(common, hash, statements);
		if (isResult(done)) return done;
		// The guarded audit line wrote nothing when another press took this request id between the check and the write: then no year was made.
		if ((await loadTaxYearRows(db)).some((row) => row.id === id)) return answer;
		const raced = await replayOf(db, requestId, viewer, hash);
		if (raced === undefined) throw new ApiError(409, "conflict", USED);
		return raced;
	} catch (error) {
		// Two presses for the same year with different request ids: the second meets the unique year.
		if ((await loadTaxYearRows(db)).some((row) => row.year === checked.taxYear)) {
			return refused({ taxYear: `Tax year ${String(checked.taxYear)} is already on the list.` }, "taxYear");
		}
		throw error;
	}
}

/** Changes a year's appointment ("" clears it). A change since the page read it is `stale`. */
export async function editTaxYear(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	requestId: string,
	input: { readonly taxYear: number; readonly basis: string; readonly appointmentDate: string },
): Promise<TaxWriteResult> {
	const hash = await sha256(JSON.stringify(["year-edit", input.taxYear, input.basis, input.appointmentDate]));
	const first = await replayOf(db, requestId, viewer, hash);
	if (first !== undefined) return first;
	const row = await yearRow(db, input.taxYear);
	if (row === undefined) return yearGone();
	if (row.archivedAt !== null) return setAside();
	if (row.updatedAt !== input.basis) return stale();
	const checked = taxYearCheck(
		{ taxYear: input.taxYear, appointmentDate: input.appointmentDate },
		[],
		clock.today,
	);
	if (!checked.ok) return refused(checked.errors, checked.first);
	const at = clock.now.toISOString();
	const answer: TaxWriteResult = { result: "saved", message: SAVED, taxYear: row.year };
	const day = checked.appointmentDate === undefined ? null : parseIsoDate(checked.appointmentDate);
	const done = await runBatch({ db, clock, viewer, requestId }, hash, [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "tax_years",
				recordId: row.id,
				before: { taxYear: row.year, hasAppointment: row.appointmentDate !== null },
				after: { taxYear: row.year, hasAppointment: day !== null, requestId, request: hash, answer },
			},
			sql`EXISTS (SELECT 1 FROM tax_years WHERE id = ${row.id} AND updated_at = ${input.basis} AND archived_at IS NULL) AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.taxYears)
			.set({ appointmentDate: day, updatedAt: at })
			.where(
				and(
					eq(t.taxYears.id, row.id),
					eq(t.taxYears.updatedAt, input.basis),
					isNull(t.taxYears.archivedAt),
					lineWritten("tax_years", row.id, requestId, at),
				),
			)
			.returning({ id: t.taxYears.id }),
	]);
	if (isResult(done)) return done;
	const changed = done.at(1);
	return Array.isArray(changed) && changed.length > 0 ? answer : stale();
}

/**
 * Types the year's result (what the return came to) or clears it (`result: null`). A change since the page read the year is `stale`.
 * The audit line says that a result is there and whether it is a refund or owed, never the amount, and the request's fingerprint
 * leaves the amount out too.
 */
export async function saveTaxYearResult(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	requestId: string,
	input: {
		readonly taxYear: number;
		readonly basis: string;
		readonly result: { readonly kind: string; readonly cents: number } | null;
	},
): Promise<TaxWriteResult> {
	const hash = await sha256(
		JSON.stringify(["year-result", input.taxYear, input.basis, input.result === null ? "clear" : "set"]),
	);
	const first = await replayOf(db, requestId, viewer, hash);
	if (first !== undefined) return first;
	const row = await yearRow(db, input.taxYear);
	if (row === undefined) return yearGone();
	if (row.archivedAt !== null) return setAside();
	if (row.updatedAt !== input.basis) return stale();
	const checked = input.result === null ? undefined : taxResultCheck(input.result);
	if (checked !== undefined && !checked.ok) return refused(checked.errors, checked.first);
	const result = checked?.ok === true ? checked.result : null;
	const at = clock.now.toISOString();
	const answer: TaxWriteResult = { result: "saved", message: SAVED, taxYear: row.year };
	const done = await runBatch({ db, clock, viewer, requestId }, hash, [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "tax_years",
				recordId: row.id,
				before: { taxYear: row.year, hasResult: row.resultKind !== null },
				after: {
					taxYear: row.year,
					hasResult: result !== null,
					resultKind: result?.kind ?? null,
					requestId,
					request: hash,
					answer,
				},
			},
			sql`EXISTS (SELECT 1 FROM tax_years WHERE id = ${row.id} AND updated_at = ${input.basis} AND archived_at IS NULL) AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.taxYears)
			.set({ resultKind: result?.kind ?? null, resultCents: result?.cents ?? null, updatedAt: at })
			.where(
				and(
					eq(t.taxYears.id, row.id),
					eq(t.taxYears.updatedAt, input.basis),
					isNull(t.taxYears.archivedAt),
					lineWritten("tax_years", row.id, requestId, at),
				),
			)
			.returning({ id: t.taxYears.id }),
	]);
	if (isResult(done)) return done;
	const changed = done.at(1);
	return Array.isArray(changed) && changed.length > 0 ? answer : stale();
}

/**
 * Sets a whole year aside, or brings it back (MR-455). The year's row gets (or loses) `archived_at`; its forms are untouched. The
 * audit line is `archive` or `restore` with the year number and nothing else. A year set aside is read-only: every other write
 * refuses it until it is brought back.
 */
export async function setTaxYearAside(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	requestId: string,
	kind: "set-aside" | "bring-back",
	input: { readonly taxYear: number; readonly basis: string },
): Promise<TaxWriteResult> {
	const hash = await sha256(JSON.stringify([`year-${kind}`, input.taxYear, input.basis]));
	const first = await replayOf(db, requestId, viewer, hash);
	if (first !== undefined) return first;
	const row = await yearRow(db, input.taxYear);
	if (row === undefined) return yearGone();
	if (row.updatedAt !== input.basis) return stale();
	const checked = taxYearAsideCheck(kind, row.archivedAt !== null);
	if (!checked.ok) return refused({ taxYear: checked.message }, "taxYear");
	const setting = kind === "set-aside";
	const at = clock.now.toISOString();
	const answer: TaxWriteResult = { result: "saved", message: SAVED, taxYear: row.year };
	const wasAside = setting ? sql`archived_at IS NULL` : sql`archived_at IS NOT NULL`;
	const done = await runBatch({ db, clock, viewer, requestId }, hash, [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: setting ? "archive" : "restore",
				table: "tax_years",
				recordId: row.id,
				before: { taxYear: row.year, archivedAt: setting ? null : "set" },
				after: { taxYear: row.year, archivedAt: setting ? at : null, requestId, request: hash, answer },
			},
			sql`EXISTS (SELECT 1 FROM tax_years WHERE id = ${row.id} AND updated_at = ${input.basis} AND ${wasAside}) AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.taxYears)
			.set({ archivedAt: setting ? at : null, updatedAt: at })
			.where(
				and(
					eq(t.taxYears.id, row.id),
					eq(t.taxYears.updatedAt, input.basis),
					setting ? isNull(t.taxYears.archivedAt) : isNotNull(t.taxYears.archivedAt),
					lineWritten("tax_years", row.id, requestId, at),
				),
			)
			.returning({ id: t.taxYears.id }),
	]);
	if (isResult(done)) return done;
	const changed = done.at(1);
	return Array.isArray(changed) && changed.length > 0 ? answer : stale();
}

/**
 * Deletes a tax year for good (MR-456): only a year that is set aside and more than 4 tax years old by `clock.today` (core's
 * `taxYearDeleteCheck`). The one batch is: the tombstone audit line first (who, when, the year number and the request's ids, never a
 * form, label, note or figure), then the year's forms (set-aside ones too), then the year. The tables' triggers allow those two deletes
 * only while the year is set aside and that tombstone exists, so no other path can delete. The answer is "saved" only after the rows
 * are read back and are really gone (the plan's "verified delete"); a year changed since the page read it writes nothing (`stale`).
 */
export async function deleteTaxYear(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	requestId: string,
	input: { readonly taxYear: number; readonly basis: string },
): Promise<TaxWriteResult> {
	const hash = await sha256(JSON.stringify(["year-delete", input.taxYear, input.basis]));
	const first = await replayOf(db, requestId, viewer, hash);
	if (first !== undefined) return first;
	const row = await yearRow(db, input.taxYear);
	if (row === undefined) return yearGone();
	if (row.updatedAt !== input.basis) return stale();
	const checked = taxYearDeleteCheck(row.year, row.archivedAt !== null, clock.today);
	if (!checked.ok) return refused({ taxYear: checked.message }, "taxYear");
	const at = clock.now.toISOString();
	const answer: TaxWriteResult = { result: "saved", message: SAVED, taxYear: row.year };
	const tombstone = sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'tax_years' AND record_id = ${row.id} AND action = 'delete' AND at = ${at} AND json_extract(after, '$.requestId') = ${requestId})`;
	const done = await runBatch({ db, clock, viewer, requestId }, hash, [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "delete",
				table: "tax_years",
				recordId: row.id,
				before: null,
				after: { taxYear: row.year, requestId, request: hash, answer },
			},
			sql`EXISTS (SELECT 1 FROM tax_years WHERE id = ${row.id} AND updated_at = ${input.basis} AND archived_at IS NOT NULL AND year <= ${Number(clock.today.slice(0, 4)) - TAX_DELETE_AFTER_YEARS - 1}) AND ${requestUnseen(requestId)}`,
		),
		db.delete(t.taxItems).where(and(eq(t.taxItems.yearId, row.id), tombstone)),
		db.delete(t.taxYears).where(and(eq(t.taxYears.id, row.id), tombstone)),
	]);
	if (isResult(done)) return done;
	// Verified: read it back. The year row and every one of its forms must be gone before this says it is done.
	const left = await db.select({ id: t.taxYears.id }).from(t.taxYears).where(eq(t.taxYears.id, row.id)).get();
	const forms = await db
		.select({ id: t.taxItems.id })
		.from(t.taxItems)
		.where(eq(t.taxItems.yearId, row.id))
		.get();
	if (left === undefined && forms === undefined) return answer;
	// Nothing was written (the year changed, or was brought back, since the check).
	return stale();
}

// ---------------------------------------------------------------------------------------------------------------
// A form
// ---------------------------------------------------------------------------------------------------------------

/** Adds a form to a year: expected, no numbers, last in the list. */
export async function addTaxItem(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	requestId: string,
	taxYear: number,
	input: TaxItemInput,
): Promise<TaxWriteResult> {
	const hash = await sha256(JSON.stringify(["item-add", taxYear, input.formKind, input.holder]));
	const first = await replayOf(db, requestId, viewer, hash);
	if (first !== undefined) return first;
	const year = await yearRow(db, taxYear);
	if (year === undefined) return yearGone();
	if (year.archivedAt !== null) return setAside();
	const [rows, people] = await Promise.all([loadTaxItemRows(db, [year.id]), loadTaxPeople(db)]);
	const checked = taxItemCheck(input, {
		peopleIds: people.map((p) => p.id),
		existing: rows.map(taxItemOfRow),
	});
	if (!checked.ok) return refused(checked.errors, checked.first);
	const id = taxItemIdFor(requestId);
	const at = clock.now.toISOString();
	const answer: TaxWriteResult = { result: "saved", message: SAVED, itemId: id, taxYear };
	const d = checked.item;
	const stillOk = sql`EXISTS (SELECT 1 FROM tax_years WHERE id = ${year.id} AND archived_at IS NULL)
		AND (SELECT count(*) FROM tax_items WHERE year_id = ${year.id} AND archived_at IS NULL) < ${TAX_ITEMS_MAX}`;
	const done = await runBatch({ db, clock, viewer, requestId }, hash, [
		auditCreate(
			db,
			{
				at,
				actorId: viewer.id,
				table: "tax_items",
				recordId: id,
				after: {
					yearId: year.id,
					taxYear,
					formKind: d.formKind,
					holder: d.holder,
					status: "expected",
					requestId,
					request: hash,
					answer,
				},
			},
			sql`${requestUnseen(requestId)} AND ${stillOk}`,
		),
		// The columns are in the table's order; the new form goes last in its year.
		db.insert(t.taxItems).select(
			sql`SELECT ${id}, ${year.id}, ${d.formKind}, ${d.label}, ${d.holder}, 'expected', ${d.whereItLives}, NULL, 0,
				(SELECT coalesce(max(position) + 1, 0) FROM tax_items WHERE year_id = ${year.id}), NULL, ${viewer.id}, ${at}, ${at}
				WHERE ${lineWritten("tax_items", id, requestId, at)}`,
		),
	]);
	if (isResult(done)) return done;
	const saved = await liveItem(db, id);
	if (saved !== undefined) return answer;
	// Nothing was written: the year was archived, or filled up, since the check.
	const again = (await loadTaxYearRows(db)).find((r) => r.id === year.id);
	if (again === undefined) return yearGone();
	if (again.archivedAt !== null) return setAside();
	return refused({ formKind: `A year holds at most ${String(TAX_ITEMS_MAX)} forms.` }, "formKind");
}

/** Changes a form's name, whose it is and where it lives. Its kind never changes (remove it and add the right one). */
export async function editTaxItem(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	requestId: string,
	itemId: string,
	basis: string,
	input: TaxItemInput,
): Promise<TaxWriteResult> {
	const hash = await sha256(JSON.stringify(["item-edit", itemId, basis, input.formKind, input.holder]));
	const first = await replayOf(db, requestId, viewer, hash);
	if (first !== undefined) return first;
	const row = await liveItem(db, itemId);
	if (row === undefined) return itemGone();
	if (await yearIsAside(db, row.yearId)) return setAside();
	if (row.updatedAt !== basis) return stale();
	if (input.formKind !== row.formKind) {
		return refused(
			{ formKind: "A form's kind can't be changed. Remove it and add the right one." },
			"formKind",
		);
	}
	const [rows, people] = await Promise.all([loadTaxItemRows(db, [row.yearId]), loadTaxPeople(db)]);
	const checked = taxItemCheck(input, {
		peopleIds: people.map((p) => p.id),
		existing: rows.map(taxItemOfRow),
		exceptId: itemId,
	});
	if (!checked.ok) return refused(checked.errors, checked.first);
	const d = checked.item;
	const at = clock.now.toISOString();
	const answer: TaxWriteResult = { result: "saved", message: SAVED, itemId };
	const done = await runBatch({ db, clock, viewer, requestId }, hash, [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "tax_items",
				recordId: itemId,
				before: { formKind: row.formKind, holder: row.holder, status: row.status },
				after: {
					formKind: row.formKind,
					holder: d.holder,
					status: row.status,
					labelChanged: d.label !== row.label,
					whereChanged: d.whereItLives !== row.whereItLives,
					requestId,
					request: hash,
					answer,
				},
			},
			sql`EXISTS (SELECT 1 FROM tax_items WHERE id = ${itemId} AND updated_at = ${basis} AND archived_at IS NULL) AND ${yearOpen(row.yearId)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.taxItems)
			.set({ label: d.label, holder: d.holder, whereItLives: d.whereItLives, updatedAt: at })
			.where(
				and(
					eq(t.taxItems.id, itemId),
					eq(t.taxItems.updatedAt, basis),
					isNull(t.taxItems.archivedAt),
					lineWritten("tax_items", itemId, requestId, at),
				),
			)
			.returning({ id: t.taxItems.id }),
	]);
	if (isResult(done)) return done;
	const changed = done.at(1);
	return Array.isArray(changed) && changed.length > 0 ? answer : stale();
}

/** Moves a form one step (expected, received, entered). Entering needs the numbers saved: core's `moveTaxStatus` says so. */
export async function moveTaxItem(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	requestId: string,
	itemId: string,
	basis: string,
	to: TaxItemStatus,
): Promise<TaxWriteResult> {
	const hash = await sha256(JSON.stringify(["status", itemId, basis, to]));
	const first = await replayOf(db, requestId, viewer, hash);
	if (first !== undefined) return first;
	const row = await liveItem(db, itemId);
	if (row === undefined) return itemGone();
	if (await yearIsAside(db, row.yearId)) return setAside();
	if (row.updatedAt !== basis) return stale();
	const moved = moveTaxStatus(taxItemOfRow(row), to);
	if (!moved.ok) return refused({ status: moved.message }, "status");
	const at = clock.now.toISOString();
	const answer: TaxWriteResult = { result: "saved", message: SAVED, itemId };
	const done = await runBatch({ db, clock, viewer, requestId }, hash, [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "tax_items",
				recordId: itemId,
				before: { formKind: row.formKind, status: row.status },
				after: { formKind: row.formKind, status: moved.status, requestId, request: hash, answer },
			},
			sql`EXISTS (SELECT 1 FROM tax_items WHERE id = ${itemId} AND updated_at = ${basis} AND status = ${row.status} AND archived_at IS NULL) AND ${yearOpen(row.yearId)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.taxItems)
			.set({ status: moved.status, updatedAt: at })
			.where(
				and(
					eq(t.taxItems.id, itemId),
					eq(t.taxItems.updatedAt, basis),
					eq(t.taxItems.status, row.status),
					isNull(t.taxItems.archivedAt),
					lineWritten("tax_items", itemId, requestId, at),
				),
			)
			.returning({ id: t.taxItems.id }),
	]);
	if (isResult(done)) return done;
	const changed = done.at(1);
	return Array.isArray(changed) && changed.length > 0 ? answer : stale();
}

/** Saves the numbers copied off a form (checked and tidied by core's `taxValuesCheck`). The status stays as it is. */
export async function saveTaxValues(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	requestId: string,
	itemId: string,
	basis: string,
	values: TaxValues,
): Promise<TaxWriteResult> {
	const hash = await sha256(JSON.stringify(["values", itemId, basis, values.kind]));
	const first = await replayOf(db, requestId, viewer, hash);
	if (first !== undefined) return first;
	const row = await liveItem(db, itemId);
	if (row === undefined) return itemGone();
	if (await yearIsAside(db, row.yearId)) return setAside();
	if (row.updatedAt !== basis) return stale();
	if (!valuesFitItem({ formKind: row.formKind }, values)) {
		return refused({ formKind: "These numbers are for another kind of form." }, "formKind");
	}
	const checked = taxValuesCheck(values);
	if (!checked.ok) return refused(checked.errors, checked.first);
	const at = clock.now.toISOString();
	const answer: TaxWriteResult = { result: "saved", message: SAVED, itemId };
	const done = await runBatch({ db, clock, viewer, requestId }, hash, [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "tax_items",
				recordId: itemId,
				before: { formKind: row.formKind, status: row.status, hasValues: row.valuesJson !== null },
				after: {
					formKind: row.formKind,
					status: row.status,
					hasValues: true,
					requestId,
					request: hash,
					answer,
				},
			},
			sql`EXISTS (SELECT 1 FROM tax_items WHERE id = ${itemId} AND updated_at = ${basis} AND archived_at IS NULL) AND ${yearOpen(row.yearId)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.taxItems)
			.set({ valuesJson: JSON.stringify(checked.values), updatedAt: at })
			.where(
				and(
					eq(t.taxItems.id, itemId),
					eq(t.taxItems.updatedAt, basis),
					isNull(t.taxItems.archivedAt),
					lineWritten("tax_items", itemId, requestId, at),
				),
			)
			.returning({ id: t.taxItems.id }),
	]);
	if (isResult(done)) return done;
	const changed = done.at(1);
	return Array.isArray(changed) && changed.length > 0 ? answer : stale();
}

/** Removes a form from its year's list: the row stays, with the moment it was removed. */
export async function archiveTaxItem(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	requestId: string,
	itemId: string,
	basis: string,
): Promise<TaxWriteResult> {
	const hash = await sha256(JSON.stringify(["archive", itemId, basis]));
	const first = await replayOf(db, requestId, viewer, hash);
	if (first !== undefined) return first;
	const row = await liveItem(db, itemId);
	if (row === undefined) return itemGone();
	if (await yearIsAside(db, row.yearId)) return setAside();
	if (row.updatedAt !== basis) return stale();
	const at = clock.now.toISOString();
	const answer: TaxWriteResult = { result: "saved", message: SAVED, itemId };
	const done = await runBatch({ db, clock, viewer, requestId }, hash, [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "archive",
				table: "tax_items",
				recordId: itemId,
				before: { formKind: row.formKind, status: row.status, archivedAt: null },
				after: { formKind: row.formKind, archivedAt: at, requestId, request: hash, answer },
			},
			sql`EXISTS (SELECT 1 FROM tax_items WHERE id = ${itemId} AND updated_at = ${basis} AND archived_at IS NULL) AND ${yearOpen(row.yearId)} AND ${requestUnseen(requestId)}`,
		),
		db
			.update(t.taxItems)
			.set({ archivedAt: at, updatedAt: at })
			.where(
				and(
					eq(t.taxItems.id, itemId),
					eq(t.taxItems.updatedAt, basis),
					isNull(t.taxItems.archivedAt),
					lineWritten("tax_items", itemId, requestId, at),
				),
			)
			.returning({ id: t.taxItems.id }),
	]);
	if (isResult(done)) return done;
	const changed = done.at(1);
	return Array.isArray(changed) && changed.length > 0 ? answer : stale();
}
