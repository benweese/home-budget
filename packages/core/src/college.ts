/**
 * College savings (MR-560 to MR-566): when each kid starts, what the school years will cost, and what the 529 savings may
 * cover. Pure: today and the household's assumptions come in as arguments. Money is whole cents and a rate is whole basis
 * points, so no float ever touches a figure.
 *
 * Only a birth month and year are known, never the day.
 */

import type { AccountDeposits, ListedDepositLine } from "./deposits.ts";
import { plainText } from "./christmas-text.ts";
import { isIsoDate, type IsoDate } from "./dates.ts";
import { formatMoney } from "./format.ts";

/** The kinds of college a kid's savings can aim at. */
export const COLLEGE_GOALS = ["two_year", "four_year", "undecided"] as const;
/** One college goal. */
export type CollegeGoal = (typeof COLLEGE_GOALS)[number];

/** Longest kid's name. */
export const COLLEGE_NAME_MAX = 40;
/** Most kids the list holds. */
export const COLLEGE_MAX_KIDS = 12;
/** A birth month further back than this is taken for a typing mistake. */
export const COLLEGE_MAX_AGE_YEARS = 30;
/** A typed start year must fall between these ages. */
export const COLLEGE_START_MIN_AGE = 14;
/** Oldest age at which a typed start year is accepted. */
export const COLLEGE_START_MAX_AGE = 30;
/** A balance's date may be at most this old when it is saved. */
export const COLLEGE_AS_OF_MAX_YEARS = 5;
/** Largest 529 balance accepted. */
export const COLLEGE_MAX_BALANCE_CENTS = 1_000_000_000;
/** Largest monthly deposit accepted. */
export const COLLEGE_MAX_MONTHLY_CENTS = 10_000_000;
/** Smallest yearly college cost accepted. */
export const COLLEGE_MIN_COST_CENTS = 100;
/** Largest yearly college cost accepted. */
export const COLLEGE_MAX_COST_CENTS = 50_000_000;
/** Highest yearly growth or cost increase accepted, in basis points. */
export const COLLEGE_MAX_RATE_BP = 1500;
/** The range is this far either side of the growth rate. */
export const COLLEGE_SPREAD_BP = 200;

/** A school year's money is drawn, and saving stops, on September 1 (month 9). */
const START_MONTH = 9;
/** Born in this month or later, a kid starts a year later. */
const LATE_BIRTH_MONTH = 9;

/** The school year the starting costs are priced in: 2026-27. */
export const COLLEGE_PRICE_YEAR = 2026;

/** The household's four numbers, as typed. Costs are one school year's cost. */
export interface CollegeAssumptionsInput {
	readonly growthBp: number;
	readonly costIncreaseBp: number;
	readonly fourYearCents: number;
	readonly twoYearCents: number;
}

/** The four numbers with the school year (by the fall it starts) each cost is the price for. */
export interface CollegeAssumptions extends CollegeAssumptionsInput {
	readonly fourYearPriceYear: number;
	readonly twoYearPriceYear: number;
}

/**
 * The starting numbers. Costs: College Board, Trends in College Pricing 2026, 2026-27 national averages before financial aid:
 * public four-year in-state tuition and fees $12,290 plus housing and food $14,430; public two-year in-district tuition and
 * fees $4,210 plus housing and food off campus $11,260.
 */
export const COLLEGE_DEFAULTS: CollegeAssumptions = {
	growthBp: 500,
	costIncreaseBp: 300,
	fourYearCents: 2_672_000,
	twoYearCents: 1_547_000,
	fourYearPriceYear: COLLEGE_PRICE_YEAR,
	twoYearPriceYear: COLLEGE_PRICE_YEAR,
};

/** One saved kid and their 529 (MR-560). */
export interface CollegeKid {
	readonly id: string;
	readonly name: string;
	readonly birthYear: number;
	/** 1 to 12. */
	readonly birthMonth: number;
	readonly goal: CollegeGoal;
	/** The fall college starts, when typed over the one the birth month gives. */
	readonly startYear?: number;
	/** The 529 balance, as of `balanceAsOf`. */
	readonly balanceCents: number;
	readonly balanceAsOf: IsoDate;
	readonly monthlyCents: number;
	/** A school year's cost, when typed over the household's. */
	readonly yearCostCents?: number;
	/** The school year `yearCostCents` is the price for; there whenever that cost is. */
	readonly yearCostPriceYear?: number;
	/** The balance was read from the bank (MR-567). */
	readonly balanceFromBank?: boolean;
	/** What the linked account's own bank lines say goes in (MR-594). */
	readonly deposits?: AccountDeposits;
	/** The newest of those lines, newest first: the Admin's only. */
	readonly bankLines?: readonly ListedDepositLine[];
}

/** MR-594: what goes in each month: the bank's usual month when there is one, else what was typed. */
export const collegeMonthlyCents = (kid: CollegeKid): number =>
	kid.deposits?.monthly?.cents ?? kid.monthlyCents;

/** A kid without the id: what a save writes. */
export type CollegeKidFields = Omit<CollegeKid, "id">;

/** MR-560: the fall college starts. */
export function collegeStartYear(birthYear: number, birthMonth: number, override?: number): number {
	if (override !== undefined) return override;
	return birthYear + (birthMonth >= LATE_BIRTH_MONTH ? 19 : 18);
}

/** MR-560: how many school years a goal takes. Undecided is planned as four-year. */
export const collegeYears = (goal: CollegeGoal): number => (goal === "two_year" ? 2 : 4);

const yearOf = (day: IsoDate): number => Number(day.slice(0, 4));
const monthOf = (day: IsoDate): number => Number(day.slice(5, 7));
/** Months counted from year 0, so two days' months can be compared and walked. */
const monthIndex = (year: number, month: number): number => year * 12 + month - 1;
const monthIndexOf = (day: IsoDate): number => monthIndex(yearOf(day), monthOf(day));

/** The fall year of the school year a day is in: a school year starts on September 1. */
export const currentSchoolYear = (today: IsoDate): number =>
	monthOf(today) >= START_MONTH ? yearOf(today) : yearOf(today) - 1;

/** `cents * bp / divisor`, a half cent rounding up, in whole numbers only. */
const share = (cents: number, bp: number, divisor: number): number =>
	Math.floor((cents * bp + divisor / 2) / divisor);

/** MR-561: a yearly cost after `years` yearly increases, each rounded to the cent. None for zero years or fewer. */
export function collegeYearCostCents(priceCents: number, increaseBp: number, years: number): number {
	let cents = priceCents;
	for (let n = 0; n < years; n += 1) cents += share(cents, increaseBp, 10_000);
	return cents;
}

/** MR-562: one month's growth on a balance, a twelfth of the yearly rate. */
export const monthlyGrowthCents = (balanceCents: number, growthBp: number): number =>
	share(balanceCents, growthBp, 120_000);

/** The yearly growth rates of a range, in basis points (MR-563). */
export interface CollegeRates {
	readonly low: number;
	readonly mid: number;
	readonly high: number;
}

/** MR-563: the three growth rates of a range. */
export const collegeRates = (growthBp: number): CollegeRates => ({
	low: Math.max(0, growthBp - COLLEGE_SPREAD_BP),
	mid: growthBp,
	high: growthBp + COLLEGE_SPREAD_BP,
});

/** A yearly cost and the school year it is the price for. */
export interface CollegeCost {
	readonly cents: number;
	readonly priceYear: number;
}

/** MR-561: a kid's own yearly cost, else the household's for the goal. */
export function collegeCostOf(kid: CollegeKid, assumptions: CollegeAssumptions): CollegeCost {
	if (kid.yearCostCents !== undefined)
		return { cents: kid.yearCostCents, priceYear: kid.yearCostPriceYear ?? COLLEGE_PRICE_YEAR };
	return kid.goal === "two_year"
		? { cents: assumptions.twoYearCents, priceYear: assumptions.twoYearPriceYear }
		: { cents: assumptions.fourYearCents, priceYear: assumptions.fourYearPriceYear };
}

/**
 * MR-561: the school year a kid's own cost is the price for, set when it is saved. An amount that is added or changed takes the
 * school year running now; one left as it was (`before`) keeps its year.
 */
export function collegeKidPriced(
	kid: CollegeKidFields,
	before: CollegeKidFields | undefined,
	today: IsoDate,
): CollegeKidFields {
	if (kid.yearCostCents === undefined) return kid;
	const kept = before?.yearCostCents === kid.yearCostCents ? before.yearCostPriceYear : undefined;
	return { ...kid, yearCostPriceYear: kept ?? currentSchoolYear(today) };
}

/** MR-561: the same for the household's two costs, each on its own. */
export function collegeAssumptionsPriced(
	input: CollegeAssumptionsInput,
	before: CollegeAssumptions,
	today: IsoDate,
): CollegeAssumptions {
	const now = currentSchoolYear(today);
	return {
		...input,
		fourYearPriceYear: input.fourYearCents === before.fourYearCents ? before.fourYearPriceYear : now,
		twoYearPriceYear: input.twoYearCents === before.twoYearCents ? before.twoYearPriceYear : now,
	};
}

/** One school year's cost and how much of it the savings cover. */
export interface CollegeDraw {
	/** The fall the school year starts. */
	readonly year: number;
	readonly costCents: number;
	readonly coveredCents: number;
	readonly shortCents: number;
}

/** How the savings play out against a kid's college years at one growth rate. */
export interface CollegeSimulation {
	/** The balance on September 1 of the start year, before the first draw; absent when the balance was read after that. */
	readonly savedAtStartCents?: number;
	/** The school years still to be paid: those starting after the balance's date. */
	readonly draws: readonly CollegeDraw[];
	readonly totalCents: number;
	readonly coveredCents: number;
	readonly shortCents: number;
	readonly leftOverCents: number;
}

/**
 * MR-562: plays a kid's balance forward from the month after it was read. On the 1st of each month: a month's growth, then the
 * monthly deposit (only before September of the start year), then in each September of a school year that year's cost, as far as
 * the balance goes. Deposits dated today or earlier were made at the kid's current amount; later ones are `monthlyCents`.
 */
export function simulateCollege(
	kid: CollegeKid,
	assumptions: CollegeAssumptions,
	today: IsoDate,
	growthBp: number,
	monthlyCents: number = collegeMonthlyCents(kid),
): CollegeSimulation {
	const start = collegeStartYear(kid.birthYear, kid.birthMonth, kid.startYear);
	const end = start + collegeYears(kid.goal);
	const stop = monthIndex(start, START_MONTH);
	const last = monthIndex(end - 1, START_MONTH);
	const now = monthIndexOf(today);
	const price = collegeCostOf(kid, assumptions);

	let balance = kid.balanceCents;
	let savedAtStart: number | undefined;
	const draws: CollegeDraw[] = [];
	for (let month = monthIndexOf(kid.balanceAsOf) + 1; month <= last; month += 1) {
		balance += monthlyGrowthCents(balance, growthBp);
		if (month < stop) balance += month <= now ? collegeMonthlyCents(kid) : monthlyCents;
		if (month === stop) savedAtStart = balance;
		const year = Math.floor(month / 12);
		if (month === monthIndex(year, START_MONTH) && year >= start) {
			const costCents = collegeYearCostCents(price.cents, assumptions.costIncreaseBp, year - price.priceYear);
			const coveredCents = Math.min(balance, costCents);
			balance -= coveredCents;
			draws.push({ year, costCents, coveredCents, shortCents: costCents - coveredCents });
		}
	}
	const sum = (pick: (draw: CollegeDraw) => number): number =>
		draws.reduce((total, draw) => total + pick(draw), 0);
	return {
		...(savedAtStart === undefined ? {} : { savedAtStartCents: savedAtStart }),
		draws,
		totalCents: sum((draw) => draw.costCents),
		coveredCents: sum((draw) => draw.coveredCents),
		shortCents: sum((draw) => draw.shortCents),
		leftOverCents: balance,
	};
}

/** Whether a kid is still saving, in college, or done. */
export type CollegePhase = "saving" | "in_college" | "finished";

/** Where a kid stands today: saving until September 1 of the start year, finished from September 1 after the last year. */
export function collegePhase(kid: CollegeKid, today: IsoDate): CollegePhase {
	const start = collegeStartYear(kid.birthYear, kid.birthMonth, kid.startYear);
	const school = currentSchoolYear(today);
	if (school < start) return "saving";
	return school < start + collegeYears(kid.goal) ? "in_college" : "finished";
}

/**
 * MR-564: the least monthly deposit, in whole cents, from the next 1st on, that leaves nothing short at the middle growth rate.
 * Zero when nothing more is needed. Undefined when saving has stopped: the kid is in college or finished, or no 1st of a month is
 * left before September and the balance falls short.
 */
export function collegeMonthlyNeededCents(
	kid: CollegeKid,
	assumptions: CollegeAssumptions,
	today: IsoDate,
): number | undefined {
	if (collegePhase(kid, today) !== "saving") return undefined;
	const run = (monthly: number) => simulateCollege(kid, assumptions, today, assumptions.growthBp, monthly);
	const nothing = run(0);
	if (nothing.shortCents === 0) return 0;
	const start = collegeStartYear(kid.birthYear, kid.birthMonth, kid.startYear);
	const first = Math.max(monthIndexOf(today), monthIndexOf(kid.balanceAsOf)) + 1;
	if (first >= monthIndex(start, START_MONTH)) return undefined;
	// The whole cost paid in at once always covers it, and more saved never leaves more short.
	let low = 0;
	let high = nothing.totalCents;
	while (high - low > 1) {
		const middle = Math.floor((low + high) / 2);
		if (run(middle).shortCents === 0) high = middle;
		else low = middle;
	}
	return high;
}

/** One figure at each of the three growth rates. */
export interface CollegeSpan {
	readonly low: number;
	readonly mid: number;
	readonly high: number;
}

/** Whether the savings cover college at every rate, at none, or depend on growth. */
export type CollegeOutlook = "covered" | "short" | "depends";

/** MR-563: from what is left short at each rate. More growth never leaves more short. */
export function collegeOutlook(short: CollegeSpan): CollegeOutlook {
	if (short.low === 0) return "covered";
	return short.high === 0 ? "depends" : "short";
}

// ---------------------------------------------------------------------------
// Checks (MR-566): the page and the Worker refuse the same things in the same words.
// ---------------------------------------------------------------------------

/** The kid form's fields in order, so focus goes to the first mistake. */
export const COLLEGE_KID_FIELD_ORDER = [
	"name",
	"birthMonth",
	"birthYear",
	"goal",
	"startYear",
	"balance",
	"balanceAsOf",
	"monthly",
	"yearCost",
	"last4",
] as const;
/** A kid form field that can carry an error. */
export type CollegeKidField = (typeof COLLEGE_KID_FIELD_ORDER)[number];

/** A kid as typed, before the check. */
export interface CollegeKidInput {
	readonly name: string;
	readonly birthYear: number;
	readonly birthMonth: number;
	readonly goal: string;
	readonly startYear?: number;
	readonly balanceCents: number;
	readonly balanceAsOf: string;
	readonly monthlyCents: number;
	readonly yearCostCents?: number;
	/** The last 4 digits of the 529 at its company, so the bank pull can fill the balance (MR-567); blank = none. */
	readonly last4?: string;
}

/** One message per kid form field that has a mistake. */
export type CollegeKidErrors = Readonly<Partial<Record<CollegeKidField, string>>>;

/** A typed kid turned into the fields to save, or the errors by field. */
export type CollegeKidCheck =
	| {
			readonly ok: true;
			readonly kid: CollegeKidFields;
			/** Saved beside the kid, never part of {@link CollegeKid}, which both people read. */
			readonly last4?: string;
	  }
	| { readonly ok: false; readonly errors: CollegeKidErrors; readonly first: CollegeKidField };

const within = (value: number, min: number, max: number): boolean =>
	Number.isSafeInteger(value) && value >= min && value <= max;

/** Checks a typed kid; the Worker runs it again before it saves. */
export function collegeKidCheck(input: CollegeKidInput, today: IsoDate): CollegeKidCheck {
	const errors: Partial<Record<CollegeKidField, string>> = {};
	const name = plainText(input.name, COLLEGE_NAME_MAX, "Type a name.");
	if ("problem" in name) errors.name = name.problem;

	const { birthYear, birthMonth } = input;
	const monthOk = within(birthMonth, 1, 12);
	if (!monthOk) errors.birthMonth = "Pick the birth month.";
	if (!Number.isSafeInteger(birthYear)) errors.birthYear = "Type the birth year, like 2015.";
	else if (monthOk) {
		const age = monthIndexOf(today) - monthIndex(birthYear, birthMonth);
		if (age < 0) errors.birthYear = "The birth month can't be in the future.";
		else if (age > COLLEGE_MAX_AGE_YEARS * 12)
			errors.birthYear = `Check the birth year: that is more than ${String(COLLEGE_MAX_AGE_YEARS)} years ago.`;
	}

	const goal = COLLEGE_GOALS.find((g) => g === input.goal);
	if (goal === undefined) errors.goal = "Pick a goal.";

	const { startYear } = input;
	if (startYear !== undefined && errors.birthYear === undefined) {
		const from = birthYear + COLLEGE_START_MIN_AGE;
		const to = birthYear + COLLEGE_START_MAX_AGE;
		if (!within(startYear, from, to))
			errors.startYear = `Pick a start year from ${String(from)} to ${String(to)}, or leave it blank.`;
	}

	if (!within(input.balanceCents, 0, COLLEGE_MAX_BALANCE_CENTS))
		errors.balance = `Enter a balance from $0.00 to ${formatMoney(COLLEGE_MAX_BALANCE_CENTS)}.`;

	const asOf = input.balanceAsOf;
	if (!isIsoDate(asOf) || asOf > today)
		errors.balanceAsOf = "Pick the day the balance was read, today or earlier.";
	else {
		const oldest = `${String(yearOf(today) - COLLEGE_AS_OF_MAX_YEARS)}${today.slice(4)}`;
		if (asOf < oldest)
			errors.balanceAsOf = `That is more than ${String(COLLEGE_AS_OF_MAX_YEARS)} years old. Read the balance again.`;
	}

	if (!within(input.monthlyCents, 0, COLLEGE_MAX_MONTHLY_CENTS))
		errors.monthly = `Enter a monthly amount from $0.00 to ${formatMoney(COLLEGE_MAX_MONTHLY_CENTS)}.`;

	const { yearCostCents } = input;
	if (yearCostCents !== undefined && !within(yearCostCents, COLLEGE_MIN_COST_CENTS, COLLEGE_MAX_COST_CENTS))
		errors.yearCost = `Enter a yearly cost from ${formatMoney(COLLEGE_MIN_COST_CENTS)} to ${formatMoney(COLLEGE_MAX_COST_CENTS)}, or leave it blank.`;

	const last4 = input.last4?.trim() ?? "";
	if (last4 !== "" && !/^[0-9]{4}$/.test(last4))
		errors.last4 = "Enter the last 4 digits, or leave this blank.";

	const first = COLLEGE_KID_FIELD_ORDER.find((field) => Object.hasOwn(errors, field));
	if (first !== undefined || "problem" in name || goal === undefined || !isIsoDate(asOf))
		return { ok: false, errors, first: first ?? "name" };
	return {
		ok: true,
		...(last4 === "" ? {} : { last4 }),
		kid: {
			name: name.text,
			birthYear,
			birthMonth,
			goal,
			...(startYear === undefined ? {} : { startYear }),
			balanceCents: input.balanceCents,
			balanceAsOf: asOf,
			monthlyCents: input.monthlyCents,
			...(yearCostCents === undefined ? {} : { yearCostCents }),
		},
	};
}

/** The assumption form's fields in order. */
export const COLLEGE_ASSUMPTION_FIELD_ORDER = ["growth", "increase", "fourYear", "twoYear"] as const;
/** An assumption form field that can carry an error. */
export type CollegeAssumptionField = (typeof COLLEGE_ASSUMPTION_FIELD_ORDER)[number];
/** One message per assumption field that has a mistake. */
export type CollegeAssumptionErrors = Readonly<Partial<Record<CollegeAssumptionField, string>>>;

/** Checked assumptions, or the errors by field. */
export type CollegeAssumptionsCheck =
	| { readonly ok: true; readonly assumptions: CollegeAssumptionsInput }
	| {
			readonly ok: false;
			readonly errors: CollegeAssumptionErrors;
			readonly first: CollegeAssumptionField;
	  };

/** Checks the typed growth rate, cost increase and yearly costs. */
export function collegeAssumptionsCheck(input: CollegeAssumptionsInput): CollegeAssumptionsCheck {
	const errors: Partial<Record<CollegeAssumptionField, string>> = {};
	const rate = `Enter a yearly rate from 0% to ${String(COLLEGE_MAX_RATE_BP / 100)}%.`;
	const cost = `Enter a yearly cost from ${formatMoney(COLLEGE_MIN_COST_CENTS)} to ${formatMoney(COLLEGE_MAX_COST_CENTS)}.`;
	if (!within(input.growthBp, 0, COLLEGE_MAX_RATE_BP)) errors.growth = rate;
	if (!within(input.costIncreaseBp, 0, COLLEGE_MAX_RATE_BP)) errors.increase = rate;
	if (!within(input.fourYearCents, COLLEGE_MIN_COST_CENTS, COLLEGE_MAX_COST_CENTS)) errors.fourYear = cost;
	if (!within(input.twoYearCents, COLLEGE_MIN_COST_CENTS, COLLEGE_MAX_COST_CENTS)) errors.twoYear = cost;
	const first = COLLEGE_ASSUMPTION_FIELD_ORDER.find((field) => Object.hasOwn(errors, field));
	if (first !== undefined) return { ok: false, errors, first };
	const { growthBp, costIncreaseBp, fourYearCents, twoYearCents } = input;
	return { ok: true, assumptions: { growthBp, costIncreaseBp, fourYearCents, twoYearCents } };
}
