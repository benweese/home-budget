/**
 * Reconcile, placement: the day each posted bank item belongs on. A posting that covers closed days (a weekend or
 * a holiday) is spread over them by count in the bank's order; paychecks and splits stay on the posted day; and a
 * card line bought in another envelope week goes on its purchase day. Pure: nothing is written here.
 */

import { isBankClosed } from "./bank-calendar.ts";
import { addDays, daysBetween, isIsoDate, type IsoDate } from "./dates.ts";
import { debitMonthDay, matchWords, wordsMatch, type BankLineWords } from "./matching.ts";
import type { BankItem, ReconcileMatch, RecordEntry } from "./reconcile.ts";
import { envelopeWeek } from "./weeks.ts";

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

/**
 * The day a debit-card line says it was bought ("<lead> MM/DD …"): in the posted day's year, or the year before
 * when that would be after the posted day (bought Dec 31, posted Jan 4). Undefined when the line has no debit date
 * or the day doesn't exist in that year.
 */
export function purchaseDate(line: string, posted: IsoDate, words: BankLineWords): IsoDate | undefined {
	const md = debitMonthDay(line, words);
	if (!md) return undefined;
	const year = Number(posted.slice(0, 4));
	const pad = (n: number): string => String(n).padStart(2, "0");
	const on = (y: number): IsoDate | undefined => {
		const text = `${String(y)}-${pad(md.month)}-${pad(md.day)}`;
		return isIsoDate(text) ? text : undefined;
	};
	const sameYear = on(year);
	if (sameYear === undefined) return undefined;
	return daysBetween(sameYear, posted) >= 0 ? sameYear : on(year - 1);
}

/** What placement needs from a posted bank item. */
export interface PlacementItem {
	readonly id: string;
	readonly posted: IsoDate;
	readonly description: string;
}

/**
 * The day each item belongs on. Items posted on a day that covers closed days are spread over those days by count,
 * in the order given (the bank's), the earlier days taking the extra ones: 7 over Sat / Sun / Mon → 3 / 2 / 2. Then a
 * card line whose purchase day is in another envelope week than its day goes on its purchase day. Items in `keep`
 * stay on their posted day.
 */
export function spreadPostings(
	items: readonly PlacementItem[],
	keep: ReadonlySet<string>,
	words: BankLineWords,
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
	for (const t of items) {
		const day = out.get(t.id);
		const bought = purchaseDate(t.description, t.posted, words);
		if (keep.has(t.id) || !day || !bought) continue;
		if (envelopeWeek(bought).start !== envelopeWeek(day).start) out.set(t.id, bought);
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
 * days before it, or a card line was bought earlier); the write plan decides what to do with those.
 *
 * @param bankItems The run's bank items, in the bank's order.
 * @param match What {@link reconcileMatch} made of them.
 * @param paycheckWords Words that make money in a paycheck.
 * @param words The bank's line words.
 */
export function placementDates<T extends RecordEntry>(
	bankItems: readonly BankItem[],
	match: ReconcileMatch<T>,
	paycheckWords: readonly string[],
	words: BankLineWords,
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
	return spreadPostings(items, keep, words);
}
