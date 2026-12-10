/**
 * Stores whose amount is different every time (MR-210, MR-211): a grocery chain is the same store with a new total
 * on each visit, so the admin marks its alias "The amount is different every time" and the app tracks what it usually
 * costs instead of treating each difference as a problem.
 *
 * Pure: entries and aliases come in as plain facts, words and money go out as integer cents.
 *
 * - {@link varyExpectation}: Reconcile's reading of ONE bank line against what the store usually costs (typical = the
 *   median of its last up to {@link VARY_SAMPLE} posted amounts). Fewer than {@link VARY_MIN_SAMPLES} amounts say nothing;
 *   an amount more than {@link VARY_FAR_PERCENT} per cent above the store's highest of those is "far".
 * - {@link varyingSpend}: the same facts over time, per tracked alias, for the Aliases page and any Insights widget:
 *   the last 8 amounts (newest first, with how long ago), typical, lowest, highest, last against typical and the
 *   money out by month for the last {@link VARY_MONTHS} months.
 * - {@link varyingTableView}: that, in words, for a small table.
 *
 * Only posted money out counts. A store is tracked by its canonical merchant name (the alias's name and the entry's
 * saved `merchant`, case, spaces and punctuation ignored), so every alias row for one company reads the same.
 */

import { daysBetween, dateInZone, parseIsoDate, type IsoDate } from "./dates.ts";
import type { EntryStatus } from "./entries.ts";
import { formatDay, formatMoney } from "./format.ts";
import { canonicalKey } from "./merchants.ts";

/** How many of a store's latest posted amounts say what is usual for it. */
export const VARY_SAMPLE = 8;
/** Fewer posted amounts than this say nothing about what is usual: no judgement is made. */
export const VARY_MIN_SAMPLES = 3;
/** An amount more than this per cent above the store's highest of the latest amounts is far beyond the usual range. */
export const VARY_FAR_PERCENT = 50;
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
	readonly varies?: boolean;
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
	/** The least and most of `recent`; none when there are none. */
	readonly lowestCents: number | null;
	readonly highestCents: number | null;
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
 * The per-store numbers for every tracked alias (`varies` true), in the aliases' order. `now` is the moment asked, `timeZone`
 * the household's (the day the history ends on). Entries after today and entries that are not posted money out are ignored.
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
	return aliases
		.filter((alias) => alias.varies === true)
		.map((alias): VaryingStore => {
			const own = storeEntries(entries, canonicalKey(alias.merchant), from, today);
			const recent = own.slice(0, VARY_SAMPLE).map((e): VaryAmount => ({
				entryId: e.id,
				date: e.date,
				cents: -e.amountCents,
				daysAgo: daysBetween(e.date, today),
			}));
			const cents = recent.map((r) => r.cents);
			const typical = recent.length >= VARY_MIN_SAMPLES ? medianCents(cents) : null;
			const last = recent.at(0);
			return {
				aliasId: alias.id,
				merchant: alias.merchant,
				count: own.length,
				recent,
				typicalCents: typical,
				lowestCents: cents.length === 0 ? null : Math.min(...cents),
				highestCents: cents.length === 0 ? null : Math.max(...cents),
				lastVsTypicalCents: typical === null || last === undefined ? null : last.cents - typical,
				months: monthKeys.map((month) => {
					const inMonth = own.filter((e) => monthOf(e.date) === month);
					return {
						month,
						label: monthLabel(month),
						totalCents: inMonth.reduce((sum, e) => sum - e.amountCents, 0),
						count: inMonth.length,
					};
				}),
			};
		});
}

/**
 * What a store's latest posted amounts were just before one bank line, for Reconcile: the amounts (positive cents, newest
 * first, at most {@link VARY_SAMPLE}) of posted money out with the same canonical merchant, in the months counted up to the
 * line's own day, leaving the line itself out.
 */
export function varyPriorCents(
	entries: readonly VaryEntry[],
	merchant: string,
	line: { readonly id: string; readonly date: IsoDate },
): number[] {
	return storeEntries(
		entries.filter((e) => e.id !== line.id),
		canonicalKey(merchant),
		varyWindowStart(line.date),
		line.date,
	)
		.slice(0, VARY_SAMPLE)
		.map((e) => -e.amountCents);
}

// ---------------------------------------------------------------------------------------------------------------
// Reconcile: one line against the store's usual

/**
 * How a bank line's amount reads for a tracked store:
 * - `unknown`: no judgement (money in, or fewer than {@link VARY_MIN_SAMPLES} earlier amounts);
 * - `expected`: within what the store does (anything up to {@link VARY_FAR_PERCENT} per cent above its highest, and any amount below);
 * - `far`: more than that above its highest, so it is an ordinary "Amount differs" problem.
 */
export type VaryReading = { readonly kind: "unknown" } | ({ readonly kind: "expected" | "far" } & VaryFacts);

export interface VaryFacts {
	/** The line's own amount as positive cents. */
	readonly amountCents: number;
	/** The median of the store's latest posted amounts. */
	readonly typicalCents: number;
	readonly lowestCents: number;
	readonly highestCents: number;
	/** How many earlier amounts were read (3 to 8). */
	readonly samples: number;
	/** The line minus typical, in cents (positive = more than usual). */
	readonly differenceCents: number;
}

/** Reads `amountCents` (the line's signed amount) against `priorCents` (the store's earlier posted amounts as positive cents, at most the latest 8 are used). */
export function varyExpectation(amountCents: number, priorCents: readonly number[]): VaryReading {
	const prior = priorCents.slice(0, VARY_SAMPLE);
	if (amountCents >= 0 || prior.length < VARY_MIN_SAMPLES) return { kind: "unknown" };
	const amount = -amountCents;
	const highest = Math.max(...prior);
	const typical = medianCents(prior);
	return {
		kind: amount * 100 > highest * (100 + VARY_FAR_PERCENT) ? "far" : "expected",
		amountCents: amount,
		typicalCents: typical,
		lowestCents: Math.min(...prior),
		highestCents: highest,
		samples: prior.length,
		differenceCents: amount - typical,
	};
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** "$12.40 more than usual." / "$5.00 less than usual." / "Right at the usual amount." */
export function usualDifferenceWords(differenceCents: number): string {
	if (differenceCents === 0) return "Right at the usual amount.";
	const money = formatMoney(Math.abs(differenceCents));
	return differenceCents > 0 ? `${money} more than usual.` : `${money} less than usual.`;
}

/** How Reconcile words an expected difference. */
export interface ExpectedToVaryView {
	/** The tag that stands beside "Amount differs": "Expected to vary". */
	readonly tagText: string;
	/** "Usual: $90.00, the middle of the last 8 amounts here (from $77.80 to $102.60)." */
	readonly usualText: string;
	/** "$12.40 more than usual." */
	readonly differenceText: string;
	readonly typicalCents: number;
	readonly differenceCents: number;
}

export const EXPECTED_TAG = "Expected to vary";

/** The words for a reading that is `expected`; none for any other. */
export function expectedToVaryView(reading: VaryReading, merchant: string): ExpectedToVaryView | undefined {
	if (reading.kind !== "expected") return undefined;
	return {
		tagText: EXPECTED_TAG,
		usualText: `Usual at ${merchant}: ${formatMoney(reading.typicalCents)}, the middle of the last ${plural(reading.samples, "amount", "amounts")} (from ${formatMoney(reading.lowestCents)} to ${formatMoney(reading.highestCents)}).`,
		differenceText: usualDifferenceWords(reading.differenceCents),
		typicalCents: reading.typicalCents,
		differenceCents: reading.differenceCents,
	};
}

// ---------------------------------------------------------------------------------------------------------------
// In words, for a small table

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
	/** True when there is at least one posted amount in the months counted. */
	readonly hasAmounts: boolean;
	readonly amountsCaption: string;
	readonly amounts: readonly VaryingAmountRow[];
	readonly monthsCaption: string;
	readonly months: readonly VaryingMonthRow[];
}

const agoWords = (days: number): string =>
	days === 0 ? "today" : days === 1 ? "yesterday" : `${String(days)} days ago`;

/** A tracked store's numbers in words. */
export function varyingTableView(store: VaryingStore): VaryingTableView {
	const { recent } = store;
	const summary: string[] = [];
	if (recent.length === 0) {
		summary.push(`No posted amounts at ${store.merchant} in the last ${String(VARY_MONTHS)} months.`);
	} else {
		if (store.typicalCents === null) {
			summary.push(
				`${plural(recent.length, "posted amount", "posted amounts")} so far. It takes ${String(VARY_MIN_SAMPLES)} to say what is usual.`,
			);
		} else {
			summary.push(
				`Usual: ${formatMoney(store.typicalCents)}, the middle of the last ${plural(recent.length, "amount", "amounts")}.`,
			);
		}
		if (store.lowestCents !== null && store.highestCents !== null) {
			summary.push(`Lowest ${formatMoney(store.lowestCents)}, highest ${formatMoney(store.highestCents)}.`);
		}
		if (store.lastVsTypicalCents !== null) {
			summary.push(
				store.lastVsTypicalCents === 0
					? "The latest was right at the usual amount."
					: `The latest was ${usualDifferenceWords(store.lastVsTypicalCents)}`,
			);
		}
	}
	return {
		aliasId: store.aliasId,
		merchant: store.merchant,
		heading: `How the amount varies at ${store.merchant}`,
		summary,
		hasAmounts: recent.length > 0,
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
