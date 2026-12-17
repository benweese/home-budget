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
import { billPaid, isWatchedBill } from "./missing-bill.ts";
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

/** One flag per item that went unpaid three times running; `computeFlags` drops that item's missing-bill flag (MR-391). */
export function probablyEndedFlags(input: FlagsInput, limits: FlagLimits): RawFlag[] {
	const rule = limits.probablyEnded;
	const grace = limits.missingBill.graceDays;
	const newest = addDays(input.today, -(grace + 1));
	// The three days must sit inside the entries we can see: the fixed look-back, or later when the entries start later.
	const earliest =
		input.entriesFrom !== undefined &&
		compareDates(input.entriesFrom, addDays(input.today, -rule.lookbackDays)) > 0
			? input.entriesFrom
			: addDays(input.today, -rule.lookbackDays);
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

/** The last day an item that probably ended should keep: the day before the first one missed (never before it starts). */
export function endDayFor(item: Pick<FlagRecurring, "schedule">, firstDueDate: IsoDate): IsoDate {
	const before = addDays(firstDueDate, -1);
	return compareDates(before, item.schedule.start) < 0 ? item.schedule.start : before;
}
