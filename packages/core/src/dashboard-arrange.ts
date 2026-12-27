/**
 * The dashboard's widget grid (MR-120): which cards a person can move, resize, hide and add, how a saved layout is applied
 * to the app's own layout, and every edit (a move, a width, a hide, an add, a setting) with the words for it. Pure. A
 * person keeps TWO layouts, one for a wide screen (a grid of three columns, or of five from 90rem of page; a card spans 1 to
 * that many) and one for a phone (one column), so Gomez's dashboard and Morticia's can differ, and a person's phone can differ
 * from their desktop. A wide layout remembers the column count it was made at and is shown on the other one by a fixed rule
 * (`mapColumns`), so no saved layout is ever rewritten just by looking at it on another screen. The Worker
 * stores them on the person; the page only reads and writes them.
 *
 * The fixed layout (`dashboardLayout`) stays the truth about what exists and for whom. A saved layout only decides, for the
 * movable cards, their order, width, whether they are hidden and what they show. The reserved spot (Ask
 * Bob) and the "needs a note" entry (which draws nothing of its own) keep their own places; an id the app no longer knows
 * is dropped, and a card that isn't in the saved list (a new one) goes after the card it follows in the fixed layout.
 * Before anyone customizes, the old single card order (migration 0007) still seeds the order of both layouts.
 */

import { dashboardLayout, type DashboardWidget, type DashboardWidgetId, type TileId } from "./dashboard.ts";
import {
	addItem,
	adoptGrid,
	clampItem,
	flowItems,
	mapColumns,
	mapSpan,
	readingOrder,
	removeItem,
	resizeTo,
	sameGrid,
	settle,
	stepItem,
	MAX_ROW,
	type Direction,
	type GridItem,
	type RowsNeeded,
} from "./dashboard-grid.ts";
import {
	CHART_DAYS,
	GRID_COLUMN_CHOICES,
	GRID_COLUMNS,
	isGridColumns,
	isMovableWidget,
	LEGACY_COLUMNS,
	MOVABLE_WIDGETS,
	maxSpanOf,
	minSpanOf,
	rowsOf,
	settingsKindOf,
	spansOf,
	startsHidden,
	startsHiddenFor,
	TILE_CHOICES,
	TREND_MONTHS,
	USUAL_SHOW,
	usualMonths,
	usualRows,
	usualShow,
	usualSpan,
	widgetAllowed,
	widgetTitle,
	type ChartDays,
	type GridColumns,
	type MovableWidgetId,
	type TrendMonths,
	type WidgetShow,
	type WidgetSpan,
	type WidgetSpec,
} from "./dashboard-widgets.ts";

// The widget table lives in dashboard-widgets.ts; these are re-exported so the page keeps one import.
export {
	CHART_DAYS,
	GRID_COLUMN_CHOICES,
	GRID_COLUMNS,
	isGridColumns,
	isMovableWidget,
	LEGACY_COLUMNS,
	MOVABLE_WIDGETS,
	maxSpanOf,
	minSpanOf,
	rowsOf,
	settingsKindOf,
	spansOf,
	startsHidden,
	startsHiddenFor,
	TILE_CHOICES,
	TREND_MONTHS,
	USUAL_SHOW,
	usualMonths,
	usualRows,
	usualShow,
	usualSpan,
	widgetAllowed,
	widgetTitle,
};
export type { ChartDays, GridColumns, MovableWidgetId, TrendMonths, WidgetShow, WidgetSpan };

/** Which of the two layouts: a wide screen (from 56rem) or a phone. A wide one is drawn at three or five columns (`GridColumns`). */
export type DashboardMode = "wide" | "phone";
/** Every screen size a layout is saved for. */
export const DASHBOARD_MODES: readonly DashboardMode[] = ["wide", "phone"];

const columnsOf = (mode: DashboardMode, columns: GridColumns): number => (mode === "wide" ? columns : 1);

// ---------------------------------------------------------------------------------------------------------------
// What is stored

/**
 * One card of a saved layout. Only what differs from the usual is kept: a width other than the usual (`span`, in
 * columns), a height other than the usual (`h`, in rows), `hidden`, the tiles when not all four, the days when not 90, the
 * months when not the screen's usual (three on a phone, six on a wide screen).
 * A wide layout that was moved on the grid also has `x` (column) and `y` (row) for every card it shows; a list
 * without them (saved before the grid, or any phone list) is read as cards flowing in order. The list is the movable
 * cards in the order they sit (reading order: top to bottom, left to right).
 *
 * `cols` says how many columns `x` and `span` count in: 5 for a layout made on the five-column grid, and left out for the
 * three-column grid, which is what every list saved before the five-column grid is. All the cards of a list agree.
 */
export interface StoredEntry {
	readonly id: MovableWidgetId;
	readonly span?: WidgetSpan;
	readonly h?: number;
	readonly x?: number;
	readonly y?: number;
	readonly hidden?: true;
	readonly tiles?: readonly TileId[];
	readonly chartDays?: ChartDays;
	readonly months?: TrendMonths;
	readonly cols?: 5;
}

/** A person's saved layouts: each mode is there only when they customized it. */
export interface StoredLayout {
	readonly wide?: readonly StoredEntry[];
	readonly phone?: readonly StoredEntry[];
}

const isSpan = (n: unknown): n is WidgetSpan => n === 1 || n === 2 || n === 3 || n === 4 || n === 5;
const isChartDays = (n: unknown): n is ChartDays => CHART_DAYS.some((d) => d === n);
const isTrendMonths = (n: unknown): n is TrendMonths => TREND_MONTHS.some((m) => m === n);
const isWhole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n);
const isRecord = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

/** The columns a stored entry counts in: five when it says so, three (the old grid) when it says nothing. */
const entryColumns = (raw: unknown): GridColumns => (isRecord(raw) && raw["cols"] === 5 ? 5 : LEGACY_COLUMNS);

/** The columns a list counts in: the first card's, because a list is saved whole by one screen (so its cards agree). */
export function storedColumns(entries: readonly unknown[] | undefined): GridColumns {
	const first: unknown = entries?.at(0);
	return entryColumns(first);
}

/** One stored entry, whatever was stored: a bad width, tile list or day count is left out (the usual one stands). */
function cleanEntry(raw: unknown, mode: DashboardMode, columns: GridColumns): StoredEntry | undefined {
	if (!isRecord(raw)) return undefined;
	const { id, span, h, x, y, hidden, tiles, chartDays, months } = raw;
	if (typeof id !== "string" || !isMovableWidget(id)) return undefined;
	// A card that counts in other columns than its list has no usable width or place: it flows at the usual width.
	const sameGrid = entryColumns(raw) === columns;
	const tileList: readonly unknown[] = Array.isArray(tiles) ? tiles : [];
	const goodTiles = TILE_CHOICES.map((t) => t.id).filter((t) => tileList.includes(t));
	const goodSpan =
		sameGrid &&
		isSpan(span) &&
		span >= minSpanOf(id, columns) &&
		span <= maxSpanOf(id, columns) &&
		span <= columns
			? span
			: undefined;
	const rows = rowsOf(id);
	const goodRows = isWhole(h) && h >= rows.min && h <= rows.max ? h : undefined;
	// A place only counts as a pair, inside the grid for the card's width.
	const width = goodSpan ?? usualSpan(id, "wide", columns);
	const placed =
		sameGrid && isWhole(x) && isWhole(y) && x >= 0 && x + width <= columns && y >= 0 && y <= MAX_ROW
			? { x, y }
			: undefined;
	return {
		id,
		...(goodSpan === undefined ? {} : { span: goodSpan }),
		...(goodRows === undefined ? {} : { h: goodRows }),
		...(placed === undefined || hidden === true ? {} : placed),
		...(hidden === true ? { hidden: true as const } : {}),
		...(goodTiles.length > 0 && goodTiles.length < TILE_CHOICES.length ? { tiles: goodTiles } : {}),
		...(isChartDays(chartDays) && chartDays !== 90 ? { chartDays } : {}),
		...(isTrendMonths(months) && months !== usualMonths(mode) ? { months } : {}),
		...(mode === "wide" && columns === 5 ? { cols: 5 as const } : {}),
	};
}

/** One mode's list: known cards, each once, in the order stored; none when nothing usable is there. */
function cleanEntries(stored: unknown, mode: DashboardMode): readonly StoredEntry[] | undefined {
	if (!Array.isArray(stored)) return undefined;
	const list: readonly unknown[] = stored;
	// A phone is one column whatever a stored list says.
	const columns: GridColumns = mode === "wide" ? storedColumns(list) : LEGACY_COLUMNS;
	const seen = new Set<string>();
	const out: StoredEntry[] = [];
	for (const raw of list) {
		const entry = cleanEntry(raw, mode, columns);
		if (entry !== undefined && !seen.has(entry.id)) {
			seen.add(entry.id);
			out.push(entry);
		}
	}
	return out.length === 0 ? undefined : out;
}

/** What a stored layout says, whatever was stored: a bad value reads as "not customized". */
export function cleanDashboardLayout(stored: unknown): StoredLayout {
	if (!isRecord(stored)) return {};
	const wide = cleanEntries(stored["wide"], "wide");
	const phone = cleanEntries(stored["phone"], "phone");
	return { ...(wide === undefined ? {} : { wide }), ...(phone === undefined ? {} : { phone }) };
}

/** A person's saved layouts with one screen's list replaced (null: back to the app's own for that screen). Cleaned the way a read is. */
export function withStoredMode(
	saved: StoredLayout,
	mode: DashboardMode,
	entries: readonly StoredEntry[] | null,
): StoredLayout {
	const mine = entries === null ? undefined : cleanEntries(entries, mode);
	const wide = mode === "wide" ? mine : saved.wide;
	const phone = mode === "phone" ? mine : saved.phone;
	return { ...(wide === undefined ? {} : { wide }), ...(phone === undefined ? {} : { phone }) };
}

/** Whether every card of a list is one this role may have (an admin-only widget is never in a Member's layout). */
export const entriesAllowedFor = (
	role: "admin" | "member",
	entries: readonly StoredEntry[],
	specs: readonly WidgetSpec[] = MOVABLE_WIDGETS,
): boolean => entries.every((e) => widgetAllowed(e.id, role, specs));

/**
 * A saved layout with the cards this role may not have left out, so a Member is never handed an admin-only widget whatever
 * was stored. A screen left with no card reads as not customized.
 */
export function layoutForRole(
	saved: StoredLayout,
	role: "admin" | "member",
	specs: readonly WidgetSpec[] = MOVABLE_WIDGETS,
): StoredLayout {
	const keep = (entries: readonly StoredEntry[] | undefined): readonly StoredEntry[] | undefined => {
		const kept = entries?.filter((e) => widgetAllowed(e.id, role, specs));
		return kept === undefined || kept.length === 0 ? undefined : kept;
	};
	const wide = keep(saved.wide);
	const phone = keep(saved.phone);
	return { ...(wide === undefined ? {} : { wide }), ...(phone === undefined ? {} : { phone }) };
}

/**
 * The old single card order (migration 0007): known cards, each once, in the order stored. It seeds both layouts until
 * the person customizes one.
 */
export function cleanDashboardOrder(stored: unknown): MovableWidgetId[] {
	if (!Array.isArray(stored)) return [];
	const seen = new Set<string>();
	const out: MovableWidgetId[] = [];
	const list: readonly unknown[] = stored;
	for (const id of list) {
		if (typeof id === "string" && isMovableWidget(id) && !seen.has(id)) {
			seen.add(id);
			out.push(id);
		}
	}
	return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Applying a layout

/** The movable ids in the order they should sit: the saved ones first as saved, the rest each after its predecessor. */
function arrangedIds(base: readonly MovableWidgetId[], saved: readonly MovableWidgetId[]): MovableWidgetId[] {
	const out = saved.filter((id) => base.includes(id));
	base.forEach((id, i) => {
		if (out.includes(id)) return;
		// The nearest card before it in the fixed layout is already placed (they are handled in order).
		const before = base.slice(0, i).findLast((b) => out.includes(b));
		out.splice(before === undefined ? 0 : out.indexOf(before) + 1, 0, id);
	});
	return out;
}

/** The movable cards of a layout, in the order they sit (hidden ones too). */
export const movableOrder = (layout: readonly DashboardWidget[]): MovableWidgetId[] =>
	layout.flatMap((w) => (isMovableWidget(w.id) ? [w.id] : []));

/** The layout with the movable cards put in the slots they take, in this order (the rest stay where they are). */
function withOrder(layout: readonly DashboardWidget[], order: readonly MovableWidgetId[]): DashboardWidget[] {
	const slots = layout.flatMap((w, i) => (isMovableWidget(w.id) ? [i] : []));
	return layout.map((w, i) => {
		const id = order.at(slots.indexOf(i));
		return slots.includes(i) ? (layout.find((m) => m.id === id) ?? w) : w;
	});
}

/** A card with a stored entry's width, height, hidden flag and settings laid over its usual ones. */
function withEntry(w: DashboardWidget, entry: StoredEntry, mode: DashboardMode): DashboardWidget {
	if (!isMovableWidget(w.id)) return w;
	return {
		...w,
		span: mode === "wide" ? (entry.span ?? w.span) : 1,
		h: mode === "wide" ? (entry.h ?? w.h) : w.h,
		hidden: entry.hidden === true,
		show: {
			tiles: entry.tiles ?? w.show.tiles,
			chartDays: entry.chartDays ?? w.show.chartDays,
			months: entry.months ?? w.show.months,
		},
	};
}

/** A card that is drawn: not a reserved spot and not hidden by the person. */
const isSeen = (w: DashboardWidget): boolean => w.shown && !w.hidden && isMovableWidget(w.id);

/** The cards drawn, as grid items (a phone's are one column wide). */
const itemsOf = (layout: readonly DashboardWidget[]): GridItem[] =>
	layout.flatMap((w) =>
		isSeen(w) && isMovableWidget(w.id) ? [{ id: w.id, x: w.x, y: w.y, w: w.span, h: w.h }] : [],
	);

/**
 * The layout with these items' places laid over the cards drawn, and the movable slots filled in reading order (the cards
 * drawn top to bottom, left to right, then the hidden ones as they were), so the page's order, and Tab, is the picture.
 */
function withItems(layout: readonly DashboardWidget[], items: readonly GridItem[]): DashboardWidget[] {
	const placed = layout.map((w) => {
		const item = items.find((i) => i.id === w.id);
		return item === undefined || !isMovableWidget(w.id)
			? w
			: { ...w, x: item.x, y: item.y, span: spanFrom(item.w), h: item.h };
	});
	const seen = readingOrder(items).map((i) => i.id);
	const rest = movableOrder(placed).filter((id) => !seen.includes(id));
	return withOrder(placed, [...seen, ...rest]);
}

const spanFrom = (w: number): WidgetSpan => (w <= 1 ? 1 : w >= 5 ? 5 : w === 2 ? 2 : w === 3 ? 3 : 4);

/** The cards drawn flowed in the order they sit (the way a list with no places was always drawn). */
function flowed(
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	columns: GridColumns = LEGACY_COLUMNS,
): DashboardWidget[] {
	const seen = layout.filter(isSeen);
	const items = flowItems(
		seen.flatMap((w) =>
			isMovableWidget(w.id) ? [{ id: w.id, w: mode === "wide" ? w.span : 1, h: w.h }] : [],
		),
		columnsOf(mode, columns),
	);
	return layout.map((w) => {
		const item = items.find((i) => i.id === w.id);
		return item === undefined ? w : { ...w, x: item.x, y: item.y };
	});
}

/** The app's own layout with every card drawn put in its place (flowed in order). `dashboardLayout` calls this. */
export const placeUsual = (
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	columns: GridColumns = LEGACY_COLUMNS,
): DashboardWidget[] => flowed(layout, mode, columns);

/**
 * The layout a person sees in one mode: the app's own layout with their saved one laid over it. With none saved for
 * this mode, the old single order (if they had one) seeds the order. A wide list with a place for every card it shows is
 * laid out as saved (clamped, nothing overlapping, as high as it goes); any other list flows in its order, which is what
 * a list saved before the grid always meant. A card that is new goes in the first free place.
 *
 * A wide list is laid out on the columns it was saved at (`storedColumns`), then, when the screen draws another number of
 * columns, mapped onto them by `mapColumns`: the same share of the row for each card, nothing stored is changed.
 */
export function dashboardLayoutFor(
	role: "admin" | "member",
	mode: DashboardMode,
	saved: unknown,
	legacyOrder?: unknown,
	columns: GridColumns = LEGACY_COLUMNS,
): readonly DashboardWidget[] {
	// Whatever was stored is read the same way: a bad width, tile list or id never gets here.
	const cleaned = cleanDashboardLayout(saved);
	const entries = mode === "wide" ? cleaned.wide : cleaned.phone;
	if (entries === undefined) {
		const base = dashboardLayout(role, mode, columns);
		return flowed(
			withOrder(base, arrangedIds(movableOrder(base), cleanDashboardOrder(legacyOrder))),
			mode,
			columns,
		);
	}
	const at = mode === "wide" ? storedColumns(entries) : LEGACY_COLUMNS;
	const laid = layoutOnColumns(role, mode, entries, at);
	return mode === "wide" && at !== columns ? remap(laid, at, columns) : laid;
}

/** A saved list laid over the app's own layout, on the columns the list was saved at. */
function layoutOnColumns(
	role: "admin" | "member",
	mode: DashboardMode,
	entries: readonly StoredEntry[],
	columns: GridColumns,
): readonly DashboardWidget[] {
	const base = dashboardLayout(role, mode, columns);
	const baseIds = movableOrder(base);
	const order = arrangedIds(
		baseIds,
		entries.map((e) => e.id),
	);
	const laid = withOrder(base, order).map((w) => {
		const entry = entries.find((e) => e.id === w.id);
		return entry === undefined ? w : withEntry(w, entry, mode);
	});
	const drawn = laid.filter(isSeen);
	const withPlace = drawn.filter((w) =>
		entries.some((e) => e.id === w.id && e.x !== undefined && e.y !== undefined),
	);
	const known = drawn.filter((w) => entries.some((e) => e.id === w.id));
	// Every card the list knows has a place: use them. (A card the list doesn't know is new, and added below.)
	if (mode !== "wide" || known.length === 0 || withPlace.length !== known.length) {
		return flowed(laid, mode, columns);
	}
	let items = settle(
		withPlace.flatMap((w) => {
			const e = entries.find((x) => x.id === w.id);
			return isMovableWidget(w.id) && e !== undefined
				? [clampItem({ id: w.id, x: e.x ?? 0, y: e.y ?? 0, w: w.span, h: w.h }, columns)]
				: [];
		}),
	);
	for (const w of drawn) {
		if (isMovableWidget(w.id) && !items.some((i) => i.id === w.id)) {
			items = addItem(items, w.id, { w: w.span, h: w.h }, columns);
		}
	}
	return withItems(laid, items);
}

/**
 * A wide layout drawn on `from` columns, drawn on `to`: the cards drawn are mapped by `mapColumns`; a card that isn't drawn (hidden)
 * keeps the share of the row it would come back with.
 */
function remap(layout: readonly DashboardWidget[], from: GridColumns, to: GridColumns): DashboardWidget[] {
	const items = mapColumns(itemsOf(layout), from, to);
	const placed = withItems(layout, items);
	return placed.map((w) => {
		// A line that belongs to no card is as wide as the grid; a card that is hidden is mapped like the others.
		if (!isMovableWidget(w.id)) return { ...w, span: spanFrom(to) };
		return isSeen(w) ? w : { ...w, span: spanFrom(mapSpan(w.id, w.span, from, to)) };
	});
}

/**
 * The stored form of a layout: the movable cards in order, each with only what differs from the usual width, height and
 * settings. On a wide screen every card drawn also has its column and row. `hidden` is spelled out positively and absent
 * means shown, so a card the app starts hidden (Owed to family on a phone) that the person shows is stored as shown.
 */
function storable(
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	columns: GridColumns = LEGACY_COLUMNS,
): StoredEntry[] {
	return layout.flatMap((w): StoredEntry[] => {
		if (!isMovableWidget(w.id)) return [];
		const id = w.id;
		return [
			{
				id,
				...(mode === "wide" && w.span !== usualSpan(id, mode, columns) ? { span: w.span } : {}),
				...(mode === "wide" && w.h !== usualRows(id) ? { h: w.h } : {}),
				...(mode === "wide" && !w.hidden ? { x: w.x, y: w.y } : {}),
				...(w.hidden ? { hidden: true as const } : {}),
				...(w.show.tiles.length === TILE_CHOICES.length ? {} : { tiles: w.show.tiles }),
				...(w.show.chartDays === 90 ? {} : { chartDays: w.show.chartDays }),
				...(w.show.months === usualMonths(mode) ? {} : { months: w.show.months }),
				// The count the places are in, only where it isn't the old three (every list saved before the five-column grid).
				...(mode === "wide" && columns === 5 ? { cols: 5 as const } : {}),
			},
		];
	});
}

/** Whether a layout is the app's own for this mode (so "Back to the usual layout" has nothing to do). */
export function isUsualLayout(
	role: "admin" | "member",
	mode: DashboardMode,
	layout: readonly DashboardWidget[],
	columns: GridColumns = LEGACY_COLUMNS,
): boolean {
	return (
		JSON.stringify(storable(layout, mode, columns)) ===
		JSON.stringify(storable(dashboardLayout(role, mode, columns), mode, columns))
	);
}

/** Whether two orders are the same. */
export const sameOrder = (a: readonly string[], b: readonly string[]): boolean =>
	a.length === b.length && a.every((id, i) => id === b.at(i));

/** The cards drawn, in order. */
const seenCards = (layout: readonly DashboardWidget[]): MovableWidgetId[] =>
	layout.flatMap((w) => (isSeen(w) && isMovableWidget(w.id) ? [w.id] : []));

/** The cards the person hid, in the order they sit: what the "Hidden cards" list offers. */
export const hiddenCards = (
	layout: readonly DashboardWidget[],
): readonly { readonly id: MovableWidgetId; readonly title: string }[] =>
	layout.flatMap((w) => (w.hidden && isMovableWidget(w.id) ? [{ id: w.id, title: widgetTitle(w.id) }] : []));

/** Where a card sits among the cards drawn: "3 of 7". */
export function widgetPlace(
	layout: readonly DashboardWidget[],
	id: DashboardWidgetId,
): { readonly position: number; readonly total: number; readonly words: string } | undefined {
	const seen = seenCards(layout);
	const at = seen.findIndex((s) => s === id);
	if (at === -1) return undefined;
	return { position: at + 1, total: seen.length, words: `${String(at + 1)} of ${String(seen.length)}` };
}

/** "1 column" / "2 columns". */
export const spanWords = (span: WidgetSpan): string => `${String(span)} ${span === 1 ? "column" : "columns"}`;

// ---------------------------------------------------------------------------------------------------------------
// Editing

/** The result of one layout change: the entries to save with words to announce, or why nothing changes. */
export type LayoutEdit =
	| { readonly ok: true; readonly entries: StoredEntry[]; readonly words: string }
	| { readonly ok: false; readonly kind: "same" }
	| { readonly ok: false; readonly kind: "end" | "refused"; readonly words: string };

/** The movable ids with `id` taken out and put in the slot `to` held (the others shift along). */
function reorder(
	order: readonly MovableWidgetId[],
	id: MovableWidgetId,
	to: MovableWidgetId,
): MovableWidgetId[] {
	const rest = order.filter((o) => o !== id);
	const at = order.indexOf(to);
	rest.splice(at, 0, id);
	return rest;
}

const done = (
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	words: string,
	columns: GridColumns,
): { readonly ok: true; readonly entries: StoredEntry[]; readonly words: string } => ({
	ok: true,
	entries: storable(layout, mode, columns),
	words,
});

/** Where a card sits, in words: "3 of 7", and on a wide screen "in column 2". */
function placeWords(layout: readonly DashboardWidget[], mode: DashboardMode, id: MovableWidgetId): string {
	const place = widgetPlace(layout, id);
	if (place === undefined) return "";
	const card = layout.find((w) => w.id === id);
	const column = mode === "wide" && card !== undefined ? `, in column ${String(card.x + 1)}` : "";
	return ` It is now ${place.words}${column}.`;
}

/** What a move says once done: "Moved Savings up. It is now 3 of 7, in column 1." */
const movedWords = (
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	id: MovableWidgetId,
	how: string,
): string => `Moved ${widgetTitle(id)}${how === "" ? "" : ` ${how}`}.${placeWords(layout, mode, id)}`;

/** Moves a card one place up (-1) or down (1) among the cards drawn: a phone's way (one column, by order). At either end it says so instead. */
export function moveWidgetStep(
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	id: MovableWidgetId,
	step: -1 | 1,
	columns: GridColumns = LEGACY_COLUMNS,
): LayoutEdit {
	const seen = seenCards(layout);
	const at = seen.indexOf(id);
	// A card that isn't drawn has no place to move from.
	if (at === -1) return { ok: false, kind: "same" };
	const neighbour = seen.at(at + step);
	if (at + step < 0 || neighbour === undefined) {
		return {
			ok: false,
			kind: "end",
			words: `${widgetTitle(id)} is already ${step < 0 ? "first" : "last"}.`,
		};
	}
	// On a wide screen the cards flow again in the new order (the old way of laying them out, kept as a step by order).
	const reordered = withOrder(layout, reorder(movableOrder(layout), id, neighbour));
	const next = mode === "wide" ? flowed(reordered, mode, columns) : reordered;
	return done(next, mode, movedWords(next, mode, id, step < 0 ? "up" : "down"), columns);
}

/** How a card that can't take a step is told so: "can't go higher". */
function cantGo(dir: Direction): string {
	switch (dir) {
		case "left":
			return "further left";
		case "right":
			return "further right";
		case "up":
			return "higher";
		case "down":
			return "lower";
	}
}

/**
 * Moves a card one step in a direction on a wide screen: it trades places with the nearest card that way, or, with none
 * there, shifts one column sideways. A card at the edge with nothing to trade with says "Savings can't go higher."
 */
export function moveWidgetBy(
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	id: MovableWidgetId,
	dir: Direction,
	columns: GridColumns = LEGACY_COLUMNS,
): LayoutEdit {
	const items = itemsOf(layout);
	if (mode !== "wide" || !items.some((i) => i.id === id)) return { ok: false, kind: "same" };
	const next = stepItem(items, id, dir, columns);
	if (next === undefined) {
		return { ok: false, kind: "end", words: `${widgetTitle(id)} can't go ${cantGo(dir)}.` };
	}
	const moved = withItems(layout, next);
	return done(moved, mode, movedWords(moved, mode, id, dir), columns);
}

/** The words for a card that changed size: "Savings is now 2 columns wide and 5 rows tall." (only what changed). */
function sizeWords(id: MovableWidgetId, before: GridItem, after: GridItem): string {
	const parts = [
		...(after.w === before.w ? [] : [`${spanWords(spanFrom(after.w))} wide`]),
		...(after.h === before.h ? [] : [rowWords(after.h, "tall")]),
	];
	return `${widgetTitle(id)} is now ${parts.join(" and ")}.`;
}

/** "5 rows tall" / "1 row tall". */
export const rowWords = (rows: number, how: string): string =>
	`${String(rows)} ${rows === 1 ? "row" : "rows"} ${how}`;

/** Gives a card a width (a wide screen only). A width it can't take, or the one it has, changes nothing. */
export function setWidgetSpan(
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	id: MovableWidgetId,
	span: WidgetSpan,
	columns: GridColumns = LEGACY_COLUMNS,
): LayoutEdit {
	const current = layout.find((w) => w.id === id);
	if (mode !== "wide" || current === undefined || current.span === span) return { ok: false, kind: "same" };
	if (span < minSpanOf(id, columns)) {
		return {
			ok: false,
			kind: "refused",
			words: `${widgetTitle(id)} needs at least ${spanWords(minSpanOf(id, columns))}.`,
		};
	}
	if (span > maxSpanOf(id, columns)) {
		return {
			ok: false,
			kind: "refused",
			words: `${widgetTitle(id)} takes at most ${spanWords(maxSpanOf(id, columns))}.`,
		};
	}
	if (!isSeen(current)) {
		// A hidden card keeps the width it will come back with.
		return done(
			layout.map((w) => (w.id === id ? { ...w, span } : w)),
			mode,
			`${widgetTitle(id)} is now ${spanWords(span)} wide.`,
			columns,
		);
	}
	const items = itemsOf(layout);
	const before = items.find((i) => i.id === id);
	const next = resizeTo(items, id, { w: span }, columns);
	const after = next.find((i) => i.id === id);
	if (before === undefined || after === undefined) return { ok: false, kind: "same" };
	return done(withItems(layout, next), mode, sizeWords(id, before, after), columns);
}

/** Gives a card a height in rows (a wide screen only). Under its least or over its most says so; the same height changes nothing. */
export function setWidgetRows(
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	id: MovableWidgetId,
	rows: number,
	columns: GridColumns = LEGACY_COLUMNS,
): LayoutEdit {
	const current = layout.find((w) => w.id === id);
	if (mode !== "wide" || current === undefined || !isSeen(current) || current.h === rows) {
		return { ok: false, kind: "same" };
	}
	const range = rowsOf(id);
	if (rows < range.min) {
		return {
			ok: false,
			kind: "refused",
			words: `${widgetTitle(id)} needs at least ${rowWords(range.min, "tall")}.`,
		};
	}
	if (rows > range.max) {
		return {
			ok: false,
			kind: "refused",
			words: `${widgetTitle(id)} takes at most ${rowWords(range.max, "tall")}.`,
		};
	}
	const items = itemsOf(layout);
	const before = items.find((i) => i.id === id);
	const next = resizeTo(items, id, { h: rows }, columns);
	const after = next.find((i) => i.id === id);
	if (before === undefined || after === undefined) return { ok: false, kind: "same" };
	return done(withItems(layout, next), mode, sizeWords(id, before, after), columns);
}

/**
 * What a drag or a resize on the grid brought back, taken in: `raw` is whatever the grid library reported for the cards
 * (untrusted), `id` the card the person moved. It is read through `adoptGrid`, so the entries are always a layout this
 * model could have made. Nothing changed is `same`.
 */
export function applyGridChange(
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	id: MovableWidgetId,
	raw: readonly unknown[],
	needed: RowsNeeded = {},
	columns: GridColumns = LEGACY_COLUMNS,
): LayoutEdit {
	const items = itemsOf(layout);
	const before = items.find((i) => i.id === id);
	if (mode !== "wide" || before === undefined) return { ok: false, kind: "same" };
	const next = adoptGrid(items, raw, columns, undefined, needed);
	const after = next.find((i) => i.id === id);
	if (after === undefined || sameGrid(items, next)) return { ok: false, kind: "same" };
	const resized = after.w !== before.w || after.h !== before.h;
	const moved = withItems(layout, next);
	return done(moved, mode, resized ? sizeWords(id, before, after) : movedWords(moved, mode, id, ""), columns);
}

/** Takes a card off the dashboard (it stays in the list of hidden cards, with what it showed). */
export function hideWidget(
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	id: MovableWidgetId,
	columns: GridColumns = LEGACY_COLUMNS,
): LayoutEdit {
	const current = layout.find((w) => w.id === id);
	if (current === undefined || !isSeen(current)) return { ok: false, kind: "same" };
	// The last card drawn stays: a dashboard with nothing on it would leave no way to see the page's own controls.
	if (seenCards(layout).length === 1) {
		return { ok: false, kind: "refused", words: `${widgetTitle(id)} is the last card, so it stays.` };
	}
	const hidden = layout.map((w) => (w.id === id ? { ...w, hidden: true } : w));
	const next = mode === "wide" ? withItems(hidden, removeItem(itemsOf(layout), id)) : hidden;
	return done(next, mode, `${widgetTitle(id)} hidden. Add it back from Hidden cards or press Undo.`, columns);
}

/** Puts a hidden card back: on a wide screen in the first free place for its size, on a phone at the end. */
export function addWidget(
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	id: MovableWidgetId,
	columns: GridColumns = LEGACY_COLUMNS,
): LayoutEdit {
	const current = layout.find((w) => w.id === id);
	if (current === undefined || !current.shown || !current.hidden) return { ok: false, kind: "same" };
	const order = movableOrder(layout);
	const lastSeen = seenCards(layout).at(-1);
	const shown = layout.map((w) => (w.id === id ? { ...w, hidden: false } : w));
	let next: DashboardWidget[];
	if (mode === "wide") {
		next = withItems(shown, addItem(itemsOf(layout), id, { w: current.span, h: current.h }, columns));
	} else {
		// After the last card drawn; with none drawn, where it already is.
		next = lastSeen === undefined ? shown : withOrder(shown, reorderAfter(order, id, lastSeen));
	}
	return done(next, mode, `Added ${widgetTitle(id)}.${placeWords(next, mode, id)}`, columns);
}

/** The movable ids with `id` taken out and put right after `after`. */
function reorderAfter(
	order: readonly MovableWidgetId[],
	id: MovableWidgetId,
	after: MovableWidgetId,
): MovableWidgetId[] {
	const rest = order.filter((o) => o !== id);
	rest.splice(rest.indexOf(after) + 1, 0, id);
	return rest;
}

/** What a card's settings may change. */
export type ShowChange =
	| { readonly tiles: readonly TileId[] }
	| { readonly chartDays: ChartDays }
	| { readonly months: TrendMonths };

/**
 * Changes what a card shows. At a glance keeps at least one tile (a card with nothing in it would only confuse); the tile
 * list is put in the tiles' own order, whatever order it came in.
 */
export function setWidgetShow(
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	id: MovableWidgetId,
	change: ShowChange,
	columns: GridColumns = LEGACY_COLUMNS,
): LayoutEdit {
	const current = layout.find((w) => w.id === id);
	if (current === undefined) return { ok: false, kind: "same" };
	if ("tiles" in change) {
		if (settingsKindOf(id) !== "tiles") return { ok: false, kind: "same" };
		const tiles = TILE_CHOICES.map((t) => t.id).filter((t) => change.tiles.includes(t));
		if (tiles.length === 0) {
			return { ok: false, kind: "refused", words: "At a glance needs at least one tile." };
		}
		if (sameOrder(tiles, current.show.tiles)) return { ok: false, kind: "same" };
		const next = layout.map((w) => (w.id === id ? { ...w, show: { ...w.show, tiles } } : w));
		return done(
			next,
			mode,
			`At a glance now shows ${String(tiles.length)} ${tiles.length === 1 ? "tile" : "tiles"}.`,
			columns,
		);
	}
	if ("months" in change) {
		if (settingsKindOf(id) !== "months" || current.show.months === change.months) {
			return { ok: false, kind: "same" };
		}
		const next = layout.map((w) => (w.id === id ? { ...w, show: { ...w.show, months: change.months } } : w));
		return done(
			next,
			mode,
			`${widgetTitle(id)} now shows the last ${String(change.months)} months.`,
			columns,
		);
	}
	if (settingsKindOf(id) !== "chart" || current.show.chartDays === change.chartDays) {
		return { ok: false, kind: "same" };
	}
	const next = layout.map((w) =>
		w.id === id ? { ...w, show: { ...w.show, chartDays: change.chartDays } } : w,
	);
	return done(next, mode, `The balance chart now covers the next ${String(change.chartDays)} days.`, columns);
}

/** The tiles a card draws, in the tiles' own order. */
export const tilesShown = <T extends { readonly id: TileId }>(
	tiles: readonly T[],
	show: WidgetShow,
): readonly T[] => tiles.filter((t) => show.tiles.includes(t.id));

/** Which layout is being edited, in words: the desktop's on three or five columns, or the phone's. */
export const editingWords = (mode: DashboardMode, columns: GridColumns): string =>
	mode === "phone"
		? ARRANGE_WORDS.editing.phone
		: columns === 5
			? ARRANGE_WORDS.editing.wide5
			: ARRANGE_WORDS.editing.wide;

/** What the customize controls say, in the words the page uses. */
export const ARRANGE_WORDS = {
	open: "Edit dashboard",
	on: {
		wide: "Editing the dashboard. Press a card to select it.",
		phone: "Editing the dashboard. Each card has Move up, Move down and Hide buttons.",
	},
	done: "Done editing",
	reset: "Back to the usual layout",
	resetDone: "Back in the usual layout.",
	hint: {
		wide: "Press a card to select it, then drag it to move it or drag its corner to resize it. The buttons do the same without dragging: Move, Width, Height and Hide. Every card also has its own Hide button. Hidden cards are listed under Hidden cards, where Add puts one back. Changes are saved for you only.",
		phone:
			"Use each card's Move up, Move down and Hide buttons. Hidden cards are listed under Hidden cards, where Add puts one back. Changes are saved for you only.",
	},
	saveFailed: "Couldn't reach the server, so that wasn't saved. Try again.",
	tryAgain: "Try again",
	retrying: "Saving again.",
	undo: "Undo",
	undone: "is back where it was.",
	editing: {
		wide: "You are editing the desktop layout, three columns wide. A window 90rem wide or more draws five columns, and what you change here is saved as you see it. Your phone has its own layout: open this page on your phone to change it.",
		wide5:
			"You are editing the desktop layout, five columns wide. A narrower window draws three columns from the same layout. Your phone has its own layout: open this page on your phone to change it.",
		phone:
			"You are editing the phone layout, one column. Your desktop has its own layout: open this page on a wide screen to change it.",
	},
} as const;
