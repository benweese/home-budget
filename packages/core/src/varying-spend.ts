/**
 * What each store's amounts do over time (MR-211): a grocery chain is the same store with a new total on every visit, so the
 * app keeps track of the last few amounts and of the money out by month for every store the household has an alias for.
 * Nothing is marked and nothing is switched on: an alias is enough. The numbers are for the Aliases page now and for
 * Insights widgets later.
 *
 * Pure: entries and aliases come in as plain facts, words and money go out as integer cents.
 *
 * - {@link varyingSpend}: per alias that has posted spending in the window, the last 8 amounts (newest first, with how long
 *   ago), typical, lowest, highest, the latest against typical and the money out by month for the last
 *   {@link VARY_MONTHS} months.
 * - {@link varyingTableView}: that, in words, for a small table.
 *
 * Only posted money out counts. A store is its canonical merchant name (the alias's name and the entry's saved `merchant`,
 * case, spaces and punctuation ignored), so every alias row for one company reads the same.
 */

import { daysBetween, dateInZone, parseIsoDate, type IsoDate } from "./dates.ts";
import type { EntryStatus } from "./entries.ts";
import { formatDay, formatMoney } from "./format.ts";
import { canonicalKey } from "./merchants.ts";

/** How many of a store's latest posted amounts say what is usual for it. */
export const VARY_SAMPLE = 8;
/** Fewer posted amounts than this say nothing about what is usual: no judgement is made. */
export const VARY_MIN_SAMPLES = 3;
/** How many calendar months (this one included) the history reaches back. */
export const VARY_MONTHS = 6;
/** The most entries a caller needs to pass for one store: the months' worth, with room for a busy shopper. */
export const VARY_ENTRY_LIMIT = 300;

/** What the numbers read of an entry. Money out is negative. */
export interface VaryEntry {
	readonly id: string;
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly status: EntryStatus;
	/** The canonical merchant the entry was saved with. */
	readonly merchant?: string | null;
}

/** The part of an alias this reads. */
export interface VaryAlias {
	readonly id: string;
	readonly merchant: string;
}

/** The middle of the numbers, whole cents (an even count takes the middle two and rounds half a cent up). 0 for none. */
export function medianCents(values: readonly number[]): number {
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	const high = sorted.at(mid);
	if (high === undefined) return 0;
	if (sorted.length % 2 === 1) return high;
	const low = sorted.at(mid - 1) ?? high;
	return Math.ceil((low + high) / 2);
}

const MONTH_NAMES = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
] as const;

/** '2026-12' for a day. */
const monthOf = (date: string): string => date.slice(0, 7);

/** The month `back` months before the one `today` is in, as '2026-12'. */
function monthBack(today: IsoDate, back: number): string {
	const year = Number(today.slice(0, 4));
	const index = Number(today.slice(5, 7)) - 1 - back;
	const y = year + Math.floor(index / 12);
	const m = ((index % 12) + 12) % 12;
	return `${String(y).padStart(4, "0")}-${String(m + 1).padStart(2, "0")}`;
}

/** "Dec 2026" for '2026-12'. */
export function monthLabel(month: string): string {
	const name = MONTH_NAMES.at(Number(month.slice(5, 7)) - 1) ?? "";
	return `${name} ${month.slice(0, 4)}`;
}

/** The first day of the oldest month the history reaches (the day the window opens). */
export function varyWindowStart(today: IsoDate): IsoDate {
	return parseIsoDate(`${monthBack(today, VARY_MONTHS - 1)}-01`);
}

/** One posted amount of a store. */
export interface VaryAmount {
	readonly entryId: string;
	readonly date: IsoDate;
	/** Money out as a positive number of cents. */
	readonly cents: number;
	/** Whole days before today (0 = today). */
	readonly daysAgo: number;
}

/** A store's money out in one month. */
export interface VaryMonth {
	/** '2026-12'. */
	readonly month: string;
	/** "Dec 2026". */
	readonly label: string;
	/** Money out that month, positive cents. */
	readonly totalCents: number;
	readonly count: number;
}

/** One tracked alias's numbers over the last {@link VARY_MONTHS} months. */
export interface VaryingStore {
	readonly aliasId: string;
	readonly merchant: string;
	/** Posted money-out entries in the months counted. */
	readonly count: number;
	/** The latest {@link VARY_SAMPLE} amounts, newest first. */
	readonly recent: readonly VaryAmount[];
	/** The median of `recent`; none until there are {@link VARY_MIN_SAMPLES} of them. */
	readonly typicalCents: number | null;
	/** The least and most of `recent`. */
	readonly lowestCents: number;
	readonly highestCents: number;
	/** The newest amount minus typical (positive = more than usual); none without a typical. */
	readonly lastVsTypicalCents: number | null;
	/** The last {@link VARY_MONTHS} months, oldest first, this month last (a month with nothing is 0). */
	readonly months: readonly VaryMonth[];
}

const newestFirst = (a: VaryEntry, b: VaryEntry): number =>
	a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : a.id > b.id ? -1 : 0;

/** Posted money out of one store (by canonical merchant), in the months counted up to `today`, newest first. */
function storeEntries(
	entries: readonly VaryEntry[],
	merchantKey: string,
	from: IsoDate,
	to: IsoDate,
): VaryEntry[] {
	if (merchantKey === "") return [];
	return entries
		.filter(
			(e) =>
				e.status === "posted" &&
				e.amountCents < 0 &&
				e.date >= from &&
				e.date <= to &&
				e.merchant !== undefined &&
				e.merchant !== null &&
				canonicalKey(e.merchant) === merchantKey,
		)
		.sort(newestFirst);
}

/**
 * The per-store numbers for every alias whose store has posted money out in the months counted, in the aliases' order (an
 * alias with none has no entry here). `now` is the moment asked, `timeZone` the household's (the day the history ends on).
 * Entries after today and entries that are not posted money out are ignored; the newest first order is made here, from the
 * dates, whatever order `entries` come in.
 */
export function varyingSpend(
	entries: readonly VaryEntry[],
	aliases: readonly VaryAlias[],
	now: Date,
	timeZone = "UTC",
): VaryingStore[] {
	const today = dateInZone(now, timeZone);
	const from = varyWindowStart(today);
	const monthKeys = Array.from({ length: VARY_MONTHS }, (_, i) => monthBack(today, VARY_MONTHS - 1 - i));
	const stores: VaryingStore[] = [];
	for (const alias of aliases) {
		const own = storeEntries(entries, canonicalKey(alias.merchant), from, today);
		if (own.length === 0) continue;
		const recent = own.slice(0, VARY_SAMPLE).map((e): VaryAmount => ({
			entryId: e.id,
			date: e.date,
			cents: -e.amountCents,
			daysAgo: daysBetween(e.date, today),
		}));
		const cents = recent.map((r) => r.cents);
		const typical = recent.length >= VARY_MIN_SAMPLES ? medianCents(cents) : null;
		stores.push({
			aliasId: alias.id,
			merchant: alias.merchant,
			count: own.length,
			recent,
			typicalCents: typical,
			lowestCents: Math.min(...cents),
			highestCents: Math.max(...cents),
			lastVsTypicalCents: typical === null ? null : (cents.at(0) ?? 0) - typical,
			months: monthKeys.map((month) => {
				const inMonth = own.filter((e) => monthOf(e.date) === month);
				return {
					month,
					label: monthLabel(month),
					totalCents: inMonth.reduce((sum, e) => sum - e.amountCents, 0),
					count: inMonth.length,
				};
			}),
		});
	}
	return stores;
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** "$12.40 more than usual." / "$5.00 less than usual." / "Right at the usual amount." */
export function usualDifferenceWords(differenceCents: number): string {
	if (differenceCents === 0) return "Right at the usual amount.";
	const money = formatMoney(Math.abs(differenceCents));
	return differenceCents > 0 ? `${money} more than usual.` : `${money} less than usual.`;
}

// ---------------------------------------------------------------------------------------------------------------
// In words, for a small table

/** One recent amount, in words. */
export interface VaryingAmountRow {
	/** The entry this amount is (a stable key for a drawn row). */
	readonly entryId: string;
	/** "Tue, Dec 1". */
	readonly dayText: string;
	/** "9 days ago", "today". */
	readonly agoText: string;
	/** "$84.10" (what was spent; no sign: the column says it). */
	readonly amountText: string;
	/** The amount as money out (negative), for the one way a page draws money (MR-160). */
	readonly moneyCents: number;
}

/** One month's total, in words. */
export interface VaryingMonthRow {
	readonly label: string;
	readonly totalText: string;
	readonly countText: string;
	/** The month's total as money out (negative). */
	readonly moneyCents: number;
}

/** One store's table, in words (a table, not a picture; no colour carries any of it). */
export interface VaryingTableView {
	readonly aliasId: string;
	readonly merchant: string;
	readonly heading: string;
	/** What the numbers say in a sentence or two. */
	readonly summary: readonly string[];
	readonly amountsCaption: string;
	readonly amounts: readonly VaryingAmountRow[];
	readonly monthsCaption: string;
	readonly months: readonly VaryingMonthRow[];
}

const agoWords = (days: number): string =>
	days === 0 ? "today" : days === 1 ? "yesterday" : `${String(days)} days ago`;

/** A store's numbers in words. */
export function varyingTableView(store: VaryingStore): VaryingTableView {
	const { recent } = store;
	const summary: string[] = [
		store.typicalCents === null
			? `${plural(recent.length, "posted amount", "posted amounts")} so far. It takes ${String(VARY_MIN_SAMPLES)} to say what is usual.`
			: `Usual: ${formatMoney(store.typicalCents)}, the middle of the last ${plural(recent.length, "amount", "amounts")}.`,
		`Lowest ${formatMoney(store.lowestCents)}, highest ${formatMoney(store.highestCents)}.`,
	];
	if (store.lastVsTypicalCents !== null) {
		summary.push(
			store.lastVsTypicalCents === 0
				? "The latest was right at the usual amount."
				: `The latest was ${usualDifferenceWords(store.lastVsTypicalCents)}`,
		);
	}
	return {
		aliasId: store.aliasId,
		merchant: store.merchant,
		heading: `Spending at ${store.merchant}`,
		summary,
		amountsCaption: `The last ${plural(recent.length, "amount", "amounts")}, newest first`,
		amounts: recent.map((r) => ({
			entryId: r.entryId,
			dayText: formatDay(r.date),
			agoText: agoWords(r.daysAgo),
			amountText: formatMoney(r.cents),
			moneyCents: -r.cents,
		})),
		monthsCaption: `Money out by month, the last ${String(VARY_MONTHS)} months`,
		months: store.months.map((m) => ({
			label: m.label,
			totalText: formatMoney(m.totalCents),
			countText: plural(m.count, "amount", "amounts"),
			moneyCents: -m.totalCents,
		})),
	};
}
