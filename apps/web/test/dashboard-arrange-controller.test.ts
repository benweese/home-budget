import { ARRANGE_WORDS, movableOrder, type DashboardMode, type StoredEntry } from "@home-budget/core";
import { describe, expect, it } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { createDashboardController } from "../src/pages/dashboard/dashboard-controller.ts";

// Customizing the dashboard's cards: shown at once, saved behind it, put back when the save fails; one layout per screen.

async function ready(options: MockOptions = { as: "admin" }, wrap: (m: DataSource) => DataSource = (m) => m) {
	const mock = createMockDataSource(options);
	const ctrl = createDashboardController(wrap(mock), () => "req");
	await ctrl.start();
	return { ctrl, mock };
}

const homeOf = (ctrl: Awaited<ReturnType<typeof ready>>["ctrl"]) => {
	const state = ctrl.load.value;
	if (state.kind !== "ready") throw new Error("not ready");
	return state.home;
};
const orderOf = (ctrl: Awaited<ReturnType<typeof ready>>["ctrl"], mode: DashboardMode = "wide") =>
	movableOrder(homeOf(ctrl).layouts[mode]);
const entries = (ids: readonly string[]): StoredEntry[] => ids.map((id) => ({ id }) as StoredEntry);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("customizing the cards", () => {
	it("starts off, in the usual order, with nothing said", async () => {
		const { ctrl } = await ready();
		expect(ctrl.arranging.value).toBe(false);
		expect(homeOf(ctrl).customized.wide).toBe(false);
		expect(ctrl.arrangeSay.value).toBe("");
	});

	it("the switch turns it on and off and lets go of anything held", async () => {
		const { ctrl } = await ready();
		ctrl.toggleArranging("wide");
		ctrl.select("savings");
		expect(ctrl.arranging.value).toBe(true);
		expect(ctrl.selected.value).toBe("savings");
		ctrl.toggleArranging("wide");
		expect(ctrl.selected.value).toBeUndefined();
		expect(ctrl.arranging.value).toBe(false);
	});

	it("turning it on says so, and Done clears the line of the last move", async () => {
		const { ctrl } = await ready();
		ctrl.toggleArranging("wide");
		expect(ctrl.arrangeSay.value).toBe(ARRANGE_WORDS.on.wide);
		ctrl.moveCard("wide", "chart", -1);
		expect(ctrl.arrangeFocus.value).toBeDefined();
		ctrl.toggleArranging("wide");
		expect(ctrl.arrangeSay.value).toBe("");
		expect(ctrl.arrangeFocus.value).toBeUndefined();
	});

	it("Done leaves a failure's words up", async () => {
		const { ctrl } = await ready({ as: "admin" }, (m) => ({
			...m,
			saveDashboardLayout: () => Promise.reject(new Error("boom")),
		}));
		ctrl.toggleArranging("wide");
		ctrl.moveCard("wide", "chart", -1);
		await settle();
		ctrl.toggleArranging("wide");
		expect(ctrl.arrangeSay.value).toBe("Couldn't reach the server, so that wasn't saved. Try again.");
	});

	it("a move by key keeps focus on the button that had it", async () => {
		const { ctrl } = await ready();
		ctrl.moveCard("wide", "chart", -1, "down");
		expect(ctrl.arrangeFocus.value).toMatchObject({ where: "bar", id: "chart", dir: "down" });
	});

	it("a read that was answered before a move's save landed doesn't put the old order back", async () => {
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		let reads = 0;
		const { ctrl } = await ready({ as: "admin" }, (m) => ({
			...m,
			dashboardSnapshot: async () => {
				reads += 1;
				const answer = await m.dashboardSnapshot();
				// The refresh after Add a charge is the second read: answered late, with the order from before the move.
				if (reads === 2) await gate;
				return answer;
			},
		}));
		ctrl.setAmount("5");
		ctrl.setNote("lunch");
		const adding = ctrl.add();
		await settle();
		ctrl.moveCard("wide", "chart", -1);
		const moved = orderOf(ctrl);
		await settle();
		release();
		await adding;
		await settle();
		expect(orderOf(ctrl)).toEqual(moved);
		// And the last order the server has is the moved one: a later failed save goes back to it, not the old one.
		expect(homeOf(ctrl).customized.wide).toBe(true);
	});

	it("a move shows at once, says where the card is now, and is saved for the person", async () => {
		const { ctrl, mock } = await ready();
		const before = orderOf(ctrl);
		ctrl.moveCard("wide", "chart", -1);
		const after = orderOf(ctrl);
		expect(after.indexOf("chart")).toBe(before.indexOf("chart") - 1);
		expect(homeOf(ctrl).customized.wide).toBe(true);
		expect(ctrl.arrangeSay.value).toMatch(/^Moved Balance chart up\. It is now \d+ of \d+, in column \d\.$/);
		expect(ctrl.arrangeFocus.value).toMatchObject({ where: "bar", id: "chart", dir: "up", seq: 1 });
		await settle();
		// A fresh read (another page load) comes back in the same order.
		const again = createDashboardController(mock, () => "req");
		await again.start();
		expect(orderOf(again)).toEqual(after);
	});

	it("at either end it says so and changes nothing", async () => {
		const { ctrl, mock } = await ready();
		const first = orderOf(ctrl).at(0);
		if (first === undefined) throw new Error("no cards");
		ctrl.moveCard("wide", first, -1);
		expect(ctrl.arrangeSay.value).toMatch(/is already first\.$/);
		expect(homeOf(ctrl).customized.wide).toBe(false);
		expect(ctrl.arrangeFocus.value).toBeUndefined();
		await settle();
		const reread = createDashboardController(mock, () => "req");
		await reread.start();
		expect(homeOf(reread).customized.wide).toBe(false);
	});

	it("the same words twice in a row still change the live region's text", async () => {
		const { ctrl } = await ready();
		const first = orderOf(ctrl).at(0);
		if (first === undefined) throw new Error("no cards");
		ctrl.moveCard("wide", first, -1);
		const one = ctrl.arrangeSay.value;
		ctrl.moveCard("wide", first, -1);
		expect(ctrl.arrangeSay.value).not.toBe(one);
		expect(ctrl.arrangeSay.value.trim()).toBe(one);
	});

	it("a drag brings back the grid as it has it: core reads it, shows it and saves it", async () => {
		const { ctrl, mock } = await ready();
		const wide = homeOf(ctrl).layouts.wide;
		const savings = wide.find((w) => w.id === "savings");
		if (savings === undefined) throw new Error("no savings");
		// The grid says Savings went to the second column of its row; the others are as they were.
		const raw = wide.flatMap((w) =>
			w.shown && !w.hidden && w.id !== "needs-note"
				? [{ id: w.id, x: w.id === "savings" ? 1 : w.x, y: w.y, w: w.span, h: w.h }]
				: [],
		);
		ctrl.gridChange("savings", raw);
		const moved = homeOf(ctrl).layouts.wide.find((w) => w.id === "savings");
		expect(moved?.x).toBe(1);
		expect(homeOf(ctrl).customized.wide).toBe(true);
		expect(ctrl.arrangeFocus.value).toMatchObject({ where: "card", id: "savings" });
		expect(ctrl.gridEpoch.value).toBe(1);
		await settle();
		const again = createDashboardController(mock, () => "req");
		await again.start();
		expect(homeOf(again).layouts.wide.find((w) => w.id === "savings")?.x).toBe(1);
	});

	it("a drag that changes nothing still draws the grid again and hands focus back to the card", async () => {
		const { ctrl } = await ready();
		const raw = homeOf(ctrl).layouts.wide.flatMap((w) =>
			w.shown && !w.hidden && w.id !== "needs-note" ? [{ id: w.id, x: w.x, y: w.y, w: w.span, h: w.h }] : [],
		);
		ctrl.gridChange("chart", raw);
		expect(homeOf(ctrl).customized.wide).toBe(false);
		expect(ctrl.gridEpoch.value).toBe(1);
		expect(ctrl.arrangeFocus.value).toMatchObject({ where: "card", id: "chart" });
	});

	it("junk from the grid is ignored: an unknown card, a bad number, a card too wide", async () => {
		const { ctrl } = await ready();
		const before = homeOf(ctrl).layouts.wide;
		ctrl.gridChange("nope", []);
		ctrl.gridChange("savings", [
			"x",
			null,
			{ id: "nope", x: 1 },
			{ id: "savings", x: "left", y: Number.NaN, w: 99, h: -4 },
		]);
		const after = homeOf(ctrl).layouts.wide;
		const savings = after.find((w) => w.id === "savings");
		expect(savings?.span).toBeLessThanOrEqual(3);
		expect(savings?.x ?? 0).toBeGreaterThanOrEqual(0);
		for (const w of after) {
			if (!w.shown || w.hidden || !before.some((b) => b.id === w.id)) continue;
			expect(w.x + w.span).toBeLessThanOrEqual(3);
		}
	});

	it("ignores ids that aren't cards that move", async () => {
		const { ctrl } = await ready();
		const before = orderOf(ctrl);
		ctrl.moveCard("wide", "ask-bob", 1);
		ctrl.moveCard("wide", "nope", 1);
		expect(orderOf(ctrl)).toEqual(before);
		expect(ctrl.arrangeSay.value).toBe("");
	});

	it("on a phone the card hidden there doesn't count: a card steps past it", async () => {
		const { ctrl } = await ready();
		const before = orderOf(ctrl, "phone");
		const wideBefore = orderOf(ctrl, "wide");
		expect(before.indexOf("owed-to-family")).toBe(before.indexOf("savings") + 1);
		ctrl.moveCard("phone", "savings", 1);
		const after = orderOf(ctrl, "phone");
		expect(after.indexOf("savings")).toBe(after.indexOf("chart") + 1);
		expect(ctrl.arrangeSay.value).toMatch(/^Moved Savings down\. It is now \d of \d+\.$/);
		// The wide screen's layout is untouched.
		expect(homeOf(ctrl).customized).toEqual({ wide: false, phone: true });
		expect(orderOf(ctrl, "wide")).toEqual(wideBefore);
	});

	it("Back to the usual layout saves none and is off while the order is the usual one", async () => {
		const { ctrl, mock } = await ready();
		ctrl.resetLayout("wide");
		expect(ctrl.arrangeSay.value).toBe("");
		ctrl.moveCard("wide", "chart", -1);
		await settle();
		expect(homeOf(ctrl).customized.wide).toBe(true);
		ctrl.resetLayout("wide");
		expect(homeOf(ctrl).customized.wide).toBe(false);
		expect(ctrl.arrangeSay.value).toBe("Back in the usual layout.");
		await settle();
		const again = createDashboardController(mock, () => "req");
		await again.start();
		expect(homeOf(again).customized.wide).toBe(false);
	});

	it("a save that fails puts the cards back and says so, and a later move can still be saved", async () => {
		let fail = true;
		const { ctrl } = await ready({ as: "admin" }, (m) => ({
			...m,
			saveDashboardLayout: (mode, saved) =>
				fail
					? Promise.reject(new DataSourceError("Not saved: the server said no."))
					: m.saveDashboardLayout(mode, saved),
		}));
		const before = orderOf(ctrl);
		ctrl.moveCard("wide", "chart", -1);
		expect(orderOf(ctrl)).not.toEqual(before);
		await settle();
		expect(orderOf(ctrl)).toEqual(before);
		expect(ctrl.arrangeSay.value).toBe("Not saved: the server said no.");
		fail = false;
		ctrl.moveCard("wide", "chart", -1);
		await settle();
		expect(ctrl.arrangeSay.value).toMatch(/^Moved Balance chart up\./);
		expect(orderOf(ctrl).indexOf("chart")).toBe(before.indexOf("chart") - 1);
	});

	it("a failure with no words of its own says the standard ones", async () => {
		const { ctrl } = await ready({ as: "admin" }, (m) => ({
			...m,
			saveDashboardLayout: () => Promise.reject(new Error("boom")),
		}));
		ctrl.moveCard("wide", "chart", -1);
		await settle();
		expect(ctrl.arrangeSay.value).toBe("Couldn't reach the server, so that wasn't saved. Try again.");
	});

	it("moves made behind a failed save are dropped, not saved on top of an order the server never had", async () => {
		const saved: string[][] = [];
		let calls = 0;
		const { ctrl } = await ready({ as: "admin" }, (m) => ({
			...m,
			saveDashboardLayout: async (mode, order) => {
				calls += 1;
				if (calls === 1) throw new Error("boom");
				saved.push([...(order ?? []).map((e) => e.id)]);
				await m.saveDashboardLayout(mode, order);
			},
		}));
		const before = orderOf(ctrl);
		ctrl.moveCard("wide", "chart", -1);
		ctrl.moveCard("wide", "chart", -1);
		await settle();
		expect(calls).toBe(1);
		expect(saved).toEqual([]);
		expect(orderOf(ctrl)).toEqual(before);
	});

	it("nothing moves before the page has loaded", () => {
		const ctrl = createDashboardController(createMockDataSource({ as: "admin" }), () => "req");
		ctrl.moveCard("wide", "chart", -1);
		ctrl.resetLayout("wide");
		expect(ctrl.load.value.kind).toBe("loading");
		expect(ctrl.arrangeSay.value).toBe("");
	});

	it("a failed save puts back the last order the server has: the one saved before, not the first one", async () => {
		let fail = false;
		const { ctrl } = await ready({ as: "admin" }, (m) => ({
			...m,
			saveDashboardLayout: (mode, order) =>
				fail ? Promise.reject(new Error("boom")) : m.saveDashboardLayout(mode, order),
		}));
		ctrl.moveCard("wide", "chart", -1);
		await settle();
		const saved = orderOf(ctrl);
		fail = true;
		ctrl.moveCard("wide", "chart", -1);
		await settle();
		expect(orderOf(ctrl)).toEqual(saved);
	});

	it("an order saved on an earlier visit is the one a failed save goes back to", async () => {
		const mock = createMockDataSource({ as: "admin" });
		await mock.saveDashboardLayout("wide", entries(["chart", "verdict"]));
		const ctrl = createDashboardController(
			{ ...mock, saveDashboardLayout: () => Promise.reject(new Error("boom")) },
			() => "req",
		);
		await ctrl.start();
		const earlier = orderOf(ctrl);
		expect(earlier.at(0)).toBe("chart");
		ctrl.moveCard("wide", "tiles", -1);
		await settle();
		expect(orderOf(ctrl)).toEqual(earlier);
	});

	it("after a page read that follows a save (Add a charge), the order on screen is the one just saved", async () => {
		const events: string[] = [];
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const { ctrl } = await ready({ as: "admin" }, (m) => ({
			...m,
			saveDashboardLayout: async (mode, order) => {
				await gate;
				await m.saveDashboardLayout(mode, order);
				events.push("saved");
			},
			dashboardSnapshot: () => {
				events.push("read");
				return m.dashboardSnapshot();
			},
		}));
		events.length = 0;
		ctrl.moveCard("wide", "chart", -1);
		const moved = orderOf(ctrl);
		ctrl.setAmount("5");
		ctrl.setNote("lunch");
		const adding = ctrl.add();
		await settle();
		release();
		await adding;
		expect(events.indexOf("saved")).toBeLessThan(events.indexOf("read"));
		expect(orderOf(ctrl)).toEqual(moved);
	});

	it("a page read after a write takes in an order saved elsewhere meanwhile, and a failed save goes back to that", async () => {
		const mock = createMockDataSource({ as: "admin" });
		let fail = false;
		const ctrl = createDashboardController(
			{
				...mock,
				saveDashboardLayout: (mode, order) =>
					fail ? Promise.reject(new Error("boom")) : mock.saveDashboardLayout(mode, order),
			},
			() => "req",
		);
		await ctrl.start();
		// Another device saves an order; this page finds out when Add a charge reads the page again.
		await mock.saveDashboardLayout("wide", entries(["chart", "verdict"]));
		ctrl.setAmount("5");
		ctrl.setNote("lunch");
		await ctrl.add();
		const elsewhere = orderOf(ctrl);
		expect(elsewhere.at(0)).toBe("chart");
		fail = true;
		ctrl.moveCard("wide", "tiles", -1);
		await settle();
		expect(orderOf(ctrl)).toEqual(elsewhere);
	});

	it("a read answered while the move's own save is still out keeps the moved order too", async () => {
		let releaseRead: () => void = () => undefined;
		const readGate = new Promise<void>((resolve) => {
			releaseRead = resolve;
		});
		let releaseSave: () => void = () => undefined;
		const saveGate = new Promise<void>((resolve) => {
			releaseSave = resolve;
		});
		let reads = 0;
		const { ctrl } = await ready({ as: "admin" }, (m) => ({
			...m,
			saveDashboardLayout: async (mode, order) => {
				await saveGate;
				await m.saveDashboardLayout(mode, order);
			},
			dashboardSnapshot: async () => {
				reads += 1;
				const answer = await m.dashboardSnapshot();
				if (reads === 2) await readGate;
				return answer;
			},
		}));
		ctrl.setAmount("5");
		ctrl.setNote("lunch");
		const adding = ctrl.add();
		await settle();
		ctrl.moveCard("wide", "chart", -1);
		const moved = orderOf(ctrl);
		releaseRead();
		await adding;
		await settle();
		// The read has landed and the save has not: the screen still shows the move.
		expect(orderOf(ctrl)).toEqual(moved);
		releaseSave();
		await settle();
		expect(orderOf(ctrl)).toEqual(moved);
	});

	it("once the saves are done, a read takes the server's order again (another device may have changed it)", async () => {
		const mock = createMockDataSource({ as: "admin" });
		const ctrl = createDashboardController(mock, () => "req");
		await ctrl.start();
		ctrl.moveCard("wide", "chart", -1);
		await settle();
		await mock.saveDashboardLayout("wide", entries(["tiles", "verdict"]));
		ctrl.setAmount("5");
		ctrl.setNote("lunch");
		await ctrl.add();
		expect(orderOf(ctrl).at(0)).toBe("tiles");
	});
});

describe("width, hide and add, and what a card shows", () => {
	const widgetOf = (ctrl: Awaited<ReturnType<typeof ready>>["ctrl"], mode: DashboardMode, id: string) => {
		const widget = homeOf(ctrl).layouts[mode].find((w) => w.id === id);
		if (widget === undefined) throw new Error(`no ${id}`);
		return widget;
	};

	it("a width shows at once, says so, and is saved for that screen only", async () => {
		const { ctrl, mock } = await ready();
		ctrl.setSpan("wide", "savings", 3);
		expect(widgetOf(ctrl, "wide", "savings").span).toBe(3);
		expect(ctrl.arrangeSay.value).toBe("Savings is now 3 columns wide.");
		expect(homeOf(ctrl).customized).toEqual({ wide: true, phone: false });
		await settle();
		const again = createDashboardController(mock, () => "req");
		await again.start();
		expect(widgetOf(again, "wide", "savings").span).toBe(3);
		expect(homeOf(again).customized.phone).toBe(false);
	});

	it("a width the card can't take says why and saves nothing", async () => {
		let saves = 0;
		const { ctrl } = await ready({ as: "admin" }, (m) => ({
			...m,
			saveDashboardLayout: (mode, saved) => {
				saves += 1;
				return m.saveDashboardLayout(mode, saved);
			},
		}));
		ctrl.setSpan("wide", "chart", 1);
		expect(ctrl.arrangeSay.value).toBe("Balance chart needs at least 2 columns.");
		ctrl.setSpan("wide", "savings", 1);
		await settle();
		expect(saves).toBe(0);
		expect(homeOf(ctrl).customized.wide).toBe(false);
	});

	it("hiding takes the card off and sends focus to the card after it; adding puts it back, focus on its card", async () => {
		const { ctrl, mock } = await ready();
		ctrl.hideCard("wide", "savings");
		expect(widgetOf(ctrl, "wide", "savings").hidden).toBe(true);
		expect(ctrl.arrangeSay.value).toBe("Savings hidden. Add it back from Hidden cards or press Undo.");
		expect(ctrl.arrangeFocus.value).toMatchObject({ where: "card", id: "owed-to-family" });
		await settle();
		const again = createDashboardController(mock, () => "req");
		await again.start();
		expect(widgetOf(again, "wide", "savings").hidden).toBe(true);
		ctrl.addCard("wide", "savings");
		expect(widgetOf(ctrl, "wide", "savings").hidden).toBe(false);
		// A wide screen puts it in the first free place and selects it; focus goes to its card.
		expect(ctrl.arrangeSay.value).toBe("Added Savings. It is now 5 of 11, in column 1.");
		expect(ctrl.arrangeFocus.value).toMatchObject({ where: "card", id: "savings" });
		expect(ctrl.selected.value).toBe("savings");
	});

	it("the last card stays, and says so", async () => {
		const { ctrl } = await ready();
		for (const id of orderOf(ctrl).slice(1)) ctrl.hideCard("wide", id);
		ctrl.hideCard("wide", "verdict");
		expect(ctrl.arrangeSay.value).toBe("Verdict is the last card, so it stays.");
		expect(widgetOf(ctrl, "wide", "verdict").hidden).toBe(false);
	});

	it("the phone's Owed to family can be added, and that is saved for the phone only", async () => {
		const { ctrl } = await ready();
		ctrl.addCard("phone", "owed-to-family");
		expect(widgetOf(ctrl, "phone", "owed-to-family").hidden).toBe(false);
		expect(homeOf(ctrl).customized).toEqual({ wide: false, phone: true });
	});

	it("tiles and the chart's days change what a card shows, and the chart for those days is there", async () => {
		const { ctrl, mock } = await ready();
		ctrl.setShow("wide", "tiles", { tiles: ["checking", "mortgage"] });
		expect(widgetOf(ctrl, "wide", "tiles").show.tiles).toEqual(["checking", "mortgage"]);
		ctrl.setShow("wide", "chart", { chartDays: 30 });
		expect(widgetOf(ctrl, "wide", "chart").show.chartDays).toBe(30);
		expect(homeOf(ctrl).charts[30].points).toHaveLength(30);
		ctrl.setShow("wide", "tiles", { tiles: [] });
		expect(ctrl.arrangeSay.value).toBe("At a glance needs at least one tile.");
		expect(widgetOf(ctrl, "wide", "tiles").show.tiles).toEqual(["checking", "mortgage"]);
		await settle();
		const again = createDashboardController(mock, () => "req");
		await again.start();
		expect(widgetOf(again, "wide", "chart").show.chartDays).toBe(30);
	});

	it("Back to the usual layout resets the screen being edited and leaves the other one alone", async () => {
		const { ctrl, mock } = await ready();
		ctrl.setSpan("wide", "savings", 2);
		ctrl.hideCard("phone", "savings");
		await settle();
		ctrl.resetLayout("wide");
		expect(ctrl.arrangeSay.value).toBe("Back in the usual layout.");
		expect(homeOf(ctrl).customized).toEqual({ wide: false, phone: true });
		await settle();
		const again = createDashboardController(mock, () => "req");
		await again.start();
		expect(homeOf(again).customized).toEqual({ wide: false, phone: true });
		// Nothing to reset on the other screen's say: it is off there.
		const before = ctrl.arrangeSay.value;
		ctrl.resetLayout("wide");
		expect(ctrl.arrangeSay.value).toBe(before);
	});

	it("a save that fails puts both screens back to what the server has", async () => {
		let fail = false;
		const { ctrl } = await ready({ as: "admin" }, (m) => ({
			...m,
			saveDashboardLayout: (mode, saved) =>
				fail ? Promise.reject(new Error("boom")) : m.saveDashboardLayout(mode, saved),
		}));
		ctrl.hideCard("phone", "savings");
		await settle();
		fail = true;
		ctrl.setSpan("wide", "savings", 3);
		expect(widgetOf(ctrl, "wide", "savings").span).toBe(3);
		await settle();
		expect(widgetOf(ctrl, "wide", "savings").span).toBe(1);
		expect(widgetOf(ctrl, "phone", "savings").hidden).toBe(true);
		expect(ctrl.arrangeSay.value).toBe(ARRANGE_WORDS.saveFailed);
	});

	it("sends each screen's layout under its own name", async () => {
		const sent: string[] = [];
		const { ctrl } = await ready({ as: "admin" }, (m) => ({
			...m,
			saveDashboardLayout: (mode, saved) => {
				sent.push(`${mode}:${saved === null ? "usual" : String(saved.length)}`);
				return m.saveDashboardLayout(mode, saved);
			},
		}));
		ctrl.setSpan("wide", "savings", 2);
		ctrl.hideCard("phone", "savings");
		await settle();
		ctrl.resetLayout("phone");
		await settle();
		expect(sent).toEqual(["wide:18", "phone:18", "phone:usual"]);
	});

	it("does nothing before the page has loaded", () => {
		const ctrl = createDashboardController(createMockDataSource({ as: "admin" }), () => "req");
		ctrl.setSpan("wide", "savings", 2);
		ctrl.hideCard("wide", "savings");
		ctrl.addCard("wide", "savings");
		ctrl.setShow("wide", "tiles", { tiles: ["checking"] });
		expect(ctrl.load.value.kind).toBe("loading");
		expect(ctrl.arrangeSay.value).toBe("");
	});
});
