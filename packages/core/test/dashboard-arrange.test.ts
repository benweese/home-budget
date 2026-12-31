import { describe, expect, it } from "vitest";
import {
	addWidget,
	ARRANGE_WORDS,
	cleanDashboardLayout,
	cleanDashboardOrder,
	dashboardLayout,
	dashboardLayoutFor,
	hiddenCards,
	hideWidget,
	isMovableWidget,
	isUsualLayout,
	minSpanOf,
	MOVABLE_WIDGETS,
	movableOrder,
	moveWidgetStep,
	sameOrder,
	setWidgetShow,
	setWidgetSpan,
	settingsKindOf,
	withStoredMode,
	spansOf,
	spanWords,
	startsHidden,
	startsHiddenFor,
	tilesShown,
	TILE_CHOICES,
	usualSpan,
	widgetPlace,
	widgetTitle,
	type DashboardMode,
	type DashboardWidget,
	type LayoutEdit,
	type MovableWidgetId,
	type StoredEntry,
	type StoredLayout,
} from "../src/index.ts";

const ids = (layout: readonly DashboardWidget[]) => layout.map((w) => w.id);
const seen = (layout: readonly DashboardWidget[]) =>
	layout.filter((w) => w.shown && !w.hidden && isMovableWidget(w.id)).map((w) => w.id);
const WIDE_USUAL = [
	"verdict",
	"job-health",
	"flags",
	"tiles",
	"savings",
	"owed-to-family",
	"add-charge",
	"chart",
	"envelopes",
	"net-worth",
	"insights-highlights",
	"insights-month",
	"insights-envelopes",
	"insights-stores",
	"insights-trend",
	"insights-tags",
	"year-review",
	"week-ahead",
] as const;
/** The Insights widgets, in the order the app lays them out (after everything else). */
const INSIGHTS = [
	"insights-highlights",
	"insights-month",
	"insights-envelopes",
	"insights-stores",
	"insights-trend",
	"insights-tags",
	"year-review",
	"week-ahead",
] as const;
const PHONE_USUAL = [
	"verdict",
	"job-health",
	"flags",
	"tiles",
	"savings",
	"owed-to-family",
	"chart",
	"envelopes",
	"add-charge",
	"net-worth",
	"insights-highlights",
	"insights-month",
	"insights-envelopes",
	"insights-stores",
	"insights-trend",
	"insights-tags",
	"year-review",
	"week-ahead",
] as const;

const layoutOf = (mode: DashboardMode, saved?: StoredLayout, role: "admin" | "member" = "admin") =>
	dashboardLayoutFor(role, mode, saved);
/** A full saved list: these cards first in this order, then the rest as the app has them, each with its overrides. */
const full = (
	mode: DashboardMode,
	first: readonly MovableWidgetId[],
	over: Partial<Record<MovableWidgetId, Omit<StoredEntry, "id">>> = {},
): StoredEntry[] =>
	[...first, ...movableOrder(layoutOf(mode)).filter((id) => !first.includes(id))].map((id) => ({
		id,
		...over[id],
	}));
/** Applies an edit that must have worked and reads the layout it stores back. */
function applied(mode: DashboardMode, edit: LayoutEdit, role: "admin" | "member" = "admin") {
	if (!edit.ok) throw new Error(`edit refused: ${JSON.stringify(edit)}`);
	return {
		layout: dashboardLayoutFor(role, mode, { [mode]: edit.entries }),
		words: edit.words,
		entries: edit.entries,
	};
}
const must = (edit: LayoutEdit) => {
	if (!edit.ok) throw new Error("not ok");
	return edit;
};

describe("which cards move, and how wide they may be", () => {
	it("names every movable card, in the phone layout's order", () => {
		expect(MOVABLE_WIDGETS.map((w) => w.id)).toEqual(PHONE_USUAL);
		expect(movableOrder(layoutOf("phone"))).toEqual(PHONE_USUAL);
		expect(movableOrder(layoutOf("wide"))).toEqual(WIDE_USUAL);
		expect(movableOrder(layoutOf("wide", undefined, "member"))).toEqual(WIDE_USUAL);
	});

	it("leaves the reserved spots and the card that draws nothing of its own where they are", () => {
		for (const id of ["ask-bob", "needs-note"] as const) expect(isMovableWidget(id)).toBe(false);
		expect(isMovableWidget("flags")).toBe(true);
		expect(isMovableWidget("chart")).toBe(true);
		expect(isMovableWidget("nope")).toBe(false);
	});

	it("names a card by its title, and one that doesn't move by its id", () => {
		expect(widgetTitle("tiles")).toBe("At a glance");
		expect(widgetTitle("job-health")).toBe("Bank status");
		expect(widgetTitle("flags")).toBe("To do");
		expect(widgetTitle("ask-bob")).toBe("ask-bob");
	});

	it("gives the chart a two-column minimum and every other card one", () => {
		for (const { id } of MOVABLE_WIDGETS) expect(minSpanOf(id)).toBe(id === "chart" ? 2 : 1);
		expect(spansOf("chart")).toEqual([2, 3]);
		expect(spansOf("savings")).toEqual([1, 2, 3]);
		expect(spanWords(1)).toBe("1 column");
		expect(spanWords(3)).toBe("3 columns");
	});

	it("takes a card's usual width from the screen: a third or all of a wide one, one column on a phone", () => {
		expect(usualSpan("savings", "wide")).toBe(1);
		expect(usualSpan("chart", "wide")).toBe(3);
		expect(usualSpan("chart", "phone")).toBe(1);
		expect(startsHidden("owed-to-family", "phone")).toBe(true);
		expect(startsHidden("owed-to-family", "wide")).toBe(false);
		expect(startsHidden("chart", "phone")).toBe(false);
	});

	it("keeps the tile list in step with the tiles' own words", () => {
		expect(TILE_CHOICES.map((t) => t.label)).toEqual([
			"Checking today",
			"Scariest day",
			"Next payday",
			"Mortgage",
		]);
	});
});

describe("what is stored", () => {
	it("keeps known cards once each in the order stored, and leaves out what it can't read", () => {
		const stored = cleanDashboardLayout({
			wide: [
				{ id: "chart", span: 2, hidden: true, tiles: ["checking"], chartDays: 30 },
				{ id: "nope" },
				{ id: "savings", span: 3 },
				{ id: "chart" },
				{ id: "flags" },
				7,
				{ id: "tiles", span: 5, tiles: ["scariest", "checking", "nope"], chartDays: 45, hidden: false },
			],
			phone: "no",
			other: 1,
		});
		expect(stored).toEqual({
			wide: [
				{ id: "chart", span: 2, hidden: true, tiles: ["checking"], chartDays: 30 },
				{ id: "savings", span: 3 },
				{ id: "flags" },
				{ id: "tiles", tiles: ["checking", "scariest"] },
			],
		});
	});

	it("drops a width under the card's minimum, all four tiles (that is the usual), 90 days (the usual) and no tiles at all", () => {
		expect(
			cleanDashboardLayout({
				phone: [
					{ id: "chart", span: 1, chartDays: 90 },
					{ id: "tiles", tiles: ["checking", "scariest", "next-payday", "mortgage"] },
					{ id: "savings", tiles: [] },
				],
			}),
		).toEqual({ phone: [{ id: "chart" }, { id: "tiles" }, { id: "savings" }] });
	});

	it("reads anything that isn't a layout as not customized", () => {
		for (const stored of [
			undefined,
			null,
			"x",
			7,
			[],
			{ wide: [] },
			{ wide: [{ id: "nope" }] },
			{ wide: "no" },
		]) {
			expect(cleanDashboardLayout(stored)).toEqual({});
		}
	});

	it("reads the old single order as known ids, once each", () => {
		expect(cleanDashboardOrder(["chart", "verdict", "chart", "savings", "flags", 3])).toEqual([
			"chart",
			"verdict",
			"savings",
			"flags",
		]);
		expect(cleanDashboardOrder("chart")).toEqual([]);
		expect(cleanDashboardOrder(undefined)).toEqual([]);
	});
});

describe("replacing one screen's saved list", () => {
	const wide: StoredEntry[] = [{ id: "chart" }, { id: "verdict", hidden: true }];
	const phone: StoredEntry[] = [{ id: "savings" }];

	it("sets one screen's list and keeps the other's", () => {
		expect(withStoredMode({}, "wide", wide)).toEqual({ wide });
		expect(withStoredMode({ wide }, "phone", phone)).toEqual({ wide, phone });
		expect(withStoredMode({ wide, phone }, "wide", [{ id: "tiles" }])).toEqual({
			wide: [{ id: "tiles" }],
			phone,
		});
		expect(withStoredMode({ wide, phone }, "phone", [{ id: "tiles" }])).toEqual({
			wide,
			phone: [{ id: "tiles" }],
		});
	});

	it("null takes the screen's list away, and a list with nothing usable does too", () => {
		expect(withStoredMode({ wide, phone }, "wide", null)).toEqual({ phone });
		expect(withStoredMode({ wide, phone }, "phone", null)).toEqual({ wide });
		expect(withStoredMode({ wide }, "wide", null)).toEqual({});
		expect(withStoredMode({ wide }, "wide", [{ id: "nope" } as never])).toEqual({});
	});
});

describe("which cards have settings", () => {
	it("is At a glance (its tiles), the balance chart (its days) and Last few months (its months), and no other", () => {
		expect(MOVABLE_WIDGETS.map((w) => [w.id, settingsKindOf(w.id)])).toEqual([
			["verdict", undefined],
			["job-health", undefined],
			["flags", undefined],
			["tiles", "tiles"],
			["savings", undefined],
			["owed-to-family", undefined],
			["chart", "chart"],
			["envelopes", undefined],
			["add-charge", undefined],
			["net-worth", undefined],
			...INSIGHTS.map((id) => [id, id === "insights-trend" ? "months" : undefined]),
		]);
	});
});

describe("applying a layout", () => {
	it("with nothing saved is the app's own, for each screen and role", () => {
		for (const mode of ["wide", "phone"] as const) {
			for (const role of ["admin", "member"] as const) {
				expect(dashboardLayoutFor(role, mode, undefined)).toEqual(dashboardLayout(role, mode));
				expect(dashboardLayoutFor(role, mode, {})).toEqual(dashboardLayout(role, mode));
			}
		}
	});

	it("seeds the order of both screens from the old single order until a screen is customized", () => {
		const old = ["chart", "verdict"];
		// A card missing from the old list follows the one before it in the app's own order.
		const seeded = [
			"chart",
			"envelopes",
			"net-worth",
			...INSIGHTS,
			"verdict",
			"job-health",
			"flags",
			"tiles",
			"savings",
			"owed-to-family",
			"add-charge",
		];
		expect(movableOrder(dashboardLayoutFor("admin", "wide", undefined, old))).toEqual(seeded);
		expect(movableOrder(dashboardLayoutFor("admin", "phone", undefined, old))).toEqual([
			"chart",
			"envelopes",
			"add-charge",
			"net-worth",
			...INSIGHTS,
			"verdict",
			"job-health",
			"flags",
			"tiles",
			"savings",
			"owed-to-family",
		]);
		// Once the phone is customized the old order no longer seeds it; the wide screen still takes it.
		const saved: StoredLayout = { phone: full("phone", ["savings"]) };
		expect(movableOrder(dashboardLayoutFor("admin", "phone", saved, old)).at(0)).toBe("savings");
		expect(movableOrder(dashboardLayoutFor("admin", "wide", saved, old)).at(0)).toBe("chart");
	});

	it("puts the saved order, widths, hidden flags and settings on the cards, and leaves the reserved places where they are", () => {
		const saved: StoredLayout = {
			wide: full("wide", ["chart", "verdict", "tiles", "savings"], {
				chart: { span: 2 },
				verdict: { hidden: true },
				tiles: { tiles: ["checking", "mortgage"] },
				savings: { span: 3 },
			}),
		};
		const usual = layoutOf("wide");
		const mine = layoutOf("wide", saved);
		expect(movableOrder(mine).slice(0, 4)).toEqual(["chart", "verdict", "tiles", "savings"]);
		const by = (id: string) => mine.find((w) => w.id === id);
		expect(by("chart")).toMatchObject({ span: 2, hidden: false });
		expect(by("verdict")).toMatchObject({ span: 3, hidden: true });
		expect(by("tiles")?.show.tiles).toEqual(["checking", "mortgage"]);
		expect(by("savings")?.span).toBe(3);
		// Cards left out of the list are in the app's own state, and each reserved place keeps its index.
		expect(by("owed-to-family")).toMatchObject({ span: 1, hidden: false });
		for (const id of ["needs-note", "ask-bob"] as const) {
			expect(mine.findIndex((w) => w.id === id)).toBe(usual.findIndex((w) => w.id === id));
		}
		expect(mine.map((w) => w.shown)).toEqual(usual.map((w) => w.shown));
	});

	it("takes a saved screen's list alone: the other screen is untouched", () => {
		const saved: StoredLayout = { wide: [{ id: "chart", hidden: true }] };
		expect(layoutOf("phone", saved)).toEqual(layoutOf("phone"));
	});

	it("keeps a phone to one column whatever width was stored, and a shown Owed to family shown", () => {
		const saved: StoredLayout = {
			phone: full("phone", ["savings", "owed-to-family"], { savings: { span: 3 } }),
		};
		const mine = layoutOf("phone", saved);
		expect(mine.every((w) => w.span === 1)).toBe(true);
		expect(mine.find((w) => w.id === "owed-to-family")?.hidden).toBe(false);
		// Left out of a saved phone list, it is the app's own again: hidden.
		expect(
			layoutOf("phone", { phone: [{ id: "savings" }] }).find((w) => w.id === "owed-to-family")?.hidden,
		).toBe(true);
	});

	it("says a card that is new (not in the saved list) goes after the card it follows in the app's own layout", () => {
		const saved: StoredLayout = { wide: [{ id: "chart" }, { id: "verdict" }, { id: "tiles" }] };
		expect(movableOrder(layoutOf("wide", saved))).toEqual([
			"chart",
			"envelopes",
			"net-worth",
			...INSIGHTS,
			"verdict",
			"job-health",
			"flags",
			"tiles",
			"savings",
			"owed-to-family",
			"add-charge",
		]);
	});

	it("is the same for the member, whose layout is the same cards (Flags is on for both)", () => {
		const saved: StoredLayout = { wide: full("wide", ["add-charge"]) };
		const member = layoutOf("wide", saved, "member");
		expect(movableOrder(member).at(0)).toBe("add-charge");
		expect(ids(member)).toContain("flags");
		expect(movableOrder(layoutOf("wide", undefined, "member"))).toEqual(WIDE_USUAL);
	});
});

describe("whether a layout is the usual one", () => {
	it("is true for the app's own and false once anything differs: order, width, hidden, tiles or days", () => {
		for (const mode of ["wide", "phone"] as const) {
			expect(isUsualLayout("admin", mode, layoutOf(mode))).toBe(true);
		}
		const changed: readonly [DashboardMode, StoredLayout][] = [
			["wide", { wide: full("wide", ["chart"]) }],
			["wide", { wide: full("wide", [], { savings: { span: 2 } }) }],
			["wide", { wide: full("wide", [], { savings: { hidden: true } }) }],
			["wide", { wide: full("wide", [], { tiles: { tiles: ["checking"] } }) }],
			["wide", { wide: full("wide", [], { chart: { chartDays: 60 } }) }],
			["phone", { phone: full("phone", []) }],
			[
				"phone",
				{
					phone: full("phone", ["owed-to-family"], {
						"owed-to-family": { hidden: true },
						tiles: { chartDays: 30 },
					}),
				},
			],
		];
		for (const [mode, saved] of changed) {
			expect(isUsualLayout("admin", mode, layoutOf(mode, saved)), JSON.stringify(saved)).toBe(false);
		}
	});

	it("is true when a saved list says the same as the app's own", () => {
		const own = layoutOf("wide");
		const explicit: StoredLayout = {
			wide: own.flatMap((w) =>
				isMovableWidget(w.id) ? [w.hidden ? { id: w.id, hidden: true as const } : { id: w.id }] : [],
			),
		};
		expect(isUsualLayout("admin", "wide", layoutOf("wide", explicit))).toBe(true);
		// The phone's own Owed to family is hidden; saying so is the usual layout too.
		const phone: StoredLayout = {
			phone: layoutOf("phone").flatMap((w) =>
				isMovableWidget(w.id) ? [w.hidden ? { id: w.id, hidden: true as const } : { id: w.id }] : [],
			),
		};
		expect(isUsualLayout("admin", "phone", layoutOf("phone", phone))).toBe(true);
	});
});

describe("where a card sits, what is hidden and what a card shows", () => {
	it("counts only the cards drawn: a hidden card has no place", () => {
		const mine = layoutOf("phone");
		expect(widgetPlace(mine, "verdict")).toEqual({ position: 1, total: 10, words: "1 of 10" });
		expect(widgetPlace(mine, "add-charge")?.words).toBe("8 of 10");
		expect(widgetPlace(mine, "owed-to-family")).toBeUndefined();
		expect(widgetPlace(mine, "ask-bob")).toBeUndefined();
	});

	it("lists the hidden cards in the order they sit, each by title", () => {
		expect(hiddenCards(layoutOf("phone")).map((c) => c.id)).toEqual(["owed-to-family", ...INSIGHTS.slice(1)]);
		expect(hiddenCards(layoutOf("phone")).at(0)).toEqual({ id: "owed-to-family", title: "Owed to family" });
		expect(hiddenCards(layoutOf("wide")).map((c) => c.id)).toEqual(INSIGHTS.slice(1));
		const saved: StoredLayout = {
			wide: [
				{ id: "chart", hidden: true },
				{ id: "savings", hidden: true },
			],
		};
		const notInsights = (c: { id: string }) =>
			!c.id.startsWith("insights-") && c.id !== "year-review" && c.id !== "week-ahead";
		expect(
			hiddenCards(layoutOf("wide", saved))
				.filter(notInsights)
				.map((c) => c.id),
		).toEqual(
			["savings", "chart"].sort(
				(a, b) =>
					movableOrder(layoutOf("wide", saved)).indexOf(a as MovableWidgetId) -
					movableOrder(layoutOf("wide", saved)).indexOf(b as MovableWidgetId),
			),
		);
	});

	it("draws only the tiles asked for, in the tiles' own order", () => {
		const tiles = TILE_CHOICES.map((t) => ({ id: t.id, label: t.label }));
		const mine = layoutOf("wide", { wide: [{ id: "tiles", tiles: ["mortgage", "checking"] }] });
		const show = mine.find((w) => w.id === "tiles")?.show;
		if (show === undefined) throw new Error("no tiles card");
		expect(tilesShown(tiles, show).map((t) => t.id)).toEqual(["checking", "mortgage"]);
		expect(tilesShown(tiles, layoutOf("wide")[0]?.show ?? show)).toHaveLength(4);
	});
});

describe("moving a card", () => {
	const wide = layoutOf("wide");

	it("moves a card one place up or down among the cards drawn, and says where it went", () => {
		const down = applied("wide", moveWidgetStep(wide, "wide", "savings", 1));
		expect(seen(down.layout)).toEqual([
			"verdict",
			"job-health",
			"flags",
			"tiles",
			"owed-to-family",
			"savings",
			"add-charge",
			"chart",
			"envelopes",
			"net-worth",
			"insights-highlights",
		]);
		expect(down.words).toBe("Moved Savings down. It is now 6 of 11, in column 2.");
		const up = applied("wide", moveWidgetStep(wide, "wide", "savings", -1));
		expect(up.words).toBe("Moved Savings up. It is now 4 of 11, in column 1.");
		expect(seen(up.layout).slice(0, 5)).toEqual(["verdict", "job-health", "flags", "savings", "tiles"]);
	});

	it("says so at either end and saves nothing", () => {
		expect(moveWidgetStep(wide, "wide", "verdict", -1)).toEqual({
			ok: false,
			kind: "end",
			words: "Verdict is already first.",
		});
		expect(moveWidgetStep(wide, "wide", "insights-highlights", 1)).toEqual({
			ok: false,
			kind: "end",
			words: "Highlights is already last.",
		});
	});

	it("steps over a hidden card: one place is one place among the cards drawn", () => {
		const phone = layoutOf("phone");
		// Owed to family sits between Savings and the chart but is hidden: Savings goes below the chart in one step.
		const down = applied("phone", moveWidgetStep(phone, "phone", "savings", 1));
		expect(seen(down.layout).slice(3, 6)).toEqual(["tiles", "chart", "savings"]);
		expect(down.words).toBe("Moved Savings down. It is now 6 of 10.");
	});

	it("does nothing for a card that isn't drawn", () => {
		expect(moveWidgetStep(layoutOf("phone"), "phone", "owed-to-family", 1)).toEqual({
			ok: false,
			kind: "same",
		});
	});

	it("keeps the other settings of the card it moves", () => {
		const start = layoutOf("wide", { wide: [{ id: "savings", span: 2 }] });
		const moved = applied("wide", moveWidgetStep(start, "wide", "savings", -1));
		expect(moved.layout.find((w) => w.id === "savings")?.span).toBe(2);
	});
});

describe("giving a card a width", () => {
	const wide = layoutOf("wide");

	it("sets the width and says it", () => {
		const done = applied("wide", setWidgetSpan(wide, "wide", "savings", 3));
		expect(done.layout.find((w) => w.id === "savings")?.span).toBe(3);
		expect(done.words).toBe("Savings is now 3 columns wide.");
		expect(applied("wide", setWidgetSpan(wide, "wide", "tiles", 1)).words).toBe(
			"At a glance is now 1 column wide.",
		);
	});

	it("stores only a width that isn't the card's usual one", () => {
		const done = must(setWidgetSpan(wide, "wide", "savings", 2));
		expect(done.entries.find((e) => e.id === "savings")).toMatchObject({ id: "savings", span: 2 });
		expect(done.entries.find((e) => e.id === "chart")).not.toHaveProperty("span");
	});

	it("refuses a width under the card's minimum, and says why", () => {
		expect(setWidgetSpan(wide, "wide", "chart", 1)).toEqual({
			ok: false,
			kind: "refused",
			words: "Balance chart needs at least 2 columns.",
		});
	});

	it("changes nothing for the width it already has, on a phone, or for a card it doesn't know", () => {
		expect(setWidgetSpan(wide, "wide", "savings", 1)).toEqual({ ok: false, kind: "same" });
		expect(setWidgetSpan(layoutOf("phone"), "phone", "savings", 2)).toEqual({ ok: false, kind: "same" });
		expect(setWidgetSpan([], "wide", "savings", 2)).toEqual({ ok: false, kind: "same" });
	});
});

describe("hiding and adding a card", () => {
	const wide = layoutOf("wide");

	it("hides a card, which then has no place and is offered under Hidden cards", () => {
		const done = applied("wide", hideWidget(wide, "wide", "savings"));
		expect(done.words).toBe("Savings hidden. Add it back from Hidden cards or press Undo.");
		expect(seen(done.layout)).not.toContain("savings");
		expect(hiddenCards(done.layout).map((c) => c.id)).toEqual(["savings", ...INSIGHTS.slice(1)]);
		expect(widgetPlace(done.layout, "chart")?.words).toBe("7 of 10");
	});

	it("keeps the card's width and settings while it is hidden", () => {
		const start = layoutOf("wide", { wide: [{ id: "tiles", span: 2, tiles: ["checking"] }] });
		const hid = applied("wide", hideWidget(start, "wide", "tiles"));
		const back = applied("wide", addWidget(hid.layout, "wide", "tiles"));
		const tiles = back.layout.find((w) => w.id === "tiles");
		expect(tiles).toMatchObject({ span: 2, hidden: false });
		expect(tiles?.show.tiles).toEqual(["checking"]);
	});

	it("adds a hidden card back at the end, and says where it is", () => {
		const hid = applied("wide", hideWidget(wide, "wide", "savings"));
		const back = applied("wide", addWidget(hid.layout, "wide", "savings"));
		// The first free place for its size: the gap its hiding left (nothing else moved).
		expect(seen(back.layout)).toEqual(seen(wide));
		expect(back.words).toBe("Added Savings. It is now 5 of 11, in column 1.");
		expect(hiddenCards(back.layout).map((c) => c.id)).toEqual(INSIGHTS.slice(1));
	});

	it("adds the phone's Owed to family, which the app starts without", () => {
		const phone = layoutOf("phone");
		const done = applied("phone", addWidget(phone, "phone", "owed-to-family"));
		expect(seen(done.layout).at(-1)).toBe("owed-to-family");
		expect(done.words).toBe("Added Owed to family. It is now 11 of 11.");
		expect(done.entries.find((e) => e.id === "owed-to-family")).toEqual({ id: "owed-to-family" });
		expect(isUsualLayout("admin", "phone", done.layout)).toBe(false);
	});

	it("keeps the last card drawn, and does nothing for a card that is already hidden, already shown or not there", () => {
		let layout = wide;
		for (const id of seen(wide).slice(1))
			layout = applied("wide", hideWidget(layout, "wide", id as MovableWidgetId)).layout;
		expect(seen(layout)).toEqual(["verdict"]);
		expect(hideWidget(layout, "wide", "verdict")).toEqual({
			ok: false,
			kind: "refused",
			words: "Verdict is the last card, so it stays.",
		});
		expect(hideWidget(layout, "wide", "chart")).toEqual({ ok: false, kind: "same" });
		expect(addWidget(layout, "wide", "verdict")).toEqual({ ok: false, kind: "same" });
		expect(addWidget([], "wide", "verdict")).toEqual({ ok: false, kind: "same" });
		expect(hideWidget([], "wide", "verdict")).toEqual({ ok: false, kind: "same" });
	});

	it("puts a card back where it is when nothing else is drawn", () => {
		const only = layoutOf("wide").map((w) =>
			isMovableWidget(w.id) ? { ...w, hidden: w.id !== "verdict" } : w,
		);
		const back = applied("wide", addWidget(only, "wide", "chart"));
		expect(seen(back.layout)).toEqual(["verdict", "chart"]);
	});
});

describe("what a card shows", () => {
	const wide = layoutOf("wide");

	it("shows the tiles asked for, in the tiles' own order, and says how many", () => {
		const done = applied("wide", setWidgetShow(wide, "wide", "tiles", { tiles: ["mortgage", "checking"] }));
		expect(done.layout.find((w) => w.id === "tiles")?.show.tiles).toEqual(["checking", "mortgage"]);
		expect(done.words).toBe("At a glance now shows 2 tiles.");
		expect(applied("wide", setWidgetShow(wide, "wide", "tiles", { tiles: ["scariest"] })).words).toBe(
			"At a glance now shows 1 tile.",
		);
	});

	it("keeps at least one tile", () => {
		expect(setWidgetShow(wide, "wide", "tiles", { tiles: [] })).toEqual({
			ok: false,
			kind: "refused",
			words: "At a glance needs at least one tile.",
		});
	});

	it("changes nothing for the tiles it already shows or an unknown tile", () => {
		expect(
			setWidgetShow(wide, "wide", "tiles", { tiles: ["mortgage", "next-payday", "scariest", "checking"] }),
		).toEqual({
			ok: false,
			kind: "same",
		});
		expect(setWidgetShow(wide, "wide", "tiles", { tiles: ["nope" as never] })).toEqual({
			ok: false,
			kind: "refused",
			words: "At a glance needs at least one tile.",
		});
	});

	it("sets the days the chart covers", () => {
		const done = applied("wide", setWidgetShow(wide, "wide", "chart", { chartDays: 30 }));
		expect(done.layout.find((w) => w.id === "chart")?.show.chartDays).toBe(30);
		expect(done.words).toBe("The balance chart now covers the next 30 days.");
		expect(done.entries.find((e) => e.id === "chart")).toMatchObject({ id: "chart", chartDays: 30 });
		// Back to 90 stores nothing for it.
		const back = must(setWidgetShow(done.layout, "wide", "chart", { chartDays: 90 }));
		expect(back.entries.find((e) => e.id === "chart")).not.toHaveProperty("chartDays");
		expect(setWidgetShow(wide, "wide", "chart", { chartDays: 90 })).toEqual({ ok: false, kind: "same" });
	});

	it("changes nothing for a card that has no such setting, or isn't there", () => {
		expect(setWidgetShow(wide, "wide", "savings", { tiles: ["checking"] })).toEqual({
			ok: false,
			kind: "same",
		});
		expect(setWidgetShow(wide, "wide", "savings", { chartDays: 30 })).toEqual({ ok: false, kind: "same" });
		expect(setWidgetShow([], "wide", "tiles", { tiles: ["checking"] })).toEqual({ ok: false, kind: "same" });
	});
});

describe("saving an edit and reading it back", () => {
	it("gives the same layout and says nothing differs from the usual one when nothing was changed", () => {
		for (const mode of ["wide", "phone"] as const) {
			const own = layoutOf(mode);
			const step = must(moveWidgetStep(own, mode, "savings", -1));
			const read = dashboardLayoutFor("admin", mode, { [mode]: step.entries });
			expect(movableOrder(read)).toEqual(
				movableOrder(applied(mode, moveWidgetStep(own, mode, "savings", -1)).layout),
			);
			const stored: StoredEntry[] = step.entries;
			expect(cleanDashboardLayout({ [mode]: stored })).toEqual({ [mode]: stored });
		}
	});

	it("compares orders by their cards", () => {
		expect(sameOrder(["a", "b"], ["a", "b"])).toBe(true);
		expect(sameOrder(["a", "b"], ["b", "a"])).toBe(false);
		expect(sameOrder(["a"], ["a", "b"])).toBe(false);
	});

	it("has the words the page shows", () => {
		expect(ARRANGE_WORDS.open).toBe("Edit dashboard");
		expect(ARRANGE_WORDS.editing.phone).toContain("phone layout");
		expect(ARRANGE_WORDS.editing.wide).toContain("desktop layout");
	});
});

describe("who has a card on from the start", () => {
	it("is everyone for a card the table doesn't limit, and a phone-only start hides it on a phone for both", () => {
		expect(startsHiddenFor("savings", "wide")).toBe(false);
		expect(startsHiddenFor("owed-to-family", "wide")).toBe(false);
		expect(startsHiddenFor("owed-to-family", "phone")).toBe(true);
	});

	it("is everyone for Highlights, and nobody for the other four Insights cards", () => {
		for (const mode of ["wide", "phone"] as const) {
			expect(startsHiddenFor("insights-highlights", mode)).toBe(false);
			for (const id of INSIGHTS.slice(1)) expect(startsHiddenFor(id, mode)).toBe(true);
		}
	});

	it("leaves the old phone-only test as it was", () => {
		expect(startsHidden("owed-to-family", "phone")).toBe(true);
		expect(startsHidden("insights-month", "wide")).toBe(false);
	});

	it("shows an added Insights card where Add puts it, and a Member can add one", () => {
		const added = applied(
			"wide",
			addWidget(layoutOf("wide", undefined, "member"), "wide", "insights-trend"),
			"member",
		);
		expect(seen(added.layout)).toContain("insights-trend");
		expect(added.entries.find((e) => e.id === "insights-trend")?.hidden).toBeUndefined();
	});
});
