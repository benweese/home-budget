import { describe, expect, it } from "vitest";
import { parseIsoDate } from "../../src/dates.ts";
import { monthlyInterestCents } from "../../src/debts.ts";
import {
	ageAtEndOfYear,
	growthCents,
	isBirthMonth,
	monthYearText,
	monthsUntilRetirement,
	projectBalanceCents,
	retirementMonth,
	scenarioRatesBp,
	socialSecurityClaimAge,
	socialSecurityMonthlyCents,
	socialSecurityRange,
} from "../../src/retirement/math.ts";

const today = parseIsoDate("2026-12-03");
const estimate = { at62Cents: 190_000, at67Cents: 270_000, at70Cents: 335_000 };

describe("a month's growth", () => {
	it("rounds half a cent up, like a month's interest on a debt", () => {
		expect(growthCents(1_000_000, 500)).toBe(4_167);
		expect(growthCents(120, 500)).toBe(1);
		expect(growthCents(119, 500)).toBe(0);
		expect(growthCents(0, 500)).toBe(0);
	});

	it("agrees with the debts' rule for every ordinary balance", () => {
		for (let balance = 0; balance < 2_000_000; balance += 977) {
			expect(growthCents(balance, 700)).toBe(monthlyInterestCents(balance, 700));
		}
	});

	it("stays exact where the plain product would pass the safe integers", () => {
		const balance = 93_000_000_000_007;
		const exact = Number((2n * BigInt(balance) * 1_700n + 120_000n) / 240_000n);
		expect(growthCents(balance, 1_700)).toBe(exact);
	});
});

describe("the projection", () => {
	it("adds the growth, then the month's contributions, month by month", () => {
		// 100,000.00 at 6% with 500.00 a month: 100,500.00 growth first, then 500.00.
		expect(projectBalanceCents(10_000_000, 50_000, 600, 1)).toBe(10_100_000);
		expect(projectBalanceCents(10_000_000, 50_000, 600, 2)).toBe(10_200_500);
	});

	it("leaves the balance alone when there is no month to go", () => {
		expect(projectBalanceCents(10_000_000, 50_000, 600, 0)).toBe(10_000_000);
	});

	it("only adds contributions when the growth is zero", () => {
		expect(projectBalanceCents(100, 25, 0, 4)).toBe(200);
	});
});

describe("the three rates", () => {
	it("are the growth less, at and plus the spread", () => {
		expect(scenarioRatesBp(500, 200)).toEqual({ low: 300, middle: 500, high: 700 });
	});

	it("never puts the low rate below zero", () => {
		expect(scenarioRatesBp(100, 200)).toEqual({ low: 0, middle: 100, high: 300 });
	});
});

describe("months and ages", () => {
	it("knows a birth month from anything else", () => {
		expect(isBirthMonth("1980-04")).toBe(true);
		expect(isBirthMonth("1980-13")).toBe(false);
		expect(isBirthMonth("1980-00")).toBe(false);
		expect(isBirthMonth("1980-4")).toBe(false);
		expect(isBirthMonth("1980-04-01")).toBe(false);
	});

	it("puts retirement in the month the person turns that age", () => {
		expect(retirementMonth("1980-04", 65)).toBe("2045-04");
		expect(retirementMonth("1980-12", 55)).toBe("2035-12");
	});

	it("counts the months from this month to that one, never fewer than none", () => {
		expect(monthsUntilRetirement("1980-04", 65, today)).toBe(220);
		expect(monthsUntilRetirement("1961-12", 65, today)).toBe(0);
		expect(monthsUntilRetirement("1962-01", 65, today)).toBe(1);
		expect(monthsUntilRetirement("1950-01", 65, today)).toBe(0);
	});

	it("gives the age at the year's end from the birth year alone", () => {
		expect(ageAtEndOfYear("1976-12", 2026)).toBe(50);
		expect(ageAtEndOfYear("1976-01", 2026)).toBe(50);
	});

	it("words a month", () => {
		expect(monthYearText("2045-04")).toBe("April 2045");
		expect(monthYearText("2035-12")).toBe("December 2035");
		expect(monthYearText("2035-01")).toBe("January 2035");
	});
});

describe("Social Security", () => {
	it("is claimed at the retirement age, held to 62 through 70", () => {
		expect(socialSecurityClaimAge(55)).toBe(62);
		expect(socialSecurityClaimAge(61)).toBe(62);
		expect(socialSecurityClaimAge(62)).toBe(62);
		expect(socialSecurityClaimAge(66)).toBe(66);
		expect(socialSecurityClaimAge(70)).toBe(70);
		expect(socialSecurityClaimAge(71)).toBe(70);
	});

	it.each([
		[62, 190_000],
		[63, 206_000],
		[66, 254_000],
		[67, 270_000],
		[68, 291_667],
		[69, 313_333],
		[70, 335_000],
	])("at %i is on the straight line between the entered figures: %i", (age, cents) => {
		expect(socialSecurityMonthlyCents(estimate, age)).toBe(cents);
	});

	it("ranges from the low percent of the estimate to the whole of it", () => {
		expect(socialSecurityRange(270_000, 78)).toEqual({ lowCents: 210_600, highCents: 270_000 });
		expect(socialSecurityRange(50, 1)).toEqual({ lowCents: 1, highCents: 50 });
		expect(socialSecurityRange(49, 1)).toEqual({ lowCents: 0, highCents: 49 });
		expect(socialSecurityRange(1000, 0)).toEqual({ lowCents: 0, highCents: 1000 });
	});
});
