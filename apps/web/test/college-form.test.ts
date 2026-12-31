import { collegeScenario } from "@home-budget/mocks";
import { parseIsoDate } from "@home-budget/core";
import { describe, expect, it } from "vitest";
import {
	assumptionsFormOf,
	assumptionsFormRead,
	balanceDayFor,
	blankKidForm,
	kidFormOf,
	kidFormRead,
	workedStartYear,
	type CollegeKidFormInput,
} from "../src/pages/college/college-form.ts";

const today = parseIsoDate("2026-12-03");
const typed = (over: Partial<CollegeKidFormInput> = {}): CollegeKidFormInput => ({
	...blankKidForm(today),
	name: "Kid A",
	birthMonth: "3",
	birthYear: "2012",
	goal: "four_year",
	balanceText: "1,200.50",
	...over,
});

describe("the blank kid form", () => {
	it("is undecided, with the balance read today and nothing else filled in", () => {
		expect(blankKidForm(today)).toEqual({
			name: "",
			birthMonth: "",
			birthYear: "",
			goal: "undecided",
			startYear: "",
			balanceText: "",
			balanceAsOf: "2026-12-03",
			last4: "",
			monthlyText: "",
			yearCostText: "",
		});
	});
});

describe("reading a kid form", () => {
	it("turns typed dollars into cents, a blank monthly into nothing and leaves the blank options out", () => {
		expect(kidFormRead(typed(), today)).toEqual({
			ok: true,
			kid: {
				name: "Kid A",
				birthYear: 2012,
				birthMonth: 3,
				goal: "four_year",
				balanceCents: 120_050,
				balanceAsOf: "2026-12-03",
				monthlyCents: 0,
			},
		});
	});

	it("sends the start year, the monthly saving and the cost a year when typed", () => {
		const read = kidFormRead(
			typed({ startYear: " 2031 ", monthlyText: "$25", yearCostText: "20000" }),
			today,
		);
		expect(read).toMatchObject({
			ok: true,
			kid: { startYear: 2031, monthlyCents: 2_500, yearCostCents: 2_000_000 },
		});
	});

	it("says what each empty field wants, in core's words and in form order", () => {
		const read = kidFormRead(blankKidForm(today), today);
		if (read.ok) throw new Error("should not read");
		expect(read.first).toBe("name");
		expect(read.errors).toEqual({
			name: "Type a name.",
			birthMonth: "Pick the birth month.",
			birthYear: "Type the birth year, like 2015.",
			balance: "Enter an amount in dollars and cents, like 12.50.",
		});
	});

	it("keeps the typed problem over core's, and refuses text that is not a whole year", () => {
		const read = kidFormRead(
			typed({ birthYear: "12.5", monthlyText: "a bit", yearCostText: "free", balanceAsOf: "" }),
			today,
		);
		if (read.ok) throw new Error("should not read");
		expect(read.first).toBe("birthYear");
		expect(read.errors.birthYear).toBe("Type the birth year, like 2015.");
		expect(read.errors.monthly).toBe("Enter an amount in dollars and cents, like 12.50.");
		expect(read.errors.yearCost).toBe("Enter an amount in dollars and cents, like 12.50.");
		expect(read.errors.balanceAsOf).toBe("Pick the day the balance was read, today or earlier.");
	});

	it("lists the mistakes in the form's field order, typed ones among core's", () => {
		const read = kidFormRead(
			typed({ name: "", balanceText: "lots", balanceAsOf: "", monthlyText: "a bit", goal: "none" }),
			today,
		);
		if (read.ok) throw new Error("should not read");
		expect(Object.keys(read.errors)).toEqual(["name", "goal", "balance", "balanceAsOf", "monthly"]);
	});

	it("refuses a start year that is not a number", () => {
		const read = kidFormRead(typed({ startYear: "soon" }), today);
		expect(read).toMatchObject({ ok: false, first: "startYear" });
	});

	it("fills the form from a saved kid so that reading it gives the same kid back", () => {
		for (const scenario of ["list", "edges"] as const) {
			for (const saved of collegeScenario(scenario).kids) {
				// The price year is not typed: the server keeps or sets it, as it does what the bank says (MR-567, MR-594).
				const kid = Object.fromEntries(
					Object.entries(saved).filter(
						([name]) =>
							!["id", "yearCostPriceYear", "balanceFromBank", "deposits", "bankLines"].includes(name),
					),
				);
				expect(kidFormRead(kidFormOf(saved), today)).toEqual({ ok: true, kid });
			}
		}
	});
});

describe("the balance's day when the balance changes", () => {
	const opened = typed({ balanceText: "21000.00", balanceAsOf: "2026-11-15" });

	it("is today for another balance, and the saved day again for the saved balance", () => {
		expect(balanceDayFor(opened, "22000", today)).toBe("2026-12-03");
		expect(balanceDayFor(opened, "", today)).toBe("2026-12-03");
		expect(balanceDayFor(opened, "lots", today)).toBe("2026-12-03");
		expect(balanceDayFor(opened, "21000.00", today)).toBe("2026-11-15");
		// The same money written another way is not a change.
		expect(balanceDayFor(opened, "$21,000", today)).toBe("2026-11-15");
	});

	it("is today on a new kid's form, whatever is typed", () => {
		expect(balanceDayFor(blankKidForm(today), "100", today)).toBe("2026-12-03");
		expect(balanceDayFor(blankKidForm(today), "", today)).toBe("2026-12-03");
	});
});

describe("the start year worked out as you type", () => {
	it("needs both a month and a whole year", () => {
		expect(workedStartYear(typed())).toBe(2030);
		expect(workedStartYear(typed({ birthMonth: "9" }))).toBe(2031);
		expect(workedStartYear(typed({ birthMonth: "" }))).toBeUndefined();
		expect(workedStartYear(typed({ birthMonth: "13" }))).toBeUndefined();
		expect(workedStartYear(typed({ birthYear: "20" }))).toBeUndefined();
		expect(workedStartYear(typed({ birthYear: "" }))).toBeUndefined();
	});
});

describe("the assumptions form", () => {
	const defaults = collegeScenario("list").assumptions;

	it("shows rates as percentages and reads them back", () => {
		expect(assumptionsFormOf(defaults)).toEqual({
			growthText: "5.00",
			increaseText: "3.00",
			fourYearText: "26720.00",
			twoYearText: "15470.00",
		});
		const { growthBp, costIncreaseBp, fourYearCents, twoYearCents } = defaults;
		expect(assumptionsFormRead(assumptionsFormOf(defaults))).toEqual({
			ok: true,
			assumptions: { growthBp, costIncreaseBp, fourYearCents, twoYearCents },
		});
		expect(
			assumptionsFormRead({ growthText: "0%", increaseText: "4.5", fourYearText: "1", twoYearText: "$2" }),
		).toEqual({
			ok: true,
			assumptions: { growthBp: 0, costIncreaseBp: 450, fourYearCents: 100, twoYearCents: 200 },
		});
	});

	it("says what is wrong with each field, first in form order", () => {
		const read = assumptionsFormRead({
			growthText: "",
			increaseText: "lots",
			fourYearText: "",
			twoYearText: "0",
		});
		if (read.ok) throw new Error("should not read");
		expect(read.first).toBe("growth");
		expect(read.errors.growth).toBe("Enter a yearly rate from 0% to 15%.");
		expect(read.errors.increase).toMatch(/^Enter a yearly rate like/);
		expect(read.errors.fourYear).toBe("Enter an amount in dollars and cents, like 12.50.");
		expect(read.errors.twoYear).toMatch(/^Enter a yearly cost from/);
	});
});
