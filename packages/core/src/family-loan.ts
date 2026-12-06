/**
 * What the household owes the family (MR-137). The Settings amount (`family_loan_owed`, typed by hand) is where it
 * starts. From the day after that amount took effect, every entry a money movement row reads as "family loan in"
 * (money borrowed) adds to it and every "family loan payback" takes from it. Pure: the Worker lists the entries'
 * moves, core adds them up.
 */

import type { IsoDate } from "./dates.ts";
import { compareDates } from "./dates.ts";
import type { EntryStatus } from "./entries.ts";
import type { SetAsideAmount } from "./forecast.ts";
import { entryMovement, type MovementRow } from "./matching.ts";
import type { MovementKind } from "./matching.ts";

/** One entry's effect on what is owed: more (borrowed) is above 0, less (paid back) is below 0. */
export interface FamilyLoanMove {
	readonly date: IsoDate;
	readonly cents: number;
}

/** The facts of an entry this rule reads. */
export interface FamilyLoanEntry {
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly status: EntryStatus;
	readonly note: string;
	readonly movementKind?: MovementKind;
}

/**
 * The entry's effect on what is owed, or undefined when it isn't a family loan movement. A Planned entry hasn't
 * happened, so it counts for nothing; money in borrowed adds its amount, money out paid back takes its amount.
 */
export function familyLoanMove(
	entry: FamilyLoanEntry,
	movements: readonly MovementRow[],
): FamilyLoanMove | undefined {
	if (entry.status === "planned" || entry.amountCents === 0) return undefined;
	const kind = entryMovement(entry, movements);
	if (kind === "family loan in") return { date: entry.date, cents: Math.abs(entry.amountCents) };
	if (kind === "family loan payback") return { date: entry.date, cents: -Math.abs(entry.amountCents) };
	return undefined;
}

/**
 * What is owed on `today`: the Settings amount in force, plus the moves dated after the day that amount took effect
 * and up to today (a move on that day is already in the number typed). None when no amount is set (or it is off):
 * moves alone never make a balance. It can go below 0 when more is paid back than was owed; the page says so.
 */
export function familyLoanOwed(
	amounts: readonly SetAsideAmount[],
	moves: readonly FamilyLoanMove[],
	today: IsoDate,
): number | undefined {
	let base: SetAsideAmount | undefined;
	for (const amount of amounts) {
		if (compareDates(amount.from, today) <= 0 && (!base || compareDates(base.from, amount.from) < 0)) {
			base = amount;
		}
	}
	if (base === undefined || base.off === true) return undefined;
	const from = base.from;
	let owed = base.cents;
	for (const move of moves) {
		if (compareDates(move.date, from) > 0 && compareDates(move.date, today) <= 0) owed += move.cents;
	}
	return owed;
}
