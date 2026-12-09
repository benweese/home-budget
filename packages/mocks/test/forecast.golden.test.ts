/**
 * The rolling forecast for the Addams household (`forecastInput`, as of the demo's Thursday Dec 3): the expected
 * 90-day series, the anchor days worked by hand, and the selectors and spend check over it.
 */

import { describe, expect, it } from "vitest";
import {
	buildForecast,
	checkCashFlow,
	daysUnder,
	mortgagePot,
	nextPayday,
	parseIsoDate,
	scariestDay,
	type ForecastLine,
} from "@home-budget/core";
import { forecastInput, openingBalanceCents, settings } from "../src/index.ts";
import { forecastGolden } from "./forecast-golden.ts";

const d = parseIsoDate;
const forecast = buildForecast(forecastInput);
const day = (date: string) => {
	const found = forecast.days.find((x) => x.date === date);
	if (!found) throw new Error(`no day ${date}`);
	return found;
};
const reserve = (lines: readonly ForecastLine[], envelopeId: string): number | undefined =>
	lines.find((l) => l.kind === "reserve" && l.envelopeId === envelopeId)?.amountCents;

describe("the Addams forecast", () => {
	it("matches the golden series, 90 days from Dec 3 to Mar 2", () => {
		expect(forecastGolden).toHaveLength(90);
		expect(forecast.days.map((x) => [x.date, x.endingCents])).toEqual(forecastGolden);
	});

	it("today: the bank balance less what hasn't posted and what the envelopes still hold back", () => {
		// Pending Raven's Roost and the charged train set (dated Dec 2) count today, past due; so do the custom
		// envelope's reserve: the train set 400 - 129 = 271. The gift fund holds nothing back: its money is in savings. The weekly
		// envelopes hold this week's money on its Friday (Dec 4), not today.
		expect(day("2026-12-03").endingCents).toBe(openingBalanceCents - 2_650 - 12_900 - 27_100);
		expect(day("2026-12-03").endingCents).toBe(544_750);
		const lines = day("2026-12-03").lines;
		expect(lines.filter((l) => l.kind === "entry" && l.pastDue)).toHaveLength(2);
		expect(reserve(lines, "groceries")).toBeUndefined();
		expect(reserve(lines, "shopping")).toBeUndefined();
		expect(reserve(lines, "eatingout")).toBeUndefined();
		expect(reserve(lines, "trains")).toBe(-27_100);
		expect(reserve(lines, "fester")).toBeUndefined();
		// Halloween is closed: nothing held back.
		expect(reserve(lines, "halloween")).toBeUndefined();
	});

	it("Dec 4: Gomez's dividends and the set-aside are entries, so the schedule adds nothing twice", () => {
		const lines = day("2026-12-04").lines;
		// The week's Friday also holds what the three weekly envelopes have left:
		// Groceries 225 + 20 moved in - 87.40 - 30 = 127.60, Shopping 90 - 12 - 20 = 58, Eating out 75 - 26.50 = 48.50.
		expect(lines.map((l) => l.kind)).toEqual(["entry", "entry", "reserve", "reserve", "reserve"]);
		expect(reserve(lines, "groceries")).toBe(-12_760);
		expect(reserve(lines, "shopping")).toBe(-5_800);
		expect(reserve(lines, "eatingout")).toBe(-4_850);
		expect(day("2026-12-04").endingCents).toBe(
			544_750 + 310_000 - settings.setAsideCents - 12_760 - 5_800 - 4_850,
		);
		expect(day("2026-12-04").endingCents).toBe(758_840);
		expect(day("2026-12-04").flags).toMatchObject({ payday: true, mortgagePayday: true });
		expect(day("2026-12-05").endingCents).toBe(758_840 - 3_500);
	});

	it("holds each coming week's envelopes back on its Friday, not its Tuesday", () => {
		const lines = day("2026-12-11").lines;
		expect([22_500, 9_000, 7_500]).toEqual(
			["groceries", "shopping", "eatingout"].map((id) => -(reserve(lines, id) ?? 0)),
		);
		expect(day("2026-12-11").changeCents).toBe(-39_000);
		// The Tuesday the week starts on holds nothing yet.
		expect(day("2026-12-08").lines).toEqual([]);
		expect(day("2026-12-08").changeCents).toBe(0);
	});

	it("shifts the Jan 1 holiday payday to Dec 31, and the new year's set-aside from Jan 15", () => {
		expect(day("2027-01-01").flags.holiday).toBe("New Year's Day");
		expect(day("2026-12-31").flags).toMatchObject({ payday: true, mortgagePayday: true });
		expect(day("2026-12-31").changeCents).toBe(310_000 - 72_500 - 9_800);
		// Jan 15 is also a Friday: the week's envelopes (225 + 90 + 75 = 390) are held on it.
		expect(day("2027-01-15").changeCents).toBe(310_000 + 145_000 - 75_000 - 39_000);
		expect(forecast.mortgage.shifts.get(d("2026-12-31"))).toBe("2027-01-01");
		// Morticia's 15th paycheck, on the holiday Monday Feb 15, lands Fri Feb 12.
		expect(day("2027-02-12").lines.some((l) => l.kind === "recurring" && l.paycheck === "paycheck")).toBe(
			true,
		);
		expect(day("2027-02-15").flags.holiday).toBe("Washington's Birthday");
	});

	it("ends Mar 2 with every Friday's reserve held (the last is Feb 26) and no stored rows", () => {
		expect(forecast.last).toBe("2027-03-02");
		expect(day("2027-03-02").endingCents).toBe(2_016_890);
		// Mar 2 starts a week whose Friday (Mar 5) is past the 90 days: nothing is held for it yet.
		expect(reserve(day("2027-03-02").lines, "groceries")).toBeUndefined();
		expect(reserve(day("2027-02-26").lines, "groceries")).toBe(-22_500);
	});

	it("names the scariest day, the next payday and the days under the cushion", () => {
		expect(scariestDay(forecast)).toEqual({ date: "2026-12-03", cents: 544_750 });
		expect(nextPayday(forecast)).toEqual({ date: "2026-12-04", cents: 310_000 });
		expect(daysUnder(forecast, settings.cushionCents)).toEqual([]);
		expect(daysUnder(forecast, 600_000).map((x) => x.date)).toEqual(["2026-12-03"]);
		expect(daysUnder(forecast, 0)).toEqual([]);
	});

	describe("the spend check over it", () => {
		const check = (amount: number, date: string) =>
			checkCashFlow(
				amount,
				d(date),
				forecastInput.today,
				settings.cushionCents,
				forecast.balances,
				forecast.mortgage,
			);

		it("says yes for a purchase the balances cover, through the 15th", () => {
			expect(check(50_000, "2026-12-03")).toEqual({
				status: "yes",
				horizon: "2026-12-15",
				lowest: { date: "2026-12-03", cents: 494_750 },
			});
		});

		it("says no on a day before the month's first mortgage payday (locked)", () => {
			expect(check(500_000, "2026-12-03")).toMatchObject({ status: "no", reason: "locked" });
		});

		it("asks when every dip is outside the lock window and the pot covers it", () => {
			// Dec 8 to 14 sit at 714,340 to 754,340 (a week's money is held on Friday): a 700,000 purchase leaves
			// 14,340 at its lowest (Dec 13).
			expect(mortgagePot(forecast.mortgage.entries, d("2026-12-08"), forecast.mortgage.shifts)).toBe(72_500);
			expect(check(700_000, "2026-12-08")).toMatchObject({
				status: "ask",
				horizon: "2026-12-15",
				lowest: { date: "2026-12-13", cents: 14_340 },
				shortfall: 35_660,
				needBy: "2026-12-13",
				pot: 72_500,
			});
		});

		it("says no when the pot can't cover the dip", () => {
			expect(check(760_000, "2026-12-08")).toMatchObject({
				status: "no",
				reason: "pot too small",
				pot: 72_500,
			});
		});

		it("reaches the horizon of a purchase on Dec 15 or later: Jan 15", () => {
			expect(check(1_000, "2026-12-16")).toMatchObject({ status: "yes", horizon: "2027-01-15" });
		});
	});
});
