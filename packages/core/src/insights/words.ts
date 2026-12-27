/**
 * The words Insights says, in one place so the page, the Worker and (later) Bob use the same ones. Each sentence is built
 * from facts that ride beside it; a sentence about a size uses plain money (MR-160: "$15.00 under the cushion"), not a
 * coloured figure.
 */

import { formatMoney } from "../format.ts";
import type { CompareGap, Highlight, HighlightFact } from "./types.ts";

/** Text in order, for sorting names and ids the same way everywhere (never by locale). */
export const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A whole percent of `part` in `whole`, rounded half up, in integers only; 0 when `whole` is not above 0. */
export function wholePercent(part: number, whole: number): number {
	if (whole <= 0) return 0;
	return Math.floor((part * 200 + whole) / (2 * whole));
}

/**
 * Each figure as a whole percent of the biggest one, for the width of a bar drawn beside its amount: 0 for a figure of 0 or less,
 * at least 1 for anything above it (so a small amount still shows), 100 for the biggest. Never the only way to read a figure.
 */
export function barPercents(values: readonly number[]): number[] {
	const biggest = Math.max(0, ...values);
	return values.map((value) => (value <= 0 ? 0 : Math.max(1, wholePercent(value, biggest))));
}

/**
 * How much `change` is of `base`, in whole percent, rounded half away from zero; null when `base` is 0 (there is nothing to be a
 * percent of).
 */
export function changePercentOf(change: number, base: number): number | null {
	if (base <= 0) return null;
	const size = wholePercent(Math.abs(change), base);
	return change < 0 ? -size : size;
}

/** "Up $12.40 (12%) on last month", "Down $5.00 (30%) on last month", "Same as last month", "New this month". */
export function changeText(thisCents: number, lastCents: number): string {
	const change = thisCents - lastCents;
	if (lastCents === 0) return thisCents === 0 ? "Same as last month" : "New this month";
	if (change === 0) return "Same as last month";
	const percent = changePercentOf(change, lastCents);
	const size = percent === null ? "" : ` (${String(Math.abs(percent))}%)`;
	return change > 0
		? `Up ${formatMoney(change)}${size} on last month`
		: `Down ${formatMoney(-change)}${size} on last month`;
}

/** What to say when this month can't be set against last month. */
export const COMPARE_GAP_WORDS: Readonly<Record<CompareGap, string>> = {
	"no-history":
		"There is no earlier month to compare with yet. Once a month has gone by, this page sets this month against it.",
	"last-month-partial":
		"Last month's history started part-way through it, so a fair comparison needs one more month. Until then, this page shows this month on its own.",
};

/** What the page says when there is nothing to show. */
export const EMPTY_WORDS = {
	title: "Not enough history yet",
	message:
		"Nothing has been spent in the months this page looks at. Once purchases come in from the bank, or you add some in the Lynx Ledger, this page fills in.",
	action: "Check back after the next bank check, or add a charge in the Lynx Ledger.",
} as const;

/** `text` ending in one full stop, whether or not a name inside it already ends with one ("Hemlock & Co."). */
const endSentence = (text: string): string => (text.endsWith(".") ? text : `${text}.`);

const facts = (entries: Record<string, HighlightFact>): Readonly<Record<string, HighlightFact>> => entries;

function monthVsLastText(thisCents: number, lastCents: number, changePercent: number | null): string {
	const base = `You have spent ${formatMoney(thisCents)} so far this month`;
	if (lastCents === 0) return `${base}. Nothing was spent on the same days last month.`;
	if (thisCents === lastCents) return `${base}, the same as on the same days last month.`;
	const last = `the same days last month (${formatMoney(lastCents)})`;
	// Too small to be a whole percent: "0% more" would sound like no change at all.
	if (changePercent === 0) return `${base}, about the same as on ${last}.`;
	const direction = thisCents > lastCents ? "more" : "less";
	return `${base}, ${String(Math.abs(changePercent ?? 0))}% ${direction} than ${last}.`;
}

/** This month against the same days of last month. */
export function monthVsLast(input: {
	readonly thisCents: number;
	readonly lastCents: number;
	readonly dayCount: number;
	readonly changePercent: number | null;
}): Highlight {
	const { thisCents, lastCents, dayCount, changePercent } = input;
	const change = thisCents - lastCents;
	return {
		kind: "month-vs-last",
		text: monthVsLastText(thisCents, lastCents, changePercent),
		facts: facts({ thisCents, lastCents, changeCents: change, changePercent, dayCount }),
	};
}

/** Says which envelope rose or fell, naming a store only when one explains a rise. */
export function envelopeMove(input: {
	readonly direction: "up" | "down";
	readonly name: string;
	readonly hidden: boolean;
	readonly changeCents: number;
	readonly changePercent: number;
	readonly thisCents: number;
	readonly lastCents: number;
	readonly storeName: string | null;
	readonly storeHidden: boolean;
}): Highlight {
	const { direction, changePercent } = input;
	const who = input.hidden ? "A private envelope" : input.name;
	const size = `${formatMoney(Math.abs(input.changeCents))} (${String(Math.abs(changePercent))}%)`;
	const from =
		input.storeName === null
			? ""
			: input.storeHidden
				? ", mostly from private purchases"
				: `, mostly from ${input.storeName}`;
	return {
		kind: direction === "up" ? "envelope-up" : "envelope-down",
		text: endSentence(`${who} is ${direction} ${size} on last month${direction === "up" ? from : ""}`),
		facts: facts({
			envelope: input.hidden ? null : input.name,
			changeCents: input.changeCents,
			changePercent,
			thisCents: input.thisCents,
			lastCents: input.lastCents,
			store: input.storeName === null || input.storeHidden ? null : input.storeName,
		}),
	};
}

/** Says where the most went this month. */
export function topStore(input: {
	readonly name: string;
	readonly cents: number;
	readonly sharePercent: number;
	readonly count: number;
}): Highlight {
	const times = input.count === 1 ? "1 purchase" : `${String(input.count)} purchases`;
	return {
		kind: "top-store",
		text: `${input.name} is where the most went this month: ${formatMoney(input.cents)} in ${times}, ${String(input.sharePercent)}% of everything spent.`,
		facts: facts({
			store: input.name,
			cents: input.cents,
			sharePercent: input.sharePercent,
			count: input.count,
		}),
	};
}

/** Says which envelope took the most this month. */
export function topEnvelope(input: {
	readonly name: string;
	readonly hidden: boolean;
	readonly cents: number;
	readonly sharePercent: number;
}): Highlight {
	const who = input.hidden ? "A private envelope" : input.name;
	return {
		kind: "top-envelope",
		text: `${who} took the most this month: ${formatMoney(input.cents)}, ${String(input.sharePercent)}% of everything spent.`,
		facts: facts({
			envelope: input.hidden ? null : input.name,
			cents: input.cents,
			sharePercent: input.sharePercent,
		}),
	};
}

/** Says the usual month, over full months only. */
export function monthlyAverage(input: { readonly months: number; readonly averageCents: number }): Highlight {
	return {
		kind: "monthly-average",
		text: `Over the last ${String(input.months)} full months you spent about ${formatMoney(input.averageCents)} a month.`,
		facts: facts({ months: input.months, averageCents: input.averageCents }),
	};
}

/** Said when nothing has been spent this month. */
export const quietMonth = (): Highlight => ({
	kind: "quiet-month",
	text: "Nothing has been spent yet this month.",
	facts: facts({ thisCents: 0 }),
});

/** Said when there is no full earlier month to compare with. */
export function historyShort(monthCount: number): Highlight {
	return {
		kind: "history-short",
		text:
			monthCount <= 1
				? "There is only this month on record so far, so there is nothing to compare it with yet. The comparisons start once a month has gone by."
				: "Last month's history started part-way through it, so the comparisons wait for one more month. Until then, here is where this month's money went.",
		facts: facts({ monthCount }),
	};
}

/** Said when the months looked at hold no spending at all. */
export const historyEmpty = (months: number): Highlight => ({
	kind: "history-empty",
	text: `Nothing has been spent in the last ${String(months)} months, so there is nothing to show yet.`,
	facts: facts({ months }),
});
