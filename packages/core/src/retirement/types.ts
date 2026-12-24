/** What the app holds about retirement (MR-546): never a full birth date and never a bank's account number. */

import type { IsoDate } from "../dates.ts";
import type { SocialSecurityFigures } from "./math.ts";

export const RETIREMENT_ACCOUNT_KINDS = ["workplace", "ira"] as const;
export type RetirementAccountKind = (typeof RETIREMENT_ACCOUNT_KINDS)[number];

export const RETIREMENT_BALANCE_SOURCES = ["manual", "bank"] as const;
export type RetirementBalanceSource = (typeof RETIREMENT_BALANCE_SOURCES)[number];

export const RETIREMENT_AGE_MIN = 55;
export const RETIREMENT_AGE_MAX = 70;
export const RETIREMENT_DEFAULT_AGE = 65;
/** The ages a birth month may give today. */
export const RETIREMENT_PERSON_MIN_AGE = 16;
export const RETIREMENT_PERSON_MAX_AGE = 100;
export const RETIREMENT_NAME_MAX = 60;
/** The most accounts one person may have on the list. */
export const RETIREMENT_ACCOUNTS_MAX = 20;
/** $10,000,000.00 */
export const RETIREMENT_MAX_BALANCE_CENTS = 1_000_000_000;
/** $10,000.00 a month. */
export const RETIREMENT_MAX_MONTHLY_CENTS = 1_000_000;
/** $20,000.00 a month. */
export const RETIREMENT_MAX_BENEFIT_CENTS = 2_000_000;
export const RETIREMENT_MAX_GROWTH_BP = 1_200;
export const RETIREMENT_MAX_SPREAD_BP = 500;
export const RETIREMENT_MIN_WITHDRAWAL_BP = 100;
export const RETIREMENT_MAX_WITHDRAWAL_BP = 1_000;
/** A balance older than this many days is asked for again. */
export const RETIREMENT_STALE_DAYS = 35;
/** The oldest day a balance may be dated. */
export const RETIREMENT_FIRST_DAY = "2000-01-01";

export interface RetirementAssumptions {
	/** Yearly growth after inflation. */
	readonly growthBp: number;
	/** The low and high scenarios sit this far below and above it. */
	readonly spreadBp: number;
	/** The share of the savings taken each year. */
	readonly withdrawalBp: number;
	/** The low case for Social Security, as a percent of the estimate. */
	readonly ssLowPercent: number;
}

export const RETIREMENT_DEFAULT_ASSUMPTIONS: RetirementAssumptions = {
	growthBp: 400,
	spreadBp: 200,
	withdrawalBp: 400,
	ssLowPercent: 78,
};

export interface RetirementPerson {
	readonly id: string;
	readonly name: string;
	/** `YYYY-MM`; not there until it is entered. */
	readonly birthMonth?: string | undefined;
	readonly targetAge: number;
}

export interface RetirementBalance {
	readonly asOf: IsoDate;
	readonly cents: number;
	readonly source: RetirementBalanceSource;
}

export interface RetirementAccount {
	readonly id: string;
	readonly personId: string;
	readonly name: string;
	readonly kind: RetirementAccountKind;
	readonly ownMonthlyCents: number;
	readonly employerMonthlyCents: number;
	/** The last four digits for the bank link: the admin's only, a member is never sent them. */
	readonly last4?: string | undefined;
	/** The bank pull can fill this account's balance (it has a last four, or a matched bank account). */
	readonly linked: boolean;
	/** The newest balance; none until one is entered or pulled. */
	readonly balance?: RetirementBalance | undefined;
}

export interface RetirementEstimate extends SocialSecurityFigures {
	readonly personId: string;
	/** The calendar year the figures were typed in. */
	readonly enteredYear: number;
}

/** What the Retirement page reads: each person's newest estimate, each account's newest balance. */
export interface RetirementSnapshot {
	readonly today: IsoDate;
	readonly people: readonly RetirementPerson[];
	readonly accounts: readonly RetirementAccount[];
	readonly estimates: readonly RetirementEstimate[];
	readonly assumptions: RetirementAssumptions;
}
