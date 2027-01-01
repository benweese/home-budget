/** What the app holds about retirement (MR-546): never a full birth date and never a bank's account number. */

import type { IsoDate } from "../dates.ts";
import { DEPOSIT_LINES_SHOWN, type AccountDeposits, type ListedDepositLine } from "../deposits.ts";
import type { SocialSecurityFigures } from "./math.ts";

/** Account kinds; contribution limits are counted per kind (MR-547). */
export const RETIREMENT_ACCOUNT_KINDS = ["workplace", "ira"] as const;
/** Workplace plan or IRA. */
export type RetirementAccountKind = (typeof RETIREMENT_ACCOUNT_KINDS)[number];

/** How a balance can arrive. */
export const RETIREMENT_BALANCE_SOURCES = ["manual", "bank"] as const;
/** Typed in, or from the bank pull. */
export type RetirementBalanceSource = (typeof RETIREMENT_BALANCE_SOURCES)[number];

/** The youngest retirement age the slider and form take. */
export const RETIREMENT_AGE_MIN = 55;
/** The oldest retirement age the slider and form take. */
export const RETIREMENT_AGE_MAX = 70;
/** The target age until one is chosen. */
export const RETIREMENT_DEFAULT_AGE = 65;
/** The ages a birth month may give today. */
export const RETIREMENT_PERSON_MIN_AGE = 16;
/** The oldest a birth month may make someone. */
export const RETIREMENT_PERSON_MAX_AGE = 100;
/** Longest account name. */
export const RETIREMENT_NAME_MAX = 60;
/** The most accounts one person may have on the list. */
export const RETIREMENT_ACCOUNTS_MAX = 20;
/** $10,000,000.00 */
export const RETIREMENT_MAX_BALANCE_CENTS = 1_000_000_000;
/** $10,000.00 a month. */
export const RETIREMENT_MAX_MONTHLY_CENTS = 1_000_000;
/** $10,000,000.00 a year. */
export const RETIREMENT_MAX_SALARY_CENTS = 1_000_000_000;
/** 100%, in basis points. */
export const RETIREMENT_MAX_PAY_PERCENT_BP = 10_000;
/** How many of an account's newest bank lines the Admin is shown. */
export const RETIREMENT_BANK_LINES_SHOWN = DEPOSIT_LINES_SHOWN;
/** $20,000.00 a month. */
export const RETIREMENT_MAX_BENEFIT_CENTS = 2_000_000;
/** The most yearly growth the assumptions take, in basis points. */
export const RETIREMENT_MAX_GROWTH_BP = 1_200;
/** The widest gap between the middle case and the low or high one, in basis points. */
export const RETIREMENT_MAX_SPREAD_BP = 500;
/** The least share of savings taken each year, in basis points. */
export const RETIREMENT_MIN_WITHDRAWAL_BP = 100;
/** The most share of savings taken each year, in basis points. */
export const RETIREMENT_MAX_WITHDRAWAL_BP = 1_000;
/** A balance older than this many days is asked for again. */
export const RETIREMENT_STALE_DAYS = 35;
/** The oldest day a balance may be dated. */
export const RETIREMENT_FIRST_DAY = "2000-01-01";

/** The household's projection settings. */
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

/** Used until the household saves its own. */
export const RETIREMENT_DEFAULT_ASSUMPTIONS: RetirementAssumptions = {
	growthBp: 400,
	spreadBp: 200,
	withdrawalBp: 400,
	ssLowPercent: 78,
};

/** What is held about a person for retirement. */
export interface RetirementPerson {
	readonly id: string;
	readonly name: string;
	/** `YYYY-MM`; not there until it is entered. */
	readonly birthMonth?: string | undefined;
	readonly targetAge: number;
}

/** A dated balance. */
export interface RetirementBalance {
	readonly asOf: IsoDate;
	readonly cents: number;
	readonly source: RetirementBalanceSource;
}

/** A workplace plan's percents and salary: what goes in each month is worked out from them (MR-593). */
export interface RetirementPay {
	readonly ownPercentBp?: number | undefined;
	readonly employerPercentBp?: number | undefined;
	/** Yearly pay before tax. */
	readonly salaryCents?: number | undefined;
}

/** What a workplace plan still needs before its monthly money can be worked out (MR-593). */
export const RETIREMENT_MISSING_PAY = ["percent", "salary"] as const;
/** No percent of pay, or no salary to take it of. */
export type RetirementMissingPay = (typeof RETIREMENT_MISSING_PAY)[number];

/** One of an account's newest bank lines, and whether it counts as a deposit (MR-590). */
export type RetirementBankLine = ListedDepositLine;

/** One retirement account with its monthly contributions. */
export interface RetirementAccount {
	readonly id: string;
	readonly personId: string;
	readonly name: string;
	readonly kind: RetirementAccountKind;
	/** What goes in a month: an IRA's typed figure, a workplace plan's worked out from pay (MR-593). */
	readonly ownMonthlyCents: number;
	readonly employerMonthlyCents: number;
	/** There when a workplace plan's monthly money can't be worked out; the figures above are then 0. */
	readonly missingPay?: RetirementMissingPay | undefined;
	/** The last four digits for the bank link: the admin's only, a member is never sent them. */
	readonly last4?: string | undefined;
	/** The bank pull can fill this account's balance (it has a last four, or a matched bank account). */
	readonly linked: boolean;
	/** The newest balance; none until one is entered or pulled. */
	readonly balance?: RetirementBalance | undefined;
	/** What the account's own bank lines say has gone in; none until a pull has read them. */
	readonly deposits?: AccountDeposits | undefined;
	/** The Admin's only, a member is never sent them. */
	readonly pay?: RetirementPay | undefined;
	/** The newest bank lines, newest first: the Admin's only. */
	readonly bankLines?: readonly RetirementBankLine[] | undefined;
}

/** A person's Social Security estimate and the year it was typed. */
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
