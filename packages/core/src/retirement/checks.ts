/**
 * The checks on what is typed on the Retirement page (MR-550). The page runs them on what was typed and the Worker runs them again on
 * what arrives, and the tables' CHECKs say the same, so the three can't disagree.
 */

import { daysBetween, isIsoDate, parseIsoDate, type IsoDate } from "../dates.ts";
import { formatMoney } from "../format.ts";
import { isBirthMonth, monthIndex, type SocialSecurityFigures } from "./math.ts";
import {
	RETIREMENT_AGE_MAX,
	RETIREMENT_AGE_MIN,
	RETIREMENT_FIRST_DAY,
	RETIREMENT_MAX_BALANCE_CENTS,
	RETIREMENT_MAX_BENEFIT_CENTS,
	RETIREMENT_MAX_GROWTH_BP,
	RETIREMENT_MAX_MONTHLY_CENTS,
	RETIREMENT_MAX_PAY_PERCENT_BP,
	RETIREMENT_MAX_SALARY_CENTS,
	RETIREMENT_MAX_SPREAD_BP,
	RETIREMENT_MAX_WITHDRAWAL_BP,
	RETIREMENT_MIN_WITHDRAWAL_BP,
	RETIREMENT_NAME_MAX,
	RETIREMENT_PERSON_MAX_AGE,
	RETIREMENT_PERSON_MIN_AGE,
	type RetirementAccountKind,
	type RetirementAssumptions,
	type RetirementPay,
} from "./types.ts";

/** A field of any form on the Retirement page. */
export type RetirementField =
	| "birthMonth"
	| "targetAge"
	| "name"
	| "kind"
	| "own"
	| "employer"
	| "last4"
	| "ownPercent"
	| "employerPercent"
	| "salary"
	| "balance"
	| "asOf"
	| "at62"
	| "at67"
	| "at70"
	| "growth"
	| "spread"
	| "withdrawal"
	| "ssLow";

/** Mistakes in words, by field. */
export type RetirementErrors = Readonly<Partial<Record<RetirementField, string>>>;

/** The checked value, or the mistakes and which field takes focus. */
export type RetirementCheck<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly errors: RetirementErrors; readonly first: RetirementField };

/** The fields in the order the forms show them: the first one with a mistake takes focus. */
const ORDER: readonly RetirementField[] = [
	"birthMonth",
	"targetAge",
	"name",
	"kind",
	"own",
	"employer",
	"ownPercent",
	"employerPercent",
	"salary",
	"last4",
	"balance",
	"asOf",
	"at62",
	"at67",
	"at70",
	"growth",
	"spread",
	"withdrawal",
	"ssLow",
];

function answer<T>(errors: RetirementErrors, value: () => T): RetirementCheck<T> {
	const first = ORDER.find((field) => Object.hasOwn(errors, field));
	return first === undefined ? { ok: true, value: value() } : { ok: false, errors, first };
}

const isWholeIn = (value: number, from: number, to: number): boolean =>
	Number.isSafeInteger(value) && value >= from && value <= to;

/** A person's birth month and target age as entered. */
export interface RetirementProfileInput {
	/** `YYYY-MM`, or null for none. */
	readonly birthMonth: string | null;
	readonly targetAge: number;
}

/** Checks a birth month and target age; the age a birth month gives must be in range today. */
export function retirementProfileCheck(
	input: RetirementProfileInput,
	today: IsoDate,
): RetirementCheck<RetirementProfileInput> {
	const errors: Partial<Record<RetirementField, string>> = {};
	const { birthMonth, targetAge } = input;
	if (birthMonth !== null) {
		const months = isBirthMonth(birthMonth)
			? monthIndex(today.slice(0, 7)) - monthIndex(birthMonth)
			: undefined;
		if (
			months === undefined ||
			months < RETIREMENT_PERSON_MIN_AGE * 12 ||
			months >= (RETIREMENT_PERSON_MAX_AGE + 1) * 12
		) {
			errors.birthMonth = `Choose a month and year that make an age from ${String(RETIREMENT_PERSON_MIN_AGE)} to ${String(RETIREMENT_PERSON_MAX_AGE)}.`;
		}
	}
	if (!isWholeIn(targetAge, RETIREMENT_AGE_MIN, RETIREMENT_AGE_MAX)) {
		errors.targetAge = `Choose a retirement age from ${String(RETIREMENT_AGE_MIN)} to ${String(RETIREMENT_AGE_MAX)}.`;
	}
	return answer(errors, () => ({ birthMonth, targetAge }));
}

/** An account as typed. The monthly amounts are cents, and an IRA's only: a workplace plan's come from its pay (MR-593). */
export interface RetirementAccountInput {
	readonly name: string;
	readonly kind: RetirementAccountKind;
	readonly ownMonthlyCents: number;
	readonly employerMonthlyCents: number;
	/** Four digits, or "" for none. */
	readonly last4: string;
	/** Percents and salary (MR-593). Not there leaves what is saved; `{}` clears it. */
	readonly pay?: RetirementPay | undefined;
}

/** Spaces trimmed and runs made one. */
const tidy = (text: string): string => text.trim().replace(/\s+/g, " ");

const monthlyWords = `Enter an amount from $0.00 to ${formatMoney(RETIREMENT_MAX_MONTHLY_CENTS)} a month.`;

const percentWords = "Enter a percent from 0 to 100, or leave this blank.";

/**
 * Checks an account's form. An IRA takes a typed monthly amount, no employer money and no percents or salary; a workplace plan keeps
 * no typed amount, whatever was sent.
 */
export function retirementAccountCheck(
	input: RetirementAccountInput,
): RetirementCheck<RetirementAccountInput> {
	const errors: Partial<Record<RetirementField, string>> = {};
	const name = tidy(input.name);
	if (name === "") errors.name = "Enter a name.";
	else if (name.length > RETIREMENT_NAME_MAX)
		errors.name = `Use ${String(RETIREMENT_NAME_MAX)} characters or fewer.`;
	else if (/\p{Cc}|\p{Cf}/u.test(name)) errors.name = "Take out the invisible characters.";
	const ira = input.kind === "ira";
	if (ira && !isWholeIn(input.ownMonthlyCents, 0, RETIREMENT_MAX_MONTHLY_CENTS)) errors.own = monthlyWords;
	if (ira && input.employerMonthlyCents !== 0)
		errors.employer = "An IRA has no employer money. Leave this blank.";
	if (input.last4 !== "" && !/^[0-9]{4}$/.test(input.last4))
		errors.last4 = "Enter the last 4 digits, or leave this blank.";
	// An IRA is always cleared, so a plan switched to one doesn't keep its old percents and salary.
	const pay = ira ? {} : input.pay;
	if (pay?.ownPercentBp !== undefined && !isWholeIn(pay.ownPercentBp, 0, RETIREMENT_MAX_PAY_PERCENT_BP))
		errors.ownPercent = percentWords;
	if (
		pay?.employerPercentBp !== undefined &&
		!isWholeIn(pay.employerPercentBp, 0, RETIREMENT_MAX_PAY_PERCENT_BP)
	)
		errors.employerPercent = percentWords;
	if (pay?.salaryCents !== undefined && !isWholeIn(pay.salaryCents, 0, RETIREMENT_MAX_SALARY_CENTS))
		errors.salary = `Enter an amount from $0.00 to ${formatMoney(RETIREMENT_MAX_SALARY_CENTS)} a year, or leave this blank.`;
	return answer(errors, () => ({
		...input,
		name,
		...(ira ? {} : { ownMonthlyCents: 0, employerMonthlyCents: 0 }),
		...(pay === undefined ? {} : { pay }),
	}));
}

/** Checks a typed balance and its day, which can't be in the future. */
export function retirementBalanceCheck(
	input: { readonly cents: number; readonly asOf: string },
	today: IsoDate,
): RetirementCheck<{ readonly cents: number; readonly asOf: IsoDate }> {
	const errors: Partial<Record<RetirementField, string>> = {};
	if (!isWholeIn(input.cents, 0, RETIREMENT_MAX_BALANCE_CENTS)) {
		errors.balance = `Enter an amount from $0.00 to ${formatMoney(RETIREMENT_MAX_BALANCE_CENTS)}.`;
	}
	const { asOf } = input;
	if (
		!isIsoDate(asOf) ||
		daysBetween(asOf, today) < 0 ||
		daysBetween(parseIsoDate(RETIREMENT_FIRST_DAY), asOf) < 0
	) {
		errors.asOf = "Choose a day that is today or earlier, from 2000 on.";
	}
	return answer(errors, () => ({ cents: input.cents, asOf: parseIsoDate(asOf) }));
}

const benefitWords = `Enter an amount from $0.00 to ${formatMoney(RETIREMENT_MAX_BENEFIT_CENTS)} a month.`;

/** Checks the three Social Security estimates; a later claim age can't pay less (MR-543). */
export function retirementEstimateCheck(
	input: SocialSecurityFigures,
): RetirementCheck<SocialSecurityFigures> {
	const errors: Partial<Record<RetirementField, string>> = {};
	const { at62Cents, at67Cents, at70Cents } = input;
	const fine = (cents: number): boolean => isWholeIn(cents, 0, RETIREMENT_MAX_BENEFIT_CENTS);
	if (!fine(at62Cents)) errors.at62 = benefitWords;
	if (!fine(at67Cents)) errors.at67 = benefitWords;
	else if (fine(at62Cents) && at67Cents < at62Cents)
		errors.at67 = "The amount at 67 can't be less than the amount at 62.";
	if (!fine(at70Cents)) errors.at70 = benefitWords;
	else if (fine(at67Cents) && at70Cents < at67Cents)
		errors.at70 = "The amount at 70 can't be less than the amount at 67.";
	return answer(errors, () => ({ at62Cents, at67Cents, at70Cents }));
}

/** Checks the growth, spread, withdrawal and Social Security assumptions. */
export function retirementAssumptionsCheck(
	input: RetirementAssumptions,
): RetirementCheck<RetirementAssumptions> {
	const errors: Partial<Record<RetirementField, string>> = {};
	const { growthBp, spreadBp, withdrawalBp, ssLowPercent } = input;
	if (!isWholeIn(growthBp, 0, RETIREMENT_MAX_GROWTH_BP)) errors.growth = "Enter a rate from 0% to 12%.";
	if (!isWholeIn(spreadBp, 0, RETIREMENT_MAX_SPREAD_BP)) errors.spread = "Enter a rate from 0% to 5%.";
	if (!isWholeIn(withdrawalBp, RETIREMENT_MIN_WITHDRAWAL_BP, RETIREMENT_MAX_WITHDRAWAL_BP))
		errors.withdrawal = "Enter a rate from 1% to 10%.";
	if (!isWholeIn(ssLowPercent, 0, 100)) errors.ssLow = "Enter a whole percent from 0 to 100.";
	return answer(errors, () => ({ growthBp, spreadBp, withdrawalBp, ssLowPercent }));
}
