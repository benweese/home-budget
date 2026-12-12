/**
 * MR-252, a subscription's price went up: a store that charged the SAME amount on a steady cadence (a week, a month or a year
 * apart: the gaps MR-242 reads) and then charges MORE on the next day it was due. The new charge is flagged when
 *
 * - at least two earlier charges (three for a weekly one) were for the one old amount, each a cadence's gap after the one before,
 *   and the new charge lands a gap of the same cadence after the last of them (so a charge a few days later is not it);
 * - it is higher by at least $1.00 AND by at least 5% of the old amount (cross-multiplied in cents, never a float);
 * - it is money out that happened (not a plan, a refund or a transfer), at a store whose name says who it is (not a payment app's word),
 *   and from the last 14 days;
 * - no other charge at the store is on the same day (that is a second purchase, not the subscription landing), and no earlier
 *   charge that is private to someone the new one is not is read (a flag never tells one person about another's private spending).
 *
 * It is only the FIRST charge at the new price: once the price repeats it is the new normal, and the run before it is no longer one
 * old amount. A price that went down, or stayed, is never flagged. Never high: medium at a rise of $5.00 or more, or 20% or more.
 * MR-253 says which flag wins when a charge fits two rules.
 */

import { compareDates, daysBetween, type IsoDate } from "../dates.ts";
import { formatMoney } from "../format.ts";
import { bigChargeFlags } from "./big-charge.ts";
import { cadenceOfGap } from "./new-subscription.ts";
import { chargesOf, flagId, isRecent, money, rawFlag, type Charge } from "./shared.ts";
import type { FlagCadence, FlagLimits, FlagSeverity, FlagsInput, RawFlag } from "./types.ts";

/**
 * The rise as a share of the old amount in whole percent, rounded DOWN (so "up 20%" is never said of 19.9%, and a flag that needs
 * 5% never reads "4%"). Integer maths only: cents times 100 over cents, floored.
 */
export const risePercentOf = (oldCents: number, riseCents: number): number =>
	oldCents <= 0 ? 0 : Math.floor((riseCents * 100) / oldCents);

/** Medium at a rise of $5.00 or more, or of 20% or more of the old amount; otherwise low. Never high. Cross-multiplied: no division. */
export function priceUpSeverity(oldCents: number, newCents: number, limits: FlagLimits): FlagSeverity {
	const rule = limits.priceUp;
	const rise = newCents - oldCents;
	return rise >= rule.mediumRiseCents || rise * 100 >= oldCents * rule.mediumRisePercent ? "medium" : "low";
}

/** "Graveside Streaming went from $9.99 to $12.99 (up $3.00, 30%)." */
export const priceUpReason = (
	name: string | undefined,
	oldCents: number,
	newCents: number,
	riseCents: number,
	risePercent: number,
): string =>
	`${name ?? "This store"} went from ${money(oldCents)} to ${money(newCents)} (up ${formatMoney(riseCents)}, ${String(risePercent)}%).`;

/**
 * The run of charges at the old amount that ends at `last`, going back one at a time while each is the same amount and a gap of
 * the same cadence before the next. Undefined when `last` is not itself a gap of `kind` after anything.
 */
function oldRun(earlier: readonly Charge[], kind: FlagCadence, oldCents: number): Charge[] {
	const run: Charge[] = [];
	for (let i = earlier.length - 1; i >= 0; i--) {
		const charge = earlier.at(i);
		if (charge === undefined || charge.cents !== oldCents) break;
		const next = run.at(0);
		if (next !== undefined && cadenceOfGap(daysBetween(charge.entry.date, next.entry.date)) !== kind) break;
		run.unshift(charge);
	}
	return run;
}

export function priceUpFlags(input: FlagsInput, limits: FlagLimits): RawFlag[] {
	const rule = limits.priceUp;
	const charges = chargesOf(input.entries, input.envelopes, input.today);
	const byKey = new Map<string, Charge[]>();
	for (const charge of charges) byKey.set(charge.key, [...(byKey.get(charge.key) ?? []), charge]);
	// A charge Bigger than usual (MR-240) already raised is that rule's alone (MR-253).
	const bigger = new Set(bigChargeFlags(input, limits).flatMap((flag) => flag.subject.entryIds));
	const out: RawFlag[] = [];
	for (const charge of charges) {
		if (!isRecent(charge.entry.date, input.today, limits)) continue;
		if (bigger.has(charge.entry.id)) continue;
		const store = byKey.get(charge.key) ?? [];
		// A second charge on the same day at the store is another purchase (or a double charge), not the subscription landing.
		if (
			store.some((o) => o.entry.id !== charge.entry.id && compareDates(o.entry.date, charge.entry.date) === 0)
		)
			continue;
		// Only what this charge's own people could see, as MR-240 does: another person's private charges would tell where they shop.
		const earlier = store.filter(
			(o) =>
				compareDates(o.entry.date, charge.entry.date) < 0 &&
				o.owners.every((owner) => charge.owners.includes(owner)),
		);
		const previous = earlier.at(-1);
		if (previous === undefined) continue;
		const oldCents = previous.cents;
		const riseCents = charge.cents - oldCents;
		if (riseCents < rule.minRiseCents || riseCents * 100 < oldCents * rule.minRisePercent) continue;
		const every = cadenceOfGap(daysBetween(previous.entry.date, charge.entry.date));
		if (every === undefined) continue;
		const run = oldRun(earlier, every, oldCents);
		if (run.length < (every === "week" ? rule.minOldChargesWeekly : rule.minOldCharges)) continue;
		const risePercent = risePercentOf(oldCents, riseCents);
		const lastOldDate: IsoDate = previous.entry.date;
		out.push(
			rawFlag({
				rule: "price-up",
				severity: priceUpSeverity(oldCents, charge.cents, limits),
				// From the new charge and the old amount, never from the store's name: an id is shown to everyone, and a hash of a
				// private store's name (with amounts that are shown) could be looked up. The new price repeating is another charge.
				id: flagId("price-up", charge.entry.id, String(oldCents)),
				date: charge.entry.date,
				amountCents: charge.entry.amountCents,
				subject: { entryIds: [charge.entry.id] },
				facts: {
					rule: "price-up",
					chargeCents: charge.cents,
					oldCents,
					riseCents,
					risePercent,
					every,
					oldTimes: run.length,
					lastOldDate,
				},
				name: charge.name,
				privateOwners: charge.owners,
				reasonFor: (name) => priceUpReason(name, oldCents, charge.cents, riseCents, risePercent),
			}),
		);
	}
	return out;
}
