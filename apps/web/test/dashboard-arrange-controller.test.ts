import { movableOrder } from "@home-budget/core";
import { describe, expect, it } from "vitest";
import { DataSourceError, type DataSource } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import type { MockOptions } from "../src/data/mock-options.ts";
import { createDashboardController } from "../src/pages/dashboard/dashboard-controller.ts";

// Rearranging the dashboard's cards: shown at once, saved behind it, put back when the save fails.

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
const orderOf = (ctrl: Awaited<ReturnType<typeof ready>>["ctrl"]) => movableOrder(homeOf(ctrl).layout);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("rearranging the cards", () => {
	it("starts off, in the usual order, with nothing said", async () => {
		const { ctrl } = await ready();
		expect(ctrl.arranging.value).toBe(false);
		expect(homeOf(ctrl).arranged).toBe(false);
		expect(ctrl.arrangeSay.value).toBe("");
	});

	it("the switch turns it on and off and lets go of anything held", async () => {
		const { ctrl } = await ready();
		ctrl.drag.dragging.value = "savings";
		ctrl.drag.over.value = "chart";
		ctrl.toggleArranging();
		expect(ctrl.arranging.value).toBe(true);
		expect(ctrl.drag.dragging.value).toBeUndefined();
		expect(ctrl.drag.over.value).toBeUndefined();
		ctrl.toggleArranging();
		expect(ctrl.arranging.value).toBe(false);
	});

	it("a move shows at once, says where the card is now, and is saved for the person", async () => {
		const { ctrl, mock } = await ready();
		const before = orderOf(ctrl);
		ctrl.moveCard("chart", -1, true);
		const after = orderOf(ctrl);
		expect(after.indexOf("chart")).toBe(before.indexOf("chart") - 1);
		expect(homeOf(ctrl).arranged).toBe(true);
		expect(ctrl.arrangeSay.value).toMatch(/^Moved Balance chart up\. It is now \d of \d\.$/);
		expect(ctrl.arrangeFocus.value).toMatchObject({ id: "chart", dir: "up", seq: 1 });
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
		ctrl.moveCard(first, -1, true);
		expect(ctrl.arrangeSay.value).toMatch(/is already first\.$/);
		expect(homeOf(ctrl).arranged).toBe(false);
		expect(ctrl.arrangeFocus.value).toBeUndefined();
		await settle();
		const reread = createDashboardController(mock, () => "req");
		await reread.start();
		expect(homeOf(reread).arranged).toBe(false);
	});

	it("the same words twice in a row still change the live region's text", async () => {
		const { ctrl } = await ready();
		const first = orderOf(ctrl).at(0);
		if (first === undefined) throw new Error("no cards");
		ctrl.moveCard(first, -1, true);
		const one = ctrl.arrangeSay.value;
		ctrl.moveCard(first, -1, true);
		expect(ctrl.arrangeSay.value).not.toBe(one);
		expect(ctrl.arrangeSay.value.trim()).toBe(one);
	});

	it("a drop puts the card in the place of the one it landed on", async () => {
		const { ctrl } = await ready();
		const before = orderOf(ctrl);
		ctrl.dropCard("add-charge", "tiles", true);
		const after = orderOf(ctrl);
		expect(after.indexOf("add-charge")).toBe(before.indexOf("tiles"));
		expect(ctrl.arrangeSay.value).toMatch(/^Moved Add a charge up\./);
		// A drop sets no focus (the mouse did it); onto itself does nothing.
		expect(ctrl.arrangeFocus.value).toBeUndefined();
		const now = orderOf(ctrl);
		ctrl.dropCard("add-charge", "add-charge", true);
		expect(orderOf(ctrl)).toEqual(now);
	});

	it("ignores ids that aren't cards that move", async () => {
		const { ctrl } = await ready();
		const before = orderOf(ctrl);
		ctrl.moveCard("flags", 1, true);
		ctrl.moveCard("nope", 1, true);
		ctrl.dropCard("nope", "tiles", true);
		ctrl.dropCard("tiles", "nope", true);
		expect(orderOf(ctrl)).toEqual(before);
		expect(ctrl.arrangeSay.value).toBe("");
	});

	it("on a phone only the cards drawn there count: a card steps past the desktop-only one", async () => {
		const { ctrl } = await ready();
		const before = orderOf(ctrl);
		expect(before.indexOf("owed-to-family")).toBe(before.indexOf("savings") + 1);
		ctrl.moveCard("savings", 1, false);
		const after = orderOf(ctrl);
		expect(after.indexOf("savings")).toBe(after.indexOf("chart") + 1);
		expect(ctrl.arrangeSay.value).toMatch(/^Moved Savings down\. It is now \d of \d\.$/);
	});

	it("Back to the usual order saves none and is off while the order is the usual one", async () => {
		const { ctrl, mock } = await ready();
		ctrl.resetOrder();
		expect(ctrl.arrangeSay.value).toBe("");
		ctrl.moveCard("chart", -1, true);
		await settle();
		expect(homeOf(ctrl).arranged).toBe(true);
		ctrl.resetOrder();
		expect(homeOf(ctrl).arranged).toBe(false);
		expect(ctrl.arrangeSay.value).toBe("Back in the usual order.");
		await settle();
		const again = createDashboardController(mock, () => "req");
		await again.start();
		expect(homeOf(again).arranged).toBe(false);
	});

	it("a save that fails puts the cards back and says so, and a later move can still be saved", async () => {
		let fail = true;
		const { ctrl } = await ready({ as: "admin" }, (m) => ({
			...m,
			saveDashboardOrder: (order) =>
				fail
					? Promise.reject(new DataSourceError("Not saved: the server said no."))
					: m.saveDashboardOrder(order),
		}));
		const before = orderOf(ctrl);
		ctrl.moveCard("chart", -1, true);
		expect(orderOf(ctrl)).not.toEqual(before);
		await settle();
		expect(orderOf(ctrl)).toEqual(before);
		expect(ctrl.arrangeSay.value).toBe("Not saved: the server said no.");
		fail = false;
		ctrl.moveCard("chart", -1, true);
		await settle();
		expect(ctrl.arrangeSay.value).toMatch(/^Moved Balance chart up\./);
		expect(orderOf(ctrl).indexOf("chart")).toBe(before.indexOf("chart") - 1);
	});

	it("a failure with no words of its own says the standard ones", async () => {
		const { ctrl } = await ready({ as: "admin" }, (m) => ({
			...m,
			saveDashboardOrder: () => Promise.reject(new Error("boom")),
		}));
		ctrl.moveCard("chart", -1, true);
		await settle();
		expect(ctrl.arrangeSay.value).toBe("Couldn't reach the server, so that wasn't saved. Try again.");
	});

	it("moves made behind a failed save are dropped, not saved on top of an order the server never had", async () => {
		const saved: string[][] = [];
		let calls = 0;
		const { ctrl } = await ready({ as: "admin" }, (m) => ({
			...m,
			saveDashboardOrder: async (order) => {
				calls += 1;
				if (calls === 1) throw new Error("boom");
				saved.push([...order]);
				await m.saveDashboardOrder(order);
			},
		}));
		const before = orderOf(ctrl);
		ctrl.moveCard("chart", -1, true);
		ctrl.moveCard("chart", -1, true);
		await settle();
		expect(calls).toBe(1);
		expect(saved).toEqual([]);
		expect(orderOf(ctrl)).toEqual(before);
	});

	it("nothing moves before the page has loaded", () => {
		const ctrl = createDashboardController(createMockDataSource({ as: "admin" }), () => "req");
		ctrl.moveCard("chart", -1, true);
		ctrl.dropCard("chart", "tiles", true);
		ctrl.resetOrder();
		expect(ctrl.load.value.kind).toBe("loading");
		expect(ctrl.arrangeSay.value).toBe("");
	});

	it("a failed save puts back the last order the server has: the one saved before, not the first one", async () => {
		let fail = false;
		const { ctrl } = await ready({ as: "admin" }, (m) => ({
			...m,
			saveDashboardOrder: (order) => (fail ? Promise.reject(new Error("boom")) : m.saveDashboardOrder(order)),
		}));
		ctrl.moveCard("chart", -1, true);
		await settle();
		const saved = orderOf(ctrl);
		fail = true;
		ctrl.moveCard("chart", -1, true);
		await settle();
		expect(orderOf(ctrl)).toEqual(saved);
	});

	it("an order saved on an earlier visit is the one a failed save goes back to", async () => {
		const mock = createMockDataSource({ as: "admin" });
		await mock.saveDashboardOrder(["chart", "verdict"]);
		const ctrl = createDashboardController(
			{ ...mock, saveDashboardOrder: () => Promise.reject(new Error("boom")) },
			() => "req",
		);
		await ctrl.start();
		const earlier = orderOf(ctrl);
		expect(earlier.at(0)).toBe("chart");
		ctrl.moveCard("tiles", -1, true);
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
			saveDashboardOrder: async (order) => {
				await gate;
				await m.saveDashboardOrder(order);
				events.push("saved");
			},
			dashboardSnapshot: () => {
				events.push("read");
				return m.dashboardSnapshot();
			},
		}));
		events.length = 0;
		ctrl.moveCard("chart", -1, true);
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
				saveDashboardOrder: (order) =>
					fail ? Promise.reject(new Error("boom")) : mock.saveDashboardOrder(order),
			},
			() => "req",
		);
		await ctrl.start();
		// Another device saves an order; this page finds out when Add a charge reads the page again.
		await mock.saveDashboardOrder(["chart", "verdict"]);
		ctrl.setAmount("5");
		ctrl.setNote("lunch");
		await ctrl.add();
		const elsewhere = orderOf(ctrl);
		expect(elsewhere.at(0)).toBe("chart");
		fail = true;
		ctrl.moveCard("tiles", -1, true);
		await settle();
		expect(orderOf(ctrl)).toEqual(elsewhere);
	});
});
