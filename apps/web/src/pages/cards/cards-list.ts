/**
 * What the list shows once the "Show" choice is applied to core's page: the rows, the count line and which of the list's looks it
 * is. Core words the whole list and the search; "Needs fixing" and "Ended" are only narrowings of those rows by their own `problems`
 * and `status`, so they live here. The whole-table counts (`problemText`) are never narrowed.
 */

import type { CardRowView, CardsPage } from "@home-budget/core";
import type { Show } from "./cards-controller.ts";
import { CARDS_WORDS as W } from "./cards-words.ts";

/** The card list after the "Show" choice is applied. */
export interface CardsList {
	readonly rows: readonly CardRowView[];
	/** "2 cards." / "Showing 1 of 2." / "Showing 1 of 2 ended cards." */
	readonly countText: string;
	/**
	 * `rows`: draw them. `empty`: the table has no cards at all. `no-match`: the search hides every row. `none-fixing`: the table has
	 * rows and the search finds some, but none needs fixing. `none-ended`: the same for ended cards.
	 */
	readonly kind: "rows" | "empty" | "no-match" | "none-fixing" | "none-ended";
	/**
	 * True when Find or Show only has left out some of the cards the choice could show (then "nothing needs fixing" is about the ones
	 * that match). Ended cards that "Show ended cards" hides don't count: they aren't part of the list unless asked for.
	 */
	readonly searching: boolean;
}

/** `total` is how many cards the table holds (the page's own rows are only the ones the search and "Show ended cards" keep). */
export function cardsList(page: CardsPage, show: Show, total: number): CardsList {
	const open = total - page.endedCount;
	// Find can only leave out open cards (ended ones are in the page only when asked for, or when they have a problem), so a narrowed
	// search is one that keeps fewer open rows than the table has; for "Ended", fewer ended rows than have ended.
	const openRows = page.rows.filter((row) => row.status !== "ended").length;
	const endedRows = page.rows.length - openRows;
	const searching = show === "ended" ? endedRows < page.endedCount : openRows < open;
	if (page.empty) return { rows: [], countText: page.countText, kind: "empty", searching };
	if (page.noneShown) return { rows: [], countText: page.countText, kind: "no-match", searching };
	const keep = (row: CardRowView): boolean =>
		show === "all" ? true : show === "fixing" ? row.problems.length > 0 : row.status === "ended";
	const rows = page.rows.filter(keep);
	const shown = rows.filter((row) => row.status !== "ended").length;
	return {
		rows,
		countText:
			show === "all"
				? page.countText
				: show === "ended"
					? W.countEnded(rows.length, page.endedCount)
					: W.countShowing(shown, open),
		kind: rows.length > 0 ? "rows" : show === "ended" ? "none-ended" : "none-fixing",
		searching,
	};
}
