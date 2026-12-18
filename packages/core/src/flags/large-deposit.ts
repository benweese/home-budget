/**
 * MR-401, a large deposit worth a thought: money that came into checking, is $1,000.00 or more, and is nothing the household
 * usually gets (a tax refund, a gift, a sale). It suggests "move some to the backup fund?" and nothing else: the app never moves
 * money, so the answer is the household's, at its bank. "It's fine" hides the flag (the usual dismissal); moving the money clears it
 * by itself, because a savings-out transfer (a money movement) dated on or after the deposit that adds up to at least half of it
 * means it was handled.
 *
 * A deposit is read only when it is from the last 14 days, posted or pending (not a plan), not after today, not a money movement,
 * not a mortgage entry, not linked to a Recurring item (a paycheck is expected), and not drawn on a fund. It is
 * usual, and so not flagged, when the same source (the same store key, as the charge rules read it) put in at least half as much
 * earlier in the look-back. A source with no usable name (a payment app's own word) has no usual, so a large one is flagged.
 * Severity: medium from $5,000.00, otherwise low; never high. Only the admin is sent it (savings is the admin's), and privacy is as
 * MR-240: a deposit private to someone is named only to them.
 */

import { addDays, compareDates, type IsoDate } from "../dates.ts";
import { formatDay, formatMoney } from "../format.ts";
import { flagId, isRecent, merchantKeyOf, nameOf, privateOwnersOf, rawFlag } from "./shared.ts";
import type { FlagEntry, FlagLimits, FlagSeverity, FlagsInput, RawFlag } from "./types.ts";

/** Medium from the limit's `mediumCents`, otherwise low. */
export const largeDepositSeverity = (cents: number, limits: FlagLimits): FlagSeverity =>
	cents >= limits.largeDeposit.mediumCents ? "medium" : "low";

/** "A deposit of $1,500.00 from Gargoyle Refund on Thu, Dec 3 is more than the usual. Move some to the backup fund? ..." */
export const largeDepositReason = (name: string | undefined, cents: number, day: IsoDate): string =>
	`A deposit of ${formatMoney(cents)}${name === undefined || name === "" ? "" : ` from ${name}`} on ${formatDay(day)} is not one of the usual ones. Move some to savings for the backup fund? Budget Bob never moves money: do it at your bank, and this clears when the transfer shows up.`;

/** Whether an entry is money in that is a plain deposit (not a plan, a movement, a mortgage entry or a fund's money). */
const isDeposit = (entry: FlagEntry, input: FlagsInput): boolean => {
	if (entry.amountCents <= 0 || entry.status === "planned") return false;
	if (entry.movement === true || entry.mortgage !== undefined) return false;
	if (compareDates(entry.date, input.today) > 0) return false;
	const funds = new Set(input.envelopes.filter((e) => e.kind === "fund").map((e) => e.id));
	return !entry.parts.some((part) => funds.has(part.envelopeId));
};

/** The flags this rule raises. */
export function largeDepositFlags(input: FlagsInput, limits: FlagLimits): RawFlag[] {
	const rule = limits.largeDeposit;
	const deposits = input.entries.filter((entry) => isDeposit(entry, input));
	const movedOut = input.entries.filter(
		(entry) =>
			entry.savingsOut === true &&
			entry.amountCents < 0 &&
			entry.status !== "planned" &&
			compareDates(entry.date, input.today) <= 0,
	);
	const out: RawFlag[] = [];
	for (const entry of deposits) {
		if (entry.recurring !== undefined || entry.amountCents < rule.minCents) continue;
		if (!isRecent(entry.date, input.today, limits)) continue;
		const key = merchantKeyOf(entry);
		const since = addDays(entry.date, -rule.lookbackDays);
		const usual =
			key !== undefined &&
			deposits.some(
				(other) =>
					compareDates(other.date, entry.date) <= 0 &&
					compareDates(other.date, since) >= 0 &&
					merchantKeyOf(other) === key &&
					other.amountCents * 100 >= entry.amountCents * rule.usualPercent &&
					// The same day counts only for the one that came first, so two like deposits never cancel each other.
					(compareDates(other.date, entry.date) < 0 || other.id < entry.id),
			);
		if (usual) continue;
		const moved = movedOut
			.filter((m) => compareDates(m.date, entry.date) >= 0)
			.reduce((sum, m) => sum - m.amountCents, 0);
		if (moved * 100 >= entry.amountCents * rule.handledPercent) continue;
		out.push(
			rawFlag({
				rule: "large-deposit",
				severity: largeDepositSeverity(entry.amountCents, limits),
				id: flagId("large-deposit", entry.id),
				date: entry.date,
				amountCents: entry.amountCents,
				subject: { entryIds: [entry.id] },
				facts: { rule: "large-deposit", depositCents: entry.amountCents, movedCents: moved },
				name: nameOf(entry),
				privateOwners: privateOwnersOf(entry, input.envelopes),
				reasonFor: (name) => largeDepositReason(name, entry.amountCents, entry.date),
			}),
		);
	}
	return out;
}
