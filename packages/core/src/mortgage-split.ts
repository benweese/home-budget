/**
 * The mortgage split (MR-181): one fixed monthly mortgage amount, set aside on paydays. Every paycheck of at least
 * {@link MORTGAGE_SPLIT_MIN_PAYCHECK_CENTS} gets a share of what the trust still needs this month, paid on the
 * paycheck's own day; paychecks on one day make one combined transfer.
 *
 * What the trust still needs is the monthly amount minus the pot ({@link mortgagePot}: set-asides − borrows +
 * paybacks) for the month, so money moved out of the trust spreads over the transfers still to come that month, and
 * money moved back in shrinks them. It is worked out fresh each time (nothing is stored), so it follows the pot.
 *
 * Pure: the forecast calls this once the entries are read; it writes nothing.
 */

import { addDays, compareDates, daysBetween, parseIsoDate, type IsoDate } from "./dates.ts";
import { mortgagePot, type MortgageEntry } from "./mortgage.ts";
import type { Occurrence } from "./schedule.ts";

/** A paycheck pays a share when it is at least this much (integer cents, $2,000.00). */
export const MORTGAGE_SPLIT_MIN_PAYCHECK_CENTS = 200_000;

/** The forecast's name for a generated transfer, and the id its lines carry. */
export const MORTGAGE_TRANSFER_NAME = "Mortgage to trust";
/** The item id the generated trust transfers carry, so they can be told from real recurring items. */
export const MORTGAGE_TRANSFER_ID = "mortgage-to-trust";

/** The monthly amount from a day on. `off` turns it off from that day (nothing is in force). */
export interface MonthlyMortgage {
	readonly from: IsoDate;
	readonly cents: number;
	readonly off?: true;
}

/** The monthly amount in force on `day`, or undefined when none is (no row yet, turned off, or $0). */
export function monthlyMortgageOn(history: readonly MonthlyMortgage[], day: IsoDate): number | undefined {
	let best: MonthlyMortgage | undefined;
	for (const row of history) {
		if (compareDates(row.from, day) <= 0 && (best === undefined || compareDates(best.from, row.from) < 0)) {
			best = row;
		}
	}
	if (best === undefined || best.off === true || best.cents <= 0) return undefined;
	return best.cents;
}

/**
 * The monthly amount that applies to the month of `scheduled`: the amount in force today for the current month (a change
 * dated tomorrow isn't read yet), or on the month's 1st for a later one. A month already over has none to read here.
 */
export function monthlyMortgageForMonth(
	history: readonly MonthlyMortgage[],
	scheduled: IsoDate,
	today: IsoDate,
): number | undefined {
	const first = parseIsoDate(`${monthOf(scheduled)}-01`);
	return monthlyMortgageOn(history, compareDates(first, today) > 0 ? first : today);
}

/** One transfer to the trust the split makes. */
export interface MortgageTransfer {
	/** The day it is paid: the paycheck's day after the bank-closed shift. */
	readonly actual: IsoDate;
	/** The first paycheck's scheduled day, before the shift. */
	readonly scheduled: IsoDate;
	/** How much goes to the trust, in cents (always above zero). */
	readonly cents: number;
	/** How many paychecks this one transfer stands for (two paychecks on one day make one transfer). */
	readonly paychecks: number;
}

/** What the month's transfers are worked from (MR-181). */
export interface MortgageSplitInput {
	readonly today: IsoDate;
	/** The monthly amount's history. */
	readonly monthly: readonly MonthlyMortgage[];
	/**
	 * The qualifying paychecks (each at least the minimum), one per time, from today on. A paycheck belongs to the
	 * month of its scheduled day (the same rule as MR-071), whatever day the shift pays it.
	 */
	readonly paychecks: readonly Occurrence[];
	/** Every pot entry (past ones too: the month's pot counts what is already in the trust). */
	readonly potEntries: readonly MortgageEntry[];
	/** Shifted paydays ({@link mortgagePaydayShifts}), so the pot counts a shifted set-aside in its own month. */
	readonly shifts: ReadonlyMap<IsoDate, IsoDate>;
}

const monthOf = (date: IsoDate): string => date.slice(0, 7);
const firstOfMonth = (month: string): IsoDate => parseIsoDate(`${month}-01`);
const lastOfMonth = (month: string): IsoDate =>
	addDays(parseIsoDate(`${monthOf(addDays(firstOfMonth(month), 31))}-01`), -1);

/**
 * The transfers to make, by day. For each month that still has a paycheck to come: the monthly amount in force minus the
 * pot, spread over the paychecks left; the cents that don't divide go one each to the earliest paychecks. A day that
 * already has a set-aside entry (a typed or bank one) is done and gets none, and its entry is in the pot. A month with
 * nothing left to put in the trust, or with no paycheck left, gets no transfer.
 */
export function mortgageSplit(input: MortgageSplitInput): MortgageTransfer[] {
	const { today } = input;
	const months = [...new Set(input.paychecks.map((p) => monthOf(p.scheduled)))].sort();
	const out: MortgageTransfer[] = [];
	for (const month of months) {
		const left = input.paychecks.filter(
			(p) => monthOf(p.scheduled) === month && compareDates(p.actual, today) >= 0,
		);
		if (left.length === 0) continue;
		const monthly = monthlyMortgageForMonth(input.monthly, firstOfMonth(month), today);
		if (monthly === undefined) continue;
		const done = new Set(input.potEntries.filter((e) => e.kind === "set-aside").map((e) => e.date));
		const open = left.filter((p) => !done.has(p.actual));
		const pot = mortgagePot(input.potEntries, lastOfMonth(month), input.shifts);
		const remaining = monthly - pot;
		if (open.length === 0 || remaining <= 0) continue;
		const base = Math.floor(remaining / open.length);
		let extra = remaining - base * open.length;
		const byDay = new Map<IsoDate, Occurrence[]>();
		for (const p of [...open].sort(
			(a, b) => daysBetween(b.actual, a.actual) || daysBetween(b.scheduled, a.scheduled),
		)) {
			byDay.set(p.actual, [...(byDay.get(p.actual) ?? []), p]);
		}
		for (const [actual, group] of byDay) {
			let cents = base * group.length;
			for (let i = 0; i < group.length && extra > 0; i++, extra--) cents += 1;
			const scheduled = group.at(0)?.scheduled ?? actual;
			if (cents > 0) out.push({ actual, scheduled, cents, paychecks: group.length });
		}
	}
	return out.sort((a, b) => daysBetween(b.actual, a.actual));
}
