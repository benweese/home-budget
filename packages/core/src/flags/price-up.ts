/**
 * MR-280, a price went up: a Recurring Subscription or fixed bill whose charge that really posted cost MORE than the one before it
 * for the same item. The two charges are the posted entries that stand for the item (their `recurring` link), the newer one is from
 * the last 14 days, and it is flagged when it is higher by at least $1.00 AND by at least 5% of the earlier one (cross-multiplied in
 * cents, never a float). A plan, a refund, a money movement or a charge that is not posted yet is not a charge here.
 *
 * It is only the FIRST charge at the new price: the next one at the same price is no rise against the one before it, so the flag
 * stops by itself (and a person's answer, "It's fine" or "Remind me in a week", is kept by the Worker as for any flag). A price that
 * went down or stayed is never flagged. A variable bill, and any item the household marked as varying (`varies`, the switch that
 * already exists for the missing-bill rule), is never read: its amount is meant to change. Severity: medium at a rise of $5.00 or more,
 * or of 20% or more of the earlier charge; otherwise low. Never high.
 *
 * Privacy as MR-240: the earlier charge is only read when everyone it is private to is also a person the newer one is private to,
 * so a flag never tells a second person about another's private spending. MR-281 says which flag wins when a charge fits two rules.
 */

import { compareDates, type IsoDate } from "../dates.ts";
import { formatDay, formatMoney } from "../format.ts";
import { bigChargeFlags } from "./big-charge.ts";
import { chargeStandsForItem, chargesOf, flagId, isRecent, rawFlag } from "./shared.ts";
import type { FlagLimits, FlagRecurring, FlagSeverity, FlagsInput, RawFlag } from "./types.ts";

/** The Recurring kinds this rule reads: the household's own list says these are fixed amounts. */
const KINDS: ReadonlySet<string | undefined> = new Set(["subscription", "fixed"]);

/**
 * The rise as a share of the earlier amount in whole percent, rounded DOWN (so "up 20%" is never said of 19.9%, and a flag that needs
 * 5% never reads "4%"). Integer maths only: cents times 100 over cents, floored.
 */
export const risePercentOf = (oldCents: number, riseCents: number): number =>
	oldCents <= 0 ? 0 : Math.floor((riseCents * 100) / oldCents);

/** Medium at a rise of $5.00 or more, or of 20% or more of the earlier charge; otherwise low. Cross-multiplied: no division. */
export function priceUpSeverity(oldCents: number, newCents: number, limits: FlagLimits): FlagSeverity {
	const rule = limits.priceUp;
	const rise = newCents - oldCents;
	return rise >= rule.mediumRiseCents || rise * 100 >= oldCents * rule.mediumRisePercent ? "medium" : "low";
}

/** "Gargoyle Gazette went from $9.99 to $12.99 (up $3.00, 30%), compared with the charge on Tue, Nov 3." */
export const priceUpReason = (
	name: string | undefined,
	oldCents: number,
	newCents: number,
	riseCents: number,
	risePercent: number,
	previousDate: IsoDate,
): string =>
	`${name ?? "This item"} went from ${formatMoney(oldCents)} to ${formatMoney(newCents)} (up ${formatMoney(riseCents)}, ${String(risePercent)}%), compared with the charge on ${formatDay(previousDate)}.`;

/** Whether an item is one the rule reads: an expense of a kind with a fixed amount, not marked as varying. */
export const isPriceWatched = (item: FlagRecurring): boolean =>
	item.amountCents < 0 && KINDS.has(item.kind) && item.varies !== true;

/** Flags the first higher charge of a subscription or fixed bill (MR-280, MR-281). */
export function priceUpFlags(input: FlagsInput, limits: FlagLimits): RawFlag[] {
	const rule = limits.priceUp;
	// A charge Bigger than usual (MR-240) already raised is that rule's alone (MR-281).
	const bigger = new Set(bigChargeFlags(input, limits).flatMap((flag) => flag.subject.entryIds));
	const out: RawFlag[] = [];
	// One charge is one flag, even when two items share a name: a second would carry the same id and be shown twice.
	const flagged = new Set<string>();
	// Posted money out, not a movement, a mortgage entry or a fund's money back, oldest first (as `chargesOf` hands them).
	const posted = chargesOf(input.entries, input.envelopes, input.today).filter(
		(c) => c.entry.status === "posted",
	);
	for (const item of input.recurring.filter(isPriceWatched)) {
		// A bank line counts when it is linked to the item, or linked to none and at the item's store (MR-280).
		const own = posted.filter((c) => chargeStandsForItem(item, c, input.recurring));
		for (const [i, { entry, owners }] of own.entries()) {
			if (!isRecent(entry.date, input.today, limits) || bigger.has(entry.id) || flagged.has(entry.id))
				continue;
			// Two charges for one item on one day are one purchase twice (a double charge's business), not a price.
			if (own.some((o) => o.entry.id !== entry.id && compareDates(o.entry.date, entry.date) === 0)) continue;
			const previous = own
				.slice(0, i)
				.filter((o) => o.owners.every((owner) => owners.includes(owner)))
				.at(-1)?.entry;
			if (previous === undefined) continue;
			const oldCents = -previous.amountCents;
			const newCents = -entry.amountCents;
			const riseCents = newCents - oldCents;
			if (riseCents < rule.minRiseCents || riseCents * 100 < oldCents * rule.minRisePercent) continue;
			const risePercent = risePercentOf(oldCents, riseCents);
			flagged.add(entry.id);
			out.push(
				rawFlag({
					rule: "price-up",
					severity: priceUpSeverity(oldCents, newCents, limits),
					// From the new charge and the earlier amount, never from the item's name: an id is shown to everyone.
					id: flagId("price-up", entry.id, String(oldCents)),
					date: entry.date,
					amountCents: entry.amountCents,
					subject: { entryIds: [entry.id], recurringId: item.id },
					facts: {
						rule: "price-up",
						recurringId: item.id,
						chargeCents: newCents,
						oldCents,
						riseCents,
						risePercent,
						previousDate: previous.date,
					},
					name: item.name,
					privateOwners: owners,
					reasonFor: (name) => priceUpReason(name, oldCents, newCents, riseCents, risePercent, previous.date),
				}),
			);
		}
	}
	return out;
}
