/**
 * MR-390, probably ended: a Recurring item that takes money out and has gone unpaid three times running. The last three days it
 * should have landed (each more than five days ago, so the bank has had its say) have no charge standing for them (the missing-bill
 * rule's own test, `billPaid`), and all three fall inside the days the entries reach back. It is a question, never a verdict: the
 * admin answers "Yes, it ended" (the item's last day becomes the day before the first one missed) or "No, it's still going"
 * (an ordinary answer, kept for good). It takes the place of "A bill hasn't shown up" for that item (MR-391), so the same bill is
 * never two flags. Left alone: what the missing-bill rule leaves alone (paychecks, income, transfers, the old set-aside, items marked
 * as varying), an item that already has a last day, and an item with fewer than three days it should have landed in the window
 * (a new one, or one that only falls every few months).
 */

import { addDays, compareDates, daysBetween, type IsoDate } from "../dates.ts";
import { formatDay } from "../format.ts";
import { scheduledDates } from "../schedule.ts";
import { BILL_EARLY_DAYS, billPaid, isWatchedBill } from "./missing-bill.ts";
import { flagId, money, rawFlag } from "./shared.ts";
import type { FlagLimits, FlagRecurring, FlagsInput, RawFlag } from "./types.ts";

/** "Hearse payment (about $612.00) hasn't shown up the last 3 times it should have, from Thu, Oct 8 to Thu, Dec 10. It may have ended." */
export const probablyEndedReason = (
	name: string | undefined,
	cents: number,
	cycles: number,
	firstDue: IsoDate,
	lastDue: IsoDate,
): string =>
	`${name ?? "A bill"} (about ${money(cents)}) hasn't shown up the last ${String(cycles)} times it should have, from ${formatDay(firstDue)} to ${formatDay(lastDue)}. It may have ended.`;

/** One flag per item that went unpaid three times running; `flagsFor` hides that item's missing-bill flag while the question is open (MR-391). */
export function probablyEndedFlags(input: FlagsInput, limits: FlagLimits): RawFlag[] {
	const rule = limits.probablyEnded;
	const grace = limits.missingBill.graceDays;
	const newest = addDays(input.today, -(grace + 1));
	// The three days must sit inside the entries we can see: the fixed look-back, or later when the entries start later.
	// A charge may post a few days early for a day (`billPaid`), so the first day needs those days of entries too.
	const seen = input.entriesFrom === undefined ? undefined : addDays(input.entriesFrom, BILL_EARLY_DAYS);
	const floor = addDays(input.today, -rule.lookbackDays);
	const earliest = seen !== undefined && compareDates(seen, floor) > 0 ? seen : floor;
	// The same test as "A bill hasn't shown up", with the tighter amount net this rule needs (see the limit's note).
	const paidLimits: FlagLimits = {
		...limits,
		missingBill: { ...limits.missingBill, amountToleranceTenthsPercent: rule.amountToleranceTenthsPercent },
	};
	const out: RawFlag[] = [];
	for (const item of input.recurring) {
		if (!isWatchedBill(item) || item.schedule.end !== undefined) continue;
		const times = scheduledDates(item.schedule, earliest, newest);
		const run = times.slice(-rule.cycles);
		if (run.length < rule.cycles) continue;
		// "The last three" must really be the last three: a day that was paid ends the run.
		if (run.some((time) => billPaid(item, time, input.entries, paidLimits, input.recurring))) continue;
		const first = run[0];
		const last = run.at(-1);
		if (first === undefined || last === undefined) continue;
		out.push(
			rawFlag({
				rule: "probably-ended",
				severity: "low",
				id: flagId("probably-ended", item.id),
				date: last.actual,
				amountCents: item.amountCents,
				subject: { entryIds: [], recurringId: item.id },
				facts: {
					rule: "probably-ended",
					recurringId: item.id,
					amountCents: -item.amountCents,
					cycles: rule.cycles,
					firstDueDate: first.actual,
					firstScheduledDate: first.scheduled,
					lastDueDate: last.actual,
					daysSinceLast: daysBetween(last.actual, input.today),
				},
				name: item.name,
				privateOwners: [],
				reasonFor: (name) =>
					probablyEndedReason(name, -item.amountCents, rule.cycles, first.actual, last.actual),
			}),
		);
	}
	return out;
}

/**
 * The last day an item that probably ended keeps: the day before the first one missed, by its SCHEDULED day (an end day limits the
 * scheduled day, which a shift may have moved). Never before the item starts: if the first missed day is the item's own first, the
 * item keeps that one day.
 */
export function endDayFor(item: Pick<FlagRecurring, "schedule">, firstScheduledDate: IsoDate): IsoDate {
	const before = addDays(firstScheduledDate, -1);
	return compareDates(before, item.schedule.start) < 0 ? item.schedule.start : before;
}
