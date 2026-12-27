import type { ComponentChildren } from "preact";
import { useWideList } from "./ListSplit.tsx";

/** One column of the wide-screen table in a {@link DataList}. */
export interface ListColumn<T> {
	/** A stable name for the column (its cells' key). Never the header's words: they can change or repeat. */
	readonly id: string;
	/** The column's header, as written (a visually hidden one is fine for a column of buttons). */
	readonly header: string;
	/** True for the one column of main words: its cells are the row's header cells (`th scope="row"`). */
	readonly rowHeader?: boolean;
	/** Hide the header's words from the eye (the column holds buttons); a screen reader still reads them. */
	readonly headerHidden?: boolean;
	readonly cell: (row: T) => ComponentChildren;
}

/** The rows of an editor's list (aliases, cards, envelopes and the like), given once for both screen widths. */
export interface DataListProps<T> {
	readonly rows: readonly T[];
	readonly rowKey: (row: T) => string;
	/** Names the table for a screen reader (not drawn: the card's heading is already above it). */
	readonly caption: string;
	/** The table's columns, from 56rem. */
	readonly columns: readonly ListColumn<T>[];
	/** One row's compact two-line look, below 56rem (see `CompactRow`). */
	readonly compact: (row: T) => ComponentChildren;
	/** Something that belongs under a row in both looks (a "Remove?" question). Return nothing for most rows. */
	readonly extra?: (row: T) => ComponentChildren | undefined;
	/** Only for tests and `/gallery`: draw one look at any width. */
	readonly layout?: "table" | "list";
	/** The compact rows with a divider line between them instead of a box each (a long list that should stay short). */
	readonly dense?: boolean;
}

/**
 * One list, two looks, ONE of them in the page at a time (the width is read with `useMatchMedia`, as the page navigation is, so a
 * screen reader never meets both): from 56rem a real table (a caption and column headers) to compare rows; below it a list of
 * compact two-line rows. The page gives the same rows to both.
 */
export function DataList<T>({
	rows,
	rowKey,
	caption,
	columns,
	compact,
	extra,
	layout,
	dense,
}: DataListProps<T>) {
	const wide = useWideList();
	const table = layout === undefined ? wide : layout === "table";
	if (!table) {
		return (
			<ul class={dense === true ? "hb-rows hb-rows--dense" : "hb-rows"}>
				{rows.map((row) => (
					<li key={rowKey(row)} class="hb-row">
						{compact(row)}
						{extra?.(row)}
					</li>
				))}
			</ul>
		);
	}
	return (
		// A table that is wider than its card (very large text, a long word) scrolls inside this wrapper, never the page. It is not a
		// landmark (a wrapper per table would repeat the card's own name); the table's buttons keep it reachable by keyboard.
		<div class="hb-table-wrap">
			<table class="hb-table">
				<caption class="visually-hidden">{caption}</caption>
				<thead>
					<tr>
						{columns.map((column) => (
							<th key={column.id} scope="col">
								{column.headerHidden === true ? (
									<span class="visually-hidden">{column.header}</span>
								) : (
									column.header
								)}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{rows.flatMap((row) => {
						const key = rowKey(row);
						const under = extra?.(row);
						const main = (
							<tr key={key}>
								{columns.map((column) =>
									column.rowHeader === true ? (
										<th key={column.id} scope="row">
											{column.cell(row)}
										</th>
									) : (
										<td key={column.id}>{column.cell(row)}</td>
									),
								)}
							</tr>
						);
						return under === undefined || under === null || under === false
							? [main]
							: [
									main,
									<tr key={`${key}:extra`} class="hb-table-extra">
										<td colSpan={columns.length}>{under}</td>
									</tr>,
								];
					})}
				</tbody>
			</table>
		</div>
	);
}

/**
 * The compact row: line 1 the main words (a level-3 heading, so heading navigation still lists the rows, as it did before the table), line 2 the key facts (written out, joined with a middle dot), then chips for status,
 * then anything else (`children`: one muted line, a list of reasons), then the row's buttons.
 */
export function CompactRow({
	title,
	level = 3,
	facts,
	chips,
	children,
	actions,
	trailing,
}: {
	title: string;
	/** The title's heading level: 3 (the default) under the page's list heading, 4 when rows sit in groups that have their own level-3 heading. */
	level?: 3 | 4;
	/** Words, or words with figures in them (an amount goes through `Money`, MR-160). */
	facts: ComponentChildren;
	chips?: ComponentChildren;
	children?: ComponentChildren;
	actions?: ComponentChildren;
	/**
	 * One button for the title's own line (an "Edit" at the right edge): it comes right after the title in the page, so the page order is the
	 * picture's. It wraps under the title when there is no room (large text, zoom).
	 */
	trailing?: ComponentChildren;
}) {
	const Title = level === 4 ? "h4" : "h3";
	const heading = <Title class="hb-row-title">{title}</Title>;
	return (
		<>
			{trailing !== undefined && trailing !== false && trailing !== null ? (
				<div class="hb-row-head">
					{heading}
					{trailing}
				</div>
			) : (
				heading
			)}
			<p class="hb-row-facts">{facts}</p>
			{chips !== undefined && chips !== false && <p class="hb-row-chips">{chips}</p>}
			{children}
			{actions !== undefined && <div class="hb-row-actions">{actions}</div>}
		</>
	);
}
