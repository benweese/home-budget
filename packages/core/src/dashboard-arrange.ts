/**
 * The dashboard's widget grid (MR-120): which cards a person can move, resize, hide and add, how a saved layout is applied
 * to the app's own layout, and every edit (a move, a width, a hide, an add, a setting) with the words for it. Pure. A
 * person keeps TWO layouts, one for a wide screen (a 3-column grid; a card spans 1 to 3 columns) and one for a phone (one
 * column), so Gomez's dashboard and Morticia's can differ, and a person's phone can differ from their desktop. The Worker
 * stores them on the person; the page only reads and writes them.
 *
 * The fixed layout (`dashboardLayout`) stays the truth about what exists and for whom. A saved layout only decides, for the
 * movable cards, their order, width, whether they are hidden and what they show. The reserved spots (the hidden flags, Ask
 * Bob) and the "needs a note" entry (which draws nothing of its own) keep their own places; an id the app no longer knows
 * is dropped, and a card that isn't in the saved list (a new one) goes after the card it follows in the fixed layout.
 * Before anyone customizes, the old single card order (migration 0007) still seeds the order of both layouts.
 */

import { dashboardLayout, type DashboardWidget, type DashboardWidgetId, type TileId } from "./dashboard.ts";

// ---------------------------------------------------------------------------------------------------------------
// The cards

/** Which of the two layouts: a wide screen (from 56rem) or a phone. */
export type DashboardMode = "wide" | "phone";
export const DASHBOARD_MODES: readonly DashboardMode[] = ["wide", "phone"];

/** How many of the grid's three columns a card takes. */
export type WidgetSpan = 1 | 2 | 3;
export const GRID_COLUMNS = 3;

/** The chart's choices: how many days it covers. */
export const CHART_DAYS = [30, 60, 90] as const;
export type ChartDays = (typeof CHART_DAYS)[number];

/** The four tiles of "At a glance", in their order, with the name each goes by in the settings. */
export const TILE_CHOICES = [
	{ id: "checking", label: "Checking today" },
	{ id: "scariest", label: "Scariest day" },
	{ id: "next-payday", label: "Next payday" },
	{ id: "mortgage", label: "Mortgage" },
] as const satisfies readonly { readonly id: TileId; readonly label: string }[];

/** What a card shows, once settled: the tiles drawn and the days the chart covers. Only some cards use each. */
export interface WidgetShow {
	readonly tiles: readonly TileId[];
	readonly chartDays: ChartDays;
}

/** What a card shows when nobody changed it. */
export const USUAL_SHOW: WidgetShow = { tiles: TILE_CHOICES.map((t) => t.id), chartDays: 90 };

/**
 * The cards a person can move, in the fixed layout's order for a phone, with the name each is called, the narrowest it
 * may be (the chart needs room for its lines), its width on a wide screen and whether it starts hidden on a phone.
 */
export const MOVABLE_WIDGETS = [
	{ id: "verdict", title: "Verdict", minSpan: 1, wideSpan: 3, phoneHidden: false },
	{ id: "job-health", title: "Bank status", minSpan: 1, wideSpan: 3, phoneHidden: false },
	{ id: "tiles", title: "At a glance", minSpan: 1, wideSpan: 3, phoneHidden: false },
	{ id: "savings", title: "Savings", minSpan: 1, wideSpan: 1, phoneHidden: false },
	{ id: "owed-to-family", title: "Owed to family", minSpan: 1, wideSpan: 1, phoneHidden: true },
	{ id: "chart", title: "Balance chart", minSpan: 2, wideSpan: 3, phoneHidden: false },
	{ id: "envelopes", title: "Envelopes this week", minSpan: 1, wideSpan: 3, phoneHidden: false },
	{ id: "add-charge", title: "Add a charge", minSpan: 1, wideSpan: 1, phoneHidden: false },
] as const satisfies readonly {
	readonly id: DashboardWidgetId;
	readonly title: string;
	readonly minSpan: WidgetSpan;
	readonly wideSpan: WidgetSpan;
	readonly phoneHidden: boolean;
}[];

export type MovableWidgetId = (typeof MOVABLE_WIDGETS)[number]["id"];

const MOVABLE_IDS: readonly string[] = MOVABLE_WIDGETS.map((w) => w.id);

/** Whether an id is a card that can be moved. */
export const isMovableWidget = (id: string): id is MovableWidgetId => MOVABLE_IDS.includes(id);

/** The name a card goes by when it is edited ("Savings"); the id itself for one that doesn't move. */
export const widgetTitle = (id: DashboardWidgetId): string =>
	MOVABLE_WIDGETS.find((w) => w.id === id)?.title ?? id;

/** What a card's settings may change: At a glance its tiles, the chart its days; every other card has none. */
export const settingsKindOf = (id: MovableWidgetId): "tiles" | "chart" | undefined =>
	id === "tiles" ? "tiles" : id === "chart" ? "chart" : undefined;

const spec = (id: MovableWidgetId) => MOVABLE_WIDGETS.find((w) => w.id === id) ?? MOVABLE_WIDGETS[0];

/** The narrowest a card may be on a wide screen: 1 for most, 2 for the chart. */
export const minSpanOf = (id: MovableWidgetId): WidgetSpan => spec(id).minSpan;

/** The widths a card may take on a wide screen, narrowest first. */
export const spansOf = (id: MovableWidgetId): readonly WidgetSpan[] =>
	([1, 2, 3] as const).filter((s) => s >= minSpanOf(id));

/** A card's width on a wide screen when nobody changed it; a phone is always one column. */
export const usualSpan = (id: MovableWidgetId, mode: DashboardMode): WidgetSpan =>
	mode === "wide" ? spec(id).wideSpan : 1;

/** Whether a card starts hidden in a layout (Owed to family on a phone). */
export const startsHidden = (id: MovableWidgetId, mode: DashboardMode): boolean =>
	mode === "phone" && spec(id).phoneHidden;

// ---------------------------------------------------------------------------------------------------------------
// What is stored

/**
 * One card of a saved layout. Only what differs from the usual is kept: a width other than the usual, `hidden`, the tiles
 * when not all four, the days when not 90. The list is the movable cards in the order they sit.
 */
export interface StoredEntry {
	readonly id: MovableWidgetId;
	readonly span?: WidgetSpan;
	readonly hidden?: true;
	readonly tiles?: readonly TileId[];
	readonly chartDays?: ChartDays;
}

/** A person's saved layouts: each mode is there only when they customized it. */
export interface StoredLayout {
	readonly wide?: readonly StoredEntry[];
	readonly phone?: readonly StoredEntry[];
}

const isSpan = (n: unknown): n is WidgetSpan => n === 1 || n === 2 || n === 3;
const isChartDays = (n: unknown): n is ChartDays => CHART_DAYS.some((d) => d === n);
const isRecord = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null && !Array.isArray(v);

/** One stored entry, whatever was stored: a bad width, tile list or day count is left out (the usual one stands). */
function cleanEntry(raw: unknown): StoredEntry | undefined {
	if (!isRecord(raw)) return undefined;
	const { id, span, hidden, tiles, chartDays } = raw;
	if (typeof id !== "string" || !isMovableWidget(id)) return undefined;
	const tileList: readonly unknown[] = Array.isArray(tiles) ? tiles : [];
	const goodTiles = TILE_CHOICES.map((t) => t.id).filter((t) => tileList.includes(t));
	return {
		id,
		...(isSpan(span) && span >= minSpanOf(id) ? { span } : {}),
		...(hidden === true ? { hidden: true as const } : {}),
		...(goodTiles.length > 0 && goodTiles.length < TILE_CHOICES.length ? { tiles: goodTiles } : {}),
		...(isChartDays(chartDays) && chartDays !== 90 ? { chartDays } : {}),
	};
}

/** One mode's list: known cards, each once, in the order stored; none when nothing usable is there. */
function cleanEntries(stored: unknown): readonly StoredEntry[] | undefined {
	if (!Array.isArray(stored)) return undefined;
	const seen = new Set<string>();
	const out: StoredEntry[] = [];
	const list: readonly unknown[] = stored;
	for (const raw of list) {
		const entry = cleanEntry(raw);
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
	const wide = cleanEntries(stored["wide"]);
	const phone = cleanEntries(stored["phone"]);
	return { ...(wide === undefined ? {} : { wide }), ...(phone === undefined ? {} : { phone }) };
}

/** A person's saved layouts with one screen's list replaced (null: back to the app's own for that screen). Cleaned the way a read is. */
export function withStoredMode(
	saved: StoredLayout,
	mode: DashboardMode,
	entries: readonly StoredEntry[] | null,
): StoredLayout {
	const mine = entries === null ? undefined : cleanEntries(entries);
	const wide = mode === "wide" ? mine : saved.wide;
	const phone = mode === "phone" ? mine : saved.phone;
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

/** A card with a stored entry's width, hidden flag and settings laid over its usual ones. */
function withEntry(w: DashboardWidget, entry: StoredEntry, mode: DashboardMode): DashboardWidget {
	if (!isMovableWidget(w.id)) return w;
	return {
		...w,
		span: mode === "wide" ? (entry.span ?? w.span) : 1,
		hidden: entry.hidden === true,
		show: {
			tiles: entry.tiles ?? w.show.tiles,
			chartDays: entry.chartDays ?? w.show.chartDays,
		},
	};
}

/**
 * The layout a person sees in one mode: the app's own layout with their saved one laid over it. With none saved for
 * this mode, the old single order (if they had one) seeds the order.
 */
export function dashboardLayoutFor(
	role: "admin" | "member",
	mode: DashboardMode,
	saved: unknown,
	legacyOrder?: unknown,
): readonly DashboardWidget[] {
	const base = dashboardLayout(role, mode);
	// Whatever was stored is read the same way: a bad width, tile list or id never gets here.
	const cleaned = cleanDashboardLayout(saved);
	const entries = mode === "wide" ? cleaned.wide : cleaned.phone;
	const baseIds = movableOrder(base);
	if (entries === undefined) {
		return withOrder(base, arrangedIds(baseIds, cleanDashboardOrder(legacyOrder)));
	}
	const order = arrangedIds(
		baseIds,
		entries.map((e) => e.id),
	);
	const placed = withOrder(base, order);
	return placed.map((w) => {
		const entry = entries.find((e) => e.id === w.id);
		return entry === undefined ? w : withEntry(w, entry, mode);
	});
}

/**
 * The stored form of a layout: the movable cards in order, each with only what differs from the usual width and settings.
 * `hidden` is spelled out positively and absent means shown, so a card the app starts hidden (Owed to family on a phone)
 * that the person shows is stored as shown.
 */
function storable(layout: readonly DashboardWidget[], mode: DashboardMode): StoredEntry[] {
	return layout.flatMap((w): StoredEntry[] => {
		if (!isMovableWidget(w.id)) return [];
		const id = w.id;
		return [
			{
				id,
				...(mode === "wide" && w.span !== usualSpan(id, mode) ? { span: w.span } : {}),
				...(w.hidden ? { hidden: true as const } : {}),
				...(w.show.tiles.length === TILE_CHOICES.length ? {} : { tiles: w.show.tiles }),
				...(w.show.chartDays === 90 ? {} : { chartDays: w.show.chartDays }),
			},
		];
	});
}

/** Whether a layout is the app's own for this mode (so "Back to the usual layout" has nothing to do). */
export function isUsualLayout(
	role: "admin" | "member",
	mode: DashboardMode,
	layout: readonly DashboardWidget[],
): boolean {
	return (
		JSON.stringify(storable(layout, mode)) === JSON.stringify(storable(dashboardLayout(role, mode), mode))
	);
}

/** Whether two orders are the same. */
export const sameOrder = (a: readonly string[], b: readonly string[]): boolean =>
	a.length === b.length && a.every((id, i) => id === b.at(i));

/** A card that is drawn: not a reserved spot and not hidden by the person. */
const isSeen = (w: DashboardWidget): boolean => w.shown && !w.hidden && isMovableWidget(w.id);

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
): { readonly ok: true; readonly entries: StoredEntry[]; readonly words: string } => ({
	ok: true,
	entries: storable(layout, mode),
	words,
});

/** What a move says once done: "Moved Savings up. It is now 3 of 7." */
const movedWords = (layout: readonly DashboardWidget[], id: MovableWidgetId, how: string): string => {
	const place = widgetPlace(layout, id);
	return `Moved ${widgetTitle(id)} ${how}.${place === undefined ? "" : ` It is now ${place.words}.`}`;
};

/** Moves a card one place up (-1) or down (1) among the cards drawn. At either end it says so instead. */
export function moveWidgetStep(
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	id: MovableWidgetId,
	step: -1 | 1,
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
	const next = withOrder(layout, reorder(movableOrder(layout), id, neighbour));
	return done(next, mode, movedWords(next, id, step < 0 ? "up" : "down"));
}

/** Moves a card onto another card's place (a drop): it takes that place and the cards between shift along. */
export function moveWidgetOnto(
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	id: MovableWidgetId,
	onto: MovableWidgetId,
): LayoutEdit {
	const seen = seenCards(layout);
	if (id === onto || !seen.includes(id) || !seen.includes(onto)) return { ok: false, kind: "same" };
	const next = withOrder(layout, reorder(movableOrder(layout), id, onto));
	return done(next, mode, movedWords(next, id, seen.indexOf(id) > seen.indexOf(onto) ? "up" : "down"));
}

/** Gives a card a width (a wide screen only). A width it can't take, or the one it has, changes nothing. */
export function setWidgetSpan(
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	id: MovableWidgetId,
	span: WidgetSpan,
): LayoutEdit {
	const current = layout.find((w) => w.id === id);
	if (mode !== "wide" || current === undefined || current.span === span) return { ok: false, kind: "same" };
	if (span < minSpanOf(id)) {
		return {
			ok: false,
			kind: "refused",
			words: `${widgetTitle(id)} needs at least ${spanWords(minSpanOf(id))}.`,
		};
	}
	const next = layout.map((w) => (w.id === id ? { ...w, span } : w));
	return done(next, mode, `${widgetTitle(id)} is now ${spanWords(span)} wide.`);
}

/** Takes a card off the dashboard (it stays in the list of hidden cards, with what it showed). */
export function hideWidget(
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	id: MovableWidgetId,
): LayoutEdit {
	const current = layout.find((w) => w.id === id);
	if (current === undefined || !isSeen(current)) return { ok: false, kind: "same" };
	// The last card drawn stays: a dashboard with nothing on it would leave no way to see the page's own controls.
	if (seenCards(layout).length === 1) {
		return { ok: false, kind: "refused", words: `${widgetTitle(id)} is the last card, so it stays.` };
	}
	const next = layout.map((w) => (w.id === id ? { ...w, hidden: true } : w));
	return done(next, mode, `Hid ${widgetTitle(id)}. Add puts it back, under Hidden cards.`);
}

/** Puts a hidden card back, at the end. */
export function addWidget(
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	id: MovableWidgetId,
): LayoutEdit {
	const current = layout.find((w) => w.id === id);
	if (current === undefined || !current.shown || !current.hidden) return { ok: false, kind: "same" };
	const order = movableOrder(layout);
	const lastSeen = seenCards(layout).at(-1);
	const shown = layout.map((w) => (w.id === id ? { ...w, hidden: false } : w));
	// After the last card drawn; with none drawn, where it already is.
	const next = lastSeen === undefined ? shown : withOrder(shown, reorderAfter(order, id, lastSeen));
	const place = widgetPlace(next, id);
	return done(
		next,
		mode,
		`Added ${widgetTitle(id)}.${place === undefined ? "" : ` It is now ${place.words}.`}`,
	);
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
export type ShowChange = { readonly tiles: readonly TileId[] } | { readonly chartDays: ChartDays };

/**
 * Changes what a card shows. At a glance keeps at least one tile (a card with nothing in it would only confuse); the tile
 * list is put in the tiles' own order, whatever order it came in.
 */
export function setWidgetShow(
	layout: readonly DashboardWidget[],
	mode: DashboardMode,
	id: MovableWidgetId,
	change: ShowChange,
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
		);
	}
	if (settingsKindOf(id) !== "chart" || current.show.chartDays === change.chartDays) {
		return { ok: false, kind: "same" };
	}
	const next = layout.map((w) =>
		w.id === id ? { ...w, show: { ...w.show, chartDays: change.chartDays } } : w,
	);
	return done(next, mode, `The balance chart now covers the next ${String(change.chartDays)} days.`);
}

/** The tiles a card draws, in the tiles' own order. */
export const tilesShown = <T extends { readonly id: TileId }>(
	tiles: readonly T[],
	show: WidgetShow,
): readonly T[] => tiles.filter((t) => show.tiles.includes(t.id));

/** What the customize controls say, in the words the page uses. */
export const ARRANGE_WORDS = {
	open: "Customize the dashboard",
	on: "Customizing. Each card now has a bar with Move up, Move down, Width, Hide and, for some cards, Settings.",
	done: "Done customizing",
	reset: "Back to the usual layout",
	resetDone: "Back in the usual layout.",
	hint: "Drag a card by its bar to another place, or use its Move up and Move down buttons (Shift with the up or down arrow on a button does the same). Hide takes a card off; Add under Hidden cards puts it back. Changes are saved for you only.",
	saveFailed: "Couldn't reach the server, so that wasn't saved. Try again.",
	editing: {
		wide: "You are editing the desktop layout, three columns wide. Your phone has its own layout: open this page on your phone to change it.",
		phone:
			"You are editing the phone layout, one column. Your desktop has its own layout: open this page on a wide screen to change it.",
	},
} as const;
