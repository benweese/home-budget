/**
 * Which day the bank's stored balance belongs to. The bank reports its posted balance at one moment (its "as of"); the
 * app's rules read it as the balance at the end of today, with every Posted entry dated today or earlier already in it
 * (see `recordBalanceOnDay` and the forecast's opening balance). That holds when the balance is fresh. A balance from an
 * earlier day (an import's, or a pull that failed) is the balance at the end of THAT day: a Posted entry dated after it
 * is not in it yet, and leaving it out of the chain puts the balance on the wrong day and every day around it wrong.
 *
 * So the balance is brought forward to today before the rules read it: the Posted entries dated after the as-of day,
 * up to today, go on top. Where an entry came from does not matter: a balance reported on one day cannot hold a line
 * the bank dated on a later day, whether the line was typed, loaded from a bank file after the balance was taken, or
 * confirmed by reconcile since. (A live pull rewrites the balance and its as-of together, so a fresh balance has
 * nothing after its day; the pull stamps its newest posted line's moment when the bank's own balance-date lags its lines, see
 * `balanceAsOf` in the Worker's pull/persist.ts.) Pure.
 */

import { daysBetween, type IsoDate } from "./dates.ts";
import type { EntryStatus } from "./entries.ts";

function assertCents(cents: number, what: string): void {
	if (!Number.isSafeInteger(cents)) throw new RangeError(`${what} must be whole cents: ${String(cents)}`);
}

/** An entry as the anchor reads it. */
export interface AnchorEntry {
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly status: EntryStatus;
}

/**
 * The bank's posted balance at the end of `today`: `balanceCents` (the bank's, as of the end of `asOfDay`) plus the
 * Posted entries dated after `asOfDay` up to `today`. An as-of day after today, or none, means a fresh balance:
 * it is returned as it is.
 */
export function postedBalanceToday(
	balanceCents: number,
	asOfDay: IsoDate | undefined,
	today: IsoDate,
	entries: readonly AnchorEntry[],
): number {
	assertCents(balanceCents, "balanceCents");
	if (asOfDay === undefined || daysBetween(asOfDay, today) <= 0) return balanceCents;
	let balance = balanceCents;
	for (const entry of entries) {
		if (entry.status !== "posted") continue;
		if (daysBetween(asOfDay, entry.date) > 0 && daysBetween(entry.date, today) >= 0) {
			assertCents(entry.amountCents, "amountCents");
			balance += entry.amountCents;
		}
	}
	return balance;
}
