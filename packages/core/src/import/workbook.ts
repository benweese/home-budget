/**
 * The shape of a spreadsheet download once it has been read: tabs of cells, each with its value, its note and the
 * marks on it (fill colour, underline, italic). Reading a file into this shape is the script's job (it needs the
 * file system and a zip reader); everything after that is pure and lives here.
 */

import { addDays, isIsoDate, parseIsoDate, type IsoDate } from "../dates.ts";

/** What kind of value a cell holds. A date is a number the file formats as a date. */
export type CellKind = "number" | "text" | "bool" | "date" | "error";

export interface Cell {
	readonly kind: CellKind;
	/** Numbers and dates (a date's serial number); text; booleans as 0 / 1; an error's text. */
	readonly value: number | string;
	/** The formula, when the cell has one (its cached value is `value`). */
	readonly formula?: string;
	/** The note typed on the cell. */
	readonly note?: string;
	/** Background colour as six upper-case hex digits, when the cell has a fill. */
	readonly fill?: string;
	readonly underline?: boolean;
	readonly italic?: boolean;
	readonly bold?: boolean;
	/** Font colour as six upper-case hex digits, when it isn't the default. */
	readonly fontColor?: string;
}

/**
 * True when a cell's note is really a comment thread. A spreadsheet writes a thread into the note slot as a
 * placeholder line ("[Threaded comment]", "Your version of Excel allows you to read this threaded comment…") followed
 * by every comment and reply. A thread holds other people's words (names, mentions with email addresses), so it is
 * never an entry's note.
 */
export const isCommentThread = (note: string | undefined): boolean =>
	note !== undefined && /^\s*\[threaded comment\]|read this threaded comment/i.test(note);

/** A tab. Cells are sparse and keyed by {@link cellKey}; rows and columns count from 1. */
export interface Sheet {
	readonly name: string;
	readonly cells: ReadonlyMap<number, Cell>;
}

/** A whole download: its tabs in file order, and when the file says it was last saved. */
export interface Workbook {
	readonly sheets: readonly Sheet[];
	/** The file's own "last modified" moment (ISO, UTC), when it has one. */
	readonly savedAt?: string;
	/** True when the file counts dates from 1904 (the default is 1900). */
	readonly dates1904?: boolean;
	/** How many formula cells have no saved value (a download that was never opened and saved again). */
	readonly formulasWithoutValues?: number;
	/** How many cells had no usable address, so the reader couldn't place them (they were not read). */
	readonly cellsWithoutAddress?: number;
}

const ROW_STRIDE = 100_000;

/** The map key of a cell. */
export const cellKey = (row: number, col: number): number => row * ROW_STRIDE + col;

export const cellAt = (sheet: Sheet, row: number, col: number): Cell | undefined =>
	sheet.cells.get(cellKey(row, col));

/** Builds a tab from `[row, col, cell]` triples (the file reader and the fixture builder use it). */
export function makeSheet(name: string, cells: Iterable<readonly [number, number, Cell]>): Sheet {
	const map = new Map<number, Cell>();
	for (const [row, col, cell] of cells) map.set(cellKey(row, col), cell);
	return { name, cells: map };
}

/** The last used row and column of a tab (0 when it is empty). */
export function sheetExtent(sheet: Sheet): { rows: number; cols: number } {
	let rows = 0;
	let cols = 0;
	for (const key of sheet.cells.keys()) {
		rows = Math.max(rows, Math.floor(key / ROW_STRIDE));
		cols = Math.max(cols, key % ROW_STRIDE);
	}
	return { rows, cols };
}

/** Column number (1 = A) to its letters. */
export function columnLetters(col: number): string {
	let n = col;
	let out = "";
	while (n > 0) {
		const r = (n - 1) % 26;
		out = String.fromCharCode(65 + r) + out;
		n = (n - r - 1) / 26;
	}
	return out;
}

/** Letters to a column number: `A` = 1, `AA` = 27. */
export function columnNumber(letters: string): number {
	let n = 0;
	for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
	return n;
}

/** A cell's address as people read it: `B3`. */
export const addressOf = (row: number, col: number): string => `${columnLetters(col)}${String(row)}`;

/** True when a cell holds nothing a person typed: no value (or only spaces) and no note. */
export function isBlank(cell: Cell | undefined): boolean {
	if (cell === undefined) return true;
	if (cell.note !== undefined && cell.note.trim() !== "") return false;
	return cell.kind === "text" && String(cell.value).trim() === "";
}

/** A cell's text: numbers as written, dates as their day, blank as an empty string. */
export function textOf(cell: Cell | undefined, dates1904 = false): string {
	if (cell === undefined) return "";
	if (cell.kind === "date") return serialToDate(Number(cell.value), dates1904) ?? String(cell.value);
	if (cell.kind === "number") return String(cell.value);
	return String(cell.value).trim();
}

const EPOCH_1900 = parseIsoDate("1899-12-30");
const EPOCH_1904 = parseIsoDate("1904-01-01");

/**
 * An Excel serial number as a calendar day. The part after the point (the time of day) is dropped: a spreadsheet
 * stores wall-clock time in its own time zone, so the day it shows is the day written here. Undefined for a
 * number that is no real date.
 */
export function serialToDate(serial: number, dates1904 = false): IsoDate | undefined {
	if (!Number.isFinite(serial) || serial < (dates1904 ? 0 : 1) || serial > 2_958_465) return undefined;
	// A day a hair short of the next one (a spreadsheet's rounding noise) is the next day.
	const whole = Math.floor(serial + 5e-9);
	// The 1900 system counts a leap day that never happened (serial 60): days before it are one day off.
	const days = dates1904 ? whole : whole < 60 ? whole + 1 : whole;
	const date = addDays(dates1904 ? EPOCH_1904 : EPOCH_1900, days);
	return isIsoDate(date) ? date : undefined;
}

/** A calendar day as an Excel serial number (1900 system), for building fixtures. */
export function dateToSerial(date: IsoDate): number {
	const days = Math.round(
		(Date.parse(`${date}T00:00:00Z`) - Date.parse("1899-12-30T00:00:00Z")) / 86_400_000,
	);
	return days < 61 ? days - 1 : days;
}

/** The cents in a dollar amount, rounded (a spreadsheet keeps dollars as floating point). */
export const toCents = (dollars: number): number => Math.round(dollars * 100);

/**
 * The cents in a dollar amount when it is a whole number of cents and small enough to count exactly; undefined for
 * a fraction of a cent (1.005) or a number too big to be an amount.
 */
export function exactCents(dollars: number): number | undefined {
	const scaled = dollars * 100;
	const cents = Math.round(scaled);
	if (!Number.isFinite(scaled) || Math.abs(scaled - cents) > 1e-6 || !Number.isSafeInteger(cents))
		return undefined;
	return cents;
}

/**
 * The digits of an amount written as text, and whether it is negative. Only the usual spellings: an optional minus
 * or parentheses (for a negative), an optional `$`, then digits with either no commas or commas that stand for
 * thousands (`1,234.50`), then an optional decimal part. Anything else ("12,50", "1,2,3", "(-5)") is undefined,
 * never guessed.
 */
export function moneyText(raw: string): { readonly negative: boolean; readonly plain: string } | undefined {
	let t = raw.trim();
	let negative = false;
	const paren = /^\((.*)\)$/.exec(t);
	if (paren?.[1] !== undefined) {
		t = paren[1];
		negative = true;
	}
	const signed = (): boolean => {
		if (!t.startsWith("-")) return true;
		if (negative) return false;
		negative = true;
		t = t.slice(1);
		return true;
	};
	if (!signed()) return undefined;
	if (t.startsWith("$")) t = t.slice(1);
	if (!signed()) return undefined;
	// eslint-disable-next-line security/detect-unsafe-regex -- anchored and bounded; runs on one short amount
	if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(t)) return undefined;
	return { negative, plain: t.replaceAll(",", "") };
}
