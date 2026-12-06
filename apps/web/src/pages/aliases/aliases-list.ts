/**
 * What the list shows once the "Show" choice is applied to core's page: the rows, the count line and which of the list's
 * four looks it is. Core words the whole list and the search; "Needs fixing" is only a narrowing of those rows by
 * their own `problems`, so it lives here. The whole-list counts (`problemText`) are never narrowed.
 */

import type { AliasRowView, AliasesPage } from "@home-budget/core";
import type { Show } from "./aliases-controller.ts";

export interface AliasesList {
	readonly rows: readonly AliasRowView[];
	/** "7 aliases." / "Showing 2 of 31." */
	readonly countText: string;
	/**
	 * `rows`: draw them. `empty`: the table has no rows at all. `no-match`: the search hides every row. `none-fixing`: the table has
	 * rows and the search finds some, but none of those needs fixing.
	 */
	readonly kind: "rows" | "empty" | "no-match" | "none-fixing";
	/** True when a search hides some of the table's aliases (then "nothing needs fixing" is about the ones that match). */
	readonly searching: boolean;
}

/** `total` is how many aliases the table holds (the page's own rows are only the ones the search keeps). */
export function aliasesList(page: AliasesPage, show: Show, total: number): AliasesList {
	const searching = page.rows.length < total;
	if (page.empty) return { rows: [], countText: page.countText, kind: "empty", searching };
	if (page.noneShown) return { rows: [], countText: page.countText, kind: "no-match", searching };
	if (show === "all") return { rows: page.rows, countText: page.countText, kind: "rows", searching };
	const rows = page.rows.filter((row) => row.problems.length > 0);
	return {
		rows,
		countText: `Showing ${String(rows.length)} of ${String(total)}.`,
		kind: rows.length === 0 ? "none-fixing" : "rows",
		searching,
	};
}
