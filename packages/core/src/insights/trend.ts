/**
 * The "Last few months" card's window (MR-230): the last `asked` months of a view, each envelope's row cut to the same months.
 * Pure. The card's setting is how many months it shows (3, 6 or 12); the Worker reads as many as the widest card on the page asks
 * for, and this cuts the view down to the one card's number, so a card set to three never draws six.
 */

import { compareText } from "./words.ts";
import type { InsightsMonth, InsightsView, TrendRow } from "./types.ts";

/** What the card draws. */
export interface TrendWindow {
	/** Oldest first: the last `asked` months of the view, or all of them when the history is shorter. */
	readonly months: readonly InsightsMonth[];
	/** Each envelope that spent in these months (the ones that only spent before them are left out), biggest first. */
	readonly rows: readonly TrendRow[];
	/** The number of months the person chose. */
	readonly asked: number;
	/** What the card is showing, in words: "Showing the last 3 months." */
	readonly showing: string;
	/** Fewer months than asked for: the history is shorter than the choice. */
	readonly short: boolean;
	/** The words for a short history ("Only 2 months of history so far."), or none. */
	readonly note?: string;
}

/** "Only 2 months of history so far." / "Only this month so far." */
export const trendShortNote = (months: number): string =>
	months <= 1 ? "Only this month so far." : `Only ${String(months)} months of history so far.`;

/** The window of `view` for a card set to `asked` months (a number under one reads as one). */
export function trendWindow(view: Pick<InsightsView, "months" | "trend">, asked: number): TrendWindow {
	const count = Math.max(1, Math.trunc(asked));
	const months = view.months.slice(-count);
	const skipped = view.months.length - months.length;
	const rows = view.trend
		.map((row): TrendRow => {
			const cents = row.cents.slice(skipped);
			return { ...row, cents, totalCents: cents.reduce((sum, c) => sum + c, 0) };
		})
		.filter((row) => row.totalCents !== 0 || row.cents.some((c) => c !== 0))
		.sort((a, b) => b.totalCents - a.totalCents || compareText(a.name, b.name));
	const short = months.length < count;
	return {
		months,
		rows,
		asked: count,
		showing: `Showing the last ${String(count)} ${count === 1 ? "month" : "months"}.`,
		short,
		...(short ? { note: trendShortNote(months.length) } : {}),
	};
}
