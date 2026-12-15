import { describe, expect, it } from "vitest";
import { buildYearReview, parseIsoDate, type YearInsight } from "@home-budget/core";
import { yearReviewViewSchema } from "@home-budget/core/wire";
import { yearReviewInput, type YearReviewScenario } from "../src/index.ts";

const today = parseIsoDate("2026-12-03");
const now = new Date("2026-12-03T17:00:00Z");
const states = (scenario: YearReviewScenario, viewer: "gomez" | "morticia" = "gomez", year?: number) =>
	buildYearReview(yearReviewInput(today, scenario, viewer), { now, ...(year === undefined ? {} : { year }) });
const insightStates = (insights: readonly YearInsight[]): string[] => insights.map((i) => i.state);

describe("the Addams household's year in review", () => {
	it("has figures in all seven insights with fifteen months of history", () => {
		const view = states("full");
		expect(view.history.state).toBe("full");
		expect(insightStates(view.insights)).toEqual(Array(7).fill("figures"));
		expect(yearReviewViewSchema.safeParse(JSON.parse(JSON.stringify(view))).success).toBe(true);
	});

	it("says the history began part-way, empty, or not enough, in each smaller state", () => {
		expect(states("partial").history.state).toBe("partial");
		expect(states("one-month").insights.some((i) => i.state === "not-enough-history")).toBe(true);
		const empty = states("empty");
		expect(empty.history.state).toBe("empty");
		expect(empty.totalCents).toBe(0);
	});

	it("asks for the hours a week only when the household has not set them", () => {
		expect(states("no-hours").insights.at(0)?.state).toBe("needs-setting");
		expect(states("full").insights.at(0)?.state).toBe("figures");
	});

	it("reaches a past year with history from September of the year before", () => {
		const past = states("full", "gomez", 2025);
		expect(past.period.toDate).toBe(false);
		expect(past.history.state).toBe("partial");
	});

	it("shows Morticia no more of Gomez's private envelope than its amount", () => {
		const text = JSON.stringify(states("full", "morticia"));
		expect(text).not.toContain("Model Rail Emporium");
		expect(JSON.stringify(states("full", "gomez"))).not.toContain("Surprise gifts");
	});
});
