/**
 * The dashboard's grid model (MR-120), pure. A wide layout is a list of `{ id, x, y, w, h }`: a column (0 to 2 on three columns, 0 to 4 on five), a row, a
 * width in columns and a height in rows, on a grid of three or five columns. Every way a card can change goes through here (a
 * button, a drag, a resize, an add, a hide) and every answer is the same kind of thing: clamped to the card's least and
 * most, with no two cards on the same cell and every card as high up as it can go ("gravity", like Gridstack with
 * `float: false`). What Gridstack computes while a card is dragged is untrusted input: `adoptGrid` reads it, clamps it,
 * resolves any overlap and compacts it again, and the page saves only that. A phone is the same model with one column.
 */

import {
	LEGACY_COLUMNS,
	maxSpanOf,
	minSpanOf,
	rowsOf,
	usualRows,
	usualSpan,
	type GridColumns,
	type MovableWidgetId,
	isMovableWidget,
} from "./dashboard-widgets.ts";

/** The farthest down a card may be put: far past any real dashboard, so a stored number can't ask for a huge grid. */
export const MAX_ROW = 400;

/** A card's place on the grid, counted in cells. */
export interface GridRect {
	readonly x: number;
	readonly y: number;
	readonly w: number;
	readonly h: number;
}

/** A placed card. */
export interface GridItem extends GridRect {
	readonly id: MovableWidgetId;
}

/** The least and most a card may be, in columns and rows. */
export interface GridLimits {
	readonly minW: number;
	readonly maxW: number;
	readonly minH: number;
	readonly maxH: number;
}

/** What a card may be, from the widget table (a test may pass its own). */
export type LimitsOf = (id: MovableWidgetId) => GridLimits;

/** What a card may be on a grid of this many columns (a number of columns the table doesn't know reads as three). */
export const limitsAt =
	(columns: number): LimitsOf =>
	(id) => {
		const grid: GridColumns = columns === 5 ? 5 : LEGACY_COLUMNS;
		const rows = rowsOf(id);
		return { minW: minSpanOf(id, grid), maxW: maxSpanOf(id, grid), minH: rows.min, maxH: rows.max };
	};

/** What a card may be on the three-column grid (the one every layout saved before the five-column grid was made on). */
export const widgetLimits: LimitsOf = limitsAt(LEGACY_COLUMNS);

const whole = (n: number, fallback: number): number => (Number.isFinite(n) ? Math.round(n) : fallback);
const between = (n: number, low: number, high: number): number => Math.min(high, Math.max(low, n));

/** A rectangle clamped to the grid and to what the card may be. A number that isn't one falls back to `like`'s. */
export function clampItem(
	item: GridItem,
	columns: number = LEGACY_COLUMNS,
	limits: LimitsOf = limitsAt(columns),
	like: GridRect = item,
): GridItem {
	const lim = limits(item.id);
	const w = between(whole(item.w, like.w), Math.min(lim.minW, columns), Math.min(lim.maxW, columns));
	const h = between(whole(item.h, like.h), lim.minH, lim.maxH);
	const x = between(whole(item.x, like.x), 0, columns - w);
	const y = between(whole(item.y, like.y), 0, MAX_ROW);
	return { id: item.id, x, y, w, h };
}

/** Whether two rectangles share a cell. */
export const overlaps = (a: GridRect, b: GridRect): boolean =>
	a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Reading order: top to bottom, then left to right. */
export const byPlace = (a: GridRect, b: GridRect): number => a.y - b.y || a.x - b.x;

const hits = (item: GridRect, placed: readonly GridRect[]): GridRect[] =>
	placed.filter((p) => overlaps(item, p));

/** The cards in reading order. */
export const readingOrder = (items: readonly GridItem[]): GridItem[] =>
	[...items].sort((a, b) => byPlace(a, b) || a.id.localeCompare(b.id));

/**
 * Gravity: every card rises while the cell above it is free, taking the cards in reading order. A layout that is already
 * packed is returned as it is.
 */
export function compact(items: readonly GridItem[]): GridItem[] {
	const placed: GridItem[] = [];
	for (const item of readingOrder(items)) {
		let y = item.y;
		while (y > 0 && hits({ ...item, y: y - 1 }, placed).length === 0) y -= 1;
		placed.push({ ...item, y });
	}
	return placed;
}

/**
 * Makes room: the `pinned` cards stay where they are and every other card that lands on one (or on a card already
 * placed) is pushed down to just below what it hits. Cards are taken in reading order, so the layout is the same
 * whatever order the list arrived in.
 */
export function clearOverlaps(
	items: readonly GridItem[],
	pinned: readonly MovableWidgetId[] = [],
): GridItem[] {
	const placed: GridItem[] = [];
	const stay = readingOrder(items.filter((i) => pinned.includes(i.id)));
	const rest = readingOrder(items.filter((i) => !pinned.includes(i.id)));
	for (const item of [...stay, ...rest]) {
		let y = item.y;
		for (;;) {
			const hit = hits({ ...item, y }, placed);
			if (hit.length === 0) break;
			y = Math.max(...hit.map((p) => p.y + p.h));
		}
		placed.push({ ...item, y });
	}
	return placed;
}

/** Overlaps cleared, then gravity: what every change ends with. The result is in reading order. */
export const settle = (items: readonly GridItem[], pinned: readonly MovableWidgetId[] = []): GridItem[] =>
	compact(clearOverlaps(items, pinned));

/** The cards with each one's place and size clamped, a repeat or an unknown card left out (the first of an id wins). */
export function cleanItems(
	items: readonly GridItem[],
	columns: number = LEGACY_COLUMNS,
	limits: LimitsOf = limitsAt(columns),
): GridItem[] {
	const seen = new Set<string>();
	return items.flatMap((i) => {
		if (seen.has(i.id)) return [];
		seen.add(i.id);
		return [clampItem(i, columns, limits)];
	});
}

// ---------------------------------------------------------------------------------------------------------------
// Between column counts

/**
 * A card's width in a grid of `to` columns, from its width in one of `from`: the same share of the row, rounded, and never
 * outside what the card may be there.
 */
export function mapSpan(
	id: MovableWidgetId,
	span: number,
	from: number,
	to: number,
	limits: LimitsOf = limitsAt(to),
): number {
	const lim = limits(id);
	return between(Math.round((span * to) / from), Math.min(lim.minW, to), Math.min(lim.maxW, to));
}

/**
 * A layout drawn on a grid of `from` columns, drawn on one of `to` columns: every card keeps its share of the row (its left and
 * right edges are scaled and rounded, so neighbours stay neighbours and a row that filled the width still does), its row and
 * height are kept, and anything that now collides (a card held to its least width) is pushed down and settled. Pure and
 * deterministic: the same layout always gives the same answer, so a saved layout can be shown on any screen without the saved
 * copy changing, and the same width on the same column count is returned as it is.
 */
export function mapColumns(
	items: readonly GridItem[],
	from: number,
	to: number,
	limits: LimitsOf = limitsAt(to),
): GridItem[] {
	if (from === to) return [...items];
	const scaled = items.map((item) => {
		const lim = limits(item.id);
		const left = Math.round((item.x * to) / from);
		const right = Math.round(((item.x + item.w) * to) / from);
		const w = between(right - left, Math.min(lim.minW, to), Math.min(lim.maxW, to));
		return { ...item, x: between(left, 0, to - w), w };
	});
	return settle(scaled);
}

// ---------------------------------------------------------------------------------------------------------------
// First placement

/**
 * Cards in a row as the old flow put them (a CSS grid with each card as wide as it is): left to right, a new row when the
 * next one doesn't fit, and the row as tall as its tallest card. This is how a layout stored before positions existed
 * is read, so what a person saw is what they still see.
 */
export function flowItems(
	cards: readonly { readonly id: MovableWidgetId; readonly w: number; readonly h: number }[],
	columns: number = LEGACY_COLUMNS,
): GridItem[] {
	let x = 0;
	let y = 0;
	let rowHeight = 0;
	return cards.map((card) => {
		const w = Math.min(card.w, columns);
		if (x + w > columns) {
			y += rowHeight;
			x = 0;
			rowHeight = 0;
		}
		const item: GridItem = { id: card.id, x, y, w, h: card.h };
		x += w;
		rowHeight = Math.max(rowHeight, card.h);
		return item;
	});
}

/** The first free place for a card of this size: the topmost row, then the leftmost column, where it fits. */
export function firstFree(
	items: readonly GridItem[],
	size: { readonly w: number; readonly h: number },
	columns: number = LEGACY_COLUMNS,
): { readonly x: number; readonly y: number } {
	const w = Math.min(size.w, columns);
	for (let y = 0; y <= MAX_ROW; y += 1) {
		for (let x = 0; x + w <= columns; x += 1) {
			if (hits({ x, y, w, h: size.h }, items).length === 0) return { x, y };
		}
	}
	return { x: 0, y: MAX_ROW };
}

// ---------------------------------------------------------------------------------------------------------------
// Edits

/** The card in the list, if it is there. */
const find = (items: readonly GridItem[], id: MovableWidgetId): GridItem | undefined =>
	items.find((i) => i.id === id);

/** The same cards with one replaced. */
const replace = (items: readonly GridItem[], next: GridItem): GridItem[] =>
	items.map((i) => (i.id === next.id ? next : i));

/** Moves a card to a column and row; whoever is there is pushed down, and everything settles. */
export function moveTo(
	items: readonly GridItem[],
	id: MovableWidgetId,
	x: number,
	y: number,
	columns: number = LEGACY_COLUMNS,
	limits: LimitsOf = limitsAt(columns),
): GridItem[] {
	const item = find(items, id);
	if (item === undefined) return [...items];
	return settle(replace(items, clampItem({ ...item, x, y }, columns, limits)), [id]);
}

/** Gives a card a width and a height (either may be left as it is); a card that no longer fits the right edge moves left. */
export function resizeTo(
	items: readonly GridItem[],
	id: MovableWidgetId,
	size: { readonly w?: number; readonly h?: number },
	columns: number = LEGACY_COLUMNS,
	limits: LimitsOf = limitsAt(columns),
): GridItem[] {
	const item = find(items, id);
	if (item === undefined) return [...items];
	return settle(
		replace(items, clampItem({ ...item, w: size.w ?? item.w, h: size.h ?? item.h }, columns, limits)),
		[id],
	);
}

/** The way a card is asked to move. */
export type Direction = "left" | "right" | "up" | "down";

/** The nearest card whose rows (left, right) or columns (up, down) overlap this one's, in that direction. */
function neighbour(items: readonly GridItem[], item: GridItem, dir: Direction): GridItem | undefined {
	const others = items.filter((o) => o.id !== item.id);
	const sideways = dir === "left" || dir === "right";
	const inLine = others.filter((o) =>
		sideways ? o.y < item.y + item.h && item.y < o.y + o.h : o.x < item.x + item.w && item.x < o.x + o.w,
	);
	const ahead = inLine.filter((o) => {
		switch (dir) {
			case "left":
				return o.x + o.w <= item.x;
			case "right":
				return o.x >= item.x + item.w;
			case "up":
				return o.y + o.h <= item.y;
			case "down":
				return o.y >= item.y + item.h;
		}
	});
	const gap = (o: GridItem): number => {
		switch (dir) {
			case "left":
				return item.x - (o.x + o.w);
			case "right":
				return o.x - (item.x + item.w);
			case "up":
				return item.y - (o.y + o.h);
			case "down":
				return o.y - (item.y + item.h);
		}
	};
	return [...ahead].sort((a, b) => gap(a) - gap(b) || byPlace(a, b)).at(0);
}

/**
 * One step by a button: the card trades places with the nearest card in that direction (the other takes the card's
 * old edge), or, with none there, moves one column sideways when the grid has room. Nothing to trade with and no room is
 * `undefined` ("it can't go further").
 */
export function stepItem(
	items: readonly GridItem[],
	id: MovableWidgetId,
	dir: Direction,
	columns: number = LEGACY_COLUMNS,
	limits: LimitsOf = limitsAt(columns),
): GridItem[] | undefined {
	const item = find(items, id);
	if (item === undefined) return undefined;
	const other = neighbour(items, item, dir);
	if (other !== undefined) {
		const sideways = dir === "left" || dir === "right";
		const swapped = sideways
			? dir === "left"
				? [
						{ ...item, x: other.x },
						{ ...other, x: other.x + item.w },
					]
				: [
						{ ...other, x: item.x },
						{ ...item, x: item.x + other.w },
					]
			: dir === "up"
				? [
						{ ...item, y: other.y },
						{ ...other, y: other.y + item.h },
					]
				: [
						{ ...other, y: item.y },
						{ ...item, y: item.y + other.h },
					];
		const next = settle(
			items.map((i) => swapped.find((s) => s.id === i.id) ?? i).map((i) => clampItem(i, columns, limits)),
			[id],
		);
		return sameGrid(items, next) ? undefined : next;
	}
	if (dir === "left" && item.x > 0) return moveTo(items, id, item.x - 1, item.y, columns, limits);
	if (dir === "right" && item.x + item.w < columns)
		return moveTo(items, id, item.x + 1, item.y, columns, limits);
	return undefined;
}

/** Whether two layouts put every card in the same place at the same size. */
export function sameGrid(a: readonly GridItem[], b: readonly GridItem[]): boolean {
	return (
		a.length === b.length &&
		a.every((i) => {
			const o = find(b, i.id);
			return o !== undefined && o.x === i.x && o.y === i.y && o.w === i.w && o.h === i.h;
		})
	);
}

/** A card put in the first free place for its size, then settled (nothing else moves). */
export function addItem(
	items: readonly GridItem[],
	id: MovableWidgetId,
	size: { readonly w: number; readonly h: number } = { w: usualSpan(id, "wide"), h: usualRows(id) },
	columns: number = LEGACY_COLUMNS,
	limits: LimitsOf = limitsAt(columns),
): GridItem[] {
	if (find(items, id) !== undefined) return [...items];
	const sized = clampItem({ id, x: 0, y: 0, ...size }, columns, limits);
	const at = firstFree(items, sized, columns);
	return settle([...items, { ...sized, ...at }]);
}

/** A card taken out; the ones below rise into the gap. */
export const removeItem = (items: readonly GridItem[], id: MovableWidgetId): GridItem[] =>
	settle(items.filter((i) => i.id !== id));

// ---------------------------------------------------------------------------------------------------------------
// What a drag brings back

/** One card of what the grid library reports: whatever it gave, read as numbers where it can be. */
export interface RawGridItem {
	readonly id?: unknown;
	readonly x?: unknown;
	readonly y?: unknown;
	readonly w?: unknown;
	readonly h?: unknown;
}

const numberOr = (value: unknown, fallback: number): number =>
	typeof value === "number" && Number.isFinite(value) ? value : fallback;

/**
 * The most rows each card's words need, as the page measured them (a card whose words need more rows than it has is drawn
 * taller than it is stored, so it never clips). Cards not listed need nothing.
 */
export type RowsNeeded = Readonly<Partial<Record<MovableWidgetId, number>>>;

/** The layout as the grid draws it: every card at least as tall as its words need, settled. */
export const drawnItems = (items: readonly GridItem[], needed: RowsNeeded = {}): GridItem[] =>
	settle(items.map((i) => ({ ...i, h: Math.max(i.h, needed[i.id] ?? 0) })));

/**
 * Reads what Gridstack reports after a drag or a resize as a layout. The result is built from the cards the layout
 * already has: an id it doesn't have is ignored, a card it leaves out keeps its place, a number that isn't one keeps the
 * old value, everything is clamped, and a card that moved wins over one that didn't where they overlap. Then the
 * layout settles, so only a layout this model could have made comes out.
 *
 * The grid draws a card at least as tall as its words need (`needed`), so what it reports is in that taller space: a
 * card whose reported height is the height it was drawn at keeps the height it is stored with, and only a card the
 * person resized gets a new one. Settling then closes the gaps the extra rows left.
 */
export function adoptGrid(
	prev: readonly GridItem[],
	raw: readonly unknown[],
	columns: number = LEGACY_COLUMNS,
	limits: LimitsOf = limitsAt(columns),
	needed: RowsNeeded = {},
): GridItem[] {
	const given = new Map<MovableWidgetId, RawGridItem>();
	for (const entry of raw) {
		if (typeof entry !== "object" || entry === null) continue;
		const item: RawGridItem = entry;
		const id = item.id;
		if (typeof id === "string" && isMovableWidget(id) && !given.has(id)) given.set(id, item);
	}
	const drawn = drawnItems(prev, needed);
	const moved: MovableWidgetId[] = [];
	const next = prev.map((p) => {
		const seen = drawn.find((d) => d.id === p.id) ?? p;
		const r = given.get(p.id);
		if (r === undefined) return { ...p, x: seen.x, y: seen.y };
		const x = numberOr(r.x, seen.x);
		const y = numberOr(r.y, seen.y);
		const w = numberOr(r.w, seen.w);
		const h = numberOr(r.h, seen.h);
		const item = clampItem({ id: p.id, x, y, w, h: h === seen.h ? p.h : h }, columns, limits, p);
		if (x !== seen.x || y !== seen.y || w !== seen.w || h !== seen.h) moved.push(p.id);
		return item;
	});
	return settle(next, moved);
}
