/**
 * The retirement arithmetic (MR-540 to MR-545). Pure, whole cents only: a rate is basis points (500 = 5% a year) and no money value is
 * ever a float.
 *
 * Growth is AFTER INFLATION, so every figure this file returns is in today's dollars. A month's growth is the balance at the yearly
 * rate over twelve months, half a cent rounding up (the rule Debts uses for interest).
 */

import type { IsoDate } from "../dates.ts";

/** A birth month, `YYYY-MM`: the app never holds a full birth date. */
export const isBirthMonth = (text: string): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(text);

/** Months counted from year 0, so two months can be subtracted. */
export const monthIndex = (month: string): number =>
	Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;

const monthOfIndex = (index: number): string =>
	`${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;

/** The month the person turns `age`: the month their retirement starts. */
export const retirementMonth = (birthMonth: string, age: number): string =>
	monthOfIndex(monthIndex(birthMonth) + age * 12);

/** How many months of growth and contributions are left, from this month to the retirement month; 0 when it has come or gone. */
export const monthsUntilRetirement = (birthMonth: string, age: number, today: IsoDate): number =>
	Math.max(0, monthIndex(retirementMonth(birthMonth, age)) - monthIndex(today.slice(0, 7)));

/** Whole years old in today's month. */
export const ageInMonth = (birthMonth: string, today: IsoDate): number =>
	Math.floor((monthIndex(today.slice(0, 7)) - monthIndex(birthMonth)) / 12);

/** Years old on December 31 (the age the contribution limits go by). */
export const ageAtEndOfYear = (birthMonth: string, year: number): number =>
	year - Number(birthMonth.slice(0, 4));

const MONTH_NAMES = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
] as const;

/** "April 2045". */
export const monthYearText = (month: string): string =>
	`${MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? ""} ${month.slice(0, 4)}`;

/** The divisor of one month at a rate in basis points: a year of 10,000 basis points over twelve months. */
const MONTHLY = 120_000;

/**
 * `round-half-up(balance * bp / 120000)`, worked in two pieces so no step passes the safe integers however long the projection runs.
 */
export function growthCents(balanceCents: number, bp: number): number {
	const rest = balanceCents % MONTHLY;
	return ((balanceCents - rest) / MONTHLY) * bp + Math.floor((2 * rest * bp + MONTHLY) / (2 * MONTHLY));
}

/** The balance after `months` months: each month grows the balance, then adds the month's contributions (MR-540). */
export function projectBalanceCents(
	balanceCents: number,
	monthlyCents: number,
	bp: number,
	months: number,
): number {
	let balance = balanceCents;
	for (let month = 0; month < months; month += 1) balance += growthCents(balance, bp) + monthlyCents;
	return balance;
}

/** Yearly growth in basis points for the three scenarios. */
export interface ScenarioRates {
	readonly low: number;
	readonly middle: number;
	readonly high: number;
}

/** Low, middle and high yearly growth: the growth less, at and plus the spread, never below zero (MR-541). */
export const scenarioRatesBp = (growthBp: number, spreadBp: number): ScenarioRates => ({
	low: Math.max(0, growthBp - spreadBp),
	middle: growthBp,
	high: growthBp + spreadBp,
});

/** The youngest and oldest ages Social Security can be claimed at. */
export const SS_EARLIEST_AGE = 62;
/** Claiming later than this adds nothing. */
export const SS_LATEST_AGE = 70;
const SS_FULL_AGE = 67;

/** Retire before 62 and it starts at 62; after 70 there is nothing more to gain (MR-543). */
export const socialSecurityClaimAge = (retirementAge: number): number =>
	Math.min(SS_LATEST_AGE, Math.max(SS_EARLIEST_AGE, retirementAge));

/** The monthly benefit at three claim ages, as typed from the Social Security statement. */
export interface SocialSecurityFigures {
	readonly at62Cents: number;
	readonly at67Cents: number;
	readonly at70Cents: number;
}

/** A share of a whole number, half rounding up (`part / of` of `total`, all integers, none negative). */
const shareHalfUp = (total: number, part: number, of: number): number =>
	Math.floor((2 * total * part + of) / (2 * of));

/** The monthly benefit at a claim age, on the straight line between the entered figures (62 to 67, then 67 to 70). */
export function socialSecurityMonthlyCents(figures: SocialSecurityFigures, claimAge: number): number {
	const [from, to, fromAge, toAge] =
		claimAge <= SS_FULL_AGE
			? [figures.at62Cents, figures.at67Cents, SS_EARLIEST_AGE, SS_FULL_AGE]
			: [figures.at67Cents, figures.at70Cents, SS_FULL_AGE, SS_LATEST_AGE];
	return from + shareHalfUp(to - from, claimAge - fromAge, toAge - fromAge);
}

/** Low is the low percent of the estimate (the trust fund's warning), high is the whole estimate (MR-544). */
export const socialSecurityRange = (
	estimateCents: number,
	lowPercent: number,
): { readonly lowCents: number; readonly highCents: number } => ({
	lowCents: shareHalfUp(estimateCents, lowPercent, 100),
	highCents: estimateCents,
});
