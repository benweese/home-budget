/**
 * MR-240, bigger than usual: a charge at a store that is much larger than that store's usual. The usual is the median of the
 * store's EARLIER charges in the last 90 days, and it takes at least three of them: a store the household has hardly used has no
 * usual, so a first or second charge is never this rule. The charge must be {@link FlagLimits.bigCharge} 2.5 times the usual or
 * more AND at least $20.00, and from the last 14 days. Earlier charges private to someone the flagged charge is not private to
 * are left out of the usual, so a flag never tells one person about another's private spending. A refund, a plan, a transfer and a payment app's own word are never read.
 */

import { addDays, compareDates } from "../dates.ts";
import { chargesOf, flagId, isRecent, median, money, rawFlag, timesText, type Charge } from "./shared.ts";
import type { FlagLimits, FlagSeverity, FlagsInput, RawFlag } from "./types.ts";

/** How serious a ratio is, in tenths: 5x or more is high, 3.5x medium, the rest low. */
export function bigChargeSeverity(timesTenths: number, limits: FlagLimits): FlagSeverity {
	if (timesTenths >= limits.bigCharge.highTenths) return "high";
	return timesTenths >= limits.bigCharge.mediumTenths ? "medium" : "low";
}

/** The sentence: "This is 3x the usual at Graveside Grocer: $87.40, where the usual is $29.00." */
export const bigChargeReason = (
	name: string | undefined,
	chargeCents: number,
	usualCents: number,
	timesTenths: number,
): string =>
	`This is ${timesText(timesTenths)} the usual at ${name ?? "this store"}: ${money(chargeCents)}, where the usual is ${money(usualCents)}.`;

/** The flags this rule raises, from the input's entries. */
export function bigChargeFlags(input: FlagsInput, limits: FlagLimits): RawFlag[] {
	const rule = limits.bigCharge;
	const charges = chargesOf(input.entries, input.envelopes, input.today);
	const byKey = new Map<string, Charge[]>();
	for (const charge of charges) byKey.set(charge.key, [...(byKey.get(charge.key) ?? []), charge]);
	const out: RawFlag[] = [];
	for (const charge of charges) {
		if (!isRecent(charge.entry.date, input.today, limits)) continue;
		if (charge.cents < rule.minCents) continue;
		const since = addDays(charge.entry.date, -rule.lookbackDays);
		// Only what this charge's own people could see makes its usual: someone else's private charges at the store would tell
		// a second person who shops where.
		const prior = (byKey.get(charge.key) ?? []).filter(
			(other) =>
				compareDates(other.entry.date, charge.entry.date) < 0 &&
				compareDates(other.entry.date, since) >= 0 &&
				other.owners.every((owner) => charge.owners.includes(owner)),
		);
		if (prior.length < rule.minPrior) continue;
		const usual = median(prior.map((p) => p.cents));
		if (usual <= 0 || charge.cents * 10 < usual * rule.timesTenths) continue;
		const timesTenths = Math.round((charge.cents * 10) / usual);
		out.push(
			rawFlag({
				rule: "big-charge",
				severity: bigChargeSeverity(timesTenths, limits),
				id: flagId("big-charge", charge.entry.id),
				date: charge.entry.date,
				amountCents: charge.entry.amountCents,
				subject: { entryIds: [charge.entry.id] },
				facts: {
					rule: "big-charge",
					chargeCents: charge.cents,
					usualCents: usual,
					timesTenths,
					priorCount: prior.length,
				},
				name: charge.name,
				privateOwners: charge.owners,
				reasonFor: (name) => bigChargeReason(name, charge.cents, usual, timesTenths),
			}),
		);
	}
	return out;
}
