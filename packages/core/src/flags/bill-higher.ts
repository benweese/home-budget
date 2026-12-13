/**
 * MR-257, a bill came in higher than its rule: a charge that happened (not a plan) in the last 14 days stands for a Recurring bill
 * and is at least $1.00 more than the item's amount. A charge stands for an item when it names the item (an entry's `recurring`
 * link) or is at a store with the item's name; one that stands for another item never does. It asks the question the Ledger asks of a
 * changed date: "Update the recurring amount from now on?" The two answers every flag has are "No" (It's fine, or a reminder in
 * a week); "Yes" is the admin's button, which sends the same save the Recurring page sends. Left alone: variable bills (their planned
 * amount already follows the last charge, MR-255), paychecks, income, transfers, the old mortgage set-aside, an item the household
 * said varies, and a charge that is not more than $1.00 over.
 *
 * Also here: {@link lastPostedCents}, the amount a variable bill's planned lines follow (MR-255).
 */

import type { IsoDate } from "../dates.ts";
import { canonicalKey } from "../merchants.ts";
import { formatDay } from "../format.ts";
import { compareDates } from "../dates.ts";
import { isWatchedBill } from "./missing-bill.ts";
import { chargesOf, flagId, isRecent, keysMatch, money, rawFlag, type Charge } from "./shared.ts";
import type { FlagEntry, FlagLimits, FlagRecurring, FlagSeverity, FlagsInput, RawFlag } from "./types.ts";

/** A charge must be at least this much more than the rule to raise the flag ($1.00). */
export const BILL_HIGHER_MIN_OVER_CENTS = 100;
/** Over by this many tenths of a percent or more is "Worth a look" (10%); below it, "Just so you know". */
export const BILL_HIGHER_MEDIUM_TENTHS_PERCENT = 100;

/** Whether a charge stands for the item: it is linked to it, or it is at a store with the item's name and linked to no other item. */
export function chargeStandsForItem(item: Pick<FlagRecurring, "id" | "name">, charge: Charge): boolean {
	const link = charge.entry.recurring;
	if (link !== undefined) return link.itemId === item.id;
	return keysMatch(canonicalKey(item.name), charge.key);
}

export const billHigherSeverity = (chargeCents: number, ruleCents: number): FlagSeverity =>
	(chargeCents - ruleCents) * 1000 >= ruleCents * BILL_HIGHER_MEDIUM_TENTHS_PERCENT ? "medium" : "low";

/** "Hearse payment came to $640.00, $28.00 more than the recurring $612.00. Update the recurring amount from now on?" */
export const billHigherReason = (
	name: string | undefined,
	chargeCents: number,
	ruleCents: number,
	date: IsoDate,
): string =>
	`${name ?? "A bill"} came to ${money(chargeCents)} on ${formatDay(date)}, ${money(chargeCents - ruleCents)} more than the recurring ${money(ruleCents)}. Update the recurring amount from now on?`;

/** Whether this is a bill whose higher charge the rule watches: a watched bill that is not variable (MR-255 covers those). */
export const isFixedBill = (item: FlagRecurring): boolean =>
	isWatchedBill(item) && item.kind !== "variable bill";

export function billHigherFlags(input: FlagsInput, limits: FlagLimits): RawFlag[] {
	const charges = chargesOf(input.entries, input.envelopes, input.today);
	const out: RawFlag[] = [];
	for (const item of input.recurring) {
		if (!isFixedBill(item)) continue;
		const ruleCents = -item.amountCents;
		for (const charge of charges) {
			if (!isRecent(charge.entry.date, input.today, limits)) continue;
			if (charge.cents - ruleCents < BILL_HIGHER_MIN_OVER_CENTS) continue;
			if (!chargeStandsForItem(item, charge)) continue;
			out.push(
				rawFlag({
					rule: "bill-higher",
					severity: billHigherSeverity(charge.cents, ruleCents),
					id: flagId("bill-higher", item.id, charge.entry.id),
					date: charge.entry.date,
					amountCents: charge.entry.amountCents,
					subject: { entryIds: [charge.entry.id], recurringId: item.id },
					facts: { rule: "bill-higher", recurringId: item.id, chargeCents: charge.cents, ruleCents },
					name: item.name,
					privateOwners: charge.owners,
					reasonFor: (name) => billHigherReason(name, charge.cents, ruleCents, charge.entry.date),
				}),
			);
		}
	}
	return out;
}

/**
 * What the bank last posted for a variable bill, signed like the item (MR-255): the newest Posted charge, not after `today`, that
 * stands for the item. None when nothing posted stands for it. The Worker hands it to the forecast as `lastActualCents`.
 */
export function lastPostedCents(
	item: Pick<FlagRecurring, "id" | "name" | "amountCents">,
	entries: readonly FlagEntry[],
	today: IsoDate,
): number | undefined {
	let best: Charge | undefined;
	for (const charge of chargesOf(entries, [], today)) {
		if (charge.entry.status !== "posted" || !chargeStandsForItem(item, charge)) continue;
		// Oldest first, so the last one that stands wins.
		if (best === undefined || compareDates(charge.entry.date, best.entry.date) >= 0) best = charge;
	}
	return best === undefined ? undefined : item.amountCents < 0 ? -best.cents : best.cents;
}
