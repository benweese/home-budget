/**
 * The Lynx Ledger's day columns (MR-107): one column per day, except that a run of closed days (a weekend, a bank
 * holiday, a holiday next to a weekend) is folded into the next business day once the run is done with: that day has
 * come and every line on the run's days has posted, because the bank posts them then. While the run is ahead, under
 * way, or still has a line that hasn't posted, each closed day is a column of its own. Pure calendar math on
 * {@link IsoDate}s: nothing here reads a snapshot.
 *
 * - A column's key is its last day. Thu Nov 26 (Thanksgiving) folds into Fri Nov 27 and Sat + Sun fold into Monday
 *   when they are done with; until then each is a column of its own, and so is every closed day after today.
 * - The ledger runs {@link LEDGER_BACK_DAYS} before today to {@link LEDGER_AHEAD_DAYS} after it (the dashboard's "Pick a
 *   day" range). Its first column is the one holding the earliest day, its last the one holding the latest.
 * - Five columns show on a wide screen, centred on the focus column (two each side) and held inside the ledger's ends.
 */

import { businessDayOnOrAfter, isBankClosed } from "./bank-calendar.ts";
import type { EntryStatus } from "./entries.ts";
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

/** What decides which closed days fold: today, and the closed days that still have a line that hasn't posted. */
export interface ColumnRules {
	readonly today: IsoDate;
	/** Closed days with an entry that isn't Posted: their run stays open, each day a column of its own. */
	readonly openDays: ReadonlySet<IsoDate>;
}

/** The rules for a `today` and the entries the ledger holds (any that has a day and a status). */
export function columnRules(
	today: IsoDate,
	entries: readonly { readonly date: IsoDate; readonly status: EntryStatus }[],
): ColumnRules {
	const openDays = new Set<IsoDate>();
	for (const e of entries) if (e.status !== "posted" && isBankClosed(e.date)) openDays.add(e.date);
	return { today, openDays };
}

/** Every day of the run of closed days that `date` (a closed day) is in, earliest first, and the business day after it. */
function runOf(date: IsoDate): { readonly days: IsoDate[]; readonly next: IsoDate } {
	let first = date;
	while (isBankClosed(addDays(first, -1))) first = addDays(first, -1);
	const next = businessDayOnOrAfter(date);
	return { days: Array.from({ length: daysBetween(first, next) }, (_, i) => addDays(first, i)), next };
}

/**
 * True when `date` is a closed day that sits inside the next business day's column: the run it is in is done with,
 * that is, `today` has reached the business day the bank posts it on and none of the run's days has a line that
 * hasn't posted. A closed day still ahead, in the weekend now under way, or in a run with an open line, is a column
 * of its own.
 */
export function isFolded(date: IsoDate, rules: ColumnRules): boolean {
	if (!isBankClosed(date)) return false;
	const run = runOf(date);
	return daysBetween(run.next, rules.today) >= 0 && !run.days.some((d) => rules.openDays.has(d));
}

/** The key of the column that holds `date`: the date itself, or the next business day when it is folded into it. */
export function columnKeyOf(date: IsoDate, rules: ColumnRules): IsoDate {
	return isFolded(date, rules) ? businessDayOnOrAfter(date) : date;
}

/** The dates a column holds, earliest first: the folded closed days before its key, then the key. Never empty. */
export function columnDatesOf(key: IsoDate, rules: ColumnRules): IsoDate[] {
	const dates = [key];
	for (let d = addDays(key, -1); isFolded(d, rules); d = addDays(d, -1)) dates.unshift(d);
	return dates;
}

/** The key `steps` columns after `key` (before it when negative). `key` must be a column's key. */
export function stepColumns(key: IsoDate, steps: number, rules: ColumnRules): IsoDate {
	let at = key;
	for (let i = 0; i < Math.abs(steps); i++) {
		// A column's key is its last day, so the next column holds the day after it, and the one before ends the day
		// before this column's first.
		at = steps > 0 ? columnKeyOf(addDays(at, 1), rules) : addDays(columnDatesOf(at, rules).at(0) ?? at, -1);
	}
	return at;
}

/** How many columns lie after `from` up to and including `to` (both keys, `to` not before `from`). */
function columnsBetween(from: IsoDate, to: IsoDate, rules: ColumnRules): number {
	let count = 0;
	for (let d = addDays(from, 1); daysBetween(d, to) >= 0; d = addDays(d, 1)) {
		if (!isFolded(d, rules)) count++;
	}
	return count;
}

/** The ledger's earliest and latest day for a `today`, and the keys of its first and last column. */
export interface LedgerRange {
	/** What the columns were worked out for: it decides which closed days are folded in. */
	readonly rules: ColumnRules;
	readonly min: IsoDate;
	readonly max: IsoDate;
	readonly firstKey: IsoDate;
	readonly lastKey: IsoDate;
	/** How many columns the ledger has, first through last. */
	readonly count: number;
}

/** The first and last columns the Ledger can show, and how many there are, both included (MR-107). */
export function ledgerRange(rules: ColumnRules): LedgerRange {
	const { today } = rules;
	const min = addDays(today, -LEDGER_BACK_DAYS);
	const max = addDays(today, LEDGER_AHEAD_DAYS);
	const firstKey = columnKeyOf(min, rules);
	const lastKey = columnKeyOf(max, rules);
	return { rules, min, max, firstKey, lastKey, count: columnsBetween(firstKey, lastKey, rules) + 1 };
}

/** A date held inside the ledger's days: the earliest or latest when it is outside. */
export function clampToRange(date: IsoDate, range: LedgerRange): IsoDate {
	if (daysBetween(date, range.min) > 0) return range.min;
	if (daysBetween(range.max, date) > 0) return range.max;
	return date;
}

/** Where a column sits among the ledger's columns, 0 for the first. */
export const columnIndex = (key: IsoDate, range: LedgerRange): number =>
	columnsBetween(range.firstKey, key, range.rules);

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
		keys: Array.from({ length: LEDGER_COLUMNS }, (_, i) =>
			stepColumns(range.firstKey, firstIndex + i, range.rules),
		),
		focusAt: focusIndex - firstIndex,
		focusIndex,
		firstIndex,
	};
}
