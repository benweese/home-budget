/**
 * Which mortgage set-aside items the Escrow split retires (MR-181). Once the Escrow is in force the app works the transfers out
 * itself, so a recurring item that is the old per-paycheck set-aside has nothing left to do: the Worker ends each one the
 * day before today, so it leaves the Recurring list (it sits under Ended) and stops being flagged as a twin of another
 * mortgage line. Nothing is deleted and no past day changes: an end day only stops later days.
 *
 * Pure: the Worker's hourly tick asks, then writes one audit line per item. Doing it again finds nothing left to end.
 */

import { mortgageNoteKind } from "./accounts.ts";
import { addDays, compareDates, type IsoDate } from "./dates.ts";
import type { PaycheckKind, DatedAmount } from "./forecast.ts";
import { MORTGAGE_SPLIT_MIN_PAYCHECK_CENTS, monthlyMortgageOn } from "./mortgage-split.ts";
import type { MovementRow } from "./matching.ts";
import { scheduledDates, type Schedule } from "./schedule.ts";

/** How far ahead a paycheck must still run for the split to be counted on: through the end of next month and a little more. */
export const RETIRE_HORIZON_DAYS = 62;

/** A recurring item as the retirement reads it. */
export interface RetireItem {
	readonly id: string;
	readonly name: string;
	/** Signed cents: negative = money out. */
	readonly amountCents: number;
	readonly paycheck?: PaycheckKind;
	readonly schedule: Schedule;
}

/** What is needed to find old set-aside items to end (MR-181). */
export interface RetireInput {
	readonly today: IsoDate;
	/** The active (not archived) recurring items. */
	readonly items: readonly RetireItem[];
	/** The Escrow setting's history. */
	readonly escrow: readonly DatedAmount[];
	readonly movements: readonly MovementRow[];
	readonly mortgageWords: readonly string[];
}

/** One item to end, and the last day it falls on. */
export interface RetireEnd {
	readonly id: string;
	readonly endOn: IsoDate;
	/** Its end day before this (none = it had no end). */
	readonly was?: IsoDate;
}

/**
 * The set-aside items to end. Nothing while the Escrow isn't in force today, or while no paycheck of the minimum falls in the
 * next {@link RETIRE_HORIZON_DAYS} days and runs at least that long (the split would have nobody to pay on, and the set-asides keep
 * the money coming). The last day is the day before
 * today, or the item's own first day when it hasn't started (an item can't end before it starts; the forecast leaves it
 * out anyway). An item already ending on or before that day is left as it is.
 */
export function mortgageSetAsideEnds(input: RetireInput): RetireEnd[] {
	const { today } = input;
	if (monthlyMortgageOn(input.escrow, today) === undefined) return [];
	// A paycheck that carries the split: one that falls inside the next RETIRE_HORIZON_DAYS and goes on at least that long, so the
	// months right after it are covered too (a paycheck about to end, or yet to start, would leave a month with neither).
	const horizon = addDays(today, RETIRE_HORIZON_DAYS);
	const carries = (item: RetireItem): boolean =>
		item.paycheck !== undefined &&
		item.amountCents >= MORTGAGE_SPLIT_MIN_PAYCHECK_CENTS &&
		(item.schedule.end === undefined || compareDates(item.schedule.end, horizon) >= 0) &&
		scheduledDates(item.schedule, today, horizon).length > 0;
	const covered = input.items.some(carries);
	if (!covered) return [];
	const yesterday = addDays(today, -1);
	const out: RetireEnd[] = [];
	for (const item of input.items) {
		if (mortgageNoteKind(item.name, item.amountCents, input.movements, input.mortgageWords) !== "set-aside") {
			continue;
		}
		const endOn = compareDates(item.schedule.start, yesterday) > 0 ? item.schedule.start : yesterday;
		const { end } = item.schedule;
		if (end !== undefined && compareDates(end, endOn) <= 0) continue;
		out.push({ id: item.id, endOn, ...(end === undefined ? {} : { was: end }) });
	}
	return out;
}
