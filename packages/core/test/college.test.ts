import { describe, expect, it } from "vitest";
import {
	COLLEGE_DEFAULTS,
	collegeAssumptionsCheck,
	collegeAssumptionsPriced,
	collegeCostOf,
	collegeKidCheck,
	collegeKidPriced,
	collegeMonthlyNeededCents,
	collegeOutlook,
	collegePhase,
	collegeRates,
	collegeStartYear,
	collegeYearCostCents,
	collegeYears,
	currentSchoolYear,
	monthlyGrowthCents,
	parseIsoDate,
	simulateCollege,
	type CollegeAssumptions,
	type CollegeKid,
	type CollegeKidInput,
} from "../src/index.ts";

const d = parseIsoDate;
const today = d("2026-12-03");

const kid = (over: Partial<CollegeKid> = {}): CollegeKid => ({
	id: "kid-a",
	name: "Kid A",
	birthYear: 2012,
	birthMonth: 3,
	goal: "four_year",
	balanceCents: 1_800_000,
	balanceAsOf: d("2026-12-01"),
	monthlyCents: 25_000,
	...over,
});

/** A small case worked by hand: 1% a month, no cost increase, $1,000.00 a school year, two years from fall 2027. */
const small: CollegeAssumptions = {
	growthBp: 1200,
	costIncreaseBp: 0,
	fourYearCents: 100_000,
	twoYearCents: 100_000,
	fourYearPriceYear: 2026,
	twoYearPriceYear: 2026,
};
const smallKid = (over: Partial<CollegeKid> = {}): CollegeKid =>
	kid({
		birthYear: 2009,
		birthMonth: 1,
		goal: "two_year",
		balanceCents: 100_000,
		balanceAsOf: today,
		monthlyCents: 10_000,
		...over,
	});

describe("collegeStartYear and collegeYears (MR-560)", () => {
	it("is the fall of the birth year plus 18 for January to August, plus 19 from September", () => {
		expect(collegeStartYear(2012, 1)).toBe(2030);
		expect(collegeStartYear(2012, 8)).toBe(2030);
		expect(collegeStartYear(2012, 9)).toBe(2031);
		expect(collegeStartYear(2012, 12)).toBe(2031);
	});

	it("takes the typed start year over the birth month", () => {
		expect(collegeStartYear(2012, 9, 2029)).toBe(2029);
	});

	it("is two years for community college and four for four-year or undecided", () => {
		expect(collegeYears("two_year")).toBe(2);
		expect(collegeYears("four_year")).toBe(4);
		expect(collegeYears("undecided")).toBe(4);
	});
});

describe("currentSchoolYear and the yearly cost (MR-561)", () => {
	it("starts a school year on September 1", () => {
		expect(currentSchoolYear(d("2026-08-31"))).toBe(2025);
		expect(currentSchoolYear(d("2026-09-01"))).toBe(2026);
		expect(currentSchoolYear(d("2027-01-15"))).toBe(2026);
	});

	it("raises today's cost once a year, rounding a half cent up", () => {
		expect(collegeYearCostCents(2_672_000, 300, 0)).toBe(2_672_000);
		expect(collegeYearCostCents(2_672_000, 300, 1)).toBe(2_752_160);
		expect(collegeYearCostCents(2_672_000, 300, 4)).toBe(3_007_360);
		expect(collegeYearCostCents(50, 100, 1)).toBe(51); // 50.5
		expect(collegeYearCostCents(49, 100, 1)).toBe(49); // 49.49
		expect(collegeYearCostCents(100, 0, 9)).toBe(100);
		// A year already past costs today's figure, never less.
		expect(collegeYearCostCents(100_000, 300, -2)).toBe(100_000);
	});
});

describe("the school year a price is for (MR-561)", () => {
	const totals = (day: string, of: CollegeKid, assumptions = COLLEGE_DEFAULTS) => {
		const run = simulateCollege(of, assumptions, d(day), 500);
		return [run.totalCents, run.coveredCents, run.shortCents];
	};

	it("moves no total when the school year turns over on September 1", () => {
		expect(totals("2027-09-01", kid())).toEqual(totals("2027-08-31", kid()));
		expect(totals("2027-09-01", kid())).toEqual(totals("2026-12-03", kid()));
		const own = kid({ yearCostCents: 3_000_000, yearCostPriceYear: 2026 });
		expect(totals("2027-09-01", own)).toEqual(totals("2027-08-31", own));
	});

	it("raises each cost from its own price year", () => {
		const assumptions = { ...small, costIncreaseBp: 1000, fourYearPriceYear: 2027, twoYearPriceYear: 2028 };
		const costs = (over: Partial<CollegeKid>) =>
			simulateCollege(smallKid(over), assumptions, today, 0).draws.map((draw) => draw.costCents);
		// School years 2027 and 2028: community college is priced in 2028, four-year in 2027, the kid's own in 2026.
		expect(costs({})).toEqual([100_000, 100_000]);
		expect(costs({ goal: "undecided" })).toEqual([100_000, 110_000, 121_000, 133_100]);
		expect(costs({ goal: "four_year" })).toEqual([100_000, 110_000, 121_000, 133_100]);
		expect(costs({ yearCostCents: 200_000, yearCostPriceYear: 2026 })).toEqual([220_000, 242_000]);
	});

	it("never raises backwards: a school year before the price year costs the price", () => {
		const late = { ...small, costIncreaseBp: 1000, twoYearPriceYear: 2040 };
		expect(simulateCollege(smallKid(), late, today, 0).totalCents).toBe(200_000);
	});

	it("is the kid's own cost and its year, else the household's for the goal; the starting prices are 2026-27", () => {
		const assumptions = { ...COLLEGE_DEFAULTS, fourYearPriceYear: 2028, twoYearPriceYear: 2029 };
		expect(collegeCostOf(kid(), assumptions)).toEqual({ cents: 2_672_000, priceYear: 2028 });
		expect(collegeCostOf(kid({ goal: "undecided" }), assumptions)).toEqual({
			cents: 2_672_000,
			priceYear: 2028,
		});
		expect(collegeCostOf(kid({ goal: "two_year" }), assumptions)).toEqual({
			cents: 1_547_000,
			priceYear: 2029,
		});
		expect(collegeCostOf(kid({ yearCostCents: 500, yearCostPriceYear: 2031 }), assumptions)).toEqual({
			cents: 500,
			priceYear: 2031,
		});
		expect(COLLEGE_DEFAULTS.fourYearPriceYear).toBe(2026);
		expect(COLLEGE_DEFAULTS.twoYearPriceYear).toBe(2026);
	});

	it("gives a kid's cost this school year's price only when it is added or changed", () => {
		const later = d("2028-09-01");
		const plain = collegeKidPriced(kid(), undefined, later);
		expect(plain).not.toHaveProperty("yearCostPriceYear");
		expect(collegeKidPriced(kid({ yearCostCents: 900 }), undefined, later).yearCostPriceYear).toBe(2028);
		const before = kid({ yearCostCents: 900, yearCostPriceYear: 2026 });
		expect(collegeKidPriced(kid({ yearCostCents: 900 }), before, later).yearCostPriceYear).toBe(2026);
		expect(collegeKidPriced(kid({ yearCostCents: 901 }), before, later).yearCostPriceYear).toBe(2028);
		expect(collegeKidPriced(kid({ yearCostCents: 900 }), kid(), later).yearCostPriceYear).toBe(2028);
		expect(collegeKidPriced(kid(), before, later)).not.toHaveProperty("yearCostPriceYear");
		expect(collegeKidPriced(kid({ yearCostCents: 900 }), undefined, d("2028-08-31")).yearCostPriceYear).toBe(
			2027,
		);
	});

	it("gives each household cost this school year's price only when that cost changes", () => {
		const later = d("2028-09-01");
		const typed = { growthBp: 100, costIncreaseBp: 200, fourYearCents: 2_672_000, twoYearCents: 1_547_000 };
		expect(collegeAssumptionsPriced(typed, COLLEGE_DEFAULTS, later)).toEqual({
			...typed,
			fourYearPriceYear: 2026,
			twoYearPriceYear: 2026,
		});
		expect(
			collegeAssumptionsPriced({ ...typed, fourYearCents: 3_000_000 }, COLLEGE_DEFAULTS, later),
		).toMatchObject({ fourYearPriceYear: 2028, twoYearPriceYear: 2026 });
		expect(
			collegeAssumptionsPriced({ ...typed, twoYearCents: 1_600_000 }, COLLEGE_DEFAULTS, later),
		).toMatchObject({ fourYearPriceYear: 2026, twoYearPriceYear: 2028 });
		// Each keeps its own year, not the other's.
		const before = { ...COLLEGE_DEFAULTS, fourYearPriceYear: 2027 };
		expect(collegeAssumptionsPriced(typed, before, later)).toMatchObject({
			fourYearPriceYear: 2027,
			twoYearPriceYear: 2026,
		});
	});
});

describe("monthlyGrowthCents and the range (MR-562, MR-563)", () => {
	it("is a twelfth of the yearly rate, a half cent rounding up", () => {
		expect(monthlyGrowthCents(100_000, 1200)).toBe(1000);
		expect(monthlyGrowthCents(100_000, 500)).toBe(417); // 416.67
		expect(monthlyGrowthCents(50, 1200)).toBe(1); // 0.5
		expect(monthlyGrowthCents(49, 1200)).toBe(0);
		expect(monthlyGrowthCents(100_000, 0)).toBe(0);
	});

	it("is two points either side of the growth, never below zero", () => {
		expect(collegeRates(500)).toEqual({ low: 300, mid: 500, high: 700 });
		expect(collegeRates(100)).toEqual({ low: 0, mid: 100, high: 300 });
		expect(collegeRates(0)).toEqual({ low: 0, mid: 0, high: 200 });
	});
});

describe("simulateCollege (MR-562)", () => {
	it("deposits on the 1st of each month up to August, then draws each September", () => {
		const run = simulateCollege(smallKid(), small, today, 1200);
		expect(run.savedAtStartCents).toBe(193_053);
		expect(run.draws).toEqual([
			{ year: 2027, costCents: 100_000, coveredCents: 100_000, shortCents: 0 },
			{ year: 2028, costCents: 100_000, coveredCents: 100_000, shortCents: 0 },
		]);
		expect(run.totalCents).toBe(200_000);
		expect(run.coveredCents).toBe(200_000);
		expect(run.shortCents).toBe(0);
		expect(run.leftOverCents).toBe(4_856);
	});

	it("draws what there is and leaves the rest short, the cost raised to each year", () => {
		const run = simulateCollege(kid(), COLLEGE_DEFAULTS, today, 500);
		expect(run.savedAtStartCents).toBe(3_379_931);
		expect(run.draws.map((draw) => [draw.year, draw.costCents, draw.coveredCents])).toEqual([
			[2030, 3_007_360, 3_007_360],
			[2031, 3_097_581, 391_632],
			[2032, 3_190_508, 0],
			[2033, 3_286_223, 0],
		]);
		expect(run.totalCents).toBe(12_581_672);
		expect(run.shortCents).toBe(9_182_680);
		expect(run.leftOverCents).toBe(0);
	});

	it("uses the two-year cost for community college and the four-year cost for undecided", () => {
		const two = simulateCollege(smallKid(), { ...small, fourYearCents: 900_000 }, today, 0);
		expect(two.totalCents).toBe(200_000);
		const undecided = simulateCollege(
			smallKid({ goal: "undecided" }),
			{ ...small, fourYearCents: 900_000 },
			today,
			0,
		);
		expect(undecided.draws).toHaveLength(4);
		expect(undecided.totalCents).toBe(3_600_000);
	});

	it("uses the kid's own yearly cost over the household's", () => {
		const own = smallKid({ yearCostCents: 5_000, yearCostPriceYear: 2026 });
		expect(simulateCollege(own, small, today, 0).totalCents).toBe(10_000);
	});

	it("starts the month after the balance's date, deposits already made at the current amount", () => {
		// Balance as of Oct 31: the Nov 1 and Dec 1 deposits have been made at $100.00, the eight from January are at the new $500.00.
		const run = simulateCollege(
			smallKid({ balanceCents: 0, balanceAsOf: d("2026-10-31") }),
			small,
			today,
			0,
			50_000,
		);
		expect(run.savedAtStartCents).toBe(2 * 10_000 + 8 * 50_000);
	});

	it("counts no September draw on or before the balance's date", () => {
		// Balance read on Sept 1 of the first year: that year is already out of it.
		const run = simulateCollege(smallKid({ balanceAsOf: d("2026-09-01"), startYear: 2026 }), small, today, 0);
		expect(run.draws.map((draw) => draw.year)).toEqual([2027]);
		expect(run.savedAtStartCents).toBeUndefined();
		const august = simulateCollege(
			smallKid({ balanceAsOf: d("2026-08-31"), startYear: 2026 }),
			small,
			today,
			0,
		);
		expect(august.draws.map((draw) => draw.year)).toEqual([2026, 2027]);
		expect(august.savedAtStartCents).toBe(100_000);
	});

	it("keeps the balance as typed when every school year is already counted", () => {
		const run = simulateCollege(smallKid({ startYear: 2025 }), small, today, 1200);
		expect(run.draws).toEqual([]);
		expect(run.leftOverCents).toBe(100_000);
		expect(run.totalCents).toBe(0);
	});

	it("stays in whole safe cents at the far bounds", () => {
		const run = simulateCollege(
			kid({
				birthYear: 2026,
				birthMonth: 11,
				startYear: 2056,
				balanceCents: 1_000_000_000,
				balanceAsOf: d("2021-12-03"),
				monthlyCents: 10_000_000,
			}),
			{ ...COLLEGE_DEFAULTS, costIncreaseBp: 1500, fourYearCents: 50_000_000 },
			today,
			1700,
		);
		expect(Number.isSafeInteger(run.savedAtStartCents)).toBe(true);
		expect(Number.isSafeInteger(run.leftOverCents)).toBe(true);
		expect(Number.isSafeInteger(run.totalCents)).toBe(true);
		expect(run.leftOverCents * 1700).toBeLessThan(Number.MAX_SAFE_INTEGER);
	});
});

describe("collegePhase (MR-560)", () => {
	it("is saving until September 1 of the start year, then in college, then finished", () => {
		const two = smallKid({ startYear: 2027 });
		expect(collegePhase(two, d("2027-08-31"))).toBe("saving");
		expect(collegePhase(two, d("2027-09-01"))).toBe("in_college");
		expect(collegePhase(two, d("2029-08-31"))).toBe("in_college");
		expect(collegePhase(two, d("2029-09-01"))).toBe("finished");
	});
});

describe("collegeMonthlyNeededCents (MR-564)", () => {
	it("is the least whole-cent deposit that leaves nothing short at the middle rate", () => {
		expect(collegeMonthlyNeededCents(smallKid(), small, today)).toBe(9_486);
		expect(simulateCollege(smallKid(), small, today, 1200, 9_486).shortCents).toBe(0);
		expect(simulateCollege(smallKid(), small, today, 1200, 9_485).shortCents).toBeGreaterThan(0);
		expect(collegeMonthlyNeededCents(kid(), COLLEGE_DEFAULTS, today)).toBe(196_366);
	});

	it("is nothing when the balance alone covers it", () => {
		expect(collegeMonthlyNeededCents(smallKid({ balanceCents: 10_000_000 }), small, today)).toBe(0);
	});

	it("still works for a start this fall, over the months left", () => {
		// Sept 2027 start from Dec 2026 with no growth: $2,000.00 less $1,000.00 held, over Jan to Aug.
		expect(collegeMonthlyNeededCents(smallKid(), { ...small, growthBp: 0 }, today)).toBe(12_500);
	});

	it("rounds up to the cent that leaves nothing short, not one cent under", () => {
		// $1,000.01 short over the eight months from January.
		const odd = smallKid({ balanceCents: 99_999 });
		expect(collegeMonthlyNeededCents(odd, { ...small, growthBp: 0 }, today)).toBe(12_501);
	});

	it("starts deposits after the balance's day, even one later than today", () => {
		const ahead = smallKid({ balanceCents: 0, balanceAsOf: d("2027-08-10") });
		expect(collegeMonthlyNeededCents(ahead, small, today)).toBeUndefined();
	});

	it("has no answer once no deposit is left before September", () => {
		const late = smallKid({ startYear: 2026, balanceAsOf: d("2026-08-15"), balanceCents: 0 });
		expect(collegeMonthlyNeededCents(late, small, d("2026-08-20"))).toBeUndefined();
		// In college: saving has stopped.
		expect(collegeMonthlyNeededCents(smallKid({ startYear: 2026 }), small, today)).toBeUndefined();
	});

	it("has no answer for a finished kid, and nothing to pay in college with everything covered", () => {
		expect(collegeMonthlyNeededCents(smallKid({ startYear: 2020 }), small, today)).toBeUndefined();
		expect(
			collegeMonthlyNeededCents(smallKid({ startYear: 2026, balanceCents: 10_000_000 }), small, today),
		).toBeUndefined();
	});

	it("counts the deposits already made since the balance's date at today's amount", () => {
		const behind = smallKid({ balanceCents: 0, balanceAsOf: d("2026-10-15"), monthlyCents: 10_000 });
		// Nov and Dec have gone in at $100.00 ($200.00); $1,800.00 more over the eight months from January.
		expect(collegeMonthlyNeededCents(behind, { ...small, growthBp: 0 }, today)).toBe(22_500);
	});
});

describe("collegeOutlook (MR-563)", () => {
	it("says covered, short, or depends on growth", () => {
		expect(collegeOutlook({ low: 0, mid: 0, high: 0 })).toBe("covered");
		expect(collegeOutlook({ low: 5, mid: 3, high: 1 })).toBe("short");
		expect(collegeOutlook({ low: 5, mid: 0, high: 0 })).toBe("depends");
		expect(collegeOutlook({ low: 5, mid: 3, high: 0 })).toBe("depends");
	});
});

const input = (over: Partial<CollegeKidInput> = {}): CollegeKidInput => ({
	name: "Kid A",
	birthYear: 2012,
	birthMonth: 3,
	goal: "four_year",
	balanceCents: 0,
	balanceAsOf: "2026-12-03",
	monthlyCents: 0,
	...over,
});

const errorOf = (over: Partial<CollegeKidInput>) => {
	const result = collegeKidCheck(input(over), today);
	return result.ok ? undefined : result;
};

describe("collegeKidCheck (MR-566)", () => {
	it("accepts a plain kid and tidies the name", () => {
		const result = collegeKidCheck(input({ name: "  Kid   A " }), today);
		expect(result).toEqual({
			ok: true,
			kid: {
				name: "Kid A",
				birthYear: 2012,
				birthMonth: 3,
				goal: "four_year",
				balanceCents: 0,
				balanceAsOf: "2026-12-03",
				monthlyCents: 0,
			},
		});
	});

	it("keeps the optional start year and yearly cost only when given", () => {
		const result = collegeKidCheck(input({ startYear: 2031, yearCostCents: 100 }), today);
		expect(result.ok && result.kid).toMatchObject({ startYear: 2031, yearCostCents: 100 });
	});

	it("needs a plain name of 1 to 40 characters", () => {
		expect(errorOf({ name: "  " })?.errors.name).toBe("Type a name.");
		expect(errorOf({ name: "x".repeat(40) })).toBeUndefined();
		expect(errorOf({ name: "x".repeat(41) })?.errors.name).toBe("Use at most 40 characters.");
		expect(errorOf({ name: "a\u0007b" })?.errors.name).toBe("Use plain letters, numbers and punctuation.");
	});

	it("takes a birth month from this month back 30 years", () => {
		expect(errorOf({ birthYear: 2026, birthMonth: 12 })).toBeUndefined();
		expect(errorOf({ birthYear: 2027, birthMonth: 1 })?.errors.birthYear).toBe(
			"The birth month can't be in the future.",
		);
		expect(errorOf({ birthYear: 1996, birthMonth: 12, startYear: 2016 })).toBeUndefined();
		expect(errorOf({ birthYear: 1996, birthMonth: 11 })?.errors.birthYear).toBe(
			"Check the birth year: that is more than 30 years ago.",
		);
		expect(errorOf({ birthMonth: 0 })?.errors.birthMonth).toBe("Pick the birth month.");
		expect(errorOf({ birthMonth: 13 })?.errors.birthMonth).toBe("Pick the birth month.");
		expect(errorOf({ birthMonth: 1.5 })?.errors.birthMonth).toBe("Pick the birth month.");
		expect(errorOf({ birthYear: Number.NaN })?.errors.birthYear).toBe("Type the birth year, like 2015.");
		expect(errorOf({ birthYear: 2012.5 })?.errors.birthYear).toBe("Type the birth year, like 2015.");
	});

	it("takes a start year from age 14 to age 30", () => {
		expect(errorOf({ startYear: 2026 })).toBeUndefined();
		expect(errorOf({ startYear: 2042 })).toBeUndefined();
		const words = "Pick a start year from 2026 to 2042, or leave it blank.";
		expect(errorOf({ startYear: 2025 })?.errors.startYear).toBe(words);
		expect(errorOf({ startYear: 2043 })?.errors.startYear).toBe(words);
		expect(errorOf({ startYear: 2030.5 })?.errors.startYear).toBe(words);
	});

	it("needs a goal from the list", () => {
		expect(errorOf({ goal: "none" })?.errors.goal).toBe("Pick a goal.");
	});

	it("bounds the money", () => {
		expect(errorOf({ balanceCents: 1_000_000_000 })).toBeUndefined();
		expect(errorOf({ balanceCents: 1_000_000_001 })?.errors.balance).toBe(
			"Enter a balance from $0.00 to $10,000,000.00.",
		);
		expect(errorOf({ balanceCents: -1 })?.errors.balance).toBeDefined();
		expect(errorOf({ balanceCents: 0.5 })?.errors.balance).toBeDefined();
		expect(errorOf({ monthlyCents: 10_000_000 })).toBeUndefined();
		expect(errorOf({ monthlyCents: 10_000_001 })?.errors.monthly).toBe(
			"Enter a monthly amount from $0.00 to $100,000.00.",
		);
		expect(errorOf({ monthlyCents: -1 })?.errors.monthly).toBeDefined();
		const cost = "Enter a yearly cost from $1.00 to $500,000.00, or leave it blank.";
		expect(errorOf({ yearCostCents: 100 })).toBeUndefined();
		expect(errorOf({ yearCostCents: 50_000_000 })).toBeUndefined();
		expect(errorOf({ yearCostCents: 99 })?.errors.yearCost).toBe(cost);
		expect(errorOf({ yearCostCents: 50_000_001 })?.errors.yearCost).toBe(cost);
	});

	it("takes a balance day from 5 years back to today", () => {
		expect(errorOf({ balanceAsOf: "2026-12-04" })?.errors.balanceAsOf).toBe(
			"Pick the day the balance was read, today or earlier.",
		);
		expect(errorOf({ balanceAsOf: "" })?.errors.balanceAsOf).toBe(
			"Pick the day the balance was read, today or earlier.",
		);
		expect(errorOf({ balanceAsOf: "2021-12-03" })).toBeUndefined();
		expect(errorOf({ balanceAsOf: "2021-12-02" })?.errors.balanceAsOf).toBe(
			"That is more than 5 years old. Read the balance again.",
		);
	});

	it("says nothing about the start year until the birth month is right", () => {
		expect(errorOf({ birthYear: 2027, startYear: 2030 })?.errors.startYear).toBeUndefined();
	});

	it("names the first mistake in the form's order", () => {
		expect(errorOf({ name: "", monthlyCents: -1 })?.first).toBe("name");
		expect(errorOf({ balanceCents: -1, monthlyCents: -1 })?.first).toBe("balance");
	});
});

describe("collegeAssumptionsCheck (MR-566)", () => {
	const check = (over: Partial<CollegeAssumptions>) =>
		collegeAssumptionsCheck({ ...COLLEGE_DEFAULTS, ...over });
	const errors = (over: Partial<CollegeAssumptions>) => {
		const result = check(over);
		return result.ok ? {} : result.errors;
	};

	it("takes the defaults", () => {
		// Only the four typed numbers come back: a price year is the server's to set.
		expect(check({})).toStrictEqual({
			ok: true,
			assumptions: { growthBp: 500, costIncreaseBp: 300, fourYearCents: 2_672_000, twoYearCents: 1_547_000 },
		});
		expect(COLLEGE_DEFAULTS).toEqual({
			growthBp: 500,
			costIncreaseBp: 300,
			fourYearCents: 1_229_000 + 1_443_000,
			twoYearCents: 421_000 + 1_126_000,
			fourYearPriceYear: 2026,
			twoYearPriceYear: 2026,
		});
	});

	it("bounds the rates from 0% to 15%", () => {
		expect(errors({ growthBp: 0, costIncreaseBp: 1500 })).toEqual({});
		expect(errors({ growthBp: 1500, costIncreaseBp: 0 })).toEqual({});
		expect(errors({ growthBp: 1501 })).toEqual({ growth: "Enter a yearly rate from 0% to 15%." });
		expect(errors({ growthBp: -1 }).growth).toBeDefined();
		expect(errors({ growthBp: 2.5 }).growth).toBeDefined();
		expect(errors({ costIncreaseBp: 1501 }).increase).toBeDefined();
		expect(errors({ costIncreaseBp: -1 }).increase).toBeDefined();
	});

	it("bounds the yearly costs", () => {
		expect(errors({ fourYearCents: 100, twoYearCents: 50_000_000 })).toEqual({});
		expect(errors({ fourYearCents: 99 }).fourYear).toBe("Enter a yearly cost from $1.00 to $500,000.00.");
		expect(errors({ twoYearCents: 50_000_001 }).twoYear).toBeDefined();
		const both = check({ growthBp: -1, twoYearCents: 0 });
		expect(!both.ok && both.first).toBe("growth");
	});
});
