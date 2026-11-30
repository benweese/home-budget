/**
 * The mortgage pot and the lock window. The pot is money set aside for the mortgage: set-asides − borrows +
 * paybacks over the current cycle (the calendar month, day 1 through the day), never the raw trust balance. The
 * mortgage is paid from the pot at the month boundary, so each month starts at 0. The lock window runs from the
 * month's last mortgage paycheck to the day before next month's first, when the pot can't cover a dip.
 *
 * Which entries are set-asides, borrows or paybacks comes from the money-movement rules, before these run.
 */

import { addDays, daysBetween, type IsoDate } from "./dates.ts";
import type { Occurrence } from "./schedule.ts";

/** What an entry is to the pot. */
export type MortgageKind = "set-aside" | "borrow" | "payback";

/** An entry that touches the pot, at its entry amount (integer cents: set-asides and paybacks negative). */
export interface MortgageEntry {
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly kind: MortgageKind;
}

const month = (date: IsoDate): string => date.slice(0, 7);

/**
 * Mortgage paydays a shift moved into another month: actual date → scheduled date. A set-aside on that actual
 * date counts toward the scheduled date's month (a 30th paycheck shifted to the 1st still funds the month it was
 * for). A date is only listed when every mortgage paycheck landing there was scheduled in the same other month;
 * mixed dates stay where they are.
 *
 * @param paydays The mortgage paychecks' occurrences ({@link scheduledDates} of each mortgage paycheck).
 */
export function mortgagePaydayShifts(paydays: readonly Occurrence[]): Map<IsoDate, IsoDate> {
	const byActual = new Map<IsoDate, IsoDate[]>();
	for (const { actual, scheduled } of paydays)
		byActual.set(actual, [...(byActual.get(actual) ?? []), scheduled]);
	const shifts = new Map<IsoDate, IsoDate>();
	for (const [actual, scheduled] of byActual) {
		const sorted = [...scheduled].sort((a, b) => daysBetween(b, a));
		const first = sorted[0];
		if (first === undefined) continue;
		const sameMonth = sorted.every((s) => month(s) === month(first));
		if (sameMonth && month(first) !== month(actual)) shifts.set(actual, first);
	}
	return shifts;
}

/**
 * The pot on `day`: −(sum of pot entries) from the 1st of `day`'s month through `day`, in cents. A set-aside on
 * a shifted mortgage payday counts on the paycheck's scheduled date ({@link mortgagePaydayShifts}); borrows,
 * paybacks and set-asides on other days count on their own date.
 */
export function mortgagePot(
	entries: readonly MortgageEntry[],
	day: IsoDate,
	shifts: ReadonlyMap<IsoDate, IsoDate> = new Map(),
): number {
	let sum = 0;
	for (const entry of entries) {
		if (!Number.isSafeInteger(entry.amountCents)) {
			throw new RangeError(`amountCents must be whole cents: ${String(entry.amountCents)}`);
		}
		const countsOn = (entry.kind === "set-aside" ? shifts.get(entry.date) : undefined) ?? entry.date;
		if (month(countsOn) === month(day) && daysBetween(countsOn, day) >= 0) sum += entry.amountCents;
	}
	return sum === 0 ? 0 : -sum;
}

/**
 * True when `date` is in the lock window: on or after its month's last mortgage payday, or before the month's
 * first (the tail of last month's window). A month with no mortgage payday is locked throughout.
 *
 * @param mortgagePaydays The actual dates mortgage paychecks land on (any months; only `date`'s month counts).
 */
export function isInLockWindow(date: IsoDate, mortgagePaydays: readonly IsoDate[]): boolean {
	const inMonth = mortgagePaydays.filter((p) => month(p) === month(date));
	if (inMonth.length === 0) return true;
	const before = (a: IsoDate, b: IsoDate): boolean => daysBetween(a, b) > 0;
	const first = inMonth.reduce((a, b) => (before(b, a) ? b : a));
	const last = inMonth.reduce((a, b) => (before(a, b) ? b : a));
	return before(date, first) || !before(date, last);
}

/** The lock window around a day. */
export interface LockWindow {
	/** True when the day is in the lock window (the same answer as {@link isInLockWindow}). */
	readonly locked: boolean;
	/** The window's first day, a mortgage payday: the current window when locked, the coming one when not. */
	readonly from?: IsoDate;
	/** The window's last day: the day before next month's first mortgage payday. */
	readonly to?: IsoDate;
}

const nextMonth = (date: IsoDate): string => {
	const year = Number(date.slice(0, 4));
	const monthNumber = Number(date.slice(5, 7));
	return monthNumber === 12
		? `${String(year + 1)}-01`
		: `${String(year)}-${String(monthNumber + 1).padStart(2, "0")}`;
};

/**
 * The lock window that holds `date`, or (when `date` isn't locked) the next one: from the month's last mortgage
 * payday through the day before the next month's first. `from` and `to` are left out when `mortgagePaydays` doesn't
 * reach far enough to say (pass the actual paydays from a month before to a month after `date`). A month with no
 * mortgage payday is locked throughout, so it has no bounds.
 */
export function lockWindow(date: IsoDate, mortgagePaydays: readonly IsoDate[]): LockWindow {
	const locked = isInLockWindow(date, mortgagePaydays);
	const thisMonth = month(date);
	const sorted = [...mortgagePaydays].sort((a, b) => daysBetween(b, a));
	const inMonth = sorted.filter((p) => month(p) === thisMonth);
	const firstThis = inMonth.at(0);
	const lastThis = inMonth.at(-1);
	if (firstThis === undefined || lastThis === undefined) return { locked };
	if (locked && daysBetween(date, firstThis) > 0) {
		// The tail of last month's window: it began on last month's last payday and ends the day before this month's first.
		const from = sorted.filter((p) => month(p) < thisMonth).at(-1);
		return { locked, ...(from === undefined ? {} : { from }), to: addDays(firstThis, -1) };
	}
	const firstNext = sorted.find((p) => month(p) === nextMonth(date));
	return { locked, from: lastThis, ...(firstNext === undefined ? {} : { to: addDays(firstNext, -1) }) };
}
