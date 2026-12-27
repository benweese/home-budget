/**
 * MR-242, a new subscription: a store whose last two or more charges are for the same amount, a week, a month or a year apart,
 * that is not a recurring item the household already keeps (by the item's own name, or an entry that stands for one), and whose
 * FIRST charge in the record is in the last 60 days. It needs the record to reach back 30 days before that first charge, or
 * "new" would only mean "the record is short". A run that has gone quiet (the last charge more than a cadence and some days ago:
 * 14 for a week, 40 for a month, 380 for a year) is not raised. A weekly run needs three charges. Charges under $3.00 are left out.
 */

import { compareDates, daysBetween, type IsoDate } from "../dates.ts";
import { canonicalKey } from "../merchants.ts";
import { formatDay } from "../format.ts";
import { chargesOf, flagId, keysMatch, money, rawFlag, type Charge } from "./shared.ts";
import type { FlagCadence, FlagLimits, FlagRecurring, FlagSeverity, FlagsInput, RawFlag } from "./types.ts";

/** The gaps in days that count as one cadence (a month's day moves with its length and a closed bank day). */
export const CADENCE_GAPS: readonly (readonly [FlagCadence, number, number])[] = [
	["week", 6, 8],
	["month", 26, 35],
	["year", 360, 370],
];

/** A weekly run is only a subscription from this many charges (a month or a year apart, two are enough). */
export const WEEKLY_MIN_TIMES = 3;

/** How long after the last charge the run still counts as going. */
export const QUIET_AFTER: Readonly<Record<FlagCadence, number>> = { week: 14, month: 40, year: 380 };

/** The cadence a gap in days belongs to, or undefined. */
export const cadenceOfGap = (gap: number): FlagCadence | undefined =>
	CADENCE_GAPS.find(([, lo, hi]) => gap >= lo && gap <= hi)?.[0];

/** Whether a store is one the household already keeps as a recurring item (see {@link keysMatch}). */
export const isKnownRecurring = (key: string, recurring: readonly FlagRecurring[]): boolean =>
	recurring.some((item) => keysMatch(canonicalKey(item.name), key));

/** A larger new subscription is worth a closer look (MR-242). */
export const newSubscriptionSeverity = (cents: number, limits: FlagLimits): FlagSeverity =>
	cents >= limits.newSubscription.mediumCents ? "medium" : "low";

const everyWord = (every: FlagCadence): string =>
	every === "week" ? "weekly" : every === "month" ? "monthly" : "yearly";

/** "Gloom Coffee has charged $9.99 twice, about monthly, since Nov 5, and it is not on your Recurring list." */
export const newSubscriptionReason = (
	name: string | undefined,
	cents: number,
	every: FlagCadence,
	times: number,
	firstDate: IsoDate,
): string =>
	`${name ?? "This store"} has charged ${money(cents)} ${times === 2 ? "twice" : `${String(times)} times`}, about ${everyWord(every)}, since ${formatDay(firstDate)}, and it is not on your Recurring list.`;

/** The run at the end of a store's charges: the last ones that share an amount and one cadence (two or three of them). */
function tailRun(charges: readonly Charge[]): { run: Charge[]; every: FlagCadence } | undefined {
	const last = charges.at(-1);
	if (last === undefined) return undefined;
	const run = [last];
	let every: FlagCadence | undefined;
	for (let i = charges.length - 2; i >= 0 && run.length < 3; i--) {
		const earlier = charges.at(i);
		const next = run.at(0);
		if (earlier === undefined || next === undefined || earlier.cents !== last.cents) break;
		const kind = cadenceOfGap(daysBetween(earlier.entry.date, next.entry.date));
		if (kind === undefined || (every !== undefined && kind !== every)) break;
		every = kind;
		run.unshift(earlier);
	}
	return every === undefined ? undefined : { run, every };
}

/** Flags repeating charges that look like a subscription nobody has listed (MR-242). */
export function newSubscriptionFlags(input: FlagsInput, limits: FlagLimits): RawFlag[] {
	const rule = limits.newSubscription;
	const charges = chargesOf(input.entries, input.envelopes, input.today).filter(
		(c) => c.cents >= rule.minCents,
	);
	const earliestRecord = input.entries.reduce<IsoDate | undefined>(
		(least, e) => (least === undefined || compareDates(e.date, least) < 0 ? e.date : least),
		undefined,
	);
	const byKey = new Map<string, Charge[]>();
	for (const charge of charges) byKey.set(charge.key, [...(byKey.get(charge.key) ?? []), charge]);
	const out: RawFlag[] = [];
	for (const [key, group] of byKey) {
		if (isKnownRecurring(key, input.recurring)) continue;
		// A charge that stands for a recurring item is that item posting, whatever its name.
		if (group.some((c) => c.entry.recurring !== undefined)) continue;
		const first = group[0];
		if (first === undefined || earliestRecord === undefined) continue;
		if (daysBetween(first.entry.date, input.today) > rule.firstSeenDays) continue;
		if (daysBetween(earliestRecord, first.entry.date) < rule.knownHistoryDays) continue;
		const tail = tailRun(group);
		if (tail === undefined) continue;
		const lastRun = tail.run.at(-1);
		const firstRun = tail.run.at(0);
		if (lastRun === undefined || firstRun === undefined) continue;
		// A weekly habit needs three: two visits a week apart are common to any shop the household likes.
		if (tail.every === "week" && tail.run.length < WEEKLY_MIN_TIMES) continue;
		if (daysBetween(lastRun.entry.date, input.today) > QUIET_AFTER[tail.every]) continue;
		out.push(
			rawFlag({
				rule: "new-subscription",
				severity: newSubscriptionSeverity(lastRun.cents, limits),
				// From the store's first charge and the amount, never from its name: an id is shown to everyone, and a hash of a
				// private store's name (with the amount, which is shown) could be looked up.
				id: flagId("new-subscription", first.entry.id, String(lastRun.cents)),
				date: lastRun.entry.date,
				amountCents: lastRun.entry.amountCents,
				subject: { entryIds: tail.run.map((c) => c.entry.id) },
				facts: {
					rule: "new-subscription",
					chargeCents: lastRun.cents,
					every: tail.every,
					times: tail.run.length,
					firstDate: firstRun.entry.date,
					lastDate: lastRun.entry.date,
				},
				name: lastRun.name,
				privateOwners: [...new Set(tail.run.flatMap((c) => c.owners))].sort(),
				reasonFor: (name) =>
					newSubscriptionReason(name, lastRun.cents, tail.every, tail.run.length, firstRun.entry.date),
			}),
		);
	}
	return out;
}
