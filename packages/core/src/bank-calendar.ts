/**
 * The bank calendar: Federal Reserve holidays, the days the bank is closed, business days and the clearing
 * weekend. Pure calendar math on {@link IsoDate}s.
 */

import { addDays, daysBetween, parseIsoDate, weekday, type IsoDate, type Weekday } from "./dates.ts";

/** Fixed-date holidays: month (1–12), day, name, first year observed. */
const FIXED_HOLIDAYS: readonly (readonly [number, number, string, number])[] = [
	[1, 1, "New Year's Day", 0],
	[6, 19, "Juneteenth", 2022],
	[7, 4, "Independence Day", 0],
	[11, 11, "Veterans Day", 0],
	[12, 25, "Christmas Day", 0],
];

/** Floating holidays: month (1–12), weekday, which one (1–4, or -1 for the last), name. */
const FLOATING_HOLIDAYS: readonly (readonly [number, Weekday, number, string])[] = [
	[1, 1, 3, "Martin Luther King Jr. Day"],
	[2, 1, 3, "Washington's Birthday"],
	[5, 1, -1, "Memorial Day"],
	[9, 1, 1, "Labor Day"],
	[10, 1, 2, "Columbus Day"],
	[11, 4, 4, "Thanksgiving Day"],
];

/** Furthest a closed-day search walks; the longest real run (a holiday next to a weekend) is three days. */
const MAX_CLOSED_RUN = 10;

function dateOf(year: number, month: number, day: number): IsoDate {
	return parseIsoDate(
		`${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
	);
}

function lastDayOfMonth(year: number, month: number): IsoDate {
	return month === 12 ? dateOf(year, 12, 31) : addDays(dateOf(year, month + 1, 1), -1);
}

/** The `n`th `day` of a month (n = -1: the last one). */
function nthWeekday(year: number, month: number, day: Weekday, n: number): IsoDate {
	if (n === -1) {
		const last = lastDayOfMonth(year, month);
		return addDays(last, -((weekday(last) - day + 7) % 7));
	}
	const first = dateOf(year, month, 1);
	return addDays(first, ((day - weekday(first) + 7) % 7) + (n - 1) * 7);
}

const holidayCache = new Map<number, ReadonlyMap<IsoDate, string>>();

/**
 * Federal Reserve bank holidays in `year`, date → name. A fixed-date holiday on a Sunday is also observed the
 * Monday after (both dates are listed); one on a Saturday isn't moved, because the Fed is open that Friday.
 */
export function bankHolidays(year: number): ReadonlyMap<IsoDate, string> {
	const cached = holidayCache.get(year);
	if (cached) return cached;
	const out = new Map<IsoDate, string>();
	for (const [month, day, name, since] of FIXED_HOLIDAYS) {
		if (year < since) continue;
		const date = dateOf(year, month, day);
		out.set(date, name);
		if (weekday(date) === 0) out.set(addDays(date, 1), `${name} (observed)`);
	}
	for (const [month, day, n, name] of FLOATING_HOLIDAYS) {
		out.set(nthWeekday(year, month, day, n), name);
	}
	holidayCache.set(year, out);
	return out;
}

/** The bank holiday's name on `date`, or `undefined` on an ordinary day. */
export function bankHolidayName(date: IsoDate): string | undefined {
	return bankHolidays(Number(date.slice(0, 4))).get(date);
}

/** True when the bank is closed: Saturday, Sunday or a bank holiday. */
export function isBankClosed(date: IsoDate): boolean {
	const day = weekday(date);
	return day === 6 || day === 0 || bankHolidayName(date) !== undefined;
}

/** True on a business day: Monday to Friday, not a bank holiday. */
export function isBusinessDay(date: IsoDate): boolean {
	return !isBankClosed(date);
}

/**
 * True on a clearing-weekend day: Saturday, Sunday, Monday (weekend card purchases clear then) or a bank
 * holiday.
 */
export function isClearingWeekend(date: IsoDate): boolean {
	return weekday(date) === 1 || isBankClosed(date);
}

function walkToBusinessDay(date: IsoDate, step: 1 | -1): IsoDate {
	let d = date;
	for (let i = 0; i < MAX_CLOSED_RUN; i++) {
		if (isBusinessDay(d)) return d;
		d = addDays(d, step);
	}
	throw new RangeError(`No business day within ${String(MAX_CLOSED_RUN)} days of ${date}`);
}

/** `date` if it's a business day, else the closest business day before it (may be in an earlier month). */
export function businessDayOnOrBefore(date: IsoDate): IsoDate {
	return walkToBusinessDay(date, -1);
}

/** `date` if it's a business day, else the closest business day after it (may be in a later month). */
export function businessDayOnOrAfter(date: IsoDate): IsoDate {
	return walkToBusinessDay(date, 1);
}

/** The first business day after `date`. */
export function nextBusinessDay(date: IsoDate): IsoDate {
	return walkToBusinessDay(addDays(date, 1), 1);
}

/** The last business day before `date`. */
export function previousBusinessDay(date: IsoDate): IsoDate {
	return walkToBusinessDay(addDays(date, -1), -1);
}

/** Business days `d` with `from < d ≤ to`; 0 when `to` isn't after `from`. */
export function businessDaysBetween(from: IsoDate, to: IsoDate): number {
	let count = 0;
	const span = daysBetween(from, to);
	for (let i = 1; i <= span; i++) {
		if (isBusinessDay(addDays(from, i))) count++;
	}
	return count;
}
