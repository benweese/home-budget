/**
 * The dashboard's widget table (MR-120): the one list of the cards a person can move, with the name each goes by, who
 * may have it, how many columns and rows it may take and what it starts as. Pure data: the Worker validates a saved layout
 * against it, the layout functions clamp to it, and the web app draws each card from it (its own registry maps an id here
 * to a render function, and a type check fails until every id in this table has one). A new widget is one entry here
 * (and its id in `DashboardWidgetId`), one render entry in `apps/web/src/pages/dashboard/widgets.tsx`.
 */

import type { DashboardWidgetId, TileId } from "./dashboard.ts";

/** How many of the grid's columns a card takes (a wide screen is three or five; a phone is one). */
export type WidgetSpan = 1 | 2 | 3 | 4 | 5;

/**
 * The column counts a wide layout is drawn at: five from 90rem of page, three below that (and from 56rem); a phone is one
 * column and has its own layout. A saved layout says how many columns it was made at (`cols` on its entries; none means three,
 * which is how every layout saved before the five-column grid was made), so none of them changes meaning.
 */
export const GRID_COLUMN_CHOICES = [3, 5] as const;
/** How many columns a wide layout has. */
export type GridColumns = (typeof GRID_COLUMN_CHOICES)[number];
/** The columns of a layout saved without saying (before the five-column grid), and what the pure functions assume when not told. */
export const LEGACY_COLUMNS: GridColumns = 3;
/** The widest the grid goes. */
export const GRID_COLUMNS: GridColumns = 5;

/** Whether a number is a column count the grid is drawn at. */
export const isGridColumns = (n: unknown): n is GridColumns => GRID_COLUMN_CHOICES.some((c) => c === n);

/** One kind of size: the least, the usual and the most. Whole numbers. */
export interface SizeRange {
	readonly min: number;
	readonly def: number;
	readonly max: number;
}

/** A card's settings, which `WidgetShow` holds: the tiles At a glance draws, the days the chart covers, the months Last few months covers. */
export type WidgetSettingsKind = "tiles" | "chart" | "months";

/** One row of the table. */
export interface WidgetSpec {
	readonly id: DashboardWidgetId;
	/** The name the card goes by in the edit controls and the live messages ("Savings"). */
	readonly title: string;
	/** `both`: the admin and the member may have it; `admin`: only the admin (a member's layout never holds it). */
	readonly audience: "admin" | "both";
	/** Columns on a wide screen drawn three across. A phone is always one. */
	readonly cols: SizeRange;
	/** Columns on a wide screen drawn five across (from 90rem of page). */
	readonly cols5: SizeRange;
	/** Rows on a wide screen (a row is 2rem tall). A phone's card is as tall as what is in it. */
	readonly rows: SizeRange;
	/** Starts hidden on a phone (it needs a wider screen; Add brings it). */
	readonly phoneHidden: boolean;
	/**
	 * Who has it on from the start. Left out: everyone who may have it. `nobody`: nobody; it waits under "Hidden cards" for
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
		cols5: { min: 1, def: 5, max: 5 },
		rows: { min: 3, def: 5, max: 12 },
		phoneHidden: false,
	},
	{
		id: "job-health",
		title: "Bank status",
		audience: "both",
		cols: { min: 1, def: 3, max: 3 },
		cols5: { min: 1, def: 5, max: 5 },
		rows: { min: 2, def: 4, max: 12 },
		phoneHidden: false,
	},
	{
		id: "flags",
		title: "To do",
		audience: "both",
		cols: { min: 1, def: 3, max: 3 },
		cols5: { min: 1, def: 5, max: 5 },
		rows: { min: 4, def: 9, max: 40 },
		phoneHidden: false,
	},
	{
		id: "tiles",
		title: "At a glance",
		audience: "both",
		cols: { min: 1, def: 3, max: 3 },
		cols5: { min: 1, def: 5, max: 5 },
		rows: { min: 4, def: 6, max: 20 },
		phoneHidden: false,
		settings: "tiles",
	},
	{
		id: "savings",
		title: "Savings",
		audience: "both",
		cols: { min: 1, def: 1, max: 3 },
		cols5: { min: 1, def: 2, max: 5 },
		rows: { min: 3, def: 5, max: 12 },
		phoneHidden: false,
	},
	{
		id: "owed-to-family",
		title: "Owed to family",
		audience: "both",
		cols: { min: 1, def: 1, max: 3 },
		cols5: { min: 1, def: 1, max: 5 },
		rows: { min: 3, def: 5, max: 12 },
		phoneHidden: true,
	},
	{
		id: "chart",
		title: "Balance chart",
		audience: "both",
		cols: { min: 2, def: 3, max: 3 },
		cols5: { min: 3, def: 5, max: 5 },
		rows: { min: 10, def: 24, max: 40 },
		phoneHidden: false,
		settings: "chart",
	},
	{
		id: "envelopes",
		title: "Envelopes this week",
		audience: "both",
		cols: { min: 1, def: 3, max: 3 },
		cols5: { min: 1, def: 5, max: 5 },
		rows: { min: 4, def: 10, max: 40 },
		phoneHidden: false,
	},
	{
		id: "add-charge",
		title: "Add a charge",
		audience: "both",
		cols: { min: 1, def: 1, max: 3 },
		cols5: { min: 1, def: 2, max: 5 },
		rows: { min: 8, def: 18, max: 30 },
		phoneHidden: false,
	},
	{
		id: "net-worth",
		title: "Net worth",
		audience: "both",
		cols: { min: 1, def: 3, max: 3 },
		cols5: { min: 1, def: 5, max: 5 },
		rows: { min: 8, def: 18, max: 40 },
		phoneHidden: false,
	},
	{
		id: "insights-highlights",
		title: "Highlights",
		audience: "both",
		cols: { min: 1, def: 3, max: 3 },
		cols5: { min: 1, def: 5, max: 5 },
		rows: { min: 4, def: 9, max: 24 },
		phoneHidden: false,
	},
	{
		id: "insights-month",
		title: "This month vs last month",
		audience: "both",
		cols: { min: 1, def: 1, max: 3 },
		cols5: { min: 1, def: 2, max: 5 },
		rows: { min: 6, def: 12, max: 30 },
		phoneHidden: false,
		startsFor: "nobody",
	},
	{
		id: "insights-envelopes",
		title: "Spend by envelope",
		audience: "both",
		cols: { min: 1, def: 2, max: 3 },
		cols5: { min: 1, def: 3, max: 5 },
		rows: { min: 6, def: 16, max: 40 },
		phoneHidden: false,
		startsFor: "nobody",
	},
	{
		id: "insights-stores",
		title: "Top stores",
		audience: "both",
		cols: { min: 1, def: 2, max: 3 },
		cols5: { min: 1, def: 3, max: 5 },
		rows: { min: 6, def: 18, max: 40 },
		phoneHidden: false,
		startsFor: "nobody",
	},
	{
		id: "insights-trend",
		title: "Last few months",
		audience: "both",
		cols: { min: 1, def: 3, max: 3 },
		cols5: { min: 1, def: 5, max: 5 },
		rows: { min: 6, def: 16, max: 40 },
		phoneHidden: false,
		startsFor: "nobody",
		settings: "months",
	},
	{
		id: "insights-tags",
		title: "Tag totals",
		audience: "both",
		cols: { min: 1, def: 1, max: 3 },
		cols5: { min: 1, def: 2, max: 5 },
		rows: { min: 6, def: 14, max: 40 },
		phoneHidden: false,
		startsFor: "nobody",
	},
	{
		id: "year-review",
		title: "Year in review",
		audience: "both",
		cols: { min: 1, def: 2, max: 3 },
		cols5: { min: 1, def: 3, max: 5 },
		rows: { min: 6, def: 14, max: 30 },
		phoneHidden: false,
		startsFor: "nobody",
	},
	{
		id: "week-ahead",
		title: "This week",
		audience: "both",
		cols: { min: 1, def: 3, max: 3 },
		cols5: { min: 1, def: 5, max: 5 },
		rows: { min: 4, def: 9, max: 30 },
		phoneHidden: false,
		startsFor: "nobody",
	},
] as const satisfies readonly WidgetSpec[];

/** A card a person can move, resize or hide. */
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
/** One of the balance chart's day ranges. */
export type ChartDays = (typeof CHART_DAYS)[number];

/**
 * "Last few months": how many months it shows. Saved per person and per screen like the chart's days. The usual is short on a
 * phone (three) and longer on a wide screen (six), because the card is one bar per month and, under By envelope, one per month for
 * every envelope: six months of that is a long scroll on a phone.
 */
export const TREND_MONTHS = [3, 6, 12] as const;
/** One of the month counts the "Last few months" card offers. */
export type TrendMonths = (typeof TREND_MONTHS)[number];

/** The months the card shows when nobody changed it: three on a phone, six on a wide screen. */
export const usualMonths = (mode: "wide" | "phone"): TrendMonths => (mode === "phone" ? 3 : 6);

/** What a card shows, once settled: the tiles drawn, the days the chart covers, the months the trend covers. Only some cards use each. */
export interface WidgetShow {
	readonly tiles: readonly TileId[];
	readonly chartDays: ChartDays;
	readonly months: TrendMonths;
}

/** What a card shows when nobody changed it on a wide screen (`usualShow` says it for either screen). */
export const USUAL_SHOW: WidgetShow = { tiles: TILE_CHOICES.map((t) => t.id), chartDays: 90, months: 6 };

/** What a card shows when nobody changed it, on this screen. */
export const usualShow = (mode: "wide" | "phone"): WidgetShow => ({
	...USUAL_SHOW,
	months: usualMonths(mode),
});

const specOf = (id: MovableWidgetId, specs: readonly WidgetSpec[] = MOVABLE_WIDGETS): WidgetSpec =>
	specs.find((w) => w.id === id) ?? MOVABLE_WIDGETS[0];

/** The name a card goes by when it is edited ("Savings"); the id itself for one that doesn't move. */
export const widgetTitle = (id: DashboardWidgetId): string =>
	MOVABLE_WIDGETS.find((w) => w.id === id)?.title ?? id;

/** What a card's settings may change: At a glance its tiles, the chart its days, Last few months its months; every other card has none. */
export const settingsKindOf = (id: MovableWidgetId): WidgetSettingsKind | undefined => specOf(id).settings;

/** The least, usual and most columns a card may take, in a grid of this many columns. */
const colsOf = (id: MovableWidgetId, columns: GridColumns): SizeRange =>
	columns === 5 ? specOf(id).cols5 : specOf(id).cols;

const spanOf = (n: number): WidgetSpan => (n <= 1 ? 1 : n >= 5 ? 5 : n === 2 ? 2 : n === 3 ? 3 : 4);

/** The narrowest a card may be on a wide screen of this many columns: 1 for most, two thirds (or three fifths) for the chart. */
export const minSpanOf = (id: MovableWidgetId, columns: GridColumns = LEGACY_COLUMNS): WidgetSpan =>
	spanOf(colsOf(id, columns).min);

/** The widest a card may be. */
export const maxSpanOf = (id: MovableWidgetId, columns: GridColumns = LEGACY_COLUMNS): WidgetSpan =>
	spanOf(colsOf(id, columns).max);

/** The widths a card may take on a wide screen, narrowest first. */
export const spansOf = (id: MovableWidgetId, columns: GridColumns = LEGACY_COLUMNS): readonly WidgetSpan[] =>
	([1, 2, 3, 4, 5] as const).filter(
		(s) => s >= minSpanOf(id, columns) && s <= maxSpanOf(id, columns) && s <= columns,
	);

/** The fewest, usual and most rows a card may take on a wide screen. */
export const rowsOf = (id: MovableWidgetId): SizeRange => specOf(id).rows;

/** A card's width on a wide screen when nobody changed it; a phone is always one column. */
export const usualSpan = (
	id: MovableWidgetId,
	mode: "wide" | "phone",
	columns: GridColumns = LEGACY_COLUMNS,
): WidgetSpan => (mode === "wide" ? spanOf(colsOf(id, columns).def) : 1);

/** A card's height in rows when nobody changed it. */
export const usualRows = (id: MovableWidgetId): number => specOf(id).rows.def;

/** Whether a card starts hidden in a layout (Owed to family on a phone). */
export const startsHidden = (id: MovableWidgetId, mode: "wide" | "phone"): boolean =>
	mode === "phone" && specOf(id).phoneHidden;

/**
 * Whether a card starts hidden on a screen: for a phone (`startsHidden`), or because the table says it starts for nobody (the
 * Insights widgets: Highlights is on for everyone, the rest wait under "Hidden cards"). It is the same for both roles.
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
