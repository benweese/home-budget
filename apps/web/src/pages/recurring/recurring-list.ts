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
	RecurringUpcoming,
} from "@home-budget/core";
import type { Show } from "./recurring-controller.ts";
import { RECURRING_WORDS as W } from "./recurring-words.ts";

/** One group that has rows to draw. */
export interface RecurringGroupView {
	readonly group: RecurringGroupSummary;
	/** The rows to draw, in the group's order (the soonest next day first). */
	readonly rows: readonly RecurringRowView[];
}

/** The recurring list, grouped, after the "Show" choice is applied. */
export interface RecurringList {
	readonly groups: readonly RecurringGroupView[];
	/** Core's filing of the whole table: each item's next day in words, by id. */
	readonly summary: RecurringSummary;
	/** How many rows are drawn, all groups together. */
	readonly rowCount: number;
	/**
	 * "7 items." / "Showing 2 of 7." The base is the same as the whole list's: the open items (the ended ones are not in it). The
	 * "Ended" choice counts against the ended items instead: "Showing 1 of 2 ended items."
	 */
	readonly countText: string;
	/**
	 * `rows`: draw them. `empty`: the table has no items at all. `no-match`: the search hides every row. `none-fixing`: the table
	 * has rows and the search finds some, but none needs fixing. `none-ended`: the same for ended items.
	 */
	readonly kind: "rows" | "empty" | "no-match" | "none-fixing" | "none-ended";
	/**
	 * True when Find or Show only has left out some of the items the choice could show (then "nothing needs fixing" is about the ones
	 * that match). Ended items that Show ended items hides don't count: they aren't part of the list unless asked for.
	 */
	readonly searching: boolean;
}

/** `total` is how many items the table holds (the page's own rows are only the ones the search and "Show ended items" keep). */
export function recurringList(
	page: RecurringPage,
	summary: RecurringSummary,
	show: Show,
	total: number,
): RecurringList {
	const open = total - page.endedCount;
	// Find and Show only can only leave out open items (ended ones are in the page only when asked for, or when they have a problem),
	// so a narrowed search is one that keeps fewer open rows than the table has; for "Ended", fewer ended rows than have ended.
	const openRows = page.rows.filter((row) => row.status !== "ended").length;
	const endedRows = page.rows.length - openRows;
	const searching = show === "ended" ? endedRows < page.endedCount : openRows < open;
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
	const shown = rows.filter((row) => row.status !== "ended").length;
	return {
		groups,
		summary,
		rowCount: rows.length,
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

/**
 * The keys of the upcoming lines that carry their item's focus mark (`edit:<id>`): the first line of each item in the order drawn,
 * so a form's Cancel lands on one Edit button even when a weekly item has several lines in the 30 days.
 */
export function firstLineKeys(upcoming: RecurringUpcoming): ReadonlySet<string> {
	const seen = new Set<string>();
	const keys = new Set<string>();
	for (const line of upcoming.groups.flatMap((group) => group.lines)) {
		if (seen.has(line.id)) continue;
		seen.add(line.id);
		keys.add(line.key);
	}
	return keys;
}
