import { describe, expect, it } from "vitest";
import { buildForecast, parseIsoDate, type ForecastInput } from "../src/index.ts";

const d = parseIsoDate;
const today = d("2026-12-03");

const input = (over: Partial<ForecastInput> = {}): ForecastInput => ({
	today,
	openingCents: 100_000,
	entries: [],
	recurring: [],
	envelopes: [],
	moves: [],
	...over,
});

describe("planned needs in the forecast (MR-430)", () => {
	it("counts a need on its day, as money out, after the entries and recurring items", () => {
		const forecast = buildForecast(
			input({
				plannedCosts: [{ id: "p1", name: "Gargoyle repair", costCents: 25_000, date: d("2026-12-10") }],
			}),
		);
		const day = forecast.days.find((x) => x.date === "2026-12-10");
		expect(day?.lines).toEqual([
			{
				kind: "planned-cost",
				plannedId: "p1",
				name: "Gargoyle repair",
				amountCents: -25_000,
				plannedFor: "2026-12-10",
				pastDue: false,
			},
		]);
		expect(day?.changeCents).toBe(-25_000);
		expect(day?.endingCents).toBe(75_000);
		// Every day before is untouched; every day after carries the cost.
		expect(forecast.days.find((x) => x.date === "2026-12-09")?.endingCents).toBe(100_000);
		expect(forecast.days.at(-1)?.endingCents).toBe(75_000);
	});

	it("counts a need dated today on today and does not call it past due", () => {
		const forecast = buildForecast(
			input({ plannedCosts: [{ id: "p1", name: "Today", costCents: 1_000, date: today }] }),
		);
		expect(forecast.days.at(0)?.lines).toEqual([
			{
				kind: "planned-cost",
				plannedId: "p1",
				name: "Today",
				amountCents: -1_000,
				plannedFor: today,
				pastDue: false,
			},
		]);
	});

	it("counts a need dated before today on today, marked past due", () => {
		const forecast = buildForecast(
			input({ plannedCosts: [{ id: "p1", name: "Late", costCents: 1_000, date: d("2026-11-30") }] }),
		);
		expect(forecast.days.at(0)?.lines).toEqual([
			{
				kind: "planned-cost",
				plannedId: "p1",
				name: "Late",
				amountCents: -1_000,
				plannedFor: "2026-11-30",
				pastDue: true,
			},
		]);
		expect(forecast.days.at(0)?.endingCents).toBe(99_000);
	});

	it("counts a need on the first and the last forecast day, and leaves one past the window out", () => {
		const forecast = buildForecast(
			input({
				plannedCosts: [
					{ id: "a", name: "A", costCents: 100, date: today },
					{ id: "b", name: "B", costCents: 200, date: d("2027-03-02") },
					{ id: "c", name: "C", costCents: 400, date: d("2027-03-03") },
				],
			}),
		);
		expect(forecast.last).toBe("2027-03-02");
		expect(forecast.days.at(0)?.changeCents).toBe(-100);
		expect(forecast.days.at(-1)?.changeCents).toBe(-200);
		expect(forecast.days.at(-1)?.endingCents).toBe(100_000 - 300);
	});

	it("adds up two needs on one day", () => {
		const forecast = buildForecast(
			input({
				plannedCosts: [
					{ id: "a", name: "A", costCents: 100, date: d("2026-12-05") },
					{ id: "b", name: "B", costCents: 250, date: d("2026-12-05") },
				],
			}),
		);
		const day = forecast.days.find((x) => x.date === "2026-12-05");
		expect(day?.lines.length).toBe(2);
		expect(day?.changeCents).toBe(-350);
	});

	it("never changes the forecast when there are no planned costs", () => {
		const a = buildForecast(input());
		const b = buildForecast(input({ plannedCosts: [] }));
		expect(b).toEqual(a);
	});

	it("refuses a cost that is not whole cents or not above zero", () => {
		const bad = (costCents: number) =>
			buildForecast(input({ plannedCosts: [{ id: "a", name: "A", costCents, date: today }] }));
		expect(() => bad(10.5)).toThrow(RangeError);
		expect(() => bad(0)).toThrow(RangeError);
		expect(() => bad(-5)).toThrow(RangeError);
	});
});
