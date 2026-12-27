/**
 * The few plain sentences at the top of the page. Each one is chosen by a rule on the numbers and built from its facts
 * (`words.ts`); a sentence with no fact behind it is never made. There are at most {@link MAX_HIGHLIGHTS}, in a fixed order:
 * this month against last, the envelope that rose most, the one that fell most, the store with the most, the envelope with the
 * most, then the monthly average. With too little history it says so (MR-230) instead of guessing.
 */

import { UNNAMED_STORE_KEY } from "./lines.ts";
import { INSIGHTS_DEFAULT_MONTHS, type Highlight, type InsightsView } from "./types.ts";
import {
	compareText,
	envelopeMove,
	historyEmpty,
	historyShort,
	monthlyAverage,
	monthVsLast,
	quietMonth,
	topEnvelope,
	topStore,
} from "./words.ts";

/** The most sentences shown. */
export const MAX_HIGHLIGHTS = 5;
/** An envelope's move is worth a sentence from this much (cents) and this much (percent). */
export const MOVE_MIN_CENTS = 1_000;
/** An envelope is called up or down only if it moved at least this percent. */
export const MOVE_MIN_PERCENT = 10;
/** A store is "mostly" the reason for a rise when it makes up at least this share (percent) of the rise. */
export const MOSTLY_PERCENT = 60;

/** How each store's spending in one envelope moved, biggest rise first. */
export type StoreShifts = (
	envelopeId: string,
) => readonly { readonly name: string; readonly hidden: boolean; readonly deltaCents: number }[];

/** Picks the few sentences worth saying about the numbers, in their fixed order. */
export function highlightsOf(input: {
	readonly view: Omit<InsightsView, "highlights">;
	/** The number of months asked for. */
	readonly asked: number;
	readonly storeShifts: StoreShifts;
}): readonly Highlight[] {
	const { view, asked, storeShifts } = input;
	// The sentences always look at the usual number of months, however many the caller read (a card that shows twelve months
	// asks for them, and the Highlights card must not change because another card did).
	const looked = Math.min(asked, INSIGHTS_DEFAULT_MONTHS);
	if (view.history.state === "empty") return [historyEmpty(looked)];
	const out: Highlight[] = [];
	const { compare } = view;
	const spentThisMonth = compare.thisCents;

	if (!compare.available) out.push(historyShort(view.history.monthCount));
	if (spentThisMonth === 0) out.push(quietMonth());

	if (compare.available && spentThisMonth > 0) {
		out.push(
			monthVsLast({
				thisCents: compare.thisCents,
				lastCents: compare.lastLikeForLikeCents,
				dayCount: compare.dayCount,
				changePercent: compare.changePercent,
			}),
		);
		const movers = view.byEnvelope.filter(
			(row) =>
				row.id !== "no-envelope" &&
				row.lastCents > 0 &&
				row.changePercent !== null &&
				Math.abs(row.changeCents) >= MOVE_MIN_CENTS &&
				Math.abs(row.changePercent) >= MOVE_MIN_PERCENT,
		);
		const bySize = (
			a: { changeCents: number; name: string },
			b: { changeCents: number; name: string },
		): number => Math.abs(b.changeCents) - Math.abs(a.changeCents) || compareText(a.name, b.name);
		const up = movers
			.filter((row) => row.changeCents > 0)
			.sort(bySize)
			.at(0);
		const down = movers
			.filter((row) => row.changeCents < 0)
			.sort(bySize)
			.at(0);
		for (const row of [up, down]) {
			if (row === undefined || row.changePercent === null) continue;
			const lead = row.changeCents > 0 ? storeShifts(row.id).at(0) : undefined;
			const mostly =
				lead !== undefined && lead.deltaCents * 100 >= row.changeCents * MOSTLY_PERCENT ? lead : undefined;
			out.push(
				envelopeMove({
					direction: row.changeCents > 0 ? "up" : "down",
					name: row.name,
					hidden: row.hidden,
					changeCents: row.changeCents,
					changePercent: row.changePercent,
					thisCents: row.thisCents,
					lastCents: row.lastCents,
					storeName: mostly?.name ?? null,
					storeHidden: mostly?.hidden ?? false,
				}),
			);
		}
	}

	if (spentThisMonth > 0) {
		const store = view.topStores.thisMonth.at(0);
		// "Where the most went" is only true when private purchases (which no sentence names) did not take more, and it is no
		// place at all when the biggest "store" is the notes that have no words.
		if (
			store !== undefined &&
			store.key !== UNNAMED_STORE_KEY &&
			store.cents >= view.topStores.privateThisCents
		) {
			out.push(
				topStore({
					name: store.name,
					cents: store.cents,
					sharePercent: store.sharePercent,
					count: store.count,
				}),
			);
		}
		const envelope = view.byEnvelope.at(0);
		if (envelope !== undefined) {
			out.push(
				topEnvelope({
					name: envelope.name,
					hidden: envelope.hidden,
					cents: envelope.thisCents,
					sharePercent: envelope.sharePercent,
				}),
			);
		}
	}

	// The average of the full months before this one (a month that started part-way is not whole).
	const whole = view.months.slice(-looked).filter((m) => !m.current && m.coverage === "full");
	if (whole.length >= 2) {
		const total = whole.reduce((sum, m) => sum + m.totalCents, 0);
		const count = whole.length;
		out.push(monthlyAverage({ months: count, averageCents: Math.floor((total * 2 + count) / (2 * count)) }));
	}
	return out.slice(0, MAX_HIGHLIGHTS);
}
