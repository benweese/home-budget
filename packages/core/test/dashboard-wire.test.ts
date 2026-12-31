import { describe, expect, it } from "vitest";
import { dashboardLayoutBodySchema } from "../src/wire.ts";
import { CHART_DAYS, MAX_ROW, MOVABLE_WIDGETS, widgetAllowed, widgetsFor } from "../src/index.ts";

// What the server accepts for a saved layout (the grid's x, y and h among the old fields), and the widget table it is
// checked against: every number pinned, so a change to a card's size is a decision.

const body = (entries: unknown, mode = "wide") =>
	dashboardLayoutBodySchema.safeParse({ mode, entries }).success;

describe("saving a layout", () => {
	it("takes a card with a place, a width and a height inside what the card can be", () => {
		expect(body([{ id: "savings", x: 0, y: 0, span: 1, h: 3 }])).toBe(true);
		expect(body([{ id: "savings", x: 2, y: MAX_ROW, h: 12 }])).toBe(true);
		expect(body([{ id: "verdict", span: 3, x: 0, y: 0 }])).toBe(true);
		expect(body([{ id: "chart", span: 2, x: 1, y: 4, h: 10 }])).toBe(true);
		expect(body(null)).toBe(true);
	});

	it("refuses what is outside the grid", () => {
		expect(body([{ id: "savings", x: 3, y: 0 }])).toBe(false);
		expect(body([{ id: "savings", x: -1, y: 0 }])).toBe(false);
		expect(body([{ id: "savings", x: 0, y: -1 }])).toBe(false);
		expect(body([{ id: "savings", x: 0, y: MAX_ROW + 1 }])).toBe(false);
		expect(body([{ id: "savings", x: 0.5, y: 0 }])).toBe(false);
		// A place needs both, and the card must fit where it is put.
		expect(body([{ id: "savings", x: 1 }])).toBe(false);
		expect(body([{ id: "savings", y: 1 }])).toBe(false);
		expect(body([{ id: "savings", x: 2, y: 0, span: 2 }])).toBe(false);
		expect(body([{ id: "verdict", x: 1, y: 0 }])).toBe(false);
		expect(body([{ id: "savings", x: 2, y: 0 }])).toBe(true);
	});

	it("refuses a width or a height a card can't take", () => {
		expect(body([{ id: "chart", span: 1 }])).toBe(false);
		expect(body([{ id: "savings", span: 4 }])).toBe(false);
		expect(body([{ id: "savings", span: 0 }])).toBe(false);
		expect(body([{ id: "savings", h: 2 }])).toBe(false);
		expect(body([{ id: "savings", h: 13 }])).toBe(false);
		expect(body([{ id: "savings", h: 0 }])).toBe(false);
		expect(body([{ id: "savings", h: 3.5 }])).toBe(false);
	});

	it("refuses an empty list, a repeat, an unknown card or a stray field, and takes hidden only as true", () => {
		expect(body([])).toBe(false);
		expect(body([{ id: "savings" }, { id: "savings" }])).toBe(false);
		expect(body([{ id: "ask-bob" }])).toBe(false);
		expect(body([{ id: "flags" }])).toBe(true);
		expect(body([{ id: "savings", colour: "red" }])).toBe(false);
		expect(body([{ id: "savings", hidden: true }])).toBe(true);
		expect(body([{ id: "savings", hidden: false }])).toBe(false);
		expect(body([{ id: "savings" }], "sideways")).toBe(false);
		expect(body(MOVABLE_WIDGETS.map((w) => ({ id: w.id })))).toBe(true);
	});

	it("takes the tiles and the days a card offers, each once", () => {
		expect(body([{ id: "tiles", tiles: ["checking"] }])).toBe(true);
		expect(body([{ id: "tiles", tiles: ["checking", "scariest", "next-payday", "mortgage"] }])).toBe(true);
		expect(body([{ id: "tiles", tiles: [] }])).toBe(false);
		expect(body([{ id: "tiles", tiles: ["checking", "checking"] }])).toBe(false);
		expect(body([{ id: "tiles", tiles: ["nothing"] }])).toBe(false);
		for (const days of [30, 60, 90]) expect(body([{ id: "chart", chartDays: days }])).toBe(true);
		for (const days of [31, 61, 91, 0]) expect(body([{ id: "chart", chartDays: days }])).toBe(false);
	});
});

describe("the widget table", () => {
	it("is these widgets, in this order, with these sizes (columns and rows: least, usual, most)", () => {
		expect(
			MOVABLE_WIDGETS.map((w) => [
				w.id,
				w.title,
				w.audience,
				[w.cols.min, w.cols.def, w.cols.max],
				[w.cols5.min, w.cols5.def, w.cols5.max],
				[w.rows.min, w.rows.def, w.rows.max],
				w.phoneHidden,
				"settings" in w ? w.settings : null,
				"startsFor" in w ? w.startsFor : null,
			]),
		).toEqual([
			["verdict", "Verdict", "both", [1, 3, 3], [1, 5, 5], [3, 5, 12], false, null, null],
			["job-health", "Bank status", "both", [1, 3, 3], [1, 5, 5], [2, 4, 12], false, null, null],
			["flags", "To do", "both", [1, 3, 3], [1, 5, 5], [4, 9, 40], false, null, null],
			["tiles", "At a glance", "both", [1, 3, 3], [1, 5, 5], [4, 6, 20], false, "tiles", null],
			["savings", "Savings", "both", [1, 1, 3], [1, 2, 5], [3, 5, 12], false, null, null],
			["owed-to-family", "Owed to family", "both", [1, 1, 3], [1, 1, 5], [3, 5, 12], true, null, null],
			["chart", "Balance chart", "both", [2, 3, 3], [3, 5, 5], [10, 24, 40], false, "chart", null],
			["envelopes", "Envelopes this week", "both", [1, 3, 3], [1, 5, 5], [4, 10, 40], false, null, null],
			["add-charge", "Add a charge", "both", [1, 1, 3], [1, 2, 5], [8, 18, 30], false, null, null],
			["net-worth", "Net worth", "both", [1, 3, 3], [1, 5, 5], [8, 18, 40], false, null, null],
			["insights-highlights", "Highlights", "both", [1, 3, 3], [1, 5, 5], [4, 9, 24], false, null, null],
			[
				"insights-month",
				"This month vs last month",
				"both",
				[1, 1, 3],
				[1, 2, 5],
				[6, 12, 30],
				false,
				null,
				"nobody",
			],
			[
				"insights-envelopes",
				"Spend by envelope",
				"both",
				[1, 2, 3],
				[1, 3, 5],
				[6, 16, 40],
				false,
				null,
				"nobody",
			],
			["insights-stores", "Top stores", "both", [1, 2, 3], [1, 3, 5], [6, 18, 40], false, null, "nobody"],
			[
				"insights-trend",
				"Last few months",
				"both",
				[1, 3, 3],
				[1, 5, 5],
				[6, 16, 40],
				false,
				"months",
				"nobody",
			],
			["insights-tags", "Tag totals", "both", [1, 1, 3], [1, 2, 5], [6, 14, 40], false, null, "nobody"],
			["year-review", "Year in review", "both", [1, 2, 3], [1, 3, 5], [6, 14, 30], false, null, "nobody"],
			["week-ahead", "This week", "both", [1, 3, 3], [1, 5, 5], [4, 9, 30], false, null, "nobody"],
		]);
	});

	it("offers the chart 30, 60 and 90 days", () => {
		expect(CHART_DAYS).toEqual([30, 60, 90]);
	});

	it("gives a member only what is for both, and the admin everything", () => {
		expect(widgetsFor("admin")).toEqual(MOVABLE_WIDGETS.map((w) => w.id));
		expect(widgetsFor("member")).toEqual(MOVABLE_WIDGETS.map((w) => w.id));
		expect(widgetAllowed("savings", "member")).toBe(true);
	});
});

describe("saving a layout made on five columns", () => {
	it("takes a width up to five and a place up to column four, when the list says it counts in five", () => {
		expect(body([{ id: "verdict", span: 5, x: 0, y: 0, cols: 5 }])).toBe(true);
		expect(body([{ id: "savings", span: 2, x: 3, y: 0, cols: 5 }])).toBe(true);
		expect(body([{ id: "savings", span: 1, x: 4, y: 0, cols: 5 }])).toBe(true);
		expect(body([{ id: "chart", span: 3, x: 2, y: 4, h: 10, cols: 5 }])).toBe(true);
	});

	it("refuses what runs off five columns, a width a card can't take there, or three counted as five", () => {
		expect(body([{ id: "savings", span: 2, x: 4, y: 0, cols: 5 }])).toBe(false);
		expect(body([{ id: "chart", span: 2, x: 0, y: 0, cols: 5 }])).toBe(false);
		expect(body([{ id: "savings", span: 6, cols: 5 }])).toBe(false);
		expect(body([{ id: "savings", x: 5, y: 0, cols: 5 }])).toBe(false);
		expect(body([{ id: "savings", cols: 4 }])).toBe(false);
		expect(body([{ id: "savings", cols: 3 }])).toBe(false);
	});

	it("still refuses a width past three, and a place past column two, when no count is given", () => {
		expect(body([{ id: "savings", span: 4 }])).toBe(false);
		expect(body([{ id: "savings", x: 3, y: 0 }])).toBe(false);
	});

	it("needs every card of a list to count in the same columns", () => {
		expect(body([{ id: "savings", cols: 5 }, { id: "verdict" }])).toBe(false);
		expect(body([{ id: "savings" }, { id: "verdict", cols: 5 }])).toBe(false);
		expect(
			body([
				{ id: "savings", cols: 5 },
				{ id: "verdict", cols: 5 },
			]),
		).toBe(true);
	});
});

describe("saving how many months a card shows", () => {
	it("takes 3, 6 and 12", () => {
		for (const months of [3, 6, 12]) expect(body([{ id: "insights-trend", months }])).toBe(true);
		for (const months of [1, 2, 4, 9, 13, 0, 6.5])
			expect(body([{ id: "insights-trend", months }])).toBe(false);
	});
});
