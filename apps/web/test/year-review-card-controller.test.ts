import { describe, expect, it } from "vitest";
import { parseIsoDate } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { DataSourceError } from "../src/data/data-source.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";
import {
	createDashboardController,
	type DashboardSource,
} from "../src/pages/dashboard/dashboard-controller.ts";

/** A source whose year in review read can be held and then answered or failed, counting how often it was asked. */
function held(base: DashboardSource) {
	const asked = { count: 0 };
	let release: { ok: () => void; fail: (e: Error) => void } | undefined;
	const source: DashboardSource = {
		...base,
		getYearReview: () => {
			asked.count += 1;
			return new Promise((resolve, reject) => {
				release = {
					ok: () => {
						void base.getYearReview().then(resolve, reject);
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

describe("the Year in review card's read", () => {
	it("starts idle: a dashboard without the card never asks", async () => {
		const mock = admin();
		let asked = 0;
		const ctrl = createDashboardController({
			...mock,
			getYearReview: () => {
				asked += 1;
				return mock.getYearReview();
			},
		});
		await ctrl.start();
		expect(ctrl.yearReview.value).toEqual({ kind: "idle" });
		expect(asked).toBe(0);
	});

	it("reads once however often it is asked, while it loads and after it is ready", async () => {
		const h = held(admin());
		const ctrl = createDashboardController(h.source);
		const asks = [1, 2, 3].map(() => ctrl.loadYearReview());
		expect(ctrl.yearReview.value).toEqual({ kind: "loading" });
		h.release()?.ok();
		await Promise.all(asks);
		expect(h.asked.count).toBe(1);
		expect(ctrl.yearReview.value.kind).toBe("ready");
		await ctrl.loadYearReview();
		expect(h.asked.count).toBe(1);
	});

	it("says it in words when the read fails, and Try again reads again", async () => {
		const h = held(admin());
		const ctrl = createDashboardController(h.source);
		const first = ctrl.loadYearReview();
		h.release()?.fail(new DataSourceError("The server is asleep."));
		await first;
		expect(ctrl.yearReview.value).toEqual({ kind: "error", message: "The server is asleep." });
		// After a failure the next ask reads again, and so does a forced one.
		const again = ctrl.loadYearReview(true);
		expect(ctrl.yearReview.value).toEqual({ kind: "loading" });
		h.release()?.ok();
		await again;
		expect(ctrl.yearReview.value.kind).toBe("ready");
		expect(h.asked.count).toBe(2);
	});

	it("reads again on a plain ask after a failure, and Try again forces a read even when it is ready", async () => {
		const mock = admin();
		let asked = 0;
		let fail = true;
		const ctrl = createDashboardController({
			...mock,
			getYearReview: () => {
				asked += 1;
				return fail ? Promise.reject(new Error("down")) : mock.getYearReview();
			},
		});
		await ctrl.loadYearReview();
		expect(ctrl.yearReview.value.kind).toBe("error");
		fail = false;
		await ctrl.loadYearReview();
		expect(ctrl.yearReview.value.kind).toBe("ready");
		await ctrl.loadYearReview(true);
		expect(asked).toBe(3);
	});

	it("gives an unreadable error a plain default message", async () => {
		const mock = admin();
		const ctrl = createDashboardController({
			...mock,
			getYearReview: () => Promise.reject(new Error("boom: internal detail")),
		});
		await ctrl.loadYearReview();
		expect(ctrl.yearReview.value).toEqual({
			kind: "error",
			message: "Can't load the year in review right now. Check the connection and try again.",
		});
	});

	it("ignores an answer that arrives after a newer ask", async () => {
		const mock = admin();
		const answers: ((view: Awaited<ReturnType<typeof mock.getYearReview>>) => void)[] = [];
		const ctrl = createDashboardController({
			...mock,
			getYearReview: () =>
				new Promise((resolve) => {
					answers.push(resolve);
				}),
		});
		const view = await mock.getYearReview();
		const older = ctrl.loadYearReview();
		const newer = ctrl.loadYearReview(true);
		answers.at(1)?.(view);
		await newer;
		expect(ctrl.yearReview.value).toEqual({ kind: "ready", view });
		answers.at(0)?.({ ...view, today: parseIsoDate("2020-01-01") });
		await older;
		expect(ctrl.yearReview.value).toEqual({ kind: "ready", view });
	});

	it("ignores a late failure that arrives after a newer ask", async () => {
		const mock = admin();
		const rejects: ((e: Error) => void)[] = [];
		const answers: ((view: Awaited<ReturnType<typeof mock.getYearReview>>) => void)[] = [];
		const ctrl = createDashboardController({
			...mock,
			getYearReview: () =>
				new Promise((resolve, reject) => {
					answers.push(resolve);
					rejects.push(reject);
				}),
		});
		const view = await mock.getYearReview();
		const older = ctrl.loadYearReview();
		const newer = ctrl.loadYearReview(true);
		answers.at(1)?.(view);
		await newer;
		rejects.at(0)?.(new Error("late"));
		await older;
		expect(ctrl.yearReview.value).toEqual({ kind: "ready", view });
	});

	it("reads again after a charge is added, keeping the figures on screen while it does", async () => {
		const mock = admin();
		let asked = 0;
		const ctrl = createDashboardController(
			{
				...mock,
				getYearReview: () => {
					asked += 1;
					return mock.getYearReview();
				},
			},
			() => "req",
		);
		await ctrl.start();
		await ctrl.loadYearReview();
		expect(asked).toBe(1);
		ctrl.setAmount("12.00");
		ctrl.setNote("Test snack");
		await ctrl.add();
		await settle();
		expect(asked).toBe(2);
		expect(ctrl.yearReview.value.kind).toBe("ready");
	});

	it("keeps the old figures when the read after a charge fails, and does not read when the card has not asked", async () => {
		const mock = admin();
		let asked = 0;
		let fail = false;
		const ctrl = createDashboardController(
			{
				...mock,
				getYearReview: () => {
					asked += 1;
					return fail ? Promise.reject(new Error("down")) : mock.getYearReview();
				},
			},
			() => "req",
		);
		await ctrl.start();
		ctrl.setAmount("12.00");
		ctrl.setNote("First snack");
		await ctrl.add();
		await settle();
		expect(asked).toBe(0);
		await ctrl.loadYearReview();
		const before = ctrl.yearReview.value;
		fail = true;
		ctrl.setAmount("13.00");
		ctrl.setNote("Second snack");
		await ctrl.add();
		await settle();
		expect(asked).toBe(2);
		expect(ctrl.yearReview.value).toEqual(before);
	});
});
