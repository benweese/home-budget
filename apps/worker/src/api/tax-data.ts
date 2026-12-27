/**
 * What the Taxes page reads (MR-446 to MR-453): the tax years, one year's forms as saved, the one before it (for "new this year"),
 * and the page for the caller's role. The rules and the words are core's (`taxesPage`); this file only reads rows.
 *
 * Both people read the checklist (forms, status, where each lives, reminders) and the year's typed result (MR-454). **Only the admin
 * gets the numbers copied off the forms** (MR-453): a Member's answer is stripped of every box value here, on the server
 * (`taxesSnapshotFor`; the page's worksheet is admin only), not just hidden by the web page. Only the admin writes (`tax-writes.ts`).
 * The numbers are the household's own tax data: they leave only in an admin's answer, never in an audit line or a log.
 */

import {
	parseIsoDate,
	taxesPage,
	taxesSnapshotFor,
	taxResultCheck,
	type TaxItem,
	type TaxPerson,
	type TaxesSnapshot,
	type TaxYearData,
} from "@home-budget/core";
import { taxValuesSchema, type TaxesResponse, type TaxMeta } from "@home-budget/core/wire";
import { and, asc, inArray, isNull } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";

type YearRow = typeof t.taxYears.$inferSelect;
type ItemRow = typeof t.taxItems.$inferSelect;

/** A year's id for the tax year, and its items' ids go by `tax-item-<request id>`: made from the request, so a repeat can only insert once. */
export const taxYearIdFor = (requestId: string): string => `tax-year-${requestId}`;
/**
 * A tax form's id, made from the request id (and its position `n` when one press adds several) so a repeat only
 * inserts once.
 */
export const taxItemIdFor = (requestId: string, n?: number): string =>
	n === undefined ? `tax-item-${requestId}` : `tax-item-${requestId}-${String(n)}`;

/** Every tax year's row (an archived one too: its year is taken), oldest first. */
export const loadTaxYearRows = (db: Db): Promise<YearRow[]> =>
	db.select().from(t.taxYears).orderBy(asc(t.taxYears.year));

/** The live forms of the given years (archived ones never come back), in the order each year's list shows them. */
export const loadTaxItemRows = (db: Db, yearIds: readonly string[]): Promise<ItemRow[]> =>
	yearIds.length === 0
		? Promise.resolve([])
		: db
				.select()
				.from(t.taxItems)
				.where(and(inArray(t.taxItems.yearId, [...yearIds]), isNull(t.taxItems.archivedAt)))
				.orderBy(asc(t.taxItems.position), asc(t.taxItems.createdAt), asc(t.taxItems.id));

/** The people a form can be held by: everyone with a login (the children's forms are the household's). */
export async function loadTaxPeople(db: Db): Promise<TaxPerson[]> {
	const rows = await db
		.select({ id: t.people.id, name: t.people.name, role: t.people.role })
		.from(t.people)
		.where(isNull(t.people.archivedAt))
		.orderBy(asc(t.people.id));
	return rows.filter((row) => row.role !== null).map((row) => ({ id: row.id, name: row.name }));
}

/** A row as core's item: the numbers parsed back (a row whose JSON no longer fits the wire shape shows without numbers, never a guess). */
export function taxItemOfRow(row: ItemRow): TaxItem {
	const parsed = row.valuesJson === null ? undefined : taxValuesSchema.safeParse(safeJson(row.valuesJson));
	return {
		id: row.id,
		formKind: row.formKind,
		label: row.label,
		holder: row.holder,
		status: row.status,
		whereItLives: row.whereItLives,
		carriedFrom: row.carriedFrom,
		...(parsed?.success === true ? { values: parsed.data } : {}),
	};
}

function safeJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

/** A year's typed result, when it has one and the row still passes core's check (a row that doesn't shows no result, never a guess). */
function resultOfRow(row: YearRow): Pick<TaxYearData, "result"> {
	if (row.resultKind === null || row.resultCents === null) return {};
	const checked = taxResultCheck({ kind: row.resultKind, cents: row.resultCents });
	return checked.ok ? { result: checked.result } : {};
}

/** What the page needs to write one row back. */
export const taxMetaOf = (row: Pick<YearRow | ItemRow, "updatedAt">): TaxMeta => ({ basis: row.updatedAt });

/** The newest year that is before `taxYear`, set aside or not (the one a new year copies and "new this year" compares with). */
export const earlierYearOf = (years: readonly YearRow[], taxYear: number): YearRow | undefined =>
	years
		.filter((row) => row.year < taxYear)
		.reduce<YearRow | undefined>(
			(best, row) => (best === undefined || row.year > best.year ? row : best),
			undefined,
		);

/** Reads everything the page needs, fresh, for one viewer. `taxYear` left out shows the newest year. */
export async function loadTaxesResponse(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	taxYear?: number,
): Promise<TaxesResponse> {
	const [allYears, people] = await Promise.all([loadTaxYearRows(db), loadTaxPeople(db)]);
	const years = allYears.filter((row) => row.archivedAt === null);
	const archivedYears = allYears.filter((row) => row.archivedAt !== null);
	const newest = years.reduce<YearRow | undefined>(
		(best, row) => (best === undefined || row.year > best.year ? row : best),
		undefined,
	);
	// The newest live year is shown when none is asked for; a year that is set aside is shown only when it is asked for.
	const shown = taxYear === undefined ? newest : allYears.find((row) => row.year === taxYear);
	const prior = shown === undefined ? undefined : earlierYearOf(allYears, shown.year);
	const itemRows = await loadTaxItemRows(
		db,
		[shown?.id, prior?.id].filter((id): id is string => id !== undefined),
	);
	const itemsOf = (year: YearRow): ItemRow[] => itemRows.filter((row) => row.yearId === year.id);
	const yearData: TaxYearData | undefined =
		shown === undefined
			? undefined
			: {
					taxYear: shown.year,
					...(shown.archivedAt === null ? {} : { archived: true }),
					...(shown.appointmentDate === null ? {} : { appointmentDate: parseIsoDate(shown.appointmentDate) }),
					...resultOfRow(shown),
					items: itemsOf(shown).map(taxItemOfRow),
					...(prior === undefined ? {} : { priorItems: itemsOf(prior).map(taxItemOfRow) }),
				};
	const snapshot: TaxesSnapshot = {
		years: years.map((row) => row.year),
		...(archivedYears.length === 0 ? {} : { archivedYears: archivedYears.map((row) => row.year) }),
		...(yearData === undefined ? {} : { year: yearData }),
		people,
	};
	const role = viewer.role === "admin" ? "admin" : "member";
	return {
		// The page is worked out from the whole snapshot (it holds no box value itself); a member's snapshot is then stripped of
		// every box value, here, before it can leave.
		snapshot: taxesSnapshotFor(snapshot, role),
		page: taxesPage(snapshot, role, clock.today),
		items: Object.fromEntries(
			(shown === undefined ? [] : itemsOf(shown)).map((row) => [row.id, taxMetaOf(row)]),
		),
		yearMeta: shown === undefined ? null : taxMetaOf(shown),
	};
}
