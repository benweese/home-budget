/**
 * What the list shows once the "Show" choice is applied to core's page: the rows, the count line and which of the list's
 * four looks it is. Core words the whole list and the search; "Needs fixing" is only a narrowing of those rows by
 * their own `problems`, so it lives here. The whole-list counts (`problemText`) are never narrowed.
 */

import type { AliasRowView, AliasesPage } from "@home-budget/core";
import type { Editing, Show } from "./aliases-controller.ts";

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

/**
 * What the page holds besides the list that makes an editor: the add / edit form, "Also apply to N earlier entries?", the merge
 * panel and the merge's question. Only whether each is there matters, so the values are `object`.
 */
export interface EditorParts {
	readonly editing: Editing | undefined;
	readonly ask: object | undefined;
	readonly merging: object | undefined;
	readonly mergeAsk: object | undefined;
}

/** An editor (a form, a panel or a question) is open. */
export function editorOpen(parts: EditorParts): boolean {
	return (
		parts.editing !== undefined ||
		parts.ask !== undefined ||
		parts.merging !== undefined ||
		parts.mergeAsk !== undefined
	);
}

/**
 * Below 56rem an open editor takes the whole screen in place of the list (Back or Cancel returns to it); from 56rem it sits beside
 * the table or under it and the list stays.
 */
export function coversList(table: boolean, open: boolean): boolean {
	return !table && open;
}

/** Where focus goes when an editor opens: the question itself, else the open panel's or form's heading. None while nothing is open. */
export function editorFocusTarget(parts: EditorParts): "ask" | "merge-heading" | "form-heading" | undefined {
	if (parts.ask !== undefined || parts.mergeAsk !== undefined) return "ask";
	if (parts.merging !== undefined) return "merge-heading";
	if (parts.editing !== undefined) return "form-heading";
	return undefined;
}

/** The "Try a bank line" fold under the list starts open only when a line was typed or answered (so a state that shows an answer shows it). */
export function tryStartsOpen(text: string, answered: boolean): boolean {
	return text !== "" || answered;
}

/** What an alias says, whole: two rows that read the same have the same key (a row that someone changed since reads differently). */
export const aliasKey = (row: {
	readonly match: string;
	readonly merchant: string;
	readonly envelopeId?: string | undefined;
	readonly owner?: string | undefined;
	readonly cardPayment?: boolean | undefined;
	readonly notes: string;
}): string =>
	JSON.stringify([
		row.match,
		row.merchant,
		row.envelopeId ?? null,
		row.owner ?? null,
		row.cardPayment === true,
		row.notes,
	]);
