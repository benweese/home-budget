import { describe, expect, it } from "vitest";
import {
	adoptGrid,
	cleanDashboardLayout,
	clampItem,
	dashboardLayoutFor,
	hideWidget,
	isMovableWidget,
	moveWidgetStep,
	overlaps,
	setWidgetRows,
	setWidgetSpan,
	firstFree,
	flowItems,
	MAX_ROW,
	stepItem,
	type GridItem,
	type GridLimits,
	type MovableWidgetId,
} from "../src/index.ts";

// Edges of the grid model that a sweep of the code (each comparison, sign and constant broken once) found no other test for.
// Heights here are small on purpose, so the limits are loose (the real limits are tested with the widget table).
const LOOSE = (): GridLimits => ({ minW: 1, maxW: 3, minH: 1, maxH: 500 });
const g = (id: MovableWidgetId, x: number, y: number, w: number, h: number): GridItem => ({ id, x, y, w, h });
const rects = (items: readonly GridItem[] | undefined) =>
	items === undefined ? undefined : items.map((i) => `${i.id} ${[i.x, i.y, i.w, i.h].join(",")}`).sort();
const step = (items: readonly GridItem[], id: MovableWidgetId, dir: "left" | "right" | "up" | "down") =>
	rects(stepItem(items, id, dir, 3, LOOSE));

describe("limits", () => {
	it("the farthest row is 400, and a place past it is brought back to it", () => {
		expect(MAX_ROW).toBe(400);
		expect(clampItem(g("savings", 0, 401, 1, 5)).y).toBe(400);
		expect(clampItem(g("savings", 0, 400, 1, 5)).y).toBe(400);
	});

	it("a card is never wider than the grid it is on: a phone's one column", () => {
		expect(clampItem(g("verdict", 0, 0, 3, 5), 1).w).toBe(1);
		expect(clampItem(g("verdict", 0, 0, 3, 5), 1).x).toBe(0);
	});
});

describe("flowing and finding room", () => {
	it("the first card starts at the left edge, and a row is as tall as its tallest card", () => {
		const flowed = flowItems([
			{ id: "savings", w: 1, h: 5 },
			{ id: "owed-to-family", w: 1, h: 7 },
			{ id: "add-charge", w: 1, h: 3 },
			{ id: "tiles", w: 3, h: 4 },
		]);
		expect(rects(flowed)).toEqual(
			["savings 0,0,1,5", "owed-to-family 1,0,1,7", "add-charge 2,0,1,3", "tiles 0,7,3,4"].sort(),
		);
	});

	it("a gap one row high between two cards is found", () => {
		const items = [g("verdict", 0, 0, 3, 1), g("tiles", 0, 2, 3, 1)];
		expect(firstFree(items, { w: 3, h: 1 })).toEqual({ x: 0, y: 1 });
	});

	it("with no room anywhere down to the last row it is put at the left of the last row", () => {
		expect(firstFree([g("verdict", 0, 0, 3, 401)], { w: 3, h: 1 })).toEqual({ x: 0, y: MAX_ROW });
	});
});

describe("one step by a button", () => {
	it("a card that only touches another's corner is not in its way: it shifts a column", () => {
		// B is to the right but below A, touching at a corner.
		expect(step([g("savings", 0, 0, 1, 2), g("owed-to-family", 1, 2, 1, 2)], "savings", "right")).toEqual([
			"owed-to-family 1,2,1,2",
			"savings 1,0,1,2",
		]);
		// B is to the right but above A, touching at a corner.
		expect(step([g("savings", 0, 2, 1, 2), g("owed-to-family", 1, 0, 1, 2)], "savings", "right")).toEqual([
			"owed-to-family 1,0,1,2",
			"savings 1,2,1,2",
		]);
		// B is far below: still not beside A.
		expect(step([g("savings", 0, 0, 1, 2), g("owed-to-family", 1, 5, 1, 2)], "savings", "right")).toEqual([
			"owed-to-family 1,2,1,2",
			"savings 1,0,1,2",
		]);
	});

	it("a card that only touches another's corner is not above or below it", () => {
		expect(
			step([g("savings", 0, 0, 1, 2), g("owed-to-family", 1, 2, 1, 2)], "savings", "down"),
		).toBeUndefined();
		expect(
			step([g("savings", 1, 0, 1, 2), g("owed-to-family", 0, 2, 1, 2)], "savings", "down"),
		).toBeUndefined();
		expect(
			step([g("savings", 0, 0, 1, 2), g("owed-to-family", 2, 3, 1, 2)], "savings", "down"),
		).toBeUndefined();
	});

	it("trades places with the card right above or below, however tall they are", () => {
		expect(step([g("savings", 0, 0, 1, 2), g("owed-to-family", 0, 2, 1, 2)], "savings", "down")).toEqual([
			"owed-to-family 0,0,1,2",
			"savings 0,2,1,2",
		]);
		expect(step([g("owed-to-family", 0, 0, 1, 3), g("savings", 0, 3, 1, 2)], "savings", "up")).toEqual([
			"owed-to-family 0,2,1,3",
			"savings 0,0,1,2",
		]);
		// Below the first card of a pair, the other is carried down by the height of the card that went up.
		expect(
			step(
				[g("verdict", 0, 0, 1, 2), g("owed-to-family", 0, 2, 1, 2), g("savings", 0, 4, 1, 2)],
				"savings",
				"up",
			),
		).toEqual(["owed-to-family 0,4,1,2", "savings 0,2,1,2", "verdict 0,0,1,2"]);
	});

	it("goes past the nearest card on its side by choosing the nearest, not the first", () => {
		// Left: two cards are as near as can be; the higher one is taken (the wide one is not "farther" for being wide).
		expect(
			step(
				[g("verdict", 0, 0, 2, 1), g("job-health", 1, 1, 1, 1), g("savings", 2, 0, 1, 2)],
				"savings",
				"left",
			),
		).toEqual(["job-health 1,1,1,1", "savings 0,0,1,2", "verdict 1,0,2,1"]);
		// Right: the nearer of two is taken.
		expect(
			step(
				[g("savings", 0, 0, 1, 2), g("verdict", 1, 0, 1, 1), g("job-health", 2, 1, 1, 1)],
				"savings",
				"right",
			),
		).toEqual(["job-health 2,0,1,1", "savings 1,0,1,2", "verdict 0,0,1,1"]);
		// Up: the card whose bottom is nearest is taken, tall or short.
		expect(
			step([g("verdict", 0, 0, 1, 4), g("job-health", 1, 2, 1, 1), g("tiles", 0, 4, 3, 2)], "tiles", "up"),
		).toEqual(["job-health 1,2,1,1", "tiles 0,0,3,2", "verdict 0,2,1,4"]);
		// Down: the nearer of two below is taken.
		expect(
			step([g("tiles", 0, 0, 3, 2), g("verdict", 0, 2, 1, 4), g("job-health", 1, 3, 1, 1)], "tiles", "down"),
		).toEqual(["job-health 1,0,1,1", "tiles 0,4,3,2", "verdict 0,0,1,4"]);
	});

	it("with nothing to trade with it moves one column left, and not past the edge", () => {
		expect(step([g("savings", 2, 0, 1, 2)], "savings", "left")).toEqual(["savings 1,0,1,2"]);
		expect(step([g("savings", 1, 0, 1, 2)], "savings", "left")).toEqual(["savings 0,0,1,2"]);
		expect(step([g("savings", 0, 0, 1, 2)], "savings", "left")).toBeUndefined();
	});
});

describe("what a drag brings back: which cards the person moved", () => {
	const loose = (prev: readonly GridItem[], raw: readonly unknown[]) =>
		rects(adoptGrid(prev, raw, 3, LOOSE, {}));

	it("a card moved only sideways wins the place it was dropped on", () => {
		const prev = [g("owed-to-family", 0, 0, 1, 5), g("savings", 1, 0, 1, 5)];
		const raw = [
			{ id: "owed-to-family", x: 0, y: 0, w: 1, h: 5 },
			{ id: "savings", x: 0, y: 0, w: 1, h: 5 },
		];
		expect(loose(prev, raw)).toEqual(["owed-to-family 0,5,1,5", "savings 0,0,1,5"]);
	});

	it("a card moved only up or down wins the place it was dropped on", () => {
		const prev = [g("owed-to-family", 1, 0, 1, 5), g("savings", 1, 6, 1, 5)];
		const raw = [
			{ id: "owed-to-family", x: 1, y: 0, w: 1, h: 5 },
			{ id: "savings", x: 1, y: 3, w: 1, h: 5 },
		];
		expect(loose(prev, raw)).toEqual(["owed-to-family 1,5,1,5", "savings 1,0,1,5"]);
	});

	it("a card made wider only wins the room it grew into", () => {
		const prev = [g("verdict", 0, 0, 2, 2), g("tiles", 2, 0, 1, 5), g("savings", 0, 2, 2, 5)];
		const raw = [
			{ id: "verdict", x: 0, y: 0, w: 2, h: 2 },
			{ id: "tiles", x: 2, y: 0, w: 1, h: 5 },
			{ id: "savings", x: 0, y: 2, w: 3, h: 5 },
		];
		expect(loose(prev, raw)).toEqual(["savings 0,2,3,5", "tiles 2,7,1,5", "verdict 0,0,2,2"]);
	});

	it("a number that isn't one is not a move", () => {
		const prev = [g("savings", 0, 0, 1, 5), g("tiles", 0, 5, 1, 5)];
		// Savings reports x as NaN (nothing changed); Tiles is dropped onto Savings: Tiles wins, Savings is pushed down.
		const raw = [
			{ id: "savings", x: Number.NaN, y: 0, w: 1, h: 5 },
			{ id: "tiles", x: 0, y: 0, w: 1, h: 5 },
		];
		expect(loose(prev, raw)).toEqual(["savings 0,5,1,5", "tiles 0,0,1,5"]);
	});
});

describe("reading and editing a stored layout: the edges", () => {
	const wideOf = (entries: unknown) => cleanDashboardLayout({ wide: entries }).wide;

	it("a width of one column is kept, and a height at its least or most is kept", () => {
		expect(wideOf([{ id: "verdict", span: 1 }])).toEqual([{ id: "verdict", span: 1 }]);
		// Savings: 3 to 12 rows.
		expect(wideOf([{ id: "savings", h: 3 }])).toEqual([{ id: "savings", h: 3 }]);
		expect(wideOf([{ id: "savings", h: 12 }])).toEqual([{ id: "savings", h: 12 }]);
		expect(wideOf([{ id: "savings", h: 2 }])).toEqual([{ id: "savings" }]);
		expect(wideOf([{ id: "savings", h: 13 }])).toEqual([{ id: "savings" }]);
	});

	it("a place is kept down to the last row, and is not kept for a hidden card", () => {
		expect(wideOf([{ id: "savings", x: 0, y: MAX_ROW }])).toEqual([{ id: "savings", x: 0, y: MAX_ROW }]);
		expect(wideOf([{ id: "savings", x: 0, y: MAX_ROW + 1 }])).toEqual([{ id: "savings" }]);
		expect(wideOf([{ id: "savings", x: 1, y: 2, hidden: true }])).toEqual([{ id: "savings", hidden: true }]);
	});

	it("a list with a place for the one card it knows is laid out as saved, and a phone's list is always one column", () => {
		const one = dashboardLayoutFor("admin", "wide", { wide: [{ id: "savings", x: 2, y: 0 }] });
		expect(one.find((w) => w.id === "savings")).toMatchObject({ x: 2, y: 0 });
		const phone = dashboardLayoutFor("admin", "phone", {
			phone: [
				{ id: "savings", x: 2, y: 0 },
				{ id: "tiles", x: 0, y: 5 },
			],
		});
		expect(phone.filter((w) => w.shown).map((w) => w.x)).toEqual(phone.filter((w) => w.shown).map(() => 0));
	});

	it("a card the list doesn't know is put in the first free place, overlapping nothing", () => {
		const layout = dashboardLayoutFor("admin", "wide", { wide: [{ id: "savings", x: 0, y: 0 }] });
		const drawn = layout.filter((w) => w.shown && !w.hidden && w.id !== "needs-note");
		expect(drawn.length).toBeGreaterThan(5);
		for (const a of drawn) {
			for (const b of drawn) {
				if (a.id === b.id) continue;
				expect(overlaps({ x: a.x, y: a.y, w: a.span, h: a.h }, { x: b.x, y: b.y, w: b.span, h: b.h })).toBe(
					false,
				);
			}
		}
	});

	it("moves a card up from second place, and says it is now first", () => {
		const phone = dashboardLayoutFor("admin", "phone", {});
		const second = phone.filter((w) => w.shown && !w.hidden).at(1);
		if (second === undefined || !isMovableWidget(second.id)) throw new Error("no second card");
		const edit = moveWidgetStep(phone, "phone", second.id, -1);
		expect(edit.ok).toBe(true);
		if (edit.ok) expect(edit.words).toMatch(/up\. It is now 1 of /);
	});

	it("sets the width of a card that is hidden, for when it comes back, and its height up to the most", () => {
		const layout = dashboardLayoutFor("admin", "wide", { wide: [{ id: "savings", hidden: true }] });
		const edit = setWidgetSpan(layout, "wide", "savings", 2);
		expect(edit.ok).toBe(true);
		if (edit.ok)
			expect(edit.entries.find((e) => e.id === "savings")).toMatchObject({ span: 2, hidden: true });
		// A hidden card has no height to change.
		expect(setWidgetRows(layout, "wide", "savings", 8)).toEqual({ ok: false, kind: "same" });
		// Its most is allowed; one more is refused.
		const shown = dashboardLayoutFor("admin", "wide", {});
		expect(setWidgetRows(shown, "wide", "savings", 12).ok).toBe(true);
		expect(setWidgetRows(shown, "wide", "savings", 13).ok).toBe(false);
		// A card that isn't in the layout changes nothing.
		const without = shown.filter((w) => w.id !== "savings");
		expect(setWidgetRows(without, "wide", "savings", 8)).toEqual({ ok: false, kind: "same" });
	});

	it("hiding a card on a wide screen lets the cards below rise into its place", () => {
		const layout = dashboardLayoutFor("admin", "wide", {});
		const edit = hideWidget(layout, "wide", "verdict");
		expect(edit.ok).toBe(true);
		if (!edit.ok) return;
		const after = dashboardLayoutFor("admin", "wide", { wide: edit.entries });
		expect(after.find((w) => w.id === "job-health")?.y).toBe(0);
	});
});
