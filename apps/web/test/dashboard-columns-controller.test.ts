import { isMovableWidget, movableOrder, type DashboardMode, type GridColumns, type StoredEntry } from "@home-budget/core";
import { describe, expect, it } from "vitest";
import type { DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { createDashboardController } from "../src/pages/dashboard/dashboard-controller.ts";

// The dashboard on five columns, hiding straight from a card, and the months Last few months shows: the controller's side.

async function ready(
	columns: GridColumns = 3,
	options: MockOptions = { as: "admin" },
	wrap: (m: DataSource) => DataSource = (m) => m,
) {
	const mock = createMockDataSource(options);
	const source = wrap(mock);
	const ctrl = createDashboardController(source, () => "req", undefined, columns);
	await ctrl.start();
	return { ctrl, mock, source };
}
const homeOf = (ctrl: Awaited<ReturnType<typeof ready>>["ctrl"]) => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error("not ready");
	return state.home;
};
const widgetOf = (ctrl: Awaited<ReturnType<typeof ready>>["ctrl"], mode: DashboardMode, id: string) => {
	const widget = homeOf(ctrl).layouts[mode].find((w) => w.id === id);
	if (widget === undefined) throw new Error(`no ${id}`);
	return widget;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const saved = async (mock: DataSource) => (await mock.dashboardSnapshot()).dashboardLayout;

describe("five columns", () => {
	it("draws the wide layout on the columns the window has, and says which", async () => {
		const three = await ready(3);
		const five = await ready(5);
		expect(homeOf(three.ctrl).columns).toBe(3);
		expect(homeOf(five.ctrl).columns).toBe(5);
		expect(widgetOf(five.ctrl, "wide", "verdict").span).toBe(5);
		expect(widgetOf(three.ctrl, "wide", "verdict").span).toBe(3);
		// The phone is one column whatever the window.
		expect(widgetOf(five.ctrl, "phone", "verdict").span).toBe(1);
	});

	it("redraws on another number of columns without saving anything", async () => {
		let saves = 0;
		const { ctrl, mock } = await ready(3, { as: "admin" }, (m) => ({
			...m,
			saveDashboardLayout: (mode, entries) => {
				saves += 1;
				return m.saveDashboardLayout(mode, entries);
			},
		}));
		ctrl.setColumns(5);
		expect(homeOf(ctrl).columns).toBe(5);
		expect(widgetOf(ctrl, "wide", "savings").span).toBe(2);
		ctrl.setColumns(3);
		expect(widgetOf(ctrl, "wide", "savings").span).toBe(1);
		await settle();
		expect(saves).toBe(0);
		expect(await saved(mock)).toBeUndefined();
	});

	it("saves an edit made on five columns with its count, and shows it on three without touching what is saved", async () => {
		const { ctrl, mock } = await ready(5);
		ctrl.setSpan("wide", "savings", 4);
		await settle();
		const stored = (await saved(mock))?.wide;
		expect(stored?.every((e: StoredEntry) => e.cols === 5)).toBe(true);
		expect(stored?.find((e: StoredEntry) => e.id === "savings")?.span).toBe(4);
		const before = JSON.stringify(await saved(mock));
		const narrow = createDashboardController(mock, () => "req", undefined, 3);
		await narrow.start();
		expect(widgetOf(narrow, "wide", "savings").span).toBe(2);
		expect(homeOf(narrow).customized.wide).toBe(true);
		expect(JSON.stringify(await saved(mock))).toBe(before);
		const wide = createDashboardController(mock, () => "req", undefined, 5);
		await wide.start();
		expect(widgetOf(wide, "wide", "savings").span).toBe(4);
	});

	it("keeps a layout saved on three columns as it is, and shows it on five", async () => {
		const mock = createMockDataSource({ as: "admin" });
		const first = createDashboardController(mock, () => "req", undefined, 3);
		await first.start();
		first.setSpan("wide", "savings", 2);
		await settle();
		const before = JSON.stringify(await saved(mock));
		expect((await saved(mock))?.wide?.some((e: StoredEntry) => e.cols !== undefined)).toBe(false);
		const five = createDashboardController(mock, () => "req", undefined, 5);
		await five.start();
		expect(widgetOf(five, "wide", "savings").span).toBe(3);
		expect(JSON.stringify(await saved(mock))).toBe(before);
	});

	it("limits a width to what the card may take on the columns it is drawn on", async () => {
		const { ctrl } = await ready(5);
		ctrl.setSpan("wide", "chart", 2);
		expect(ctrl.arrangeSay.value).toBe("Balance chart needs at least 3 columns.");
		ctrl.setSpan("wide", "chart", 4);
		expect(widgetOf(ctrl, "wide", "chart").span).toBe(4);
	});

	it("moves a card by a step on five columns", async () => {
		const { ctrl } = await ready(5);
		const before = widgetOf(ctrl, "wide", "owed-to-family").x;
		ctrl.moveBy("savings", "right");
		expect(widgetOf(ctrl, "wide", "owed-to-family").x).not.toBe(before);
		expect(widgetOf(ctrl, "wide", "savings").x + widgetOf(ctrl, "wide", "savings").span).toBeLessThanOrEqual(
			5,
		);
	});
});

describe("hiding straight from a card", () => {
	it("hides without picking the card first, and says where to get it back", async () => {
		const { ctrl } = await ready(5);
		expect(ctrl.selected.value).toBeUndefined();
		ctrl.hideCard("wide", "savings");
		expect(widgetOf(ctrl, "wide", "savings").hidden).toBe(true);
		expect(ctrl.arrangeSay.value).toBe("Savings hidden. Add it back from Hidden cards or press Undo.");
		expect(ctrl.undoable.value).toMatchObject({ id: "savings", title: "Savings", mode: "wide" });
	});

	it("sends focus to the card that follows, or the one before when it was the last", async () => {
		const { ctrl } = await ready(5);
		ctrl.hideCard("wide", "verdict");
		expect(ctrl.arrangeFocus.value).toMatchObject({ where: "card", id: "job-health" });
		const drawn = homeOf(ctrl)
			.layouts.wide.filter((w) => w.shown && !w.hidden && movableOrder([w]).length === 1)
			.map((w) => w.id);
		const last = drawn.at(-1);
		const before = drawn.at(-2);
		if (last === undefined || before === undefined || !isMovableWidget(last)) throw new Error("no cards");
		// Whichever card is last in the layout, hiding it hands focus back to the one before it.
		ctrl.hideCard("wide", last);
		expect(ctrl.arrangeFocus.value).toMatchObject({ where: "card", id: before });
	});

	it("on a phone sends focus to the Undo that takes the card's place", async () => {
		const { ctrl } = await ready(3);
		ctrl.hideCard("phone", "savings");
		expect(ctrl.arrangeFocus.value).toMatchObject({ where: "undo" });
		expect(ctrl.undoable.value).toMatchObject({ id: "savings", mode: "phone" });
	});

	it("undoes the hide, back where it was, and saves that", async () => {
		const { ctrl } = await ready(5);
		const before = JSON.stringify(homeOf(ctrl).layouts.wide);
		ctrl.hideCard("wide", "savings");
		ctrl.undoHide();
		expect(JSON.stringify(homeOf(ctrl).layouts.wide)).toBe(before);
		expect(ctrl.arrangeSay.value).toBe("Savings is back where it was.");
		await settle();
		expect(homeOf(ctrl).customized.wide).toBe(false);
	});

	it("a later edit takes the Undo away, and the card can still be added from Hidden cards", async () => {
		const { ctrl } = await ready(5);
		ctrl.hideCard("wide", "savings");
		ctrl.setRows("add-charge", 20);
		expect(ctrl.undoable.value).toBeUndefined();
		ctrl.addCard("wide", "savings");
		expect(widgetOf(ctrl, "wide", "savings").hidden).toBe(false);
	});
});

describe("the months Last few months shows", () => {
	const trend = (ctrl: Awaited<ReturnType<typeof ready>>["ctrl"], mode: DashboardMode) =>
		widgetOf(ctrl, mode, "insights-trend").show.months;

	it("starts at three on a phone and six on a wide screen", async () => {
		const { ctrl } = await ready(5);
		expect([trend(ctrl, "phone"), trend(ctrl, "wide")]).toEqual([3, 6]);
	});

	it("is saved for the person and the screen it was set on, like the chart's days", async () => {
		const { ctrl, mock } = await ready(5);
		ctrl.setShow("phone", "insights-trend", { months: 12 });
		expect(ctrl.arrangeSay.value).toBe("Last few months now shows the last 12 months.");
		await settle();
		const stored = (await saved(mock))?.phone?.find((e: StoredEntry) => e.id === "insights-trend");
		expect(stored?.months).toBe(12);
		const again = createDashboardController(mock, () => "req", undefined, 5);
		await again.start();
		expect([trend(again, "phone"), trend(again, "wide")]).toEqual([12, 6]);
		// Morticia has her own.
		const morticia = createDashboardController(createMockDataSource({ as: "member" }), () => "req");
		await morticia.start();
		expect(trend(morticia, "phone")).toBe(3);
	});

	it("reads twelve months only when a card asks for twelve, and not again for fewer", async () => {
		const asked: (number | undefined)[] = [];
		const { ctrl } = await ready(3, { as: "admin" }, (m) => ({
			...m,
			getInsights: (months) => {
				asked.push(months);
				return m.getInsights(months);
			},
		}));
		await ctrl.loadInsights(false, 3);
		expect(asked).toEqual([6]);
		await ctrl.loadInsights(false, 6);
		await ctrl.loadInsights(false, 3);
		expect(asked).toEqual([6]);
		await ctrl.loadInsights(false, 12);
		expect(asked).toEqual([6, 12]);
		await ctrl.loadInsights(false, 6);
		expect(asked).toEqual([6, 12]);
		// After a charge the same twelve are read again.
		await ctrl.loadInsights(true, 12);
		expect(asked).toEqual([6, 12, 12]);
	});

	it("makes one read, for the most months any card on the page asks for", async () => {
		const asked: (number | undefined)[] = [];
		const { ctrl } = await ready(3, { as: "admin" }, (m) => ({
			...m,
			getInsights: (months) => {
				asked.push(months);
				return m.getInsights(months);
			},
		}));
		// Highlights asks for the usual six, then Last few months for twelve, in the same turn of the page.
		await Promise.all([ctrl.loadInsights(false, 0), ctrl.loadInsights(false, 12), ctrl.loadInsights(false, 3)]);
		expect(asked).toEqual([12]);
		expect(ctrl.insights.value.kind).toBe("ready");
		expect(ctrl.insightsRead.value).toBe(12);
	});

	/** A source whose twelve-month read waits for the test (and may fail), the rest are answered at once. */
	const slowTwelve = async () => {
		let release: (() => void) | undefined;
		let fail = false;
		const { ctrl } = await ready(3, { as: "admin" }, (m) => ({
			...m,
			getInsights: async (months) => {
				if (months === 12) {
					await new Promise<void>((resolve) => {
						release = resolve;
					});
					if (fail) throw new Error("The read failed.");
				}
				return m.getInsights(months);
			},
		}));
		return {
			ctrl,
			finish: (failing: boolean) => {
				fail = failing;
				release?.();
			},
		};
	};

	it("keeps the six months on screen while twelve are being read, then swaps them", async () => {
		const { ctrl, finish } = await slowTwelve();
		await ctrl.loadInsights(false, 6);
		const six = ctrl.insights.value;
		expect(six.kind).toBe("ready");
		const wider = ctrl.loadInsights(false, 12);
		await settle();
		expect(ctrl.insights.value).toBe(six);
		expect(ctrl.insightsRead.value).toBe(6);
		finish(false);
		await wider;
		expect(ctrl.insights.value.kind).toBe("ready");
		expect(ctrl.insights.value).not.toBe(six);
		expect(ctrl.insightsRead.value).toBe(12);
	});

	it("keeps the six months when the twelve can't be read, and reads again on the next ask", async () => {
		const { ctrl, finish } = await slowTwelve();
		await ctrl.loadInsights(false, 6);
		const six = ctrl.insights.value;
		const wider = ctrl.loadInsights(false, 12);
		await settle();
		finish(true);
		await wider;
		expect(ctrl.insights.value).toBe(six);
		expect(ctrl.insightsRead.value).toBe(6);
		// Nothing is marked as read for twelve, so the next card to ask tries again.
		const again = ctrl.loadInsights(false, 12);
		await settle();
		finish(false);
		await again;
		expect(ctrl.insightsRead.value).toBe(12);
	});

	it("still shows loading, and then an error with Try again, when nothing was on screen yet", async () => {
		const { ctrl, finish } = await slowTwelve();
		const first = ctrl.loadInsights(false, 12);
		await settle();
		expect(ctrl.insights.value.kind).toBe("loading");
		finish(true);
		await first;
		expect(ctrl.insights.value).toMatchObject({ kind: "error" });
		expect(ctrl.insightsRead.value).toBe(0);
	});
});
