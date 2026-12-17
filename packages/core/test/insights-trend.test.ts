import { describe, expect, it } from "vitest";
import {
	INSIGHTS_DEFAULT_MONTHS,
	trendShortNote,
	trendWindow,
	usualMonths,
	USUAL_SHOW,
	type InsightsMonth,
	type TrendRow,
} from "../src/index.ts";

const month = (key: string, total: number, current = false): InsightsMonth => ({
	month: key,
	label: key,
	short: key.slice(5),
	totalCents: total,
	count: 1,
	current,
	days: 30,
	coverage: "full",
});
const row = (id: string, name: string, cents: readonly number[]): TrendRow => ({
	id,
	name,
	hidden: false,
	kind: "custom",
	cents,
	totalCents: cents.reduce((a, b) => a + b, 0),
});

const MONTHS = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08"].map(
	(m, i, all) => month(m, (i + 1) * 100, i === all.length - 1),
);
const VIEW = {
	months: MONTHS,
	trend: [
		row("groceries", "Groceries", [10, 20, 30, 40, 50, 60, 70, 80]),
		row("early", "Early", [500, 500, 0, 0, 0, 0, 0, 0]),
		row("tie-b", "Bravo", [0, 0, 0, 0, 0, 0, 5, 5]),
		row("tie-a", "Alpha", [0, 0, 0, 0, 0, 0, 5, 5]),
	],
};

describe("the window of the Last few months card", () => {
	it("keeps the last months asked for, oldest first", () => {
		const w = trendWindow(VIEW, 3);
		expect(w.months.map((m) => m.month)).toEqual(["2026-06", "2026-07", "2026-08"]);
		expect(w.asked).toBe(3);
		expect(w.showing).toBe("Showing the last 3 months.");
		expect(trendWindow(VIEW, 1).showing).toBe("Showing the last 1 month.");
		expect(w.short).toBe(false);
		expect(w.note).toBeUndefined();
	});

	it("cuts each envelope to the same months and adds up what is left", () => {
		const groceries = trendWindow(VIEW, 3).rows.find((r) => r.id === "groceries");
		expect(groceries?.cents).toEqual([60, 70, 80]);
		expect(groceries?.totalCents).toBe(210);
	});

	it("keeps an envelope whose months cancel out (a refund) as long as something happened", () => {
		const view = { months: MONTHS, trend: [row("refunded", "Refunded", [0, 0, 0, 0, 0, 0, 300, -300])] };
		const w = trendWindow(view, 3);
		expect(w.rows.map((r) => r.id)).toEqual(["refunded"]);
		expect(w.rows.at(0)?.totalCents).toBe(0);
	});

	it("leaves out an envelope that only spent before the window", () => {
		expect(trendWindow(VIEW, 3).rows.map((r) => r.id)).not.toContain("early");
		expect(trendWindow(VIEW, 8).rows.map((r) => r.id)).toContain("early");
	});

	it("orders envelopes biggest first, and by name when they tie", () => {
		expect(trendWindow(VIEW, 3).rows.map((r) => r.id)).toEqual(["groceries", "tie-a", "tie-b"]);
	});

	it("says so when the history is shorter than the choice, and shows what there is", () => {
		const w = trendWindow(VIEW, 12);
		expect(w.months).toHaveLength(8);
		expect(w.short).toBe(true);
		expect(w.note).toBe("Only 8 months of history so far.");
		expect(trendWindow({ months: [MONTHS[0] ?? month("x", 0)], trend: [] }, 3).note).toBe(
			"Only this month so far.",
		);
	});

	it("is not short at exactly the number asked for", () => {
		expect(trendWindow(VIEW, 8).short).toBe(false);
	});

	it("reads a number under one as one, and never mutates the view", () => {
		const copy = JSON.stringify(VIEW);
		expect(trendWindow(VIEW, 0).months).toHaveLength(1);
		expect(trendWindow(VIEW, -4).asked).toBe(1);
		expect(trendWindow(VIEW, 3.9).asked).toBe(3);
		expect(JSON.stringify(VIEW)).toBe(copy);
	});

	it("words the short note for one month and for several", () => {
		expect(trendShortNote(1)).toBe("Only this month so far.");
		expect(trendShortNote(2)).toBe("Only 2 months of history so far.");
		expect(INSIGHTS_DEFAULT_MONTHS).toBe(6);
	});
});

describe("the usual six months", () => {
	it("is one number for the dashboard card's wide default and the insights read", () => {
		// Two constants that must stay equal: a wide Last few months card is set to the months the usual read covers.
		expect(USUAL_SHOW.months).toBe(INSIGHTS_DEFAULT_MONTHS);
		expect(usualMonths("wide")).toBe(INSIGHTS_DEFAULT_MONTHS);
	});
});
