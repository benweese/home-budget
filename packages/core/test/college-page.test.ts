import { describe, expect, it } from "vitest";
import {
	COLLEGE_DEFAULTS,
	collegePage,
	collegeRateText,
	parseIsoDate,
	partsText,
	schoolYearLabel,
	type CollegeAssumptions,
	type CollegeKid,
	type CollegeSnapshot,
} from "../src/index.ts";

const d = parseIsoDate;
const today = d("2026-12-03");

const kid = (over: Partial<CollegeKid>): CollegeKid => ({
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
const kidA = kid({});
const kidB = kid({
	id: "kid-b",
	name: "Kid B",
	birthYear: 2013,
	birthMonth: 10,
	goal: "two_year",
	balanceCents: 2_100_000,
	balanceAsOf: d("2026-11-15"),
	monthlyCents: 12_500,
});
const kidC = kid({
	id: "kid-c",
	name: "Kid C",
	birthYear: 2018,
	birthMonth: 6,
	goal: "undecided",
	balanceCents: 200_000,
	balanceAsOf: today,
	monthlyCents: 7_500,
});

const snapshot = (
	kids: readonly CollegeKid[],
	assumptions: CollegeAssumptions = COLLEGE_DEFAULTS,
): CollegeSnapshot => ({ today, kids, assumptions });
const page = (kids: readonly CollegeKid[], assumptions?: CollegeAssumptions) =>
	collegePage(snapshot(kids, assumptions), "admin");
const rowOf = (over: Partial<CollegeKid>, assumptions?: CollegeAssumptions) => {
	const row = page([kid(over)], assumptions).kids.at(0);
	if (row === undefined) throw new Error("no row");
	return row;
};

const small: CollegeAssumptions = {
	growthBp: 1200,
	costIncreaseBp: 0,
	fourYearCents: 100_000,
	twoYearCents: 100_000,
	fourYearPriceYear: 2026,
	twoYearPriceYear: 2026,
};

describe("labels", () => {
	it("names a school year by both of its years", () => {
		expect(schoolYearLabel(2030)).toBe("2030–31");
		expect(schoolYearLabel(2099)).toBe("2099–00");
		expect(schoolYearLabel(2108)).toBe("2108–09");
	});

	it("writes a rate with two decimals", () => {
		expect(collegeRateText(500)).toBe("5.00%");
		expect(collegeRateText(7)).toBe("0.07%");
		expect(collegeRateText(1250)).toBe("12.50%");
	});
});

describe("collegePage: a kid's card", () => {
	it("words the kid, the start, the savings and the cost", () => {
		const row = rowOf({});
		expect(row.goalLabel).toBe("Four-year college (4 years)");
		expect(row.goalNote).toBe("");
		expect(row.bornText).toBe("Born March 2012");
		expect(row.whenText).toBe("Starts fall 2030: 4 school years, 2030–31 to 2033–34.");
		expect(partsText(row.savingParts)).toBe(
			"529 balance $18,000.00 as of Dec 1, 2026. Adding $250.00 a month.",
		);
		expect(partsText(row.costParts)).toBe("A school year costs $26,720.00 in 2026–27 prices.");
		expect(row.phase).toBe("saving");
		expect(row.notes).toEqual([]);
	});

	it("says an undecided goal is planned as four-year, and a typed start year and cost", () => {
		const row = rowOf({
			goal: "undecided",
			startYear: 2031,
			yearCostCents: 100_000,
			yearCostPriceYear: 2028,
		});
		expect(row.goalLabel).toBe("Undecided");
		expect(row.goalNote).toBe("Planned as a four-year college.");
		expect(row.whenText).toBe(
			"Starts fall 2031: 4 school years, 2031–32 to 2034–35. Start year set by hand.",
		);
		expect(partsText(row.costParts)).toBe(
			"A school year costs $1,000.00 in 2028–29 prices, set for this kid.",
		);
	});

	it("carries the three growth rates' figures", () => {
		const row = rowOf({});
		expect(row.totalCents).toBe(12_581_672);
		expect(row.saved).toEqual({ low: 3_178_199, mid: 3_379_931, high: 3_595_756 });
		expect(row.covered).toEqual({ low: 3_183_395, mid: 3_398_992, high: 3_638_291 });
		expect(row.short).toEqual({ low: 9_398_277, mid: 9_182_680, high: 8_943_381 });
		expect(row.leftOver).toEqual({ low: 0, mid: 0, high: 0 });
		expect(row.outlook).toBe("short");
		expect(row.statusText).toBe("Short, even at high growth");
		expect(row.neededCents).toBe(196_366);
		expect(partsText(row.neededParts)).toBe("$1,963.66 a month covers it all at 5.00% growth.");
	});

	it("says covered, and depends on growth", () => {
		const covered = rowOf({ balanceCents: 100_000_000 });
		expect(covered.statusText).toBe("Covered, even at low growth");
		expect(covered.neededCents).toBe(0);
		expect(partsText(covered.neededParts)).toBe("Already covered: no more saving needed.");
		const depends = page([kidB]).kids.at(0);
		expect(depends?.outlook).toBe("depends");
		expect(depends?.statusText).toBe("Depends on growth: short at low growth, covered at high growth");
	});

	it("says a start this fall, and when no deposit is left", () => {
		const soon = collegePage(
			{
				today: d("2026-03-01"),
				kids: [kid({ startYear: 2026, balanceAsOf: d("2026-03-01") })],
				assumptions: COLLEGE_DEFAULTS,
			},
			"admin",
		).kids.at(0);
		expect(soon?.notes).toEqual(["College starts this fall."]);
		const stuck = collegePage(
			{
				today: d("2026-08-20"),
				kids: [kid({ startYear: 2026, balanceAsOf: d("2026-08-20"), balanceCents: 0 })],
				assumptions: COLLEGE_DEFAULTS,
			},
			"admin",
		);
		expect(stuck.kids.at(0)?.neededCents).toBeUndefined();
		expect(partsText(stuck.kids.at(0)?.neededParts ?? [])).toBe(
			"No monthly deposit is left before September, so saving can't close the gap.",
		);
		expect(partsText(stuck.totalParts)).toBe(
			"No monthly saving figure for Kid A. No monthly deposit is left before September, so saving can't close the gap.",
		);
	});

	it("words a kid in college: saving stopped, and past years already counted", () => {
		const row = rowOf({ startYear: 2026, balanceAsOf: d("2026-12-01") });
		expect(row.phase).toBe("in_college");
		expect(row.whenText).toBe(
			"Started fall 2026: 4 school years, 2026–27 to 2029–30. Start year set by hand.",
		);
		expect(row.notes).toEqual([
			"In college now.",
			"School years that began on or before Dec 1, 2026 are already counted in the balance.",
		]);
		expect(row.saved).toBeUndefined();
		expect(row.neededCents).toBeUndefined();
		expect(partsText(row.neededParts)).toBe("College has started, so monthly saving has stopped.");
		expect(row.totalCents).toBe(
			// 2027, 2028 and 2029 at 3% a year.
			2_752_160 + 2_834_725 + 2_919_767,
		);
	});

	it("words a finished kid without projections", () => {
		const row = rowOf({ birthYear: 2000, startYear: 2018 });
		expect(row.phase).toBe("finished");
		expect(row.statusText).toBe("College finished");
		expect(row.outlook).toBeUndefined();
		expect(row.totalCents).toBeUndefined();
		expect(row.covered).toBeUndefined();
		expect(row.short).toBeUndefined();
		expect(row.neededParts).toEqual([]);
		expect(row.notes).toEqual([]);
		expect(row.whenText).toContain("Started fall 2018");
	});

	it("shows no figure saved by the start once college has started, however old the balance", () => {
		const row = rowOf({ startYear: 2026, balanceAsOf: d("2026-08-15") });
		expect(row.saved).toBeUndefined();
	});
});

describe("collegePage: the household's school years (MR-565)", () => {
	it("lists every school year from the first to the last, with who is there", () => {
		const view = page([kidA, kidB, kidC]);
		expect(view.years.map((row) => [row.label, row.names.join("+")])).toEqual([
			["2030–31", "Kid A"],
			["2031–32", "Kid A"],
			["2032–33", "Kid A+Kid B"],
			["2033–34", "Kid A+Kid B"],
			["2034–35", ""],
			["2035–36", ""],
			["2036–37", "Kid C"],
			["2037–38", "Kid C"],
			["2038–39", "Kid C"],
			["2039–40", "Kid C"],
		]);
		expect(view.years.at(0)?.whoText).toBe("1 kid in college: Kid A");
		expect(view.years.at(2)?.whoText).toBe("2 kids in college at once: Kid A and Kid B");
		expect(view.years.at(2)?.overlap).toBe(true);
		expect(view.years.at(1)?.overlap).toBe(false);
		expect(view.years.at(4)?.whoText).toBe("No one is in college");
		expect(view.overlapText).toBe("Two kids are in college at once in 2032–33 and 2033–34.");
	});

	it("adds the kids' costs, cover and shortfall in a year", () => {
		const view = page([kidA, kidB]);
		const shared = view.years.at(2);
		const [a, b] = view.kids;
		expect(shared?.costCents).toBe(3_190_508 + 1_847_198);
		const total = view.years.reduce((sum, row) => sum + row.costCents, 0);
		expect(total).toBe((a?.totalCents ?? 0) + (b?.totalCents ?? 0));
		const toPay = (rate: "low" | "mid" | "high") => view.years.reduce((sum, row) => sum + row.toPay[rate], 0);
		const covered = (rate: "low" | "mid" | "high") =>
			view.years.reduce((sum, row) => sum + row.covered[rate], 0);
		for (const rate of ["low", "mid", "high"] as const) {
			expect(toPay(rate)).toBe((a?.short?.[rate] ?? 0) + (b?.short?.[rate] ?? 0));
			expect(covered(rate)).toBe((a?.covered?.[rate] ?? 0) + (b?.covered?.[rate] ?? 0));
		}
	});

	it("says three at once as two or more", () => {
		const view = page([kidA, kid({ id: "k2", name: "Kid B" }), kid({ id: "k3", name: "Kid C" })]);
		expect(view.overlapText).toBe(
			"Two or more kids are in college at once in 2030–31, 2031–32, 2032–33 and 2033–34.",
		);
		expect(view.years.at(0)?.whoText).toBe("3 kids in college at once: Kid A, Kid B and Kid C");
	});

	it("has no overlap words when no year has two", () => {
		expect(page([kidA, kidC]).overlapText).toBe("");
	});

	it("keeps a year the balance already counts, saying so", () => {
		const view = page([kid({ startYear: 2026 }), kid({ id: "k2", name: "Kid B", startYear: 2026 })]);
		const now = view.years.at(0);
		expect(now?.label).toBe("2026–27");
		expect(now?.names).toEqual(["Kid A", "Kid B"]);
		expect(now?.costCents).toBe(0);
		expect(now?.note).toBe("This year's cost for Kid A and Kid B is already counted in the balance.");
		expect(view.years.at(1)?.note).toBe("");
	});

	it("leaves out school years that are over, unless the balance has not counted them", () => {
		const done = page([kid({ birthYear: 2004, startYear: 2022 })]);
		expect(done.years).toEqual([]);
		const stale = page([kid({ birthYear: 2006, startYear: 2024, balanceAsOf: d("2025-01-01") })]);
		expect(stale.years.map((row) => row.year)).toEqual([2025, 2026, 2027]);
		expect(stale.years.at(0)?.costCents).toBe(2_672_000);
	});
});

describe("collegePage: school years that have nothing to plan", () => {
	it("leaves a finished kid out of the school years, even when an old balance never counted them", () => {
		// Kid B finished in August 2026 with a balance read before their last year; Kid A was in college that year too.
		const done = kid({
			id: "k2",
			name: "Kid B",
			goal: "two_year",
			startYear: 2024,
			balanceAsOf: d("2025-01-01"),
		});
		expect(page([done]).years).toEqual([]);
		const view = page([kid({ startYear: 2025, balanceAsOf: d("2025-01-01") }), done]);
		expect(view.years.map((row) => [row.label, row.names.join("+")])).toEqual([
			["2025–26", "Kid A"],
			["2026–27", "Kid A"],
			["2027–28", "Kid A"],
			["2028–29", "Kid A"],
		]);
		expect(view.overlapText).toBe("");
		expect(view.years.at(0)?.costCents).toBe(2_672_000);
	});

	it("has no figures for a year the balance already counts for everyone in it", () => {
		const counted = page([kid({ startYear: 2026 })]).years;
		expect(counted.map((row) => row.showFigures)).toEqual([false, true, true, true]);
		expect(counted.at(0)?.note).toBe("This year's cost for Kid A is already counted in the balance.");
		// One of two counted: the other's figures still show.
		const mixed = page([
			kid({ startYear: 2026 }),
			kid({ id: "k2", name: "Kid B", startYear: 2026, balanceAsOf: d("2026-08-15") }),
		]).years;
		expect(mixed.at(0)?.showFigures).toBe(true);
		// A year with no one in college has none either.
		const gap = page([kidA, kidC]).years.find((row) => row.names.length === 0);
		expect(gap?.showFigures).toBe(false);
	});
});

describe("collegePage: the household's monthly saving (MR-564)", () => {
	const onAugust20 = (kids: readonly CollegeKid[]) =>
		collegePage({ today: d("2026-08-20"), kids, assumptions: COLLEGE_DEFAULTS }, "admin");
	const tooLate = (over: Partial<CollegeKid> = {}) =>
		kid({
			id: "late",
			name: "Kid B",
			startYear: 2026,
			balanceAsOf: d("2026-08-20"),
			balanceCents: 0,
			monthlyCents: 9_900,
			...over,
		});

	it("counts only the kids the figure covers, in the number of kids and in what goes in now", () => {
		const view = onAugust20([kid({ balanceAsOf: d("2026-08-20") }), tooLate()]);
		expect(view.savingCents).toBe(25_000);
		expect(view.neededCents).toBe(view.kids.at(0)?.neededCents);
		expect(partsText(view.totalParts)).toMatch(
			/^Saving needed now to cover one kid at 5\.00% growth: \$[\d,.]+ a month\. Going in now: \$250\.00 a month\.$/,
		);
		expect(view.totalNotes).toEqual([
			"Kid B: not in that figure. No monthly deposit is left before September, so saving can't close the gap.",
		]);
	});

	it("counts two covered kids as two beside one left out", () => {
		const two = [kid({ balanceAsOf: d("2026-08-20") }), kid({ id: "k3", balanceAsOf: d("2026-08-20") })];
		expect(partsText(onAugust20([...two, tooLate()]).totalParts)).toContain("to cover 2 kids at");
	});

	it("says in words, with no figure, when every kid still saving starts too soon", () => {
		const view = onAugust20([tooLate(), tooLate({ id: "late-2", name: "Kid C" })]);
		expect(partsText(view.totalParts)).toBe(
			"No monthly saving figure for Kid B and Kid C. No monthly deposit is left before September, so saving can't close the gap.",
		);
		expect(view.totalParts.every((part) => typeof part === "string")).toBe(true);
		expect(view.totalNotes).toEqual([]);
		expect(view.neededCents).toBe(0);
		expect(view.savingCents).toBe(0);
	});

	it("adds what each saving kid needs and puts in", () => {
		const view = page([kidA, kidC, kid({ id: "old", name: "Kid D", birthYear: 2000, startYear: 2018 })]);
		expect(view.neededCents).toBe((view.kids[0]?.neededCents ?? 0) + (view.kids[1]?.neededCents ?? 0));
		expect(view.neededCents).toBe(196_366 + 91_112);
		expect(view.savingCents).toBe(25_000 + 7_500);
		expect(partsText(view.totalParts)).toBe(
			"Saving needed now to cover 2 kids at 5.00% growth: $2,874.78 a month. Going in now: $325.00 a month.",
		);
		expect(view.totalNotes).toEqual([]);
		expect(partsText(page([kidA]).totalParts)).toContain("to cover one kid at");
	});

	it("says when no kid is still saving", () => {
		const view = page([kid({ startYear: 2026 })]);
		expect(partsText(view.totalParts)).toBe("No kid is still saving for college.");
		expect(view.neededCents).toBe(0);
		expect(view.savingCents).toBe(0);
	});
});

describe("collegePage: totals over September 1", () => {
	it("keeps every kid's cost when the school year turns over", () => {
		const totals = (day: string) =>
			collegePage(
				{ today: d(day), kids: [kidA, kidB, kidC], assumptions: COLLEGE_DEFAULTS },
				"admin",
			).kids.map((row) => row.totalCents);
		expect(totals("2027-09-01")).toEqual(totals("2027-08-31"));
	});
});

describe("collegePage: the assumptions and the viewer", () => {
	it("says the rates of the range and whether the numbers are the starting ones", () => {
		const view = page([]);
		expect(view.rangeText).toBe(
			"Ranges show savings growing 3.00%, 5.00% and 7.00% a year. They are estimates, not promises.",
		);
		expect(view.assumptions).toEqual({
			growthText: "5.00%",
			increaseText: "3.00%",
			fourYearCents: 2_672_000,
			twoYearCents: 1_547_000,
			fourYearPriceText: "2026–27 prices",
			twoYearPriceText: "2026–27 prices",
			isDefault: true,
		});
		expect(
			page([], { ...COLLEGE_DEFAULTS, fourYearPriceYear: 2027, twoYearPriceYear: 2029 }).assumptions,
		).toMatchObject({ fourYearPriceText: "2027–28 prices", twoYearPriceText: "2029–30 prices" });
		for (const change of [
			{ growthBp: 501 },
			{ costIncreaseBp: 301 },
			{ fourYearCents: 1_000 },
			{ twoYearCents: 1_000 },
			// The same amount at a later year's price is not the starting number.
			{ fourYearPriceYear: 2027 },
			{ twoYearPriceYear: 2027 },
		]) {
			expect(page([], { ...COLLEGE_DEFAULTS, ...change }).assumptions.isDefault).toBe(false);
		}
		expect(page([], small).rangeText).toContain("10.00%, 12.00% and 14.00%");
	});

	it("is read-only for a member and empty with no kids", () => {
		expect(collegePage(snapshot([kidA]), "member").canEdit).toBe(false);
		expect(page([kidA]).canEdit).toBe(true);
		const empty = page([]);
		expect(empty.kids).toEqual([]);
		expect(empty.years).toEqual([]);
		expect(empty.overlapText).toBe("");
	});
});
