/**
 * What the household owes the family (MR-137). The family loan is a debt on the Debts page (money owed to a person, marked as the
 * family loan): its typed balance, as of the day it was typed, is where it starts. From the day after that, every entry a money movement row reads as "family loan in"
 * (money borrowed) adds to it and every "family loan payback" takes from it. The debt may also have a tag like any other debt
 * (MR-484): a line that carries it moves the balance too (`familyLoanEntryMove` in `debt-tag.ts`). Pure: the Worker lists the entries'
 * moves, core adds them up.
 */

import type { IsoDate } from "./dates.ts";
import type { Debt } from "./debts.ts";
import { compareDates } from "./dates.ts";
import type { EntryStatus } from "./entries.ts";
import type { DatedAmount } from "./forecast.ts";
import { entryMovement, type MovementRow } from "./matching.ts";
import type { MovementKind } from "./matching.ts";

/** One entry's effect on what is owed: more (borrowed) is above 0, less (paid back) is below 0. */
export interface FamilyLoanMove {
	readonly date: IsoDate;
	readonly cents: number;
	/** Only the loan's tag reads this line: it counts on the day the balance was typed too, as a tagged line does for any debt (MR-485). */
	readonly onTypedDay?: boolean;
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
 * What is owed on `today`: the amount in force, plus the moves dated after the day that amount took effect
 * and up to today (a move on that day is already in the number typed, unless it is a tagged line: `onTypedDay`). None when no amount is set (or it is off):
 * moves alone never make a balance. It can go below 0 when more is paid back than was owed; the page says so.
 */
export function familyLoanOwed(
	amounts: readonly DatedAmount[],
	moves: readonly FamilyLoanMove[],
	today: IsoDate,
): number | undefined {
	let base: DatedAmount | undefined;
	for (const amount of amounts) {
		if (compareDates(amount.from, today) <= 0 && (!base || compareDates(base.from, amount.from) < 0)) {
			base = amount;
		}
	}
	if (base === undefined || base.off === true) return undefined;
	const from = base.from;
	let owed = base.cents;
	for (const move of moves) {
		const after = compareDates(move.date, from);
		if ((after > 0 || (after === 0 && move.onTypedDay === true)) && compareDates(move.date, today) <= 0)
			owed += move.cents;
	}
	return owed;
}

/**
 * What the family loan is on `today`, read from its debt: the balance typed in as of its day, plus the moves after that day, up to today.
 * None when there is no such debt, it is not active, or it is not marked as the family loan. Not held at zero: more paid back than was
 * owed shows as below zero (the dashboard says so), while the Debts page shows $0.00 for it (a debt is never negative).
 */
export function familyLoanDebtOwed(
	debt: Pick<Debt, "status" | "tracksFamilyLoan" | "balanceCents" | "balanceAsOf"> | undefined,
	moves: readonly FamilyLoanMove[],
	today: IsoDate,
): number | undefined {
	if (debt === undefined || debt.status !== "active" || debt.tracksFamilyLoan !== true) return undefined;
	return familyLoanOwed([{ from: debt.balanceAsOf, cents: debt.balanceCents }], moves, today);
}
