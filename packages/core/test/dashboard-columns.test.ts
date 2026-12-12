import { describe, expect, it } from "vitest";
import {
	addWidget,
	applyGridChange,
	cleanDashboardLayout,
	dashboardLayout,
	dashboardLayoutFor,
	GRID_COLUMN_CHOICES,
	hideWidget,
	isGridColumns,
	isUsualLayout,
	limitsAt,
	mapColumns,
	MAX_ROW,
	mapSpan,
	maxSpanOf,
	minSpanOf,
	moveWidgetBy,
	overlaps,
	rowsOf,
	setWidgetRows,
	setWidgetShow,
	setWidgetSpan,
	spansOf,
	storedColumns,
	usualMonths,
	usualShow,
	usualSpan,
	type DashboardWidget,
	type GridColumns,
	type GridItem,
	type LayoutEdit,
	type MovableWidgetId,
	type StoredEntry,
} from "../src/index.ts";

const g = (id: MovableWidgetId, x: number, y: number, w: number, h: number): GridItem => ({ id, x, y, w, h });
const must = (edit: LayoutEdit) => {
	if (!edit.ok) throw new Error(`refused: ${JSON.stringify(edit)}`);
	return edit;
};
const rects = (layout: readonly DashboardWidget[]) =>
	layout
		.filter((w) => w.shown && !w.hidden)
		.flatMap((w) => (w.id === "needs-note" ? [] : [[w.id, w.x, w.y, w.span, w.h] as const]));
const usual = (columns: GridColumns) => dashboardLayout("admin", "wide", columns);
const place = (layout: readonly DashboardWidget[], id: string) => {
	const w = layout.find((x) => x.id === id);
	if (w === undefined) throw new Error(`no ${id}`);
	return w;
};
const valid = (items: readonly GridItem[], columns: number): boolean =>
	items.every((a, i) => items.slice(i + 1).every((b) => !overlaps(a, b))) &&
	items.every((i) => i.x >= 0 && i.x + i.w <= columns && i.w >= 1);

describe("the columns a wide screen draws", () => {
	it("are three or five, and nothing else", () => {
		expect(GRID_COLUMN_CHOICES).toEqual([3, 5]);
		expect([3, 5].every(isGridColumns)).toBe(true);
		expect([1, 2, 4, 6, "5", undefined].some(isGridColumns)).toBe(false);
	});

	it("give each card its own least, usual and most width on each", () => {
		expect([1, 2, 3].map((n) => spansOf("savings", 3).includes(n as 1 | 2 | 3))).toEqual([true, true, true]);
		expect(spansOf("savings", 5)).toEqual([1, 2, 3, 4, 5]);
		expect(spansOf("chart", 3)).toEqual([2, 3]);
		expect(spansOf("chart", 5)).toEqual([3, 4, 5]);
		expect([minSpanOf("chart", 3), minSpanOf("chart", 5)]).toEqual([2, 3]);
		expect([maxSpanOf("verdict", 3), maxSpanOf("verdict", 5)]).toEqual([3, 5]);
		// Three columns are what a call that says nothing means: every layout saved before five columns counted in them.
		expect(spansOf("chart")).toEqual(spansOf("chart", 3));
		expect(usualSpan("savings", "wide")).toBe(1);
		expect(usualSpan("savings", "wide", 5)).toBe(2);
		expect(usualSpan("savings", "phone", 5)).toBe(1);
	});

	it("limit a card to what the grid holds", () => {
		const five = limitsAt(5)("chart");
		expect([five.minW, five.maxW]).toEqual([3, 5]);
		const three = limitsAt(3)("chart");
		expect([three.minW, three.maxW]).toEqual([2, 3]);
	});

	it("draws the usual layout full to the right edge in every row, on both", () => {
		for (const columns of [3, 5] as const) {
			const rows = new Map<number, number>();
			for (const w of usual(columns).filter((x) => x.shown && !x.hidden && x.id !== "needs-note")) {
				rows.set(w.y, (rows.get(w.y) ?? 0) + w.span);
			}
			expect([...rows.values()].every((n) => n === columns)).toBe(true);
		}
		const row = usual(5).filter((w) => ["savings", "owed-to-family", "add-charge"].includes(w.id));
		expect(row.map((w) => [w.id, w.x, w.span])).toEqual([
			["savings", 0, 2],
			["owed-to-family", 2, 1],
			["add-charge", 3, 2],
		]);
	});
});

describe("showing a layout on another number of columns", () => {
	it("returns the same layout when the columns are the same", () => {
		const items = [g("verdict", 0, 0, 3, 5), g("savings", 0, 5, 1, 5)];
		expect(mapColumns(items, 3, 3)).toEqual(items);
	});

	it("keeps each card's share of the row: the three-column usual row becomes the five-column one, and back", () => {
		const three = [g("savings", 0, 0, 1, 5), g("owed-to-family", 1, 0, 1, 5), g("add-charge", 2, 0, 1, 5)];
		const five = mapColumns(three, 3, 5);
		expect(five.map((i) => [i.id, i.x, i.w])).toEqual([
			["savings", 0, 2],
			["owed-to-family", 2, 1],
			["add-charge", 3, 2],
		]);
		expect(mapColumns(five, 5, 3).map((i) => [i.id, i.x, i.w])).toEqual([
			["savings", 0, 1],
			["owed-to-family", 1, 1],
			["add-charge", 2, 1],
		]);
	});

	it("keeps a full row full and a half a half", () => {
		expect(mapColumns([g("verdict", 0, 0, 3, 5)], 3, 5).map((i) => [i.x, i.w])).toEqual([[0, 5]]);
		expect(mapColumns([g("verdict", 0, 0, 5, 5)], 5, 3).map((i) => [i.x, i.w])).toEqual([[0, 3]]);
		const half = mapColumns([g("savings", 0, 0, 2, 5), g("add-charge", 2, 0, 3, 5)], 5, 3);
		expect(half.map((i) => [i.x, i.w])).toEqual([
			[0, 1],
			[1, 2],
		]);
	});

	it("keeps rows and heights, and holds a card to its least width", () => {
		const mapped = mapColumns([g("chart", 0, 7, 3, 24), g("savings", 3, 7, 2, 5)], 5, 3);
		expect(mapped.find((i) => i.id === "chart")).toMatchObject({ y: 0, h: 24 });
		// Savings was beside the chart; there is no room beside it now, so it goes under (and everything settles upward).
		expect(valid(mapped, 3)).toBe(true);
		const narrow = mapColumns([g("chart", 0, 0, 3, 24)], 5, 3);
		expect(narrow.map((i) => [i.x, i.w])).toEqual([[0, 2]]);
		const tall = mapColumns([g("chart", 0, 0, 4, 24), g("savings", 4, 0, 1, 5)], 5, 3);
		expect(valid(tall, 3)).toBe(true);
	});

	it("never overlaps, never leaves the grid and is deterministic, whatever the layout", () => {
		let seed = 7;
		const next = (): number => {
			seed = (seed * 1_664_525 + 1_013_904_223) % 2 ** 32;
			return seed / 2 ** 32;
		};
		const ids: readonly MovableWidgetId[] = [
			"verdict",
			"savings",
			"owed-to-family",
			"chart",
			"envelopes",
			"add-charge",
		];
		for (let round = 0; round < 200; round += 1) {
			const from = round % 2 === 0 ? 3 : 5;
			const to = from === 3 ? 5 : 3;
			const placed: GridItem[] = [];
			for (const id of ids) {
				const lim = limitsAt(from)(id);
				const w = lim.minW + Math.floor(next() * (Math.min(lim.maxW, from) - lim.minW + 1));
				const x = Math.floor(next() * (from - w + 1));
				const item = g(id, x, Math.floor(next() * 30), w, 4 + Math.floor(next() * 10));
				if (!placed.some((p) => overlaps(p, item))) placed.push(item);
			}
			const mapped = mapColumns(placed, from, to);
			expect(valid(mapped, to)).toBe(true);
			expect(mapped.map((i) => i.id).sort()).toEqual(placed.map((i) => i.id).sort());
			expect(mapColumns(placed, from, to)).toEqual(mapped);
			for (const i of mapped) {
				const lim = limitsAt(to)(i.id);
				expect(i.w).toBeGreaterThanOrEqual(Math.min(lim.minW, to));
			}
		}
	});

	it("maps a hidden card's width the same way", () => {
		expect(mapSpan("savings", 1, 3, 5)).toBe(2);
		expect(mapSpan("savings", 2, 5, 3)).toBe(1);
		expect(mapSpan("chart", 3, 5, 3)).toBe(2);
		expect(mapSpan("verdict", 3, 3, 5)).toBe(5);
		expect(mapSpan("verdict", 9, 3, 5)).toBe(5);
	});

	it("never goes outside the new grid, even for limits written for a wider one", () => {
		const wide = () => ({ minW: 1, maxW: 9, minH: 1, maxH: 9 });
		expect(mapSpan("savings", 9, 3, 5, wide)).toBe(5);
		const tooWide = () => ({ minW: 9, maxW: 9, minH: 1, maxH: 9 });
		expect(mapSpan("savings", 1, 3, 5, tooWide)).toBe(5);
		const placed = mapColumns([g("savings", 0, 0, 2, 5)], 3, 5, tooWide);
		expect(placed.map((i) => [i.x, i.w])).toEqual([[0, 5]]);
		const stretched = mapColumns([g("savings", 0, 0, 3, 5)], 3, 5, wide);
		expect(stretched.map((i) => [i.x, i.w])).toEqual([[0, 5]]);
	});
});

describe("a saved layout and the number of columns", () => {
	const three: readonly StoredEntry[] = [
		{ id: "verdict", x: 0, y: 0 },
		{ id: "savings", x: 0, y: 5 },
		{ id: "add-charge", x: 1, y: 5, span: 2 },
		{ id: "chart", x: 0, y: 23 },
		{ id: "envelopes", hidden: true },
	];

	it("reads a layout saved before five columns as three, and shows it on five without changing what is stored", () => {
		const stored = { wide: three };
		const before = JSON.stringify(stored);
		const onThree = dashboardLayoutFor("admin", "wide", stored, undefined, 3);
		const onFive = dashboardLayoutFor("admin", "wide", stored, undefined, 5);
		expect(storedColumns(three)).toBe(3);
		expect(rects(onThree).find(([id]) => id === "savings")).toEqual(["savings", 0, 5, 1, 5]);
		expect(place(onFive, "verdict")).toMatchObject({ x: 0, span: 5 });
		expect(place(onFive, "savings")).toMatchObject({ x: 0, span: 2 });
		expect(place(onFive, "add-charge")).toMatchObject({ x: 2, span: 3 });
		expect(place(onFive, "chart")).toMatchObject({ x: 0, span: 5 });
		// The hidden card keeps its share of the row for when it comes back.
		expect(place(onFive, "envelopes")).toMatchObject({ hidden: true, span: 5 });
		expect(JSON.stringify(stored)).toBe(before);
	});

	it("keeps the order and the rows when it maps (what is above stays above)", () => {
		const onFive = dashboardLayoutFor("admin", "wide", { wide: three }, undefined, 5);
		const ys = ["verdict", "savings", "chart"].map((id) => place(onFive, id).y);
		expect(ys).toEqual([...ys].sort((a, b) => a - b));
	});

	it("stores a layout made on five columns with its count, and reads it back exactly on five", () => {
		const home = dashboardLayoutFor("admin", "wide", undefined, undefined, 5);
		const saved = must(setWidgetSpan(home, "wide", "savings", 3, 5));
		expect(saved.entries.every((e) => e.cols === 5)).toBe(true);
		expect(storedColumns(saved.entries)).toBe(5);
		const again = dashboardLayoutFor("admin", "wide", { wide: saved.entries }, undefined, 5);
		expect(place(again, "savings").span).toBe(3);
	});

	it("shows a five-column layout on three without changing what is stored, and back again on five exactly", () => {
		const home = dashboardLayoutFor("admin", "wide", undefined, undefined, 5);
		const saved = must(setWidgetSpan(home, "wide", "savings", 3, 5));
		const stored = { wide: saved.entries };
		const before = JSON.stringify(stored);
		const onThree = dashboardLayoutFor("admin", "wide", stored, undefined, 3);
		expect(onThree.every((w) => w.x + w.span <= 3)).toBe(true);
		expect(place(onThree, "savings").span).toBe(2);
		expect(JSON.stringify(stored)).toBe(before);
		const backOnFive = dashboardLayoutFor("admin", "wide", stored, undefined, 5);
		expect(place(backOnFive, "savings").span).toBe(3);
	});

	it("saves what is edited on three as three (no count), so an edit saves what the person saw", () => {
		const home = dashboardLayoutFor("admin", "wide", { wide: three }, undefined, 3);
		const edit = must(moveWidgetBy(home, "wide", "savings", "right", 3));
		expect(edit.entries.every((e) => e.cols === undefined)).toBe(true);
		const edit5 = must(
			moveWidgetBy(
				dashboardLayoutFor("admin", "wide", { wide: three }, undefined, 5),
				"wide",
				"savings",
				"right",
				5,
			),
		);
		expect(edit5.entries.every((e) => e.cols === 5)).toBe(true);
	});

	it("takes the first card's count for the list and ignores a card that counts differently", () => {
		const mixed = cleanDashboardLayout({
			wide: [
				{ id: "verdict", cols: 5, span: 4, x: 1, y: 0 },
				{ id: "savings", x: 2, y: 0 },
			],
		});
		expect(mixed.wide?.at(0)).toEqual({ id: "verdict", cols: 5, span: 4, x: 1, y: 0 });
		// The second says nothing, so it counts in three: its place doesn't mean anything in this list.
		expect(mixed.wide?.at(1)).toEqual({ id: "savings", cols: 5 });
	});

	it("drops a width or a place that doesn't fit the columns it counts in", () => {
		const cleaned = cleanDashboardLayout({
			wide: [
				{ id: "verdict", span: 5, x: 0, y: 0 },
				{ id: "savings", span: 4, x: 0, y: 5 },
				{ id: "chart", span: 2, x: 0, y: 9, cols: 3 },
			],
		});
		// Counting in three: five and four are too wide for the grid; a count that isn't 5 reads as three.
		expect(cleaned.wide).toEqual([
			{ id: "verdict", x: 0, y: 0 },
			{ id: "savings", x: 0, y: 5 },
			{ id: "chart", span: 2, x: 0, y: 9 },
		]);
		const five = cleanDashboardLayout({
			wide: [
				{ id: "savings", span: 4, x: 1, y: 0, cols: 5 },
				{ id: "chart", span: 2, x: 0, y: 9, cols: 5 },
				{ id: "envelopes", span: 5, x: 1, y: 9, cols: 5 },
			],
		});
		// Four wide at column 1 fits in five; two is under the chart's least of three there; five wide at column 1 runs off.
		expect(five.wide).toEqual([
			{ id: "savings", span: 4, x: 1, y: 0, cols: 5 },
			{ id: "chart", x: 0, y: 9, cols: 5 },
			{ id: "envelopes", span: 5, cols: 5 },
		]);
	});

	it("does not call a layout customized because it is shown on another count of columns", () => {
		const usual3 = dashboardLayoutFor("admin", "wide", undefined, undefined, 3);
		expect(isUsualLayout("admin", "wide", usual3, 3)).toBe(true);
		const usual5 = dashboardLayoutFor("admin", "wide", undefined, undefined, 5);
		expect(isUsualLayout("admin", "wide", usual5, 5)).toBe(true);
		// A saved layout that is the usual three-column one reads as the usual one on five too.
		const saved3 = must(setWidgetSpan(usual3, "wide", "savings", 2, 3));
		const back = must(
			setWidgetSpan(
				dashboardLayoutFor("admin", "wide", { wide: saved3.entries }, undefined, 3),
				"wide",
				"savings",
				1,
				3,
			),
		);
		const onFive = dashboardLayoutFor("admin", "wide", { wide: back.entries }, undefined, 5);
		expect(isUsualLayout("admin", "wide", onFive, 5)).toBe(true);
	});

	it("edits on five columns with five-column limits", () => {
		const home = dashboardLayoutFor("admin", "wide", undefined, undefined, 5);
		expect(setWidgetSpan(home, "wide", "chart", 2, 5)).toMatchObject({
			ok: false,
			kind: "refused",
			words: "Balance chart needs at least 3 columns.",
		});
		expect(setWidgetSpan(home, "wide", "chart", 3, 5).ok).toBe(true);
		const wider = must(setWidgetSpan(home, "wide", "savings", 4, 5));
		expect(wider.words).toBe("Savings is now 4 columns wide.");
		const hidden = must(hideWidget(home, "wide", "owed-to-family", 5));
		expect(hidden.words).toBe("Owed to family hidden. Add it back from Hidden cards or press Undo.");
		const shown = must(
			addWidget(
				dashboardLayoutFor("admin", "wide", { wide: hidden.entries }, undefined, 5),
				"wide",
				"owed-to-family",
				5,
			),
		);
		expect(shown.entries.find((e) => e.id === "owed-to-family")?.hidden).toBeUndefined();
		const tall = must(setWidgetRows(home, "wide", "savings", 8, 5));
		expect(tall.entries.find((e) => e.id === "savings")?.h).toBe(8);
	});

	it("takes a drag on five columns through the five-column clamp", () => {
		const home = dashboardLayoutFor("admin", "wide", undefined, undefined, 5);
		const raw = [{ id: "savings", x: 4, y: 40, w: 3, h: 5 }];
		const edit = must(applyGridChange(home, "wide", "savings", raw, {}, 5));
		const savings = dashboardLayoutFor("admin", "wide", { wide: edit.entries }, undefined, 5).find(
			(w) => w.id === "savings",
		);
		// Three wide can't start at column 4 on five columns: it is held inside the grid.
		expect(savings === undefined ? 99 : savings.x + savings.span).toBeLessThanOrEqual(5);
	});
});

describe("the months the Last few months card shows", () => {
	it("starts at three on a phone and six on a wide screen", () => {
		expect([usualMonths("phone"), usualMonths("wide")]).toEqual([3, 6]);
		expect(usualShow("phone").months).toBe(3);
		expect(usualShow("wide").months).toBe(6);
		expect(place(dashboardLayout("admin", "phone"), "insights-trend").show.months).toBe(3);
		expect(place(dashboardLayout("admin", "wide"), "insights-trend").show.months).toBe(6);
	});

	it("saves only a choice that isn't the screen's usual, and reads it back", () => {
		for (const mode of ["phone", "wide"] as const) {
			const home = dashboardLayoutFor("admin", mode, undefined);
			const other = mode === "phone" ? 6 : 3;
			const edit = must(setWidgetShow(home, mode, "insights-trend", { months: other }));
			expect(edit.words).toBe(`Last few months now shows the last ${String(other)} months.`);
			expect(edit.entries.find((e) => e.id === "insights-trend")?.months).toBe(other);
			const back = dashboardLayoutFor("admin", mode, { [mode]: edit.entries });
			expect(place(back, "insights-trend").show.months).toBe(other);
			// Back to the usual one stores nothing.
			const usual = must(setWidgetShow(back, mode, "insights-trend", { months: usualMonths(mode) }));
			expect(usual.entries.find((e) => e.id === "insights-trend")?.months).toBeUndefined();
		}
	});

	it("keeps each screen's choice to itself", () => {
		const phone = must(
			setWidgetShow(dashboardLayoutFor("admin", "phone", undefined), "phone", "insights-trend", {
				months: 12,
			}),
		);
		const saved = { phone: phone.entries };
		expect(place(dashboardLayoutFor("admin", "phone", saved), "insights-trend").show.months).toBe(12);
		expect(place(dashboardLayoutFor("admin", "wide", saved), "insights-trend").show.months).toBe(6);
	});

	it("says nothing changed for the months it already has, or on a card that has none", () => {
		const home = dashboardLayoutFor("admin", "phone", undefined);
		expect(setWidgetShow(home, "phone", "insights-trend", { months: 3 })).toEqual({
			ok: false,
			kind: "same",
		});
		expect(setWidgetShow(home, "phone", "savings", { months: 12 })).toEqual({ ok: false, kind: "same" });
	});

	it("drops a month count a card doesn't offer, and the usual one", () => {
		const cleaned = cleanDashboardLayout({
			phone: [
				{ id: "insights-trend", months: 4 },
				{ id: "savings", months: 12 },
			],
			wide: [{ id: "insights-trend", months: 6 }],
		});
		expect(cleaned.phone?.at(0)).toEqual({ id: "insights-trend" });
		expect(cleaned.wide?.at(0)).toEqual({ id: "insights-trend" });
		expect(cleanDashboardLayout({ phone: [{ id: "insights-trend", months: 6 }] }).phone?.at(0)).toEqual({
			id: "insights-trend",
			months: 6,
		});
	});
});

describe("the edges of what a stored layout may hold", () => {
	const only = (entry: Record<string, unknown>) => cleanDashboardLayout({ wide: [entry] }).wide?.[0];

	it("keeps a height at exactly the least a card needs, and one row under it falls back to the usual", () => {
		const least = rowsOf("savings").min;
		expect(only({ id: "savings", h: least })).toMatchObject({ h: least });
		expect(only({ id: "savings", h: least - 1 })?.h).toBeUndefined();
	});

	it("keeps a place that ends exactly at the right edge, on three columns and on five, and drops one a column past it", () => {
		expect(only({ id: "savings", span: 1, x: 2, y: 0 })).toMatchObject({ x: 2, y: 0 });
		expect(only({ id: "savings", span: 1, x: 3, y: 0 })?.x).toBeUndefined();
		expect(only({ id: "savings", cols: 5, span: 1, x: 4, y: 0 })).toMatchObject({ x: 4, y: 0, cols: 5 });
		expect(only({ id: "savings", cols: 5, span: 1, x: 5, y: 0 })?.x).toBeUndefined();
	});

	it("keeps the lowest row a place may name and drops the one below it", () => {
		expect(only({ id: "savings", span: 1, x: 0, y: MAX_ROW })).toMatchObject({ y: MAX_ROW });
		expect(only({ id: "savings", span: 1, x: 0, y: MAX_ROW + 1 })?.y).toBeUndefined();
	});

	it("keeps a place only where the card was made on the columns the list counts in", () => {
		// A card saved on five columns inside a list that counts in three has no usable width or place.
		const list = cleanDashboardLayout({
			wide: [
				{ id: "verdict", x: 0, y: 0 },
				{ id: "savings", cols: 5, span: 1, x: 4, y: 0 },
			],
		}).wide;
		expect(list?.find((e) => e.id === "savings")).toEqual({ id: "savings" });
	});

	it("gives a hidden card no place, only the fact that it is hidden", () => {
		expect(only({ id: "savings", hidden: true, span: 1, x: 0, y: 0 })).toEqual({
			id: "savings",
			span: 1,
			hidden: true,
		});
		expect(only({ id: "savings", hidden: false, span: 1, x: 0, y: 0 })).toEqual({
			id: "savings",
			span: 1,
			x: 0,
			y: 0,
		});
	});
});

describe("when a saved list is laid out by its places", () => {
	it("flows a phone's list in one column even when its entries carry places", () => {
		const saved = {
			phone: [
				{ id: "verdict", x: 0, y: 0 },
				{ id: "savings", x: 2, y: 9 },
				{ id: "add-charge", x: 1, y: 3 },
			],
		};
		const layout = dashboardLayoutFor("admin", "phone", saved);
		expect(layout.filter((w) => w.shown && !w.hidden).every((w) => w.x === 0)).toBe(true);
	});

	it("flows a wide list when one of the cards it knows has no place", () => {
		const withOnePlace = dashboardLayoutFor("admin", "wide", {
			wide: [
				{ id: "savings", span: 1, x: 2, y: 0 },
				{ id: "add-charge", span: 1 },
			],
		});
		const withNone = dashboardLayoutFor("admin", "wide", {
			wide: [
				{ id: "savings", span: 1 },
				{ id: "add-charge", span: 1 },
			],
		});
		expect(rects(withOnePlace)).toEqual(rects(withNone));
	});

	it("lays a wide list out by its places even when only one card is known", () => {
		const layout = dashboardLayoutFor("admin", "wide", { wide: [{ id: "savings", span: 1, x: 2, y: 0 }] });
		expect(place(layout, "savings")).toMatchObject({ x: 2 });
		// And a list that knows no card at all is flowed as it always was.
		const flowedOnly = dashboardLayoutFor("admin", "wide", { wide: [{ id: "no-such-card", x: 2, y: 0 }] });
		expect(rects(flowedOnly)).toEqual(rects(dashboardLayoutFor("admin", "wide", undefined)));
	});
});

describe("showing a card that has to be wider than its share, at the edge of the row", () => {
	it("keeps a card at its least width on the narrow grid, and moves it left so it still fits", () => {
		const wide = (id: MovableWidgetId) => ({ ...limitsAt(3)(id), minW: 3 });
		const mapped = mapColumns([g("savings", 2, 0, 2, 5)], 5, 3, wide);
		expect(mapped).toEqual([g("savings", 0, 0, 3, 5)]);
	});

	it("does not let a card grow past the most it may be on the narrow grid", () => {
		const narrow = (id: MovableWidgetId) => ({ ...limitsAt(3)(id), minW: 1, maxW: 2 });
		expect(mapColumns([g("savings", 0, 0, 5, 5)], 5, 3, narrow)).toEqual([g("savings", 0, 0, 2, 5)]);
	});

	it("does not widen a card that is a column wide when it maps to fewer columns", () => {
		expect(mapColumns([g("savings", 0, 0, 1, 5)], 5, 3)).toEqual([g("savings", 0, 0, 1, 5)]);
	});
});
