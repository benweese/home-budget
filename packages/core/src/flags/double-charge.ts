/**
 * MR-241, a likely double charge: two charges at the same store for the same amount, the same day or within three days, both
 * money out and neither a plan. Left alone: a charge under $10.00 (two coffees are two coffees); an entry split across
 * envelopes (a deliberate split is not a repeat); a recurring item posting on its own schedule (two entries standing for two
 * different times the same item falls, or a store whose name is a recurring item that falls on both days); and a charge more than
 * 14 days old. One flag per second charge, named by both entries.
 */

import { addDays, daysBetween } from "../dates.ts";
import { canonicalKey } from "../merchants.ts";
import { scheduledDates } from "../schedule.ts";
import { formatDay } from "../format.ts";
import { chargesOf, flagId, isRecent, money, rawFlag, type Charge } from "./shared.ts";
import type { FlagLimits, FlagRecurring, FlagSeverity, FlagsInput, RawFlag } from "./types.ts";

/** High from $100.00 up, medium below it. */
export const doubleChargeSeverity = (cents: number, limits: FlagLimits): FlagSeverity =>
	cents >= limits.doubleCharge.highCents ? "high" : "medium";

/** "Graveside Grocer charged $12.50 twice, Dec 1 and Dec 1." */
export const doubleChargeReason = (
	name: string | undefined,
	cents: number,
	firstDate: Charge["entry"]["date"],
	secondDate: Charge["entry"]["date"],
): string => {
	const where = name ?? "this store";
	return firstDate === secondDate
		? `${where} charged ${money(cents)} twice on ${formatDay(firstDate)}.`
		: `${where} charged ${money(cents)} twice, on ${formatDay(firstDate)} and ${formatDay(secondDate)}.`;
};

/** Two entries the same recurring item stands for on two different days: the item posting on its schedule, not a repeat. */
function bothOnSchedule(first: Charge, second: Charge): boolean {
	const a = first.entry.recurring;
	const b = second.entry.recurring;
	return a !== undefined && b !== undefined && a.itemId === b.itemId && a.scheduled !== b.scheduled;
}

/**
 * Recurring items named like the store (twice a month is two items with one name) that fall on both days, give or take a day:
 * their schedule explains both charges.
 */
function scheduleExplains(first: Charge, second: Charge, recurring: readonly FlagRecurring[]): boolean {
	const from = addDays(first.entry.date, -1);
	const to = addDays(second.entry.date, 1);
	const days = recurring
		.filter((item) => canonicalKey(item.name) === first.key)
		.flatMap((item) => scheduledDates(item.schedule, from, to).map((time) => time.actual));
	const near = (date: Charge["entry"]["date"]): string | undefined =>
		days.find((day) => Math.abs(daysBetween(day, date)) <= 1);
	const x = near(first.entry.date);
	const y = near(second.entry.date);
	return x !== undefined && y !== undefined && x !== y;
}

/** Flags likely double charges (MR-241). */
export function doubleChargeFlags(input: FlagsInput, limits: FlagLimits): RawFlag[] {
	const rule = limits.doubleCharge;
	const charges = chargesOf(input.entries, input.envelopes, input.today).filter(
		(c) => c.cents >= rule.minCents && c.entry.parts.length <= 1,
	);
	const groups = new Map<string, Charge[]>();
	for (const charge of charges) {
		const key = `${charge.key}|${String(charge.cents)}`;
		groups.set(key, [...(groups.get(key) ?? []), charge]);
	}
	const out: RawFlag[] = [];
	for (const group of groups.values()) {
		group.forEach((second, i) => {
			if (!isRecent(second.entry.date, input.today, limits)) return;
			// The nearest earlier one within the window (oldest first, so the last one that fits).
			const first = group
				.slice(0, i)
				.reverse()
				.find((c) => daysBetween(c.entry.date, second.entry.date) <= rule.withinDays);
			if (first === undefined) return;
			if (bothOnSchedule(first, second) || scheduleExplains(first, second, input.recurring)) return;
			out.push(
				rawFlag({
					rule: "double-charge",
					severity: doubleChargeSeverity(second.cents, limits),
					id: flagId("double-charge", first.entry.id, second.entry.id),
					date: second.entry.date,
					amountCents: second.entry.amountCents,
					subject: { entryIds: [first.entry.id, second.entry.id] },
					facts: {
						rule: "double-charge",
						chargeCents: second.cents,
						firstDate: first.entry.date,
						secondDate: second.entry.date,
					},
					name: second.name,
					privateOwners: [...new Set([...first.owners, ...second.owners])].sort(),
					reasonFor: (name) => doubleChargeReason(name, second.cents, first.entry.date, second.entry.date),
				}),
			);
		});
	}
	return out;
}
