/**
 * Bob's `insights` tool (MR-260): the Insights widgets' numbers, said in words. It reads the `InsightsView` the Worker built for
 * the asker (`buildInsights`, the same function the dashboard widgets read) and only words what is already in it: the highlights,
 * this month against last month, the envelopes and stores that took the most, and the months in a row. No sum is made here.
 * Another person's private envelope is "Private" in the view and a purchase the asker may not read is "Private purchases": the
 * amount shows, the name never does. Every name is cleaned (`bobName`) before it sits in a sentence.
 */

import { changeText } from "../insights/words.ts";
import { INSIGHTS_TOP_STORES, type Highlight, type InsightsView } from "../insights/types.ts";
import { bobMoney, bobName, bobSentence } from "./facts.ts";
import type { BobFact } from "./types.ts";

/** How many envelopes and stores are named. */
export const BOB_INSIGHTS_ROWS = 3;

const fact = (label: string, text: string, cents?: number): BobFact => ({
	label,
	text: bobSentence(text),
	...(cents === undefined ? {} : { cents }),
});

const named = (name: string): string => bobName(name) || "Unnamed";

/** Spending is a size in the view; Bob writes it as money out, with the minus, as the widgets do. */
const out = (cents: number): string => bobMoney(-cents);

/**
 * A highlight's sentence with the store and envelope names it was built from cleaned (`bobName`), as every other line names them:
 * the names are in the highlight's `facts`, so the clean one goes where each stood. A private name is already left out of both.
 */
function highlightWords(highlight: Highlight): string {
	let words = highlight.text;
	const { store, envelope } = highlight.facts;
	for (const name of [store, envelope]) {
		if (typeof name === "string" && name !== "") words = words.split(name).join(named(name));
	}
	return words;
}

/** The facts for the Insights view of one person. */
export function insightsFacts(view: InsightsView): readonly BobFact[] {
	const lines: BobFact[] = view.highlights.map((h) => fact("Highlight", highlightWords(h)));
	if (view.history.state === "empty") return lines;

	const { compare } = view;
	if (compare.available) {
		lines.push(
			fact(
				"This month against last",
				`${compare.rangeText}: ${out(compare.thisCents)} this month against ${out(compare.lastLikeForLikeCents)} last month. ${changeText(compare.thisCents, compare.lastLikeForLikeCents)}. All of ${compare.lastLabel} came to ${out(compare.lastFullCents)}`,
				-compare.thisCents,
			),
		);
	}
	// When it can't be set against last month the highlights say so ("history-short"), once.

	for (const row of view.byEnvelope.filter((r) => r.thisCents > 0).slice(0, BOB_INSIGHTS_ROWS)) {
		const name = row.hidden ? "Private" : named(row.name);
		lines.push(
			fact(
				name,
				`${name} took ${out(row.thisCents)} this month, ${String(row.sharePercent)}% of everything spent. ${row.changeText}`,
				-row.thisCents,
			),
		);
	}

	const stores = view.topStores.thisMonth.slice(0, Math.min(BOB_INSIGHTS_ROWS, INSIGHTS_TOP_STORES));
	for (const store of stores) {
		const name = named(store.name);
		lines.push(
			fact(
				name,
				`${name}: ${out(store.cents)} this month in ${store.count === 1 ? "1 purchase" : `${String(store.count)} purchases`}`,
				-store.cents,
			),
		);
	}
	if (view.topStores.privateThisCents > 0) {
		lines.push(
			fact(
				"Private purchases",
				`Private purchases, names hidden: ${out(view.topStores.privateThisCents)}`,
				-view.topStores.privateThisCents,
			),
		);
	}

	const months = view.months.map(
		(m) =>
			`${m.short} ${out(m.totalCents)}${m.current ? " so far" : ""}${m.coverage === "full" ? "" : " (part of the month)"}`,
	);
	if (months.length > 0) lines.push(fact("Month by month", `Month by month: ${months.join(", ")}`));
	return lines;
}
