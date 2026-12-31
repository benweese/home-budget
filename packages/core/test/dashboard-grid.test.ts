import { describe, expect, it } from "vitest";
import {
	addItem,
	addWidget,
	adoptGrid,
	applyGridChange,
	cleanDashboardLayout,
	clampItem,
	clearOverlaps,
	compact,
	dashboardLayoutFor,
	entriesAllowedFor,
	firstFree,
	flowItems,
	hideWidget,
	isUsualLayout,
	layoutForRole,
	MAX_ROW,
	moveTo,
	moveWidgetBy,
	moveWidgetStep,
	overlaps,
	readingOrder,
	removeItem,
	resizeTo,
	sameGrid,
	setWidgetRows,
	setWidgetSpan,
	settle,
	stepItem,
	usualRows,
	widgetAllowed,
	widgetsFor,
	type GridItem,
	type GridLimits,
	type LayoutEdit,
	type MovableWidgetId,
	type StoredEntry,
	type WidgetSpec,
} from "../src/index.ts";

/** A grid item, short. */
const g = (id: MovableWidgetId, x: number, y: number, w: number, h: number): GridItem => ({ id, x, y, w, h });
const at = (items: readonly GridItem[], id: MovableWidgetId): GridItem => {
	const found = items.find((i) => i.id === id);
	if (found === undefined) throw new Error(`no ${id}`);
	return found;
};
const rect = (i: GridItem) => [i.x, i.y, i.w, i.h];
const ok = (edit: LayoutEdit) => {
	if (!edit.ok) throw new Error(`refused: ${JSON.stringify(edit)}`);
	return edit;
};
const layoutFrom = (entries: readonly StoredEntry[], role: "admin" | "member" = "admin") =>
	dashboardLayoutFor(role, "wide", { wide: entries });
const place = (layout: ReturnType<typeof layoutFrom>, id: MovableWidgetId) => {
	const w = layout.find((x) => x.id === id);
	if (w === undefined) throw new Error(`no ${id}`);
	return [w.x, w.y, w.span, w.h];
};

/** A small seeded generator, so a failing layout can be replayed. */
function rng(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s * 1_664_525 + 1_013_904_223) % 2 ** 32;
		return s / 2 ** 32;
	};
}
const IDS: readonly MovableWidgetId[] = [
	"verdict",
	"job-health",
	"tiles",
	"savings",
	"owed-to-family",
	"chart",
	"envelopes",
	"add-charge",
];
function randomLayout(next: () => number): GridItem[] {
	const count = 1 + Math.floor(next() * IDS.length);
	return IDS.slice(0, count).map((id) =>
		clampItem({
			id,
			x: Math.floor(next() * 3),
			y: Math.floor(next() * 40),
			w: 1 + Math.floor(next() * 3),
			h: 1 + Math.floor(next() * 30),
		}),
	);
}
const valid = (items: readonly GridItem[]): boolean =>
	items.every((a, i) => items.slice(i + 1).every((b) => !overlaps(a, b))) &&
	items.every((i) => i.x >= 0 && i.x + i.w <= 3 && i.y >= 0 && i.w >= 1 && i.h >= 1);
/** No card could rise one row: the layout is as packed as gravity makes it. */
const packed = (items: readonly GridItem[]): boolean =>
	items.every((i) => i.y === 0 || items.some((o) => o.id !== i.id && overlaps({ ...i, y: i.y - 1 }, o)));

describe("the grid: placing and packing cards", () => {
	it("knows when two cards share a cell, and not when they only touch", () => {
		expect(overlaps(g("savings", 0, 0, 1, 4), g("owed-to-family", 0, 3, 1, 4))).toBe(true);
		expect(overlaps(g("savings", 0, 0, 1, 4), g("owed-to-family", 0, 4, 1, 4))).toBe(false);
		expect(overlaps(g("savings", 0, 0, 1, 4), g("owed-to-family", 1, 0, 1, 4))).toBe(false);
		expect(overlaps(g("savings", 0, 0, 2, 4), g("owed-to-family", 1, 0, 1, 4))).toBe(true);
	});

	it("lifts every card as high as it goes, in reading order, and leaves a packed layout alone", () => {
		const loose = [g("verdict", 0, 5, 3, 4), g("savings", 0, 20, 1, 4), g("chart", 1, 30, 2, 10)];
		const packedUp = compact(loose);
		expect(packedUp.map(rect)).toEqual([
			[0, 0, 3, 4],
			[0, 4, 1, 4],
			[1, 4, 2, 10],
		]);
		expect(compact(packedUp)).toEqual(packedUp);
	});

	it("pushes a card that lands on another down to just below it, and a pinned card stays", () => {
		const items = [g("savings", 0, 0, 1, 4), g("owed-to-family", 0, 2, 1, 4)];
		expect(clearOverlaps(items).map(rect)).toEqual([
			[0, 0, 1, 4],
			[0, 4, 1, 4],
		]);
		// The card that was put there wins when it is pinned, even though the other is higher.
		const pinned = clearOverlaps(items, ["owed-to-family"]);
		expect(rect(at(pinned, "owed-to-family"))).toEqual([0, 2, 1, 4]);
		expect(rect(at(pinned, "savings"))).toEqual([0, 6, 1, 4]);
	});

	it("gives the same layout whatever order the cards arrive in", () => {
		const items = [
			g("tiles", 0, 4, 3, 6),
			g("verdict", 0, 0, 3, 4),
			g("chart", 0, 9, 3, 16),
			g("savings", 0, 9, 1, 4),
		];
		const a = settle(items);
		const b = settle([...items].reverse());
		expect(b.map((i) => [i.id, ...rect(i)])).toEqual(a.map((i) => [i.id, ...rect(i)]));
		expect(valid(a)).toBe(true);
	});

	it("clamps a card to what it may be, and to the grid", () => {
		expect(rect(clampItem(g("chart", 2, 0, 1, 1)))).toEqual([1, 0, 2, 10]);
		expect(rect(clampItem(g("savings", 5, -3, 9, 99)))).toEqual([0, 0, 3, 12]);
		expect(rect(clampItem(g("savings", 1.4, 2.6, 1.2, 4.5)))).toEqual([1, 3, 1, 5]);
		expect(clampItem(g("savings", 0, 10_000, 1, 4)).y).toBe(MAX_ROW);
		// Not numbers: the old values stand.
		expect(
			rect(
				clampItem(
					{ ...g("savings", Number.NaN, Number.NaN, Number.NaN, Number.NaN) },
					3,
					undefined,
					g("savings", 1, 2, 2, 5),
				),
			),
		).toEqual([1, 2, 2, 5]);
	});

	it("respects the limits it is given (a test or a later widget may differ)", () => {
		const limits = (): GridLimits => ({ minW: 2, maxW: 2, minH: 3, maxH: 3 });
		expect(rect(clampItem(g("savings", 0, 0, 1, 9), 3, limits))).toEqual([0, 0, 2, 3]);
		expect(rect(at(moveTo([g("savings", 0, 0, 2, 3)], "savings", 2, 1, 3, limits), "savings"))).toEqual([
			1, 0, 2, 3,
		]);
	});

	it("holds on random layouts: no overlap, inside the grid, packed, the same cards, and settling twice changes nothing", () => {
		const next = rng(7);
		for (let n = 0; n < 300; n += 1) {
			const items = randomLayout(next);
			const pin = items.filter(() => next() < 0.3).map((i) => i.id);
			const out = settle(items, pin);
			expect(valid(out), JSON.stringify(items)).toBe(true);
			expect(packed(out), JSON.stringify(out)).toBe(true);
			expect(out.map((i) => i.id).sort()).toEqual(items.map((i) => i.id).sort());
			expect(sameGrid(settle(out), out)).toBe(true);
			// Sizes never change by settling.
			for (const i of out) expect([i.w, i.h]).toEqual([at(items, i.id).w, at(items, i.id).h]);
		}
	});
});

describe("the first layout: flowing cards in order", () => {
	it("puts cards left to right and starts a row when the next doesn't fit, a row as tall as its tallest card", () => {
		const cards = [
			{ id: "verdict", w: 3, h: 4 },
			{ id: "savings", w: 1, h: 4 },
			{ id: "owed-to-family", w: 1, h: 3 },
			{ id: "add-charge", w: 2, h: 12 },
			{ id: "chart", w: 3, h: 16 },
		] as const;
		expect(flowItems(cards).map(rect)).toEqual([
			[0, 0, 3, 4],
			[0, 4, 1, 4],
			[1, 4, 1, 3],
			// 1 + 1 + 2 is 4 columns: a new row, as tall as the tallest above (4).
			[0, 8, 2, 12],
			[0, 20, 3, 16],
		]);
	});

	it("is one column on a phone", () => {
		const cards = [
			{ id: "verdict", w: 3, h: 4 },
			{ id: "savings", w: 1, h: 4 },
		] as const;
		expect(flowItems(cards, 1).map(rect)).toEqual([
			[0, 0, 1, 4],
			[0, 4, 1, 4],
		]);
	});

	it("finds the first free place: the topmost row, then the leftmost column", () => {
		const items = [g("verdict", 0, 0, 3, 4), g("savings", 0, 4, 1, 4), g("owed-to-family", 2, 4, 1, 4)];
		expect(firstFree(items, { w: 1, h: 4 })).toEqual({ x: 1, y: 4 });
		expect(firstFree(items, { w: 2, h: 4 })).toEqual({ x: 0, y: 8 });
		expect(firstFree([], { w: 3, h: 4 })).toEqual({ x: 0, y: 0 });
	});
});

describe("moving, resizing, adding and removing on the grid", () => {
	const usual = flowItems([
		{ id: "verdict", w: 3, h: 4 },
		{ id: "savings", w: 1, h: 4 },
		{ id: "owed-to-family", w: 1, h: 4 },
		{ id: "add-charge", w: 1, h: 12 },
		{ id: "chart", w: 3, h: 16 },
	]);

	it("moves a card to a column and row and pushes whoever is there below it", () => {
		const moved = moveTo(usual, "savings", 1, 4);
		expect(rect(at(moved, "savings"))).toEqual([1, 4, 1, 4]);
		expect(rect(at(moved, "owed-to-family"))).toEqual([1, 8, 1, 4]);
		expect(valid(moved)).toBe(true);
		expect(packed(moved)).toBe(true);
	});

	it("leaves a card that isn't there alone", () => {
		expect(moveTo(usual, "envelopes", 0, 0)).toEqual(usual);
		expect(resizeTo(usual, "envelopes", { w: 1 })).toEqual(usual);
	});

	it("resizes: a wider card keeps inside the grid, a taller one pushes the cards below it down", () => {
		const wider = resizeTo(usual, "add-charge", { w: 3 });
		expect(rect(at(wider, "add-charge"))).toEqual([0, 4, 3, 12]);
		expect(at(wider, "savings").y).toBe(16);
		const taller = resizeTo(usual, "savings", { h: 10 });
		expect(rect(at(taller, "savings"))).toEqual([0, 4, 1, 10]);
		expect(at(taller, "chart").y).toBeGreaterThanOrEqual(at(usual, "chart").y);
		expect(valid(taller)).toBe(true);
		// A card that is already at the right edge and gets wider moves left to fit.
		const edge = resizeTo([g("savings", 2, 0, 1, 4)], "savings", { w: 2 });
		expect(rect(at(edge, "savings"))).toEqual([1, 0, 2, 4]);
	});

	it("adds in the first free place for the card's size, and doesn't add a card twice", () => {
		const without = removeItem(usual, "owed-to-family");
		const added = addItem(without, "owed-to-family", { w: 1, h: 4 });
		expect(rect(at(added, "owed-to-family"))).toEqual([1, 4, 1, 4]);
		expect(addItem(usual, "savings")).toEqual(usual);
		// With no size given it takes the card's usual one.
		expect(rect(at(addItem([], "chart"), "chart"))).toEqual([0, 0, 3, usualRows("chart")]);
	});

	it("takes a card out and lets what was below rise", () => {
		const out = removeItem(usual, "verdict");
		expect(out.some((i) => i.id === "verdict")).toBe(false);
		expect(at(out, "savings").y).toBe(0);
	});

	describe("a step by a button", () => {
		it("trades places with the card next to it", () => {
			const right = stepItem(usual, "savings", "right");
			expect(right).toBeDefined();
			expect(rect(at(right ?? [], "savings"))).toEqual([1, 4, 1, 4]);
			expect(rect(at(right ?? [], "owed-to-family"))).toEqual([0, 4, 1, 4]);
			const left = stepItem(usual, "add-charge", "left");
			expect(rect(at(left ?? [], "add-charge"))).toEqual([1, 4, 1, 12]);
			expect(rect(at(left ?? [], "owed-to-family"))).toEqual([2, 4, 1, 4]);
		});

		it("trades places with the card above or below", () => {
			const up = stepItem(usual, "chart", "up");
			expect(up).toBeDefined();
			expect(at(up ?? [], "chart").y).toBeLessThan(at(up ?? [], "savings").y);
			const down = stepItem(usual, "verdict", "down");
			expect(at(down ?? [], "verdict").y).toBeGreaterThan(0);
			expect(valid(down ?? [])).toBe(true);
		});

		it("shifts one column when nothing is beside it, and says there is no step at an edge", () => {
			const alone = [g("savings", 0, 0, 1, 4), g("chart", 0, 4, 3, 10)];
			expect(rect(at(stepItem(alone, "savings", "right") ?? [], "savings"))).toEqual([1, 0, 1, 4]);
			expect(stepItem(alone, "savings", "left")).toBeUndefined();
			expect(stepItem(alone, "savings", "up")).toBeUndefined();
			expect(stepItem(alone, "chart", "down")).toBeUndefined();
			expect(stepItem([g("savings", 2, 0, 1, 4)], "savings", "right")).toBeUndefined();
			expect(stepItem(alone, "envelopes", "left")).toBeUndefined();
		});

		it("is never a layout this model couldn't make, for any card and direction", () => {
			const next = rng(11);
			for (let n = 0; n < 200; n += 1) {
				const items = settle(randomLayout(next));
				for (const i of items) {
					for (const dir of ["left", "right", "up", "down"] as const) {
						const out = stepItem(items, i.id, dir);
						if (out === undefined) continue;
						expect(valid(out), `${JSON.stringify(items)} ${i.id} ${dir}`).toBe(true);
						expect(packed(out)).toBe(true);
						expect(sameGrid(out, items)).toBe(false);
					}
				}
			}
		});
	});
});

describe("what a drag brings back is untrusted", () => {
	const usual = flowItems([
		{ id: "verdict", w: 3, h: 4 },
		{ id: "savings", w: 1, h: 4 },
		{ id: "owed-to-family", w: 1, h: 4 },
		{ id: "chart", w: 3, h: 16 },
	]);

	it("takes a valid result as it is", () => {
		const raw = [
			{ id: "savings", x: 2, y: 4, w: 1, h: 4 },
			{ id: "owed-to-family", x: 0, y: 4, w: 1, h: 4 },
		];
		const next = adoptGrid(usual, raw);
		expect(rect(at(next, "savings"))).toEqual([2, 4, 1, 4]);
		expect(rect(at(next, "owed-to-family"))).toEqual([0, 4, 1, 4]);
	});

	it("is the identity on a layout that is already settled", () => {
		const next = rng(3);
		for (let n = 0; n < 100; n += 1) {
			const items = settle(randomLayout(next));
			expect(sameGrid(adoptGrid(items, items), items)).toBe(true);
		}
	});

	it("ignores an id it doesn't have, a repeat, junk, and keeps a card the grid left out", () => {
		const raw = [
			{ id: "nope", x: 0, y: 0, w: 1, h: 1 },
			{ id: "savings", x: 2, y: 4, w: 1, h: 4 },
			{ id: "savings", x: 0, y: 99, w: 3, h: 30 },
			"savings",
			null,
			7,
			{ id: 7 },
		];
		const next = adoptGrid(usual, raw);
		expect(next).toHaveLength(usual.length);
		expect(rect(at(next, "savings"))).toEqual([2, 4, 1, 4]);
		expect(at(next, "verdict")).toEqual(at(usual, "verdict"));
	});

	it("clamps what is out of range and keeps the old value for what isn't a number", () => {
		const raw = [
			{ id: "chart", x: 2, y: 5, w: 1, h: 1 },
			{ id: "savings", x: "left", y: Number.NaN, w: Infinity, h: null },
		];
		const next = adoptGrid(usual, raw);
		expect(rect(at(next, "chart"))).toEqual([1, 4, 2, 10]);
		expect(rect(at(next, "savings")).slice(2)).toEqual([1, 4]);
		expect(valid(next)).toBe(true);
	});

	it("lets the card that moved win over one it landed on, and settles the result", () => {
		const raw = [{ id: "savings", x: 0, y: 0, w: 3, h: 4 }];
		const next = adoptGrid(usual, raw);
		expect(rect(at(next, "savings"))).toEqual([0, 0, 3, 4]);
		expect(at(next, "verdict").y).toBeGreaterThanOrEqual(4);
		expect(valid(next)).toBe(true);
		expect(packed(next)).toBe(true);
	});

	it("reads in reading order", () => {
		expect(readingOrder(usual).map((i) => i.id)).toEqual(["verdict", "savings", "owed-to-family", "chart"]);
	});
});

describe("reading a stored layout (the migration)", () => {
	it("flows a list saved before the grid exactly as it was drawn, losing nothing", () => {
		// What a person had saved: the chart first at 3 wide, Savings 2 wide, Owed to family hidden.
		const old: StoredEntry[] = [
			{ id: "chart" },
			{ id: "verdict" },
			{ id: "savings", span: 2 },
			{ id: "owed-to-family", hidden: true },
			{ id: "tiles", tiles: ["checking", "mortgage"] },
			{ id: "job-health" },
			{ id: "add-charge" },
			{ id: "envelopes" },
		];
		const layout = layoutFrom(old);
		expect(
			["chart", "verdict", "savings", "tiles", "job-health", "add-charge", "envelopes"].map((id) =>
				place(layout, id as MovableWidgetId),
			),
		).toEqual([
			[0, 0, 3, 24],
			[0, 24, 3, 5],
			[0, 29, 2, 5],
			// Savings is 2 wide and Add a charge 1: tiles is 3 wide, so it starts a row of its own.
			[0, 34, 3, 6],
			[0, 40, 3, 4],
			[0, 53, 1, 18],
			[0, 71, 3, 10],
		]);
		// The same cards, the order of the list (reading order), the settings and the hidden flag all kept.
		expect(layout.filter((w) => w.shown && w.id !== "needs-note").map((w) => w.id)).toEqual([
			"chart",
			"verdict",
			"savings",
			"owed-to-family",
			"tiles",
			"job-health",
			"flags",
			"add-charge",
			"envelopes",
			"net-worth",
			// The cards that came after this list was saved follow it (Highlights is drawn, the rest wait under Hidden cards).
			"insights-highlights",
			"insights-month",
			"insights-envelopes",
			"insights-stores",
			"insights-trend",
			"insights-tags",
			"year-review",
			"week-ahead",
		]);
		expect(layout.find((w) => w.id === "tiles")?.show.tiles).toEqual(["checking", "mortgage"]);
		expect(layout.find((w) => w.id === "owed-to-family")?.hidden).toBe(true);
	});

	it("reads the list a person saved with the old controls the same way it always drew", () => {
		// Three small cards in a row, as the old grid drew them.
		const layout = layoutFrom([
			{ id: "verdict" },
			{ id: "savings" },
			{ id: "owed-to-family" },
			{ id: "add-charge" },
		]);
		expect(
			["savings", "owed-to-family", "add-charge"].map((id) => place(layout, id as MovableWidgetId)),
		).toEqual([
			[0, 24, 1, 5],
			[1, 24, 1, 5],
			[2, 24, 1, 18],
		]);
	});

	it("stores the grid's places for a layout that was moved, and reads them back unchanged", () => {
		const usual = layoutFrom([]);
		const edit = ok(moveWidgetBy(usual, "wide", "savings", "right"));
		const entries = edit.entries;
		expect(entries.every((e) => e.hidden === true || (e.x !== undefined && e.y !== undefined))).toBe(true);
		const back = layoutFrom(entries);
		expect(place(back, "savings")).toEqual([1, 24, 1, 5]);
		expect(place(back, "owed-to-family")).toEqual([0, 24, 1, 5]);
		// Saving what was read is the same list.
		const again = setWidgetSpan(back, "wide", "savings", 1);
		expect(again).toEqual({ ok: false, kind: "same" });
	});

	it("keeps a list that mixes places and no places as a flow (never half and half)", () => {
		const entries: StoredEntry[] = [{ id: "verdict", x: 0, y: 30 }, { id: "job-health" }, { id: "savings" }];
		const layout = layoutFrom(entries);
		expect(place(layout, "verdict")).toEqual([0, 0, 3, 5]);
		expect(place(layout, "job-health")).toEqual([0, 5, 3, 4]);
	});

	it("ignores a place that is off the grid, for the card's width, or only half given", () => {
		const bad = cleanDashboardLayout({
			wide: [
				{ id: "verdict", x: 2, y: 0 },
				{ id: "savings", x: 3, y: 0 },
				{ id: "owed-to-family", x: 1.5, y: 0 },
				{ id: "chart", x: 1, y: -1 },
				{ id: "tiles", x: 0 },
				{ id: "envelopes", h: 1000 },
				{ id: "add-charge", h: 8.5 },
			],
		});
		expect(bad.wide).toEqual([
			{ id: "verdict" },
			{ id: "savings" },
			{ id: "owed-to-family" },
			{ id: "chart" },
			{ id: "tiles" },
			{ id: "envelopes" },
			{ id: "add-charge" },
		]);
		expect(cleanDashboardLayout({ wide: [{ id: "savings", x: 2, y: 3, h: 6 }] }).wide).toEqual([
			{ id: "savings", x: 2, y: 3, h: 6 },
		]);
	});

	it("puts a card that is new in the first free place instead of re-flowing everyone", () => {
		const usual = layoutFrom([]);
		const moved = ok(moveWidgetBy(usual, "wide", "savings", "right"));
		// A saved list that has no entry for the envelopes (a card the list never heard of).
		const without = moved.entries.filter((e) => e.id !== "envelopes");
		const back = layoutFrom(without);
		expect(place(back, "savings")).toEqual([1, 24, 1, 5]);
		const env = back.find((w) => w.id === "envelopes");
		expect(env?.hidden).toBe(false);
		expect(env?.y).toBeGreaterThanOrEqual(30);
	});

	it("gives a person with a layout saved before Insights Highlights at the first free place, and the other four stay under Hidden cards", () => {
		// The cards and places of the dashboard as it was before the Insights widgets existed (what such a person saved).
		const before: StoredEntry[] = [
			{ id: "verdict", x: 0, y: 0 },
			{ id: "job-health", x: 0, y: 5 },
			{ id: "tiles", x: 0, y: 9 },
			{ id: "savings", x: 0, y: 15 },
			{ id: "owed-to-family", x: 1, y: 15 },
			{ id: "add-charge", x: 2, y: 15 },
			{ id: "chart", x: 0, y: 33 },
			{ id: "envelopes", x: 0, y: 57 },
		];
		const old = layoutFrom(before);
		// Nothing they had moved; Highlights is drawn under everything, full width.
		expect(place(old, "verdict")).toEqual([0, 0, 3, 5]);
		expect(place(old, "chart")).toEqual([0, 33, 3, 24]);
		expect(place(old, "envelopes")).toEqual([0, 57, 3, 10]);
		expect(place(old, "flags")).toEqual([0, 67, 3, 9]);
		// Net worth came after it, so it is under the envelopes, above Highlights.
		expect(place(old, "net-worth")).toEqual([0, 76, 3, 18]);
		expect(place(old, "insights-highlights")).toEqual([0, 94, 3, 9]);
		expect(old.find((w) => w.id === "insights-highlights")?.hidden).toBe(false);
		for (const id of [
			"insights-month",
			"insights-envelopes",
			"insights-stores",
			"insights-trend",
			"insights-tags",
			"year-review",
			"week-ahead",
		] as const) {
			expect(old.find((w) => w.id === id)?.hidden).toBe(true);
		}
		// A gap too small for it (Savings hidden: one column wide) is not used; with the chart hidden everything under it rises
		// (as it always does) and Highlights is drawn under the last card.
		const noSavings = layoutFrom(
			before.map((e) => (e.id === "savings" ? { id: e.id, hidden: true as const } : e)),
		);
		expect(place(noSavings, "insights-highlights")).toEqual([0, 94, 3, 9]);
		const noChart = layoutFrom(
			before.map((e) => (e.id === "chart" ? { id: e.id, hidden: true as const } : e)),
		);
		expect(place(noChart, "envelopes")).toEqual([0, 33, 3, 10]);
		expect(place(noChart, "insights-highlights")).toEqual([0, 70, 3, 9]);
		// A Member's layout gets Highlights the same way, and the other four wait under Hidden cards for them too.
		const member = layoutFrom(before, "member");
		expect(member.filter((w) => w.id.startsWith("insights-") && !w.hidden).map((w) => w.id)).toEqual([
			"insights-highlights",
		]);
		// Saving what the person sees (no edit) stores nothing new for the cards they have not added: the stored format is unchanged.
		expect(isUsualLayout("admin", "wide", layoutFrom([]))).toBe(true);
	});

	it("takes an overlapping stored layout and makes it one this model could have made", () => {
		const back = layoutFrom([
			{ id: "verdict", x: 0, y: 0 },
			{ id: "job-health", x: 0, y: 1 },
			{ id: "savings", x: 0, y: 50 },
		]);
		const items = back.filter(
			(w) => w.shown && !w.hidden && ["verdict", "job-health", "savings"].includes(w.id),
		);
		expect(items.map((w) => [w.x, w.y])).toEqual([
			[0, 0],
			[0, 5],
			[0, 9],
		]);
	});

	it("is the usual layout again after being moved and moved back", () => {
		const usual = layoutFrom([]);
		expect(isUsualLayout("admin", "wide", usual)).toBe(true);
		const right = ok(moveWidgetBy(usual, "wide", "savings", "right"));
		const moved = layoutFrom(right.entries);
		expect(isUsualLayout("admin", "wide", moved)).toBe(false);
		const left = ok(moveWidgetBy(moved, "wide", "savings", "left"));
		expect(isUsualLayout("admin", "wide", layoutFrom(left.entries))).toBe(true);
	});

	it("leaves a phone's list as it was: an order, no places", () => {
		const phone = dashboardLayoutFor("admin", "phone", { phone: [{ id: "chart" }, { id: "verdict" }] });
		const drawn = phone.filter((w) => w.shown && !w.hidden && w.id !== "needs-note");
		expect(drawn.map((w) => [w.id, w.x, w.span])).toEqual(drawn.map((w) => [w.id, 0, 1]));
		expect(drawn.at(0)?.id).toBe("chart");
		const edit = ok(moveWidgetStep(phone, "phone", "chart", 1));
		expect(edit.entries.every((e) => e.x === undefined && e.y === undefined && e.h === undefined)).toBe(true);
	});
});

describe("edits on a wide screen, in words", () => {
	const usual = layoutFrom([]);

	it("moves a card one step and says where it went", () => {
		const edit = ok(moveWidgetBy(usual, "wide", "savings", "right"));
		expect(edit.words).toBe("Moved Savings right. It is now 6 of 11, in column 2.");
		const down = ok(moveWidgetBy(usual, "wide", "tiles", "down"));
		expect(down.words).toMatch(/^Moved At a glance down\. It is now \d of 11, in column 1\.$/);
	});

	it("says when a card can't go further", () => {
		expect(moveWidgetBy(usual, "wide", "verdict", "up")).toEqual({
			ok: false,
			kind: "end",
			words: "Verdict can't go higher.",
		});
		expect(moveWidgetBy(usual, "wide", "verdict", "left")).toEqual({
			ok: false,
			kind: "end",
			words: "Verdict can't go further left.",
		});
		expect(moveWidgetBy(usual, "wide", "add-charge", "right")).toEqual({
			ok: false,
			kind: "end",
			words: "Add a charge can't go further right.",
		});
		expect(moveWidgetBy(usual, "wide", "insights-highlights", "down")).toEqual({
			ok: false,
			kind: "end",
			words: "Highlights can't go lower.",
		});
	});

	it("does nothing on a phone, or for a card that isn't drawn", () => {
		const phone = dashboardLayoutFor("admin", "phone", undefined);
		expect(moveWidgetBy(phone, "phone", "savings", "right")).toEqual({ ok: false, kind: "same" });
		expect(moveWidgetBy(hideAndRead("savings"), "wide", "savings", "right")).toEqual({
			ok: false,
			kind: "same",
		});
	});

	function hideAndRead(id: MovableWidgetId) {
		return layoutFrom(ok(hideWidget(usual, "wide", id)).entries);
	}

	it("sets the height in rows, says it, and refuses under the least or over the most", () => {
		const edit = ok(setWidgetRows(usual, "wide", "savings", 6));
		expect(edit.words).toBe("Savings is now 6 rows tall.");
		expect(ok(setWidgetRows(usual, "wide", "savings", 3)).words).toBe("Savings is now 3 rows tall.");
		expect(setWidgetRows(usual, "wide", "savings", 2)).toEqual({
			ok: false,
			kind: "refused",
			words: "Savings needs at least 3 rows tall.",
		});
		expect(setWidgetRows(usual, "wide", "savings", 13)).toEqual({
			ok: false,
			kind: "refused",
			words: "Savings takes at most 12 rows tall.",
		});
		expect(setWidgetRows(usual, "wide", "savings", 5)).toEqual({ ok: false, kind: "same" });
		expect(setWidgetRows(dashboardLayoutFor("admin", "phone", undefined), "phone", "savings", 6)).toEqual({
			ok: false,
			kind: "same",
		});
		const stored = edit.entries.find((e) => e.id === "savings");
		expect(stored).toMatchObject({ id: "savings", h: 6 });
		expect(
			ok(setWidgetRows(usual, "wide", "savings", 3)).entries.find((e) => e.id === "chart"),
		).not.toHaveProperty("h");
		expect(layoutFrom(edit.entries).find((w) => w.id === "savings")?.h).toBe(6);
	});

	it("says the width and the height together when a drag changed both, and the place when only that changed", () => {
		const raw = (id: string, x: number, y: number, w: number, h: number) => [{ id, x, y, w, h }];
		const both = ok(applyGridChange(usual, "wide", "savings", raw("savings", 0, 24, 2, 7)));
		expect(both.words).toBe("Savings is now 2 columns wide and 7 rows tall.");
		const tall = ok(applyGridChange(usual, "wide", "savings", raw("savings", 0, 24, 1, 7)));
		expect(tall.words).toBe("Savings is now 7 rows tall.");
		const wide = ok(applyGridChange(usual, "wide", "savings", raw("savings", 0, 24, 2, 5)));
		expect(wide.words).toBe("Savings is now 2 columns wide.");
		const moved = ok(applyGridChange(usual, "wide", "savings", raw("savings", 1, 24, 1, 5)));
		expect(moved.words).toMatch(/^Moved Savings\. It is now \d of 11, in column 2\.$/);
		// A drag that ends where it began, a card that isn't drawn and a phone change nothing.
		expect(applyGridChange(usual, "wide", "savings", raw("savings", 0, 24, 1, 5))).toEqual({
			ok: false,
			kind: "same",
		});
		expect(applyGridChange(usual, "wide", "savings", [])).toEqual({ ok: false, kind: "same" });
		expect(applyGridChange(usual, "phone", "savings", raw("savings", 1, 24, 1, 5))).toEqual({
			ok: false,
			kind: "same",
		});
		expect(applyGridChange(hideAndRead("savings"), "wide", "savings", raw("savings", 1, 24, 1, 5))).toEqual({
			ok: false,
			kind: "same",
		});
	});

	it("stores what the grid said only after it is clamped and settled", () => {
		// A resize past the card's most, and a move onto the verdict: neither is stored as given.
		const edit = ok(applyGridChange(usual, "wide", "savings", [{ id: "savings", x: 0, y: 0, w: 9, h: 99 }]));
		const back = layoutFrom(edit.entries);
		expect(place(back, "savings")).toEqual([0, 0, 3, 12]);
		const items = back.filter((w) => w.shown && !w.hidden && w.id !== "needs-note");
		for (const a of items) {
			for (const b of items) {
				if (a.id !== b.id)
					expect(overlaps(g("savings", a.x, a.y, a.span, a.h), g("savings", b.x, b.y, b.span, b.h))).toBe(
						false,
					);
			}
		}
	});

	it("hides to the layout without a gap and adds into the first free place", () => {
		const hid = ok(hideWidget(usual, "wide", "owed-to-family"));
		const hidden = layoutFrom(hid.entries);
		expect(hidden.find((w) => w.id === "owed-to-family")?.hidden).toBe(true);
		expect(hid.entries.find((e) => e.id === "owed-to-family")).toEqual({
			id: "owed-to-family",
			hidden: true,
		});
		const back = ok(addWidget(hidden, "wide", "owed-to-family"));
		expect(layoutFrom(back.entries).find((w) => w.id === "owed-to-family")).toMatchObject({ x: 1, y: 24 });
		expect(back.words).toBe("Added Owed to family. It is now 6 of 11, in column 2.");
	});

	it("keeps a hidden card's size for when it comes back", () => {
		const wider = ok(setWidgetSpan(usual, "wide", "savings", 2));
		const hid = layoutFrom(ok(hideWidget(layoutFrom(wider.entries), "wide", "savings")).entries);
		expect(hid.find((w) => w.id === "savings")?.span).toBe(2);
		const resized = ok(setWidgetSpan(hid, "wide", "savings", 3));
		expect(resized.words).toBe("Savings is now 3 columns wide.");
		expect(layoutFrom(resized.entries).find((w) => w.id === "savings")?.hidden).toBe(true);
	});
});

describe("who may have a widget", () => {
	const table: readonly WidgetSpec[] = [
		{
			id: "verdict",
			title: "Verdict",
			audience: "both",
			cols: { min: 1, def: 3, max: 3 },
			cols5: { min: 1, def: 5, max: 5 },
			rows: { min: 3, def: 4, max: 12 },
			phoneHidden: false,
		},
		{
			id: "flags",
			title: "To do",
			audience: "admin",
			cols: { min: 1, def: 1, max: 1 },
			cols5: { min: 1, def: 1, max: 1 },
			rows: { min: 3, def: 4, max: 12 },
			phoneHidden: false,
		},
	];

	it("gives a member only the widgets for both, and an admin every one", () => {
		expect(widgetsFor("admin", table)).toEqual(["verdict", "flags"]);
		expect(widgetsFor("member", table)).toEqual(["verdict"]);
	});

	it("names the widgets today: every one is for both", () => {
		expect(widgetsFor("member")).toEqual(widgetsFor("admin"));
		expect(widgetAllowed("chart", "member")).toBe(true);
	});

	it("says a card is not allowed for a member when the table makes it admin-only", () => {
		const adminOnly: readonly WidgetSpec[] = table.map((w) => ({ ...w, id: "verdict", audience: "admin" }));
		expect(widgetAllowed("verdict", "member", adminOnly)).toBe(false);
		expect(widgetAllowed("verdict", "admin", adminOnly)).toBe(true);
		expect(widgetAllowed("verdict", "member", table)).toBe(true);
	});

	it("keeps an admin-only card out of what a member saves and is handed", () => {
		const entries: readonly StoredEntry[] = [{ id: "verdict" }, { id: "savings", x: 0, y: 0 }];
		// Today's table has none for the admin only: both roles may have all of these.
		expect(entriesAllowedFor("member", entries)).toBe(true);
		// A table that makes Savings admin-only: a member's list with it is refused, the admin's is fine.
		const adminSavings: readonly WidgetSpec[] = [
			...table.filter((w) => w.id === "verdict"),
			{
				id: "savings",
				title: "Savings",
				audience: "admin",
				cols: { min: 1, def: 1, max: 3 },
				cols5: { min: 1, def: 1, max: 5 },
				rows: { min: 3, def: 5, max: 12 },
				phoneHidden: false,
			},
		];
		expect(entriesAllowedFor("member", entries, adminSavings)).toBe(false);
		expect(entriesAllowedFor("admin", entries, adminSavings)).toBe(true);
		expect(entriesAllowedFor("member", [{ id: "verdict" }], adminSavings)).toBe(true);
		expect(entriesAllowedFor("member", [], adminSavings)).toBe(true);
		// What is stored is read without it for a member, whole for the admin; a screen left empty is not customized.
		const saved = { wide: entries, phone: [{ id: "savings" as const }] };
		expect(layoutForRole(saved, "member", adminSavings)).toEqual({ wide: [{ id: "verdict" }] });
		expect(layoutForRole(saved, "admin", adminSavings)).toEqual(saved);
		expect(layoutForRole({}, "member", adminSavings)).toEqual({});
	});
});
