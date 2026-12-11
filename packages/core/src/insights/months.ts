/**
 * Calendar months for Insights, as plain integer math on `YYYY-MM` keys and `IsoDate`s. A moment becomes a day only in the
 * household's time zone (`dateInZone`), so a daylight-saving change can never move a day into the wrong month.
 */

import { addDays, parseIsoDate, type IsoDate } from "../dates.ts";

/** A calendar month: `2026-12`. */
export type MonthKey = string;

const MONTH_NAMES = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
] as const;

/** The month a day is in: `2026-12-03` is `2026-12`. */
export const monthOf = (date: IsoDate): MonthKey => date.slice(0, 7);

/** The day of the month: `2026-12-03` is 3. */
export const dayOfMonth = (date: IsoDate): number => Number(date.slice(8, 10));

const partsOf = (month: MonthKey): { year: number; index: number } => ({
	year: Number(month.slice(0, 4)),
	index: Number(month.slice(5, 7)) - 1,
});

const keyOf = (year: number, index: number): MonthKey =>
	`${String(year).padStart(4, "0")}-${String(index + 1).padStart(2, "0")}`;

/** The first day of a month. */
export const monthStart = (month: MonthKey): IsoDate => parseIsoDate(`${month}-01`);

/** The month `n` months after `month` (before, when `n` is negative). */
export function addMonths(month: MonthKey, n: number): MonthKey {
	const { year, index } = partsOf(month);
	const total = year * 12 + index + n;
	return keyOf(Math.floor(total / 12), ((total % 12) + 12) % 12);
}

/** How many days a month has (28 to 31). */
export function daysInMonth(month: MonthKey): number {
	const next = addMonths(month, 1);
	return dayOfMonth(addDays(monthStart(next), -1));
}

/** "December 2026". */
export function insightMonthLabel(month: MonthKey): string {
	const { year, index } = partsOf(month);
	return `${MONTH_NAMES.at(index) ?? ""} ${String(year)}`;
}

/** "December": the month's name alone. */
export function monthName(month: MonthKey): string {
	return MONTH_NAMES.at(partsOf(month).index) ?? "";
}

/** "Dec": three letters, for a narrow label. */
export const monthShort = (month: MonthKey): string => monthName(month).slice(0, 3);

/** `a` is before `b` (months compare as text because they are zero-padded). */
export const monthBefore = (a: MonthKey, b: MonthKey): boolean => a < b;
