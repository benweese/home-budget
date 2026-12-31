/**
 * MR-624, the two debt alerts: a monthly payment that has not shown up on the debt's account, and a new purchase on a card that
 * should be closed. Both are decided in `debt-bank.ts` (MR-620, MR-622); this only words them as flags. Debts are seen by both
 * people (MR-424), so neither is private.
 */

import { daysBetween, type IsoDate } from "../dates.ts";
import { formatDay, formatMoney } from "../format.ts";
import { flagId, rawFlag, shortName } from "./shared.ts";
import type { FlagsInput, RawFlag } from "./types.ts";

/** "The $80.00 payment to Example Card due Mon, Feb 15 hasn't shown up on its account." */
export const debtPaymentReason = (name: string | undefined, cents: number, due: IsoDate): string =>
	`The ${formatMoney(cents)} payment to ${name || "a debt"} due ${formatDay(due)} hasn't shown up on its account.`;

/** "Example Card should be closed, but $12.00 was charged on Mon, Feb 1 (STREAMING CLUB)." */
export const closedCardChargeReason = (
	name: string | undefined,
	cents: number,
	day: IsoDate,
	description: string,
): string =>
	`${name || "A card"} should be closed, but ${formatMoney(cents)} was charged on ${formatDay(day)}${description === "" ? "" : ` (${shortName(description)})`}.`;

/** One flag for each pay day with nothing to show for it. */
export function debtPaymentFlags(input: FlagsInput): RawFlag[] {
	return (input.missedPayments ?? []).map((m) =>
		rawFlag({
			rule: "debt-payment",
			severity: "high",
			id: flagId("debt-payment", `${m.debtId}|${m.dueDate}`),
			date: m.dueDate,
			amountCents: -m.monthlyCents,
			subject: { entryIds: [] },
			facts: {
				rule: "debt-payment",
				debtId: m.debtId,
				dueDate: m.dueDate,
				monthlyCents: m.monthlyCents,
				daysLate: daysBetween(m.dueDate, input.today),
			},
			name: m.debtName,
			privateOwners: [],
			reasonFor: (name) => debtPaymentReason(name, m.monthlyCents, m.dueDate),
		}),
	);
}

/** One flag for each new purchase on a closed card. */
export function closedCardChargeFlags(input: FlagsInput): RawFlag[] {
	return (input.closedCardCharges ?? []).map((c) =>
		rawFlag({
			rule: "closed-card-charge",
			severity: "high",
			id: flagId("closed-card-charge", `${c.debtId}|${c.lineId}`),
			date: c.day,
			amountCents: c.amountCents,
			subject: { entryIds: [] },
			facts: { rule: "closed-card-charge", debtId: c.debtId, chargeCents: -c.amountCents },
			name: c.debtName,
			privateOwners: [],
			reasonFor: (name) => closedCardChargeReason(name, -c.amountCents, c.day, c.description),
		}),
	);
}
