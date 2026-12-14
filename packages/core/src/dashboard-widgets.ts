/**
 * The dashboard's widget table (MR-120): the one list of the cards a person can move, with the name each goes by, who
 * may have it, how many columns and rows it may take and what it starts as. Pure data: the Worker validates a saved layout
 * against it, the layout functions clamp to it, and the web app draws each card from it (its own registry maps an id here
 * to a render function, and a type check fails until every id in this table has one). A new widget is one entry here
 * (and its id in `DashboardWidgetId`), one render entry in `apps/web/src/pages/dashboard/widgets.tsx`.
 */

import type { DashboardWidgetId, TileId } from "./dashboard.ts";

/** How many of the grid's columns a card takes (a wide screen is three; a phone is one). */
export type WidgetSpan = 1 | 2 | 3;
export const GRID_COLUMNS = 3;

/** One kind of size: the least, the usual and the most. Whole numbers. */
export interface SizeRange {
	readonly min: number;
	readonly def: number;
	readonly max: number;
}

/** A card's settings, which `WidgetShow` holds: the tiles At a glance draws, the days the chart covers. */
export type WidgetSettingsKind = "tiles" | "chart";

/** One row of the table. */
export interface WidgetSpec {
	readonly id: DashboardWidgetId;
	/** The name the card goes by in the edit controls and the live messages ("Savings"). */
	readonly title: string;
	/** `both`: the admin and the member may have it; `admin`: only the admin (a member's layout never holds it). */
	readonly audience: "admin" | "both";
	/** Columns on a wide screen. A phone is always one. */
	readonly cols: SizeRange;
	/** Rows on a wide screen (a row is 2rem tall). A phone's card is as tall as what is in it. */
	readonly rows: SizeRange;
	/** Starts hidden on a phone (it needs a wider screen; Add brings it). */
	readonly phoneHidden: boolean;
	/**
	 * Who has it on from the start. Left out: everyone who may have it. `nobody`: nobody; it waits under "Add a widget" for
	 * whoever wants it.
	 */
	readonly startsFor?: "nobody";
	/** What the card lets a person change about what it shows, if anything. */
	readonly settings?: WidgetSettingsKind;
}

/**
 * The cards a person can move, in the fixed layout's order for a phone. The chart needs two columns for its lines. Rows
 * are sized so the usual card fits its words at the default text size with a little to spare (a card whose words need
 * more, at a larger text size, grows to fit and says nothing: it never clips).
 */
export const MOVABLE_WIDGETS = [
	{
		id: "verdict",
		title: "Verdict",
		audience: "both",
		cols: { min: 1, def: 3, max: 3 },
		rows: { min: 3, def: 5, max: 12 },
		phoneHidden: false,
	},
	{
		id: "job-health",
		title: "Bank status",
		audience: "both",
		cols: { min: 1, def: 3, max: 3 },
		rows: { min: 2, def: 4, max: 12 },
		phoneHidden: false,
	},
	{
		id: "flags",
		title: "Flags",
		audience: "both",
		cols: { min: 1, def: 3, max: 3 },
		rows: { min: 4, def: 9, max: 40 },
		phoneHidden: false,
	},
	{
		id: "tiles",
		title: "At a glance",
		audience: "both",
		cols: { min: 1, def: 3, max: 3 },
		rows: { min: 4, def: 6, max: 20 },
		phoneHidden: false,
		settings: "tiles",
	},
	{
		id: "savings",
		title: "Savings",
		audience: "both",
		cols: { min: 1, def: 1, max: 3 },
		rows: { min: 3, def: 5, max: 12 },
		phoneHidden: false,
	},
	{
		id: "owed-to-family",
		title: "Owed to family",
		audience: "both",
		cols: { min: 1, def: 1, max: 3 },
		rows: { min: 3, def: 5, max: 12 },
		phoneHidden: true,
	},
	{
		id: "chart",
		title: "Balance chart",
		audience: "both",
		cols: { min: 2, def: 3, max: 3 },
		rows: { min: 10, def: 24, max: 40 },
		phoneHidden: false,
		settings: "chart",
	},
	{
		id: "envelopes",
		title: "Envelopes this week",
		audience: "both",
		cols: { min: 1, def: 3, max: 3 },
		rows: { min: 4, def: 10, max: 40 },
		phoneHidden: false,
	},
	{
		id: "add-charge",
		title: "Add a charge",
		audience: "both",
		cols: { min: 1, def: 1, max: 3 },
		rows: { min: 8, def: 18, max: 30 },
		phoneHidden: false,
	},
	{
		id: "insights-highlights",
		title: "Highlights",
		audience: "both",
		cols: { min: 1, def: 3, max: 3 },
		rows: { min: 4, def: 9, max: 24 },
		phoneHidden: false,
	},
	{
		id: "insights-month",
		title: "This month vs last month",
		audience: "both",
		cols: { min: 1, def: 1, max: 3 },
		rows: { min: 6, def: 12, max: 30 },
		phoneHidden: false,
		startsFor: "nobody",
	},
	{
		id: "insights-envelopes",
		title: "Spend by envelope",
		audience: "both",
		cols: { min: 1, def: 2, max: 3 },
		rows: { min: 6, def: 16, max: 40 },
		phoneHidden: false,
		startsFor: "nobody",
	},
	{
		id: "insights-stores",
		title: "Top stores",
		audience: "both",
		cols: { min: 1, def: 2, max: 3 },
		rows: { min: 6, def: 18, max: 40 },
		phoneHidden: false,
		startsFor: "nobody",
	},
	{
		id: "insights-trend",
		title: "Last few months",
		audience: "both",
		cols: { min: 1, def: 3, max: 3 },
		rows: { min: 6, def: 16, max: 40 },
		phoneHidden: false,
		startsFor: "nobody",
	},
	{
		id: "insights-tags",
		title: "Tag totals",
		audience: "both",
		cols: { min: 1, def: 1, max: 3 },
		rows: { min: 6, def: 14, max: 40 },
		phoneHidden: false,
		startsFor: "nobody",
	},
	{
		id: "year-review",
		title: "Year in review",
		audience: "both",
		cols: { min: 1, def: 2, max: 3 },
		rows: { min: 6, def: 14, max: 30 },
		phoneHidden: false,
		startsFor: "nobody",
	},
] as const satisfies readonly WidgetSpec[];

export type MovableWidgetId = (typeof MOVABLE_WIDGETS)[number]["id"];

const MOVABLE_IDS: readonly string[] = MOVABLE_WIDGETS.map((w) => w.id);

/** Whether an id is a card that can be moved. */
export const isMovableWidget = (id: string): id is MovableWidgetId => MOVABLE_IDS.includes(id);

/** The four tiles of "At a glance", in their order, with the name each goes by in the settings. */
export const TILE_CHOICES = [
	{ id: "checking", label: "Checking today" },
	{ id: "scariest", label: "Scariest day" },
	{ id: "next-payday", label: "Next payday" },
	{ id: "mortgage", label: "Mortgage" },
] as const satisfies readonly { readonly id: TileId; readonly label: string }[];

/** The chart's choices: how many days it covers. */
export const CHART_DAYS = [30, 60, 90] as const;
export type ChartDays = (typeof CHART_DAYS)[number];

/** What a card shows, once settled: the tiles drawn and the days the chart covers. Only some cards use each. */
export interface WidgetShow {
	readonly tiles: readonly TileId[];
	readonly chartDays: ChartDays;
}

/** What a card shows when nobody changed it. */
export const USUAL_SHOW: WidgetShow = { tiles: TILE_CHOICES.map((t) => t.id), chartDays: 90 };

const specOf = (id: MovableWidgetId, specs: readonly WidgetSpec[] = MOVABLE_WIDGETS): WidgetSpec =>
	specs.find((w) => w.id === id) ?? MOVABLE_WIDGETS[0];

/** The name a card goes by when it is edited ("Savings"); the id itself for one that doesn't move. */
export const widgetTitle = (id: DashboardWidgetId): string =>
	MOVABLE_WIDGETS.find((w) => w.id === id)?.title ?? id;

/** What a card's settings may change: At a glance its tiles, the chart its days; every other card has none. */
export const settingsKindOf = (id: MovableWidgetId): WidgetSettingsKind | undefined => specOf(id).settings;

/** The narrowest a card may be on a wide screen: 1 for most, 2 for the chart. */
export const minSpanOf = (id: MovableWidgetId): WidgetSpan => spanOf(specOf(id).cols.min);

/** The widest a card may be. */
export const maxSpanOf = (id: MovableWidgetId): WidgetSpan => spanOf(specOf(id).cols.max);

const spanOf = (n: number): WidgetSpan => (n <= 1 ? 1 : n >= 3 ? 3 : 2);

/** The widths a card may take on a wide screen, narrowest first. */
export const spansOf = (id: MovableWidgetId): readonly WidgetSpan[] =>
	([1, 2, 3] as const).filter((s) => s >= minSpanOf(id) && s <= maxSpanOf(id));

/** The fewest, usual and most rows a card may take on a wide screen. */
export const rowsOf = (id: MovableWidgetId): SizeRange => specOf(id).rows;

/** A card's width on a wide screen when nobody changed it; a phone is always one column. */
export const usualSpan = (id: MovableWidgetId, mode: "wide" | "phone"): WidgetSpan =>
	mode === "wide" ? spanOf(specOf(id).cols.def) : 1;

/** A card's height in rows when nobody changed it. */
export const usualRows = (id: MovableWidgetId): number => specOf(id).rows.def;

/** Whether a card starts hidden in a layout (Owed to family on a phone). */
export const startsHidden = (id: MovableWidgetId, mode: "wide" | "phone"): boolean =>
	mode === "phone" && specOf(id).phoneHidden;

/**
 * Whether a card starts hidden on a screen: for a phone (`startsHidden`), or because the table says it starts for nobody (the
 * Insights widgets: Highlights is on for everyone, the rest wait under "Add a widget"). It is the same for both roles.
 */
export const startsHiddenFor = (id: MovableWidgetId, mode: "wide" | "phone"): boolean =>
	startsHidden(id, mode) || specOf(id).startsFor === "nobody";

/** Whether a role may have a card at all: an admin-only widget is never in a member's layout, whatever was saved. */
export const widgetAllowed = (
	id: MovableWidgetId,
	role: "admin" | "member",
	specs: readonly WidgetSpec[] = MOVABLE_WIDGETS,
): boolean => role === "admin" || specOf(id, specs).audience === "both";

/** The ids a role may have, in the table's order. */
export const widgetsFor = (
	role: "admin" | "member",
	specs: readonly WidgetSpec[] = MOVABLE_WIDGETS,
): readonly DashboardWidgetId[] =>
	specs.filter((w) => role === "admin" || w.audience === "both").map((w) => w.id);
