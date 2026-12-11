import { describe, expect, it } from "vitest";
import { buildInsights, parseIsoDate } from "@home-budget/core";
import { insightsViewSchema } from "@home-budget/core/wire";
import { demoNow, insightsInput } from "../src/index.ts";

const today = parseIsoDate("2026-12-03");
const viewOf = (scenario?: Parameters<typeof insightsInput>[1], now = demoNow) =>
	buildInsights(insightsInput(parseIsoDate(now.toISOString().slice(0, 10)), scenario), { now });

describe("the Addams household's Insights history", () => {
	it("is four whole months to the demo's Thursday, and the wire schema takes it", () => {
		const view = buildInsights(insightsInput(today), { now: demoNow });
		expect(view.history).toEqual({ state: "ok", firstDay: "2026-09-01", monthCount: 4 });
		expect(view.months.map((m) => [m.month, m.coverage])).toEqual([
			["2026-09", "full"],
			["2026-10", "full"],
			["2026-11", "full"],
			["2026-12", "full"],
		]);
		expect(view.compare.available).toBe(true);
		expect(insightsViewSchema.safeParse(view).success).toBe(true);
	});

	it("leaves out what is not spending and keeps what Morticia made private out of every name", () => {
		const view = buildInsights(insightsInput(today), { now: demoNow });
		const text = JSON.stringify(view);
		expect(text).not.toMatch(
			/dividends|Transfer to trust|set-aside|Secret admirer|florist|Fester|Surprise|surprise|Hush/i,
		);
		expect(view.byEnvelope.map((r) => r.name)).not.toContain("Check back");
		expect(view.trend.find((t) => t.hidden)).toMatchObject({ name: "Private", id: "private-1" });
		expect(view.trend.find((t) => t.name === "Gomez's train set")).toBeDefined();
		expect(view.byStore.length + view.topStores.thisMonth.length).toBeGreaterThan(0);
	});

	it("shows Morticia her own private envelope and purchase by name, and Gomez's train set as Private", () => {
		const view = buildInsights(insightsInput(today, "history", "morticia"), { now: demoNow });
		const text = JSON.stringify(view);
		expect(text).not.toMatch(/train set|Model Rail/i);
		expect(view.trend.find((t) => t.hidden)).toMatchObject({ name: "Private", id: "private-1" });
		expect(view.trend.find((t) => t.id === "surprise")).toMatchObject({
			name: "Surprise gifts",
			hidden: false,
		});
		expect(insightsViewSchema.safeParse(view).success).toBe(true);
		// Her own purchase she ticked Private is named to her (late in the month, when it has happened).
		const late = buildInsights(insightsInput(parseIsoDate("2026-12-31"), "history", "morticia"), {
			now: new Date("2026-12-31T17:00:00Z"),
		});
		expect(late.byStore.some((s) => s.name === "Hush Hush Gifts")).toBe(true);
	});

	it("puts a purchase Morticia ticked Private under Private purchases, never by its name", () => {
		const view = buildInsights(insightsInput(parseIsoDate("2026-12-31")), {
			now: new Date("2026-12-31T17:00:00Z"),
		});
		const stores = view.byStore.map((s) => s.name);
		expect(stores).not.toContain("Private transaction");
		expect(stores).not.toContain("Hush Hush Gifts");
		expect(view.byStore.some((s) => s.hidden && s.name === "Private purchases")).toBe(true);
	});

	it("shows each state: one month, a first month that began part-way, and nothing spent", () => {
		expect(viewOf("one-month").history).toMatchObject({ state: "one-month", monthCount: 1 });
		expect(viewOf("one-month").highlights.at(0)?.kind).toBe("history-short");
		const partial = viewOf("partial");
		expect(partial.compare).toMatchObject({ available: false, gap: "last-month-partial" });
		expect(partial.months.at(0)?.coverage).toBe("from-mid-month");
		expect(viewOf("empty").history.state).toBe("empty");
		expect(viewOf("empty").highlights.map((h) => h.kind)).toEqual(["history-empty"]);
	});

	it("moves with the day it is built for", () => {
		const later = buildInsights(insightsInput(parseIsoDate("2027-02-12")), {
			now: new Date("2027-02-12T17:00:00Z"),
		});
		expect(later.months.at(-1)?.month).toBe("2027-02");
		expect(later.months).toHaveLength(4);
		expect(later.compare.available).toBe(true);
	});
});
