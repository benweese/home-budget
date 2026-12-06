/**
 * What the list shows once the "Show" choice is applied to core's page: the rows filed into core's groups (Money out, Money in,
 * Transfers, Ended), the count line and which of the list's looks it is. Core words the whole list and the search and files the
 * items (`recurringSummary`); "Needs fixing" and "Ended" are only narrowings of those rows by their own `problems` and `status`,
 * so they live here. The whole-table counts (`problemText`, each group's count and total) are never narrowed.
 */

import type {
	RecurringGroupSummary,
	RecurringPage,
	RecurringRowView,
	RecurringSummary,
} from "@home-budget/core";
import type { Show } from "./recurring-controller.ts";

/** One group that has rows to draw. */
export interface RecurringGroupView {
	readonly group: RecurringGroupSummary;
	/** The rows to draw, in the group's order (the soonest next day first). */
	readonly rows: readonly RecurringRowView[];
}

export interface RecurringList {
	readonly groups: readonly RecurringGroupView[];
	/** Core's filing of the whole table: each item's next day in words, by id. */
	readonly summary: RecurringSummary;
	/** How many rows are drawn, all groups together. */
	readonly rowCount: number;
	/** "7 items." / "Showing 2 of 9." */
	readonly countText: string;
	/**
	 * `rows`: draw them. `empty`: the table has no items at all. `no-match`: the search hides every row. `none-fixing`: the table
	 * has rows and the search finds some, but none needs fixing. `none-ended`: the same for ended items.
	 */
	readonly kind: "rows" | "empty" | "no-match" | "none-fixing" | "none-ended";
	/** True when a search hides some of the table's items (then "nothing needs fixing" is about the ones that match). */
	readonly searching: boolean;
}

/** `total` is how many items the table holds (the page's own rows are only the ones the search and "Show ended items" keep). */
export function recurringList(
	page: RecurringPage,
	summary: RecurringSummary,
	show: Show,
	total: number,
): RecurringList {
	const searching = page.rows.length < total;
	if (page.empty)
		return { groups: [], summary, rowCount: 0, countText: page.countText, kind: "empty", searching };
	if (page.noneShown)
		return { groups: [], summary, rowCount: 0, countText: page.countText, kind: "no-match", searching };
	const keep = (row: RecurringRowView): boolean =>
		show === "all" ? true : show === "fixing" ? row.problems.length > 0 : row.status === "ended";
	const rows = page.rows.filter(keep);
	const groups = summary.groups.flatMap((group): RecurringGroupView[] => {
		const inGroup = group.ids.flatMap((id) => rows.filter((row) => row.id === id));
		return inGroup.length === 0 ? [] : [{ group, rows: inGroup }];
	});
	return {
		groups,
		summary,
		rowCount: rows.length,
		countText: show === "all" ? page.countText : `Showing ${String(rows.length)} of ${String(total)}.`,
		kind: rows.length > 0 ? "rows" : show === "ended" ? "none-ended" : "none-fixing",
		searching,
	};
}
