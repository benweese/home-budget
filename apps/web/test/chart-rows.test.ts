import { dashboardHome, parseIsoDate, type BalanceChart } from "@home-budget/core";
import { describe, expect, it } from "vitest";
import { dayRows } from "../src/pages/dashboard/chart-rows.ts";
import { createMockDataSource } from "../src/data/mock-data-source.ts";

const chartFor = async (scenario?: "bad" | "tight") => {
	const source = createMockDataSource({ as: "admin", ...(scenario === undefined ? {} : { scenario }) });
	return dashboardHome(await source.dashboardSnapshot(), source.now()).chart;
};

describe("dayRows", () => {
	it("has one row per chart day, in order, with the day and balance in words", async () => {
		const chart = await chartFor();
		const rows = dayRows(chart);
		expect(rows).toHaveLength(chart.points.length);
		expect(rows.at(0)).toMatchObject({ date: "2026-12-03", day: "Thu, Dec 3", balance: "$5,447.50" });
		expect(rows.map((r) => r.date)).toEqual(chart.points.map((p) => p.date));
	});

	it("says today, weekends, bank holidays and paydays as notes", async () => {
		const rows = dayRows(await chartFor());
		const byDate = (d: string) => rows.find((r) => r.date === d)?.notes;
		expect(byDate("2026-12-03")).toContain("Today");
		expect(byDate("2026-12-04")).toEqual(expect.arrayContaining(["Mortgage payday +$3,100.00"]));
		expect(byDate("2026-12-05")).toContain("Weekend");
		expect(byDate("2026-12-25")).toContain("Bank holiday: Christmas Day");
		expect(byDate("2026-12-09")).toEqual([]);
	});

	it("marks days below zero (and says it) and days under the cushion", async () => {
		const rows = dayRows(await chartFor("bad"));
		const first = rows.at(0);
		expect(first?.belowZero).toBe(true);
		expect(first?.notes).toContain("Below zero");
		expect(first?.notes).not.toContain("Under the cushion");
		expect(rows.filter((r) => r.belowZero)).toHaveLength(15);
	});

	it("says a plain payday, one with nothing new, and the cushion", () => {
		const day = (d: string) => ({ date: parseIsoDate(d), cents: 100, belowZero: false, underCushion: true });
		const chart: BalanceChart = {
			points: [day("2026-12-01"), day("2026-12-02"), day("2026-12-03")],
			bands: [],
			paydays: [
				{ index: 0, date: parseIsoDate("2026-12-01"), cents: 5_000, checks: 2, mortgage: false },
				{ index: 1, date: parseIsoDate("2026-12-02"), cents: 0, checks: 1, mortgage: false },
			],
			todayIndex: 2,
			cushionCents: 500,
			yMinCents: 0,
			yMaxCents: 1_000,
			summary: "",
			stats: [],
		};
		expect(dayRows(chart).map((r) => r.notes)).toEqual([
			["Payday +$50.00 (2 checks)", "Under the cushion"],
			["Payday", "Under the cushion"],
			["Today", "Under the cushion"],
		]);
	});
});
