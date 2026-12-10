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
import type { PaycheckKind, SetAsideAmount } from "./forecast.ts";
import { MORTGAGE_SPLIT_MIN_PAYCHECK_CENTS, monthlyMortgageOn } from "./mortgage-split.ts";
import type { MovementRow } from "./matching.ts";
import type { Schedule } from "./schedule.ts";

/** A recurring item as the retirement reads it. */
export interface RetireItem {
	readonly id: string;
	readonly name: string;
	/** Signed cents: negative = money out. */
	readonly amountCents: number;
	readonly paycheck?: PaycheckKind;
	readonly schedule: Schedule;
}

export interface RetireInput {
	readonly today: IsoDate;
	/** The active (not archived) recurring items. */
	readonly items: readonly RetireItem[];
	/** The Escrow setting's history. */
	readonly escrow: readonly SetAsideAmount[];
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
 * The set-aside items to end. Nothing while the Escrow isn't in force today, or while no paycheck of the minimum is still
 * running (the split would have nobody to pay on, and the set-asides keep the money coming). The last day is the day before
 * today, or the item's own first day when it hasn't started (an item can't end before it starts; the forecast leaves it
 * out anyway). An item already ending on or before that day is left as it is.
 */
export function mortgageSetAsideEnds(input: RetireInput): RetireEnd[] {
	const { today } = input;
	if (monthlyMortgageOn(input.escrow, today) === undefined) return [];
	const running = (item: RetireItem): boolean =>
		item.schedule.end === undefined || compareDates(item.schedule.end, today) >= 0;
	const covered = input.items.some(
		(item) =>
			item.paycheck !== undefined && item.amountCents >= MORTGAGE_SPLIT_MIN_PAYCHECK_CENTS && running(item),
	);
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
