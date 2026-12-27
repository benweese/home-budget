/**
 * What the list shows once the "Show" choice is applied to core's page: the rows, the count line and which of the list's four
 * looks it is. Core words the whole list and the search; "Needs fixing" is only a narrowing of those rows by their own `problems`,
 * so it lives here. The whole-list counts (`problemText`) are never narrowed. Also the one line of facts a row reads as.
 */

import { ALLOWANCE, movementLabel, type MovementRowView, type MovementsPage } from "@home-budget/core";
import type { Show } from "./money-movements-controller.ts";

/** The movement list after the "Show" choice is applied. */
export interface MovementsList {
	readonly rows: readonly MovementRowView[];
	/** "7 money movements." / "Showing 2 of 31." */
	readonly countText: string;
	/**
	 * `rows`: draw them. `empty`: the table has no rows at all. `no-match`: the search hides every row. `none-fixing`: the table has
	 * rows and the search finds some, but none of those needs fixing.
	 */
	readonly kind: "rows" | "empty" | "no-match" | "none-fixing";
	/** True when a search hides some of the table's rows (then "nothing needs fixing" is about the ones that match). */
	readonly searching: boolean;
}

/** `total` is how many money movements the table holds (the page's own rows are only the ones the search keeps). */
export function movementsList(page: MovementsPage, show: Show, total: number): MovementsList {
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

/** True when the row's money OUT is an allowance (core's `allowance` is also true when the allowance is on the in side). */
function outIsAllowance(row: MovementRowView): boolean {
	return row.moneyOutLabel === movementLabel(ALLOWANCE);
}

/** What a row does with money going out, in words: an allowance says who it is for ("Allowance for Pugsley"). */
export function outSideOf(row: MovementRowView): string {
	return outIsAllowance(row) && row.personLabel !== ""
		? `${row.moneyOutLabel} for ${row.personLabel}`
		: row.moneyOutLabel;
}

/** A person the row names that the out side doesn't already say (a row that needs fixing): "For: Pugsley", or "" when there is none. */
export function personFact(row: MovementRowView): string {
	return row.personLabel !== "" && !outIsAllowance(row) ? `For: ${row.personLabel}` : "";
}

/** The Out cell of the table: the out side, plus the person when the row names one the out side doesn't. */
export function outCell(row: MovementRowView): string {
	const person = personFact(row);
	return person === "" ? outSideOf(row) : `${outSideOf(row)} · ${person}`;
}

/** "In: Savings in · Out: Savings out": line 2 of a compact row (with "· For: Pugsley" when the row names a person the out side doesn't). */
export function movementFacts(row: MovementRowView): string {
	return `In: ${row.moneyInLabel} · Out: ${outCell(row)}`;
}
