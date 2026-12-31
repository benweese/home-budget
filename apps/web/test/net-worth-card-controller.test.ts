import { describe, expect, it } from "vitest";
import type { NetWorthView } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { DataSourceError } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import {
	createDashboardController,
	type DashboardSource,
} from "../src/pages/dashboard/dashboard-controller.ts";

const admin = () => createMockDataSource({ as: "admin", now: demoNow });

/** A source whose net worth reads are held until the test answers or fails each one. */
function held(base: DashboardSource) {
	const asks: { ok: (view: NetWorthView) => void; fail: (e: Error) => void }[] = [];
	const source: DashboardSource = {
		...base,
		getNetWorth: () =>
			new Promise<NetWorthView>((resolve, reject) => {
				asks.push({ ok: resolve, fail: reject });
			}),
	};
	return { source, asks };
}

const figures = async (totalCents: number): Promise<NetWorthView> => ({
	...(await admin().getNetWorth()),
	totalCents,
});

const total = (ctrl: ReturnType<typeof createDashboardController>): number | undefined => {
	const state = ctrl.netWorth.value;
	return state.kind === "ready" ? state.view.totalCents : undefined;
};

describe("the Net worth card's read", () => {
	it("starts idle: a dashboard without the card never asks", async () => {
		const h = held(admin());
		const ctrl = createDashboardController(h.source);
		await ctrl.start();
		expect(ctrl.netWorth.value).toEqual({ kind: "idle" });
		expect(h.asks).toHaveLength(0);
	});

	it("reads once however often it is asked, while it loads and after it is ready", async () => {
		const h = held(admin());
		const ctrl = createDashboardController(h.source);
		const first = ctrl.loadNetWorth();
		await ctrl.loadNetWorth();
		expect(ctrl.netWorth.value).toEqual({ kind: "loading" });
		h.asks.at(0)?.ok(await figures(5));
		await first;
		await ctrl.loadNetWorth();
		expect(h.asks).toHaveLength(1);
		expect(total(ctrl)).toBe(5);
	});

	it("says what failed in the source's words, and reads again when asked to", async () => {
		const h = held(admin());
		const ctrl = createDashboardController(h.source);
		const first = ctrl.loadNetWorth();
		h.asks.at(0)?.fail(new DataSourceError("The server is asleep."));
		await first;
		expect(ctrl.netWorth.value).toEqual({ kind: "error", message: "The server is asleep." });
		const again = ctrl.loadNetWorth(true);
		h.asks.at(1)?.ok(await figures(7));
		await again;
		expect(total(ctrl)).toBe(7);
	});

	it("has words of its own when the failure has none", async () => {
		const h = held(admin());
		const ctrl = createDashboardController(h.source);
		const first = ctrl.loadNetWorth();
		h.asks.at(0)?.fail(new Error("boom"));
		await first;
		const state = ctrl.netWorth.value;
		expect(state.kind === "error" ? state.message : "").toMatch(/net worth/i);
	});

	it("ignores an older answer that arrives after a newer one", async () => {
		const h = held(admin());
		const ctrl = createDashboardController(h.source);
		const first = ctrl.loadNetWorth();
		const second = ctrl.loadNetWorth(true);
		h.asks.at(1)?.ok(await figures(2));
		await second;
		h.asks.at(0)?.ok(await figures(1));
		await first;
		expect(total(ctrl)).toBe(2);
		const third = ctrl.loadNetWorth(true);
		const fourth = ctrl.loadNetWorth(true);
		h.asks.at(3)?.ok(await figures(4));
		await fourth;
		h.asks.at(2)?.fail(new Error("late"));
		await third;
		expect(total(ctrl)).toBe(4);
	});

	it("reads again after a charge is added, keeping what is on screen meanwhile and if that fails", async () => {
		const h = held(admin());
		const ctrl = createDashboardController(h.source);
		await ctrl.start();
		const first = ctrl.loadNetWorth();
		h.asks.at(0)?.ok(await figures(1));
		await first;
		ctrl.amount.value = "1.00";
		ctrl.note.value = "Lamp oil";
		await ctrl.add();
		expect(h.asks).toHaveLength(2);
		expect(total(ctrl)).toBe(1);
		h.asks.at(1)?.fail(new Error("no"));
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(total(ctrl)).toBe(1);
	});
});
