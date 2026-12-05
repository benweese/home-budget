/**
 * Reading a month tab of the download. A month tab is a grid: one column per day of the month, row 1 holds the day
 * numbers, the rows below hold one amount per cell (the note typed on the cell says what it was), and four summary
 * rows sit under the amounts: a markers row (weekend / holiday / payday labels), the opening balance plus the day's
 * money in, the day's money out, and the end-of-day balance. The first amount cell of the first column is the
 * balance carried over from the month before, not an entry.
 *
 * A cell's look says where an amount stands: a dark fill = cleared (posted at the bank), an underline = added by
 * reconcile, a light yellow fill = the amount was changed to the bank's. The download has no hidden row tags, so the
 * summary rows are found by their formulas, or, where the download kept values only, at the old fixed rows.
 */

import { parseIsoDate, type IsoDate } from "../dates.ts";
import {
	addressOf,
	cellAt,
	exactCents,
	isBlank,
	isCommentThread,
	sheetExtent,
	type Cell,
	type Sheet,
} from "./workbook.ts";

const MONTHS = [
	"january",
	"february",
	"march",
	"april",
	"may",
	"june",
	"july",
	"august",
	"september",
	"october",
	"november",
	"december",
] as const;

/** A tab's year and month when its name is a month ("December 2026", "Dec 2026", "sept 2026"), else undefined. */
export function monthOfTabName(name: string): { year: number; monthIndex: number } | undefined {
	const match = /^\s*([A-Za-z]+)\.?\s+(\d{4})\s*$/.exec(name);
	if (!match) return undefined;
	const word = (match[1] ?? "").toLowerCase();
	const monthIndex = MONTHS.findIndex((m) => m === word || (word.length >= 3 && m.startsWith(word)));
	if (monthIndex === -1) return undefined;
	return { year: Number(match[2]), monthIndex };
}

/** "March 2026": a month as a tab is named. */
export const monthLabel = (year: number, monthIndex: number): string => {
	const word = MONTHS.at(monthIndex) ?? "";
	return `${word.charAt(0).toUpperCase()}${word.slice(1)} ${String(year)}`;
};

const MONTH_WORD =
	/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;
const YEAR = /\b(?:19|20)\d{2}\b/;
const NUMERIC_MONTH_YEAR = /\b\d{1,2}\s*[/-]\s*(?:19|20)\d{2}\b/;

/**
 * True when a tab's name looks like it names a month and a year ("Oct 2025 (old)", "Dec-2026", "12/2026") whether or
 * not {@link monthOfTabName} reads it. A tab that looks like one and isn't read must be said, never ignored.
 */
export const looksLikeMonthTab = (name: string): boolean =>
	(MONTH_WORD.test(name) && YEAR.test(name)) || NUMERIC_MONTH_YEAR.test(name);

/** How many days a month has. */
export function daysInMonth(year: number, monthIndex: number): number {
	return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

/** `'YYYY-MM-DD'` for a day of a month. */
export function monthDay(year: number, monthIndex: number, day: number): IsoDate {
	return parseIsoDate(
		`${String(year).padStart(4, "0")}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
	);
}

/** Where a tab's rows sit. */
export interface MonthLayout {
	/** First amount row (row 1 is the day header). */
	readonly txStart: number;
	/** Last amount row. */
	readonly txEnd: number;
	readonly markers?: number;
	readonly income: number;
	readonly expense: number;
	readonly eod: number;
	/** How the rows were found. */
	readonly found: "formulas" | "old fixed rows";
}

/** The look of a cell, as read from its fill and font. */
export type FillKind = "none" | "dark" | "yellow" | "other";

/** What the colour of a fill means: `dark` = cleared, `yellow` = amount changed to the bank's. */
export function classifyFill(rgb: string | undefined): FillKind {
	if (rgb === undefined) return "none";
	const m = /^([0-9A-F]{2})([0-9A-F]{2})([0-9A-F]{2})$/i.exec(rgb);
	if (!m) return "other";
	const r = parseInt(m[1] ?? "0", 16);
	const g = parseInt(m[2] ?? "0", 16);
	const b = parseInt(m[3] ?? "0", 16);
	const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
	if (Math.min(r, g, b) >= 0xf5) return "none";
	if (luminance < 0.4) return "dark";
	if (r >= 0xd0 && g >= 0xd0 && r - b >= 0x30) return "yellow";
	return "other";
}

/** A non-blank cell in an amount slot of a month tab. */
export interface GridCell {
	/** `B3`. */
	readonly address: string;
	readonly row: number;
	readonly day: number;
	readonly date: IsoDate;
	readonly cell: Cell;
	readonly fill: FillKind;
	readonly underline: boolean;
	readonly italic: boolean;
	/** The cell's own note; empty when the cell holds a comment thread instead (never read, see `isCommentThread`). */
	readonly note: string;
	/** True when the cell's note slot held a comment thread: it was left out of `note`. */
	readonly thread?: boolean;
	/** The amount in cents when the cell holds a non-zero number. */
	readonly cents?: number;
	/** Why the number can't be an amount (a fraction of a cent, too big), in words. */
	readonly problem?: string;
}

/** A non-blank cell in an amount row but past the month's last day: no day to put it on. */
export interface OutsideCell {
	readonly address: string;
	readonly row: number;
	readonly col: number;
	readonly cell: Cell;
}

/** A month tab, read. */
export interface MonthTab {
	readonly tab: string;
	readonly year: number;
	readonly monthIndex: number;
	readonly days: number;
	readonly layout: MonthLayout;
	/** The balance carried over from the month before, in cents, when the tab has one. */
	readonly openingCents?: number;
	/** The end-of-day balances the file holds, in cents, by day (null where blank). */
	readonly eodCents: readonly (number | null)[];
	/** Every non-blank cell in the amount rows, reading order (day, then row), carry-over excluded. */
	readonly cells: readonly GridCell[];
	/** Non-blank cells below the summary rows: not counted by the tab's own totals. */
	readonly below: readonly GridCell[];
	/** Non-blank cells in the amount rows (or below the totals) in a column past the month's last day. */
	readonly outside: readonly OutsideCell[];
	/** Every non-blank cell the tab has in the amount rows and below the totals, carry-over excluded. */
	readonly rawCells: number;
	/** Cells the tab's own formulas count (the amount rows): the carry-over plus every number. */
	readonly summaryRows: number;
}

export interface MonthTabProblem {
	readonly tab: string;
	readonly reason: string;
}

const isNumber = (c: Cell | undefined): boolean => c !== undefined && c.kind === "number";

function formulaText(c: Cell | undefined): string {
	return (c?.formula ?? "").replace(/^=/, "");
}

/** Finds the summary rows by formula: money in has SUMIF(…,">0"), money out SUMIF(…,"<0"), the balance sits below. */
function layoutByFormulas(sheet: Sheet, days: number, lastRow: number): MonthLayout | undefined {
	const col = 2;
	let income: number | undefined;
	let expense: number | undefined;
	for (let r = 2; r <= lastRow; r++) {
		const f = formulaText(cellAt(sheet, r, col));
		if (income === undefined && /sumif/i.test(f) && /">\s*0"/.test(f)) income = r;
		else if (expense === undefined && /sumif/i.test(f) && /"<\s*0"/.test(f)) expense = r;
	}
	if (income === undefined || expense === undefined || expense !== income + 1) return undefined;
	const eod = expense + 1;
	const markerRow = income - 1;
	const hasMarkers =
		markerRow >= 3 &&
		[1, 2, 3, 4, 5, 6, 7].some((c) => {
			const m = cellAt(sheet, markerRow, c);
			return m !== undefined && m.kind === "text" && String(m.value).trim() !== "";
		});
	const txEnd = (hasMarkers ? markerRow : income) - 1;
	if (txEnd < 2) return undefined;
	return {
		txStart: 2,
		txEnd,
		...(hasMarkers ? { markers: markerRow } : {}),
		income,
		expense,
		eod,
		found: "formulas",
	};
}

/** The layout of the old tabs (no markers row): amounts in rows 2–17, then income, expense and balance. */
function layoutOld(sheet: Sheet, days: number): MonthLayout | undefined {
	const filled = [...Array(days).keys()].filter((i) => isNumber(cellAt(sheet, 20, i + 1))).length;
	if (filled < Math.ceil(days / 2)) return undefined;
	return { txStart: 2, txEnd: 17, income: 18, expense: 19, eod: 20, found: "old fixed rows" };
}

/** Is row 1 a day header: 1, 2, 3 … across the first columns? */
function hasDayHeader(sheet: Sheet, days: number): boolean {
	let seen = 0;
	for (let day = 1; day <= days; day++) {
		const c = cellAt(sheet, 1, day);
		if (c === undefined) continue;
		const n = Number(c.value);
		if (!Number.isInteger(n) || n !== day) return false;
		seen++;
	}
	return seen >= Math.min(days, 7);
}

/**
 * Reads a month tab. Returns a problem in plain words when the tab can't be read (so the import lists it instead of
 * guessing).
 */
export function readMonthTab(sheet: Sheet): MonthTab | MonthTabProblem {
	const month = monthOfTabName(sheet.name);
	if (!month) return { tab: sheet.name, reason: "the tab name isn't a month" };
	const days = daysInMonth(month.year, month.monthIndex);
	if (!hasDayHeader(sheet, days)) {
		return {
			tab: sheet.name,
			reason: "row 1 doesn't hold the day numbers 1, 2, 3, … so the grid can't be read",
		};
	}
	const extent = sheetExtent(sheet);
	const layout = layoutByFormulas(sheet, days, extent.rows) ?? layoutOld(sheet, days);
	if (!layout) {
		return {
			tab: sheet.name,
			reason:
				"the summary rows (money in, money out, end-of-day balance) weren't found, by formula or at the old rows",
		};
	}

	const toGridCell = (row: number, col: number, cell: Cell): GridCell => {
		const exact = cell.kind === "number" ? exactCents(Number(cell.value)) : 0;
		const amount = exact ?? 0;
		return {
			address: addressOf(row, col),
			row,
			day: col,
			date: monthDay(month.year, month.monthIndex, col),
			cell,
			fill: classifyFill(cell.fill),
			underline: cell.underline === true,
			italic: cell.italic === true,
			note: isCommentThread(cell.note) ? "" : (cell.note ?? "").trim(),
			...(isCommentThread(cell.note) ? { thread: true } : {}),
			...(amount === 0 ? {} : { cents: amount }),
			...(exact === undefined
				? {
						problem: `${String(cell.value)} isn't an amount in whole cents (a fraction of a cent, or too big)`,
					}
				: {}),
		};
	};

	const cells: GridCell[] = [];
	const below: GridCell[] = [];
	const outside: OutsideCell[] = [];
	let rawCells = 0;
	for (let day = 1; day <= Math.max(days, extent.cols); day++) {
		const into = (row: number, list: GridCell[]): void => {
			const cell = cellAt(sheet, row, day);
			if (cell === undefined || isBlank(cell)) return;
			if (row === layout.txStart && day === 1) return; // the balance carried over
			rawCells++;
			if (day > days) outside.push({ address: addressOf(row, day), row, col: day, cell });
			else list.push(toGridCell(row, day, cell));
		};
		for (let row = layout.txStart; row <= layout.txEnd; row++) into(row, cells);
		for (let row = layout.eod + 1; row <= extent.rows; row++) into(row, below);
	}

	const carry = cellAt(sheet, layout.txStart, 1);
	const eodCents: (number | null)[] = [];
	for (let day = 1; day <= days; day++) {
		const c = cellAt(sheet, layout.eod, day);
		eodCents.push(c !== undefined && c.kind === "number" ? (exactCents(Number(c.value)) ?? null) : null);
	}
	return {
		tab: sheet.name,
		year: month.year,
		monthIndex: month.monthIndex,
		days,
		layout,
		...(carry !== undefined && carry.kind === "number" && exactCents(Number(carry.value)) !== undefined
			? { openingCents: exactCents(Number(carry.value)) ?? 0 }
			: {}),
		eodCents,
		cells,
		below,
		outside,
		rawCells,
		summaryRows: layout.markers === undefined ? 3 : 4,
	};
}

export const isMonthTab = (x: MonthTab | MonthTabProblem): x is MonthTab => "layout" in x;
