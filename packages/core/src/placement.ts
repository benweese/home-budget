/**
 * Reconcile, placement: the day each posted bank item belongs on. A posted bank line goes on the day the bank posted
 * it, as a bank statement lists it, whatever purchase day a card line says: the bank's day is the one the balance
 * moves on. The one change is a posting that covers closed days (a weekend or a holiday): it is spread over them by
 * count in the bank's order. Paychecks and splits stay on the posted day. Matching still looks at a card line's
 * purchase day (so an entry typed on the day of the purchase is found); placement never does. Pure: nothing is
 * written here.
 */

import { isBankClosed } from "./bank-calendar.ts";
import { addDays, type IsoDate } from "./dates.ts";
import { matchWords, wordsMatch } from "./matching.ts";
import type { BankItem, ReconcileMatch, RecordEntry } from "./reconcile.ts";

/** Most days a posting can cover, the posted day included. */
const MAX_COVERED_DAYS = 7;

/** The posting day plus the bank-closed days right before it: Monday → Sat, Sun, Mon. */
export function postingCoveredDays(posted: IsoDate): IsoDate[] {
	const days = [posted];
	let day = addDays(posted, -1);
	while (days.length < MAX_COVERED_DAYS && isBankClosed(day)) {
		days.unshift(day);
		day = addDays(day, -1);
	}
	return days;
}

/** What placement needs from a posted bank item. */
export interface PlacementItem {
	readonly id: string;
	readonly posted: IsoDate;
	readonly description: string;
}

/**
 * The day each item belongs on: its posted day, except that items posted on a day that covers closed days are spread
 * over those days by count, in the order given (the bank's), the earlier days taking the extra ones: 7 over Sat / Sun /
 * Mon → 3 / 2 / 2. Items in `keep` stay on their posted day. The description is never read: a card line's own
 * purchase day does not move it.
 */
export function spreadPostings(
	items: readonly PlacementItem[],
	keep: ReadonlySet<string>,
): Map<string, IsoDate> {
	const out = new Map<string, IsoDate>(items.map((t) => [t.id, t.posted]));
	const byPosted = new Map<IsoDate, PlacementItem[]>();
	for (const t of items) {
		if (!keep.has(t.id)) byPosted.set(t.posted, [...(byPosted.get(t.posted) ?? []), t]);
	}
	for (const [posted, list] of byPosted) {
		const days = postingCoveredDays(posted);
		const base = Math.floor(list.length / days.length);
		const extra = list.length % days.length;
		let k = 0;
		days.forEach((day, i) => {
			for (let j = 0; j < base + (i < extra ? 1 : 0); j++) {
				const t = list.at(k++);
				if (t) out.set(t.id, day);
			}
		});
	}
	return out;
}

/** A paycheck: money in whose bank line, or the note of the entry it matched, has one of `paycheckWords` (whole words). */
export function isPaycheck(bank: BankItem, note: string, paycheckWords: readonly string[]): boolean {
	return (
		bank.amountCents > 0 &&
		(hasPaycheckWord(note, paycheckWords) || hasPaycheckWord(bank.description, paycheckWords))
	);
}

/** True when `text` has one of `paycheckWords` (whole words). */
export function hasPaycheckWord(text: string, paycheckWords: readonly string[]): boolean {
	const words = matchWords(text);
	return paycheckWords.some((w) => wordsMatch(matchWords(w), words, false));
}

/**
 * The day each posted bank item of a run belongs on: matched, amount-differs and missing items spread together
 * (so a weekend counts all of them), in the bank's order. Split parts and paychecks stay on the posted day. Pending
 * items have no day here. A day can be before the run's window start (a posting on its first day covers the closed
 * days before it); the write plan decides what to do with those.
 *
 * @param bankItems The run's bank items, in the bank's order.
 * @param match What {@link reconcileMatch} made of them.
 * @param paycheckWords Words that make money in a paycheck.
 */
export function placementDates<T extends RecordEntry>(
	bankItems: readonly BankItem[],
	match: ReconcileMatch<T>,
	paycheckWords: readonly string[],
): Map<string, IsoDate> {
	const keep = new Set<string>();
	const placed = new Set<string>();
	for (const p of [...match.matched, ...match.amountDiffers]) {
		placed.add(p.bank.id);
		if (("how" in p && p.how === "split") || isPaycheck(p.bank, p.entry.note, paycheckWords))
			keep.add(p.bank.id);
	}
	for (const b of match.missing) {
		placed.add(b.id);
		if (isPaycheck(b, "", paycheckWords)) keep.add(b.id);
	}
	const items: PlacementItem[] = [];
	for (const b of bankItems) {
		if (b.pending || b.posted === undefined || !placed.has(b.id)) continue;
		items.push({ id: b.id, posted: b.posted, description: b.description });
	}
	return spreadPostings(items, keep);
}
