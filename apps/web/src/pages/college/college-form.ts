/**
 * The College forms as plain text and the check on them. What is typed is read into cents and basis points here (no floats), then
 * core's `collegeKidCheck` and `collegeAssumptionsCheck` decide, so the page and the Worker refuse the same things in the same words.
 */

import {
	COLLEGE_ASSUMPTION_FIELD_ORDER,
	COLLEGE_KID_FIELD_ORDER,
	centsInputText,
	collegeAssumptionsCheck,
	collegeKidCheck,
	collegeStartYear,
	parseAmountText,
	parseRateText,
	type CollegeAssumptionField,
	type CollegeAssumptionsInput,
	type CollegeKid,
	type CollegeKidField,
	type CollegeKidInput,
	type IsoDate,
} from "@home-budget/core";

/** A kid's college savings as typed. */
export interface CollegeKidFormInput {
	readonly name: string;
	/** "1" to "12", or "" for none picked. */
	readonly birthMonth: string;
	readonly birthYear: string;
	readonly goal: string;
	/** Blank = work it out from the birth month. */
	readonly startYear: string;
	readonly balanceText: string;
	/** `YYYY-MM-DD` or "". */
	readonly balanceAsOf: string;
	readonly monthlyText: string;
	/** Blank = the household's figure for the goal. */
	readonly yearCostText: string;
	/** The last 4 of the 529 at its company (MR-567); "" for none. */
	readonly last4: string;
}

/** The assumptions as typed. */
export interface CollegeAssumptionsFormInput {
	readonly growthText: string;
	readonly increaseText: string;
	readonly fourYearText: string;
	readonly twoYearText: string;
}

/** The message under each box of the kid form that has a mistake. */
export type CollegeKidFormErrors = Readonly<Partial<Record<CollegeKidField, string>>>;
/** The message under each box of the assumptions form that has a mistake. */
export type CollegeAssumptionsFormErrors = Readonly<Partial<Record<CollegeAssumptionField, string>>>;

/** The field each part of the form belongs to, so an edit clears its own mistake. */
export const KID_FIELD_OF = {
	name: "name",
	birthMonth: "birthMonth",
	birthYear: "birthYear",
	goal: "goal",
	startYear: "startYear",
	balanceText: "balance",
	balanceAsOf: "balanceAsOf",
	monthlyText: "monthly",
	yearCostText: "yearCost",
	last4: "last4",
} as const satisfies Record<keyof CollegeKidFormInput, CollegeKidField>;

/** Which of core's field names each assumptions box reports its mistake under. */
export const ASSUMPTION_FIELD_OF = {
	growthText: "growth",
	increaseText: "increase",
	fourYearText: "fourYear",
	twoYearText: "twoYear",
} as const satisfies Record<keyof CollegeAssumptionsFormInput, CollegeAssumptionField>;

/** The form for adding a kid. */
export const blankKidForm = (today: IsoDate): CollegeKidFormInput => ({
	name: "",
	birthMonth: "",
	birthYear: "",
	goal: "undecided",
	startYear: "",
	balanceText: "",
	balanceAsOf: today,
	monthlyText: "",
	yearCostText: "",
	last4: "",
});

/** The form filled in with a saved kid, for changing them. */
export const kidFormOf = (kid: CollegeKid, last4 = ""): CollegeKidFormInput => ({
	name: kid.name,
	birthMonth: String(kid.birthMonth),
	birthYear: String(kid.birthYear),
	goal: kid.goal,
	startYear: kid.startYear === undefined ? "" : String(kid.startYear),
	balanceText: centsInputText(kid.balanceCents),
	balanceAsOf: kid.balanceAsOf,
	monthlyText: centsInputText(kid.monthlyCents),
	yearCostText: kid.yearCostCents === undefined ? "" : centsInputText(kid.yearCostCents),
	last4,
});

/**
 * The balance's day once the balance field reads `balanceText`: today, since that figure has just been read, unless it is back to
 * the money the form opened with. Keeping the old day with a new balance would count the growth and deposits since then twice.
 */
export function balanceDayFor(opened: CollegeKidFormInput, balanceText: string, today: IsoDate): string {
	const was = parseAmountText(opened.balanceText);
	const now = parseAmountText(balanceText);
	return "cents" in was && "cents" in now && was.cents === now.cents ? opened.balanceAsOf : today;
}

/** A whole number as typed, or NaN (core then says what the field wants). */
const wholeNumber = (text: string): number =>
	/^\d{1,4}$/.test(text.trim()) ? Number(text.trim()) : Number.NaN;

/** The fall college would start with no start year typed, or undefined while the birth month and year aren't both there. */
export function workedStartYear(form: CollegeKidFormInput): number | undefined {
	const year = wholeNumber(form.birthYear);
	const month = wholeNumber(form.birthMonth);
	return year > 1900 && month >= 1 && month <= 12 ? collegeStartYear(year, month) : undefined;
}

/** A kid form that is ready to send, or its mistakes and which box to focus. */
export type CollegeKidFormRead =
	| { readonly ok: true; readonly kid: CollegeKidInput }
	| { readonly ok: false; readonly errors: CollegeKidFormErrors; readonly first: CollegeKidField };

/** Reads the typed kid form and checks it with core. */
export function kidFormRead(form: CollegeKidFormInput, today: IsoDate): CollegeKidFormRead {
	const typed: Partial<Record<CollegeKidField, string>> = {};
	const amount = (field: CollegeKidField, text: string): number => {
		const read = parseAmountText(text);
		if ("cents" in read) return read.cents;
		typed[field] = read.problem;
		return 0;
	};
	const balanceCents = amount("balance", form.balanceText);
	const monthlyCents = form.monthlyText.trim() === "" ? 0 : amount("monthly", form.monthlyText);
	const yearCostCents = form.yearCostText.trim() === "" ? undefined : amount("yearCost", form.yearCostText);
	const kid: CollegeKidInput = {
		name: form.name,
		birthYear: wholeNumber(form.birthYear),
		birthMonth: wholeNumber(form.birthMonth),
		goal: form.goal,
		...(form.startYear.trim() === "" ? {} : { startYear: wholeNumber(form.startYear) }),
		balanceCents,
		balanceAsOf: form.balanceAsOf,
		monthlyCents,
		...(yearCostCents === undefined ? {} : { yearCostCents }),
		...(form.last4.trim() === "" ? {} : { last4: form.last4 }),
	};
	const checked = collegeKidCheck(kid, today);
	// A typed problem is shown in its own words, with core's words for the other fields, all in the form's order (the summary's).
	const found = new Map(Object.entries({ ...(checked.ok ? {} : checked.errors), ...typed }));
	const errors: CollegeKidFormErrors = Object.fromEntries(
		COLLEGE_KID_FIELD_ORDER.flatMap((field) => {
			const message = found.get(field);
			return message === undefined ? [] : [[field, message]];
		}),
	);
	const first = COLLEGE_KID_FIELD_ORDER.find((field) => found.has(field));
	return first === undefined ? { ok: true, kid } : { ok: false, errors, first };
}

/** The assumptions form filled in with the saved figures. */
export const assumptionsFormOf = (assumptions: CollegeAssumptionsInput): CollegeAssumptionsFormInput => ({
	growthText: centsInputText(assumptions.growthBp),
	increaseText: centsInputText(assumptions.costIncreaseBp),
	fourYearText: centsInputText(assumptions.fourYearCents),
	twoYearText: centsInputText(assumptions.twoYearCents),
});

/** An assumptions form that is ready to send, or its mistakes. */
export type CollegeAssumptionsFormRead =
	| { readonly ok: true; readonly assumptions: CollegeAssumptionsInput }
	| {
			readonly ok: false;
			readonly errors: CollegeAssumptionsFormErrors;
			readonly first: CollegeAssumptionField;
	  };

/** Reads the typed assumptions and checks them with core. */
export function assumptionsFormRead(form: CollegeAssumptionsFormInput): CollegeAssumptionsFormRead {
	const typed: Partial<Record<CollegeAssumptionField, string>> = {};
	const rate = (field: CollegeAssumptionField, text: string): number => {
		const read = parseRateText(text);
		if ("problem" in read) typed[field] = read.problem;
		// Blank is no rate: core says what the field wants.
		return "basisPoints" in read ? (read.basisPoints ?? Number.NaN) : Number.NaN;
	};
	const amount = (field: CollegeAssumptionField, text: string): number => {
		const read = parseAmountText(text);
		if ("cents" in read) return read.cents;
		typed[field] = read.problem;
		return 0;
	};
	const assumptions: CollegeAssumptionsInput = {
		growthBp: rate("growth", form.growthText),
		costIncreaseBp: rate("increase", form.increaseText),
		fourYearCents: amount("fourYear", form.fourYearText),
		twoYearCents: amount("twoYear", form.twoYearText),
	};
	const checked = collegeAssumptionsCheck(assumptions);
	const errors = { ...(checked.ok ? {} : checked.errors), ...typed };
	const first = COLLEGE_ASSUMPTION_FIELD_ORDER.find((field) => Object.hasOwn(errors, field));
	return first === undefined ? { ok: true, assumptions } : { ok: false, errors, first };
}
