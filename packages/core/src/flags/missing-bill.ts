/**
 * MR-243, a bill that hasn't shown up: a Recurring item that takes money out, whose most recent time it should have landed was
 * more than five days ago (and not more than 26), with no charge standing for it. A charge stands for it when it names the item and
 * that day, or when a charge that happened (not a plan) since three days before the day is at a store with the item's name, or for an
 * amount within 15% of the item's (never a transfer, a fund return or a charge that stands for another item). Left alone: paychecks, income, transfers, the old mortgage set-aside, an item the household
 * said varies, an item that has ended or not started (the schedule engine gives it no day), and any day before the last one
 * (one flag per item, for its latest missed day).
 */

import { addDays, compareDates, daysBetween } from "../dates.ts";
import { formatDay } from "../format.ts";
import { scheduledDates, type Occurrence } from "../schedule.ts";
import { flagId, keyStandsForItem, matchScore, merchantKeyOf, money, plural, rawFlag } from "./shared.ts";
import type { FlagEntry, FlagLimits, FlagRecurring, FlagSeverity, FlagsInput, RawFlag } from "./types.ts";

/** Whether the item is a bill this rule watches: money out that is not a paycheck, income, a transfer or the old set-aside. */
export const isWatchedBill = (item: FlagRecurring): boolean =>
	item.amountCents < 0 &&
	item.paycheck === undefined &&
	item.setAside !== true &&
	item.varies !== true &&
	item.kind !== "income" &&
	item.kind !== "transfer";

/** A large missing bill is "high" (MR-243); `cents` is the bill's size, above 0. */
export const missingBillSeverity = (cents: number, limits: FlagLimits): FlagSeverity =>
	cents >= limits.missingBill.highCents ? "high" : "medium";

/** "Hearse payment (about $612.00) should have landed Thu, Dec 10 and hasn't: it is 6 days late." */
export const missingBillReason = (
	name: string | undefined,
	cents: number,
	due: Occurrence["actual"],
	daysLate: number,
): string =>
	`${name ?? "A bill"} (about ${money(cents)}) should have landed ${formatDay(due)} and hasn't shown up: it is ${plural(daysLate, "day")} late.`;

/** A charge up to this many days before the day the bill falls still stands for it (the bank may post early). */
export const BILL_EARLY_DAYS = 3;

/** Whether some charge that happened stands for this time the item falls. */
export function billPaid(
	item: FlagRecurring,
	time: Occurrence,
	entries: readonly FlagEntry[],
	limits: FlagLimits,
	items: readonly FlagRecurring[] = [],
): boolean {
	const from = addDays(time.actual, -BILL_EARLY_DAYS);
	return entries.some((entry) => {
		if (entry.status === "planned" || entry.amountCents >= 0) return false;
		if (entry.recurring?.itemId === item.id && entry.recurring.scheduled === time.scheduled) return true;
		// Money moved to savings, a fund coming back, or a charge that stands for another bill is not this bill.
		if (entry.movement === true || entry.fundReturn === true) return false;
		if (entry.recurring !== undefined && entry.recurring.itemId !== item.id) return false;
		if (compareDates(entry.date, from) < 0) return false;
		const key = merchantKeyOf(entry);
		// A store that fits this item's name is this bill's only when no other item fits it better (Gargoyle Plus claims a Gargoyle Plus charge).
		if (key !== undefined && matchScore(item.name, key) > 0) return keyStandsForItem(item, key, items);
		const diff = Math.abs(entry.amountCents - item.amountCents);
		return diff * 1000 <= Math.abs(item.amountCents) * limits.missingBill.amountToleranceTenthsPercent;
	});
}

/** Flags bills that should have shown up and haven't (MR-243). */
export function missingBillFlags(input: FlagsInput, limits: FlagLimits): RawFlag[] {
	const rule = limits.missingBill;
	const out: RawFlag[] = [];
	for (const item of input.recurring) {
		if (!isWatchedBill(item)) continue;
		const times = scheduledDates(
			item.schedule,
			addDays(input.today, -(rule.graceDays + rule.lookbackDays)),
			addDays(input.today, -(rule.graceDays + 1)),
		);
		const latest = times.at(-1);
		if (latest === undefined || billPaid(item, latest, input.entries, limits, input.recurring)) continue;
		const daysLate = daysBetween(latest.actual, input.today);
		out.push(
			rawFlag({
				rule: "missing-bill",
				severity: missingBillSeverity(-item.amountCents, limits),
				id: flagId("missing-bill", item.id, latest.scheduled),
				date: latest.actual,
				amountCents: item.amountCents,
				subject: { entryIds: [], recurringId: item.id },
				facts: {
					rule: "missing-bill",
					recurringId: item.id,
					amountCents: -item.amountCents,
					dueDate: latest.actual,
					daysLate,
				},
				name: item.name,
				privateOwners: [],
				reasonFor: (name) => missingBillReason(name, -item.amountCents, latest.actual, daysLate),
			}),
		);
	}
	return out;
}
