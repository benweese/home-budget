/**
 * Which entries a page snapshot has to carry. The pages read a window around today (the ledger's days, the Needs-a-note
 * list, the envelope weeks, the forecast), not the whole history, but every entry used to ride along: with a year of
 * data the entries were nearly all of the response. {@link entriesForSnapshot} drops the ones no page number can read,
 * so a trimmed snapshot gives exactly the numbers of the full one (the tests hold the two together).
 *
 * What an old entry can still change, and so is kept:
 * - Anything not Posted: it counts in every day's record balance and the forecast (past due), however old.
 * - An envelope's spending: a weekly envelope's weeks reach back {@link SNAPSHOT_BACK_DAYS}; a custom (fund) envelope
 *   counts everything from its start, so the window opens as far back as the earliest custom start.
 * - The mortgage pot: it counts from the 1st of a month (at most 30 days back), and a shifted set-aside counts on its
 *   scheduled date (a week of room before that): {@link SNAPSHOT_BACK_DAYS} is longer than both.
 * - A recurring occurrence the entry stands for, when the occurrence is inside the window.
 * A Posted entry before the window that none of these touch is the bank's own balance already (the snapshot's opening
 * balance), so it drops out without moving any number.
 */

import { addDays, compareDates, type IsoDate } from "./dates.ts";
import type { Envelope } from "./envelopes.ts";
import type { ForecastEntry } from "./forecast.ts";
import { PICK_DAY_BACK_DAYS } from "./partner.ts";
import { NEEDS_NOTE_LOOKBACK_DAYS } from "./payment-notes.ts";
import { RECENT_ADDS_DAYS } from "./recently-added.ts";

/**
 * The days back from today a snapshot always keeps: the longest any page reads. The ledger's "Pick a day" range reaches
 * {@link PICK_DAY_BACK_DAYS} back and its envelope week starts up to a week and a day before that; Needs a note reads
 * {@link NEEDS_NOTE_LOOKBACK_DAYS}; Recently added reads entries added in the last {@link RECENT_ADDS_DAYS}, and an added
 * entry can be dated up to {@link PICK_DAY_BACK_DAYS} before that. A week more covers a page left open past midnight.
 */
export const SNAPSHOT_BACK_DAYS =
	Math.max(NEEDS_NOTE_LOOKBACK_DAYS, PICK_DAY_BACK_DAYS + 8, RECENT_ADDS_DAYS + PICK_DAY_BACK_DAYS) + 7;

const earliest = (a: IsoDate, b: IsoDate): IsoDate => (compareDates(a, b) <= 0 ? a : b);

/** The first day whose Posted entries a snapshot for `today` keeps. */
export function snapshotCutoff(today: IsoDate, envelopes: readonly Envelope[]): IsoDate {
	let cutoff = addDays(today, -SNAPSHOT_BACK_DAYS);
	for (const envelope of envelopes) {
		if (envelope.cadence.kind === "custom") cutoff = earliest(cutoff, envelope.cadence.start);
	}
	return cutoff;
}

/** The entries a page snapshot for `today` carries, in their order: see the file's note for what is left out. */
export function entriesForSnapshot<E extends ForecastEntry>(
	entries: readonly E[],
	today: IsoDate,
	envelopes: readonly Envelope[],
): E[] {
	const cutoff = snapshotCutoff(today, envelopes);
	return entries.filter(
		(e) =>
			e.status !== "posted" ||
			compareDates(e.date, cutoff) >= 0 ||
			(e.recurring !== undefined && compareDates(e.recurring.scheduled, cutoff) >= 0),
	);
}
