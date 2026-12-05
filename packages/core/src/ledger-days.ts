/**
 * The Lynx Ledger's day columns (MR-107): one column per bank business day, where the closed days before it (a weekend,
 * a bank holiday) are folded into it, because the bank posts them then. Pure calendar math on {@link IsoDate}s:
 * nothing here reads a snapshot.
 *
 * - A column's key is its business day; its dates run from the day after the previous business day through the key.
 *   Thu Nov 26 (Thanksgiving) folds into Fri Nov 27; Sat + Sun fold into Monday; Fri Dec 25, Sat and Sun into Mon Dec 28.
 * - The ledger runs {@link LEDGER_BACK_DAYS} before today to {@link LEDGER_AHEAD_DAYS} after it (the dashboard's "Pick a
 *   day" range). Its first column is the one holding the earliest day, its last the one holding the latest.
 * - Five columns show on a wide screen, centred on the focus column (two each side) and held inside the ledger's ends.
 */

import {
	businessDayOnOrAfter,
	businessDaysBetween,
	nextBusinessDay,
	previousBusinessDay,
} from "./bank-calendar.ts";
import { addDays, daysBetween, type IsoDate } from "./dates.ts";
import { PICK_DAY_AHEAD_DAYS, PICK_DAY_BACK_DAYS } from "./partner.ts";

/** How far back the ledger goes, in days (the dashboard's "Pick a day" range). */
export const LEDGER_BACK_DAYS = PICK_DAY_BACK_DAYS;
/** How far ahead the ledger goes, in days. */
export const LEDGER_AHEAD_DAYS = PICK_DAY_AHEAD_DAYS;
/** How many columns a wide screen shows: today in the middle, two each side. */
export const LEDGER_COLUMNS = 5;

/** The columns on each side of the middle one. */
const SIDE_COLUMNS = (LEDGER_COLUMNS - 1) / 2;

/** The key of the column that holds `date`: the date itself on a business day, else the next business day. */
export function columnKeyOf(date: IsoDate): IsoDate {
	return businessDayOnOrAfter(date);
}

/** The dates a column holds, earliest first: the closed days before its key, then the key. Never empty. */
export function columnDatesOf(key: IsoDate): IsoDate[] {
	const first = addDays(previousBusinessDay(key), 1);
	return Array.from({ length: daysBetween(first, key) + 1 }, (_, i) => addDays(first, i));
}

/** The key `steps` columns after `key` (before it when negative). `key` must be a business day. */
export function stepColumns(key: IsoDate, steps: number): IsoDate {
	let at = key;
	for (let i = 0; i < Math.abs(steps); i++) at = steps > 0 ? nextBusinessDay(at) : previousBusinessDay(at);
	return at;
}

/** The ledger's earliest and latest day for a `today`, and the keys of its first and last column. */
export interface LedgerRange {
	readonly min: IsoDate;
	readonly max: IsoDate;
	readonly firstKey: IsoDate;
	readonly lastKey: IsoDate;
	/** How many columns the ledger has, first through last. */
	readonly count: number;
}

export function ledgerRange(today: IsoDate): LedgerRange {
	const min = addDays(today, -LEDGER_BACK_DAYS);
	const max = addDays(today, LEDGER_AHEAD_DAYS);
	const firstKey = columnKeyOf(min);
	const lastKey = columnKeyOf(max);
	return { min, max, firstKey, lastKey, count: businessDaysBetween(firstKey, lastKey) + 1 };
}

/** A date held inside the ledger's days: the earliest or latest when it is outside. */
export function clampToRange(date: IsoDate, range: LedgerRange): IsoDate {
	if (daysBetween(date, range.min) > 0) return range.min;
	if (daysBetween(range.max, date) > 0) return range.max;
	return date;
}

/** Where a column sits among the ledger's columns, 0 for the first. */
export const columnIndex = (key: IsoDate, range: LedgerRange): number =>
	businessDaysBetween(range.firstKey, key);

/** The five columns on show for a focus column, as keys, and the focus column's place among them. */
export interface LedgerWindow {
	readonly keys: readonly IsoDate[];
	/** Index of the focus column within `keys` (0 to 4). */
	readonly focusAt: number;
	/** The focus column's index among all the ledger's columns. */
	readonly focusIndex: number;
	/** The index of the first column on show. */
	readonly firstIndex: number;
}

/**
 * The window for a focus key: the focus in the middle, unless it is within two columns of an end of the ledger, where the
 * window stops at that end and the focus sits off-centre.
 */
export function ledgerWindow(focusKey: IsoDate, range: LedgerRange): LedgerWindow {
	const focusIndex = columnIndex(focusKey, range);
	const centre = Math.min(Math.max(focusIndex, SIDE_COLUMNS), range.count - 1 - SIDE_COLUMNS);
	const firstIndex = centre - SIDE_COLUMNS;
	return {
		keys: Array.from({ length: LEDGER_COLUMNS }, (_, i) => stepColumns(range.firstKey, firstIndex + i)),
		focusAt: focusIndex - firstIndex,
		focusIndex,
		firstIndex,
	};
}
