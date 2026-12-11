import { describe, expect, it } from "vitest";
import { parseIsoDate } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { DataSourceError } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import {
	createDashboardController,
	type DashboardSource,
} from "../src/pages/dashboard/dashboard-controller.ts";

/** A source whose insights read can be held and then answered or failed, counting how often it was asked. */
function held(base: DashboardSource) {
	const asked = { count: 0 };
	let release: { ok: () => void; fail: (e: Error) => void } | undefined;
	const source: DashboardSource = {
		...base,
		getInsights: () => {
			asked.count += 1;
			return new Promise((resolve, reject) => {
				release = {
					ok: () => {
						void base.getInsights().then(resolve, reject);
					},
					fail: (e) => {
						reject(e);
					},
				};
			});
		},
	};
	return { source, asked, release: () => release };
}

const admin = () => createMockDataSource({ as: "admin", now: demoNow });
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("the Insights widgets' one read", () => {
	it("starts idle: a dashboard with no Insights widget never asks", async () => {
		const mock = admin();
		let asked = 0;
		const ctrl = createDashboardController({
			...mock,
			getInsights: () => {
				asked += 1;
				return mock.getInsights();
			},
		});
		await ctrl.start();
		expect(ctrl.insights.value).toEqual({ kind: "idle" });
		expect(asked).toBe(0);
	});

	it("reads once however many widgets ask, and then every widget sees the same view", async () => {
		const h = held(admin());
		const ctrl = createDashboardController(h.source);
		const asks = [1, 2, 3, 4, 5].map(() => ctrl.loadInsights());
		expect(ctrl.insights.value).toEqual({ kind: "loading" });
		h.release()?.ok();
		await Promise.all(asks);
		expect(h.asked.count).toBe(1);
		expect(ctrl.insights.value.kind).toBe("ready");
		await ctrl.loadInsights();
		expect(h.asked.count).toBe(1);
	});

	it("says it in words when the read fails, and Try again reads again", async () => {
		const h = held(admin());
		const ctrl = createDashboardController(h.source);
		const first = ctrl.loadInsights();
		h.release()?.fail(new DataSourceError("The server is asleep."));
		await first;
		expect(ctrl.insights.value).toEqual({ kind: "error", message: "The server is asleep." });
		// Try again forces a fresh read.
		const again = ctrl.loadInsights(true);
		expect(ctrl.insights.value).toEqual({ kind: "loading" });
		h.release()?.ok();
		await again;
		expect(ctrl.insights.value.kind).toBe("ready");
		expect(h.asked.count).toBe(2);
	});

	it("gives an unreadable error a plain default message", async () => {
		const mock = admin();
		const ctrl = createDashboardController({
			...mock,
			getInsights: () => Promise.reject(new Error("boom: internal detail")),
		});
		await ctrl.loadInsights();
		expect(ctrl.insights.value).toEqual({
			kind: "error",
			message: "Can't load the insights right now. Check the connection and try again.",
		});
	});

	it("ignores an answer that arrives after a newer ask", async () => {
		const mock = admin();
		const answers: ((view: Awaited<ReturnType<typeof mock.getInsights>>) => void)[] = [];
		const ctrl = createDashboardController({
			...mock,
			getInsights: () =>
				new Promise((resolve) => {
					answers.push(resolve);
				}),
		});
		const view = await mock.getInsights();
		const older = ctrl.loadInsights();
		const newer = ctrl.loadInsights(true);
		answers.at(1)?.(view);
		await newer;
		expect(ctrl.insights.value).toEqual({ kind: "ready", view });
		answers.at(0)?.({ ...view, today: parseIsoDate("2020-01-01") });
		await older;
		expect(ctrl.insights.value).toEqual({ kind: "ready", view });
	});

	it("reads again after a charge is added, keeping the figures on screen while it does", async () => {
		const mock = admin();
		let asked = 0;
		const ctrl = createDashboardController(
			{
				...mock,
				getInsights: () => {
					asked += 1;
					return mock.getInsights();
				},
			},
			() => "req",
		);
		await ctrl.start();
		await ctrl.loadInsights();
		expect(asked).toBe(1);
		ctrl.setAmount("12.00");
		ctrl.setNote("Test snack");
		await ctrl.add();
		await settle();
		expect(asked).toBe(2);
		expect(ctrl.insights.value.kind).toBe("ready");
	});

	it("does not read after a charge when no Insights widget has asked yet", async () => {
		const mock = admin();
		let asked = 0;
		const ctrl = createDashboardController(
			{
				...mock,
				getInsights: () => {
					asked += 1;
					return mock.getInsights();
				},
			},
			() => "req",
		);
		await ctrl.start();
		ctrl.setAmount("12.00");
		ctrl.setNote("Test snack");
		await ctrl.add();
		await settle();
		expect(asked).toBe(0);
	});

	it("keeps the old figures when the read after a charge fails", async () => {
		const mock = admin();
		let fail = false;
		const ctrl = createDashboardController(
			{
				...mock,
				getInsights: () => (fail ? Promise.reject(new Error("down")) : mock.getInsights()),
			},
			() => "req",
		);
		await ctrl.start();
		await ctrl.loadInsights();
		const before = ctrl.insights.value;
		fail = true;
		ctrl.setAmount("12.00");
		ctrl.setNote("Test snack");
		await ctrl.add();
		await settle();
		expect(ctrl.insights.value).toBe(before);
	});
});
