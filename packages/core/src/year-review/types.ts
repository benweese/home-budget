/**
 * Year in review: the shapes `buildYearReview` takes and gives (MR-291 to MR-300). Plain JSON throughout. Every amount is whole
 * cents (a spending figure is a positive size, MR-160), every share a whole percent, every length of work whole tenths of an
 * hour, and every sentence is built in core from the figures beside it.
 */

import type { IsoDate } from "../dates.ts";
import type { ForecastRecurring } from "../forecast.ts";
import type { InsightsInput, EnvelopeKindWord } from "../insights/types.ts";
import type { MonthKey } from "../insights/months.ts";

/** A small purchase, for the leak finder, is under this many cents ($15.00). */
export const LEAK_MAX_CENTS = 1500;
/** A store needs this many small purchases to be a leak. */
export const LEAK_MIN_COUNT = 4;
/** "A year at this pace" is shown only once this many days are covered. */
export const LEAK_PACE_MIN_DAYS = 28;
/** The most stores the leak finder lists (the totals count every one). */
export const LEAK_ROWS = 10;
/** A paycheck raise is only a raise from this whole percent up. */
export const DRIFT_MIN_RAISE_PERCENT = 3;
/** An envelope is "too small" once it ran over in at least this many whole months... */
export const HONESTY_MIN_MONTHS = 3;
/** ...and in at least this whole percent of them. */
export const HONESTY_MIN_PERCENT = 60;
/** The runway looks at this many weeks of spending (91 days) back from today. */
export const RUNWAY_WEEKS = 13;
/** The runway's window in days. */
export const RUNWAY_DAYS = RUNWAY_WEEKS * 7;
/** With fewer days of history than this the runway says there is not enough yet. */
export const RUNWAY_MIN_DAYS = 7;
/** A deposit no recurring item made counts as take-home from this much ($200.00): smaller ones are refunds and gifts. */
export const TAKE_HOME_MIN_CENTS = 20_000;
/** Rows in the top-merchants list. */
export const YEAR_TOP_MERCHANTS = 10;
/** The most reasons named for money pulled from savings; the rest are one "other" figure. */
export const YEAR_TOP_SAVINGS_REASONS = 8;
/** Envelopes the true hourly cost names besides the total. */
export const HOURLY_TOP_ENVELOPES = 5;
/** Weeks in each of the cheapest and costliest groups. */
export const WEEK_GROUP = 3;
/** The household setting `hoursPerWeek` is a whole number from the first to the second. */
export const HOURS_PER_WEEK_MIN = 1;
/** The most hours a week the true hourly cost accepts. */
export const HOURS_PER_WEEK_MAX = 80;
/** The earliest year a review may be asked for. */
export const YEAR_REVIEW_FIRST_YEAR = 2000;

/** What the runway reads of the accounts: checking, and the money the Can-I-spend rules hold back from it. */
export interface YearReviewBalances {
	readonly checkingCents: number;
	/** What the forecast holds back (the open envelope reserves, MR-054); a fund holds nothing, it sits in savings (MR-135). */
	readonly heldBackCents: number;
}

/**
 * What the year in review reads: Insights' own input (the entries, envelopes already masked for the viewer, aliases, money
 * movements, bank-line words and `historyStart`) plus the recurring items (for paychecks and subscriptions), the household's
 * hours-a-week setting and the balances. The entries should reach from 13 weeks before the period starts to today, so the
 * runway can look back across New Year.
 */
export interface YearReviewInput extends InsightsInput {
	readonly recurring: readonly ForecastRecurring[];
	/** The household setting: whole hours worked in a week, 1 to 80. Left out = not set. */
	readonly hoursPerWeek?: number;
	/** Left out = the balances are not known, and the runway says so. */
	readonly balances?: YearReviewBalances;
}

/** When the review is read, and which year. */
export interface YearReviewOptions {
	/** The moment the review is read at. */
	readonly now: Date;
	/** A past calendar year, or the current one; left out (or out of range) = the year of `now`, up to today. */
	readonly year?: number;
}

/** How much of the period there is history for. */
export type YearHistoryState =
	/** Nothing is on record in the period. */
	| "empty"
	/** The history began part-way through the period. */
	| "partial"
	| "full";

/** The calendar year being reviewed. */
export interface YearPeriod {
	readonly year: number;
	readonly start: IsoDate;
	/** Today for the current year, else December 31. */
	readonly end: IsoDate;
	/** The period is the current year, up to today. */
	readonly toDate: boolean;
	/** "2026 so far" or "2025". */
	readonly label: string;
}

/** What part of the period the figures cover. */
export interface YearHistory {
	readonly state: YearHistoryState;
	/** The household's first day on record, when there is one. */
	readonly firstDay?: IsoDate;
	/** The first day the figures cover: the period's start, or the first day on record when that is later. */
	readonly coverStart?: IsoDate;
	/** How many days the figures cover (both ends counted); 0 when empty. */
	readonly daysCovered: number;
	/** "since Mar 14, 2026" when the history began part-way through the period, else "". */
	readonly sinceText: string;
	/** What the figures cover, in words: "so far in 2026", "since Mar 14, 2026", "in 2025", "in 2025, from Mar 14". */
	readonly coverText: string;
}

/** Spending in one envelope. */
export interface YearEnvelopeRow {
	readonly id: string;
	/** "Private" for another person's private envelope; "No envelope" for what no envelope took. */
	readonly name: string;
	readonly hidden: boolean;
	readonly kind: EnvelopeKindWord;
	readonly cents: number;
	/** How many purchases (entries) took part in it. */
	readonly count: number;
	readonly sharePercent: number;
}

/** Spending at one store. */
export interface YearMerchantRow {
	readonly key: string;
	readonly name: string;
	readonly cents: number;
	readonly count: number;
	readonly sharePercent: number;
}

/** The top stores, with what couldn't be named counted apart. */
export interface YearMerchants {
	/** The biggest stores, at most {@link YEAR_TOP_MERCHANTS}, never one the viewer may not read. */
	readonly rows: readonly YearMerchantRow[];
	/** Purchases the viewer may not read: counted and shown as money, never named. */
	readonly privateCents: number;
	readonly privateCount: number;
	/** Notes with no words in them ("No name"): counted, not ranked. */
	readonly unnamedCents: number;
	readonly unnamedCount: number;
}

/** Money pulled from savings for one reason. */
export interface YearSavingsReasonRow {
	/** What people wrote, in the spelling first used; reasons that differ only in case or spacing are one row. */
	readonly reason: string;
	readonly cents: number;
	readonly count: number;
	readonly sharePercent: number;
}

/**
 * Money pulled from savings into checking in the period (the "Savings in" lines), by the optional reason written on each. A line the
 * viewer may not read (another person's Private line) is counted and never named; a line with no reason is counted apart.
 */
export interface YearSavingsReasons {
	/** Biggest first, at most {@link YEAR_TOP_SAVINGS_REASONS}. */
	readonly rows: readonly YearSavingsReasonRow[];
	/** Reasons past the top few, added together. */
	readonly otherCents: number;
	readonly otherCount: number;
	readonly noReasonCents: number;
	readonly noReasonCount: number;
	readonly privateCents: number;
	readonly privateCount: number;
	readonly totalCents: number;
	readonly count: number;
	readonly sentence: string;
}

/** One fund's money over the period. */
export interface YearFundRow {
	readonly id: string;
	readonly name: string;
	readonly hidden: boolean;
	/** The starting amount, when the fund began in the period (it sits in savings, MR-135); else 0. */
	readonly putInCents: number;
	/** Spent from it in the period, corrections (MR-138) included. */
	readonly spentCents: number;
	/** Given back (checked back) in the period. */
	readonly returnedCents: number;
	/** Money in tagged to the fund in the period: it pays checking back and never raises the fund. */
	readonly paidBackCents: number;
	/** `putInCents - spentCents - returnedCents`: under 0 when more came out than went in. */
	readonly netCents: number;
}

/** What the funds saved (MR-293). */
export interface YearFunds {
	readonly rows: readonly YearFundRow[];
	readonly putInCents: number;
	readonly spentCents: number;
	readonly returnedCents: number;
	readonly netCents: number;
	readonly sentence: string;
}

/** Whether an insight has figures, needs a setting or lacks history. */
export type YearInsightState = "figures" | "needs-setting" | "not-enough-history";

/** One envelope's cost in hours of work. */
export interface HourlyEnvelope {
	readonly id: string;
	readonly name: string;
	readonly hidden: boolean;
	readonly cents: number;
	/** Hours of work it cost, in tenths of an hour. */
	readonly hoursTenths: number;
}
/** Figures of the true hourly cost. */
export interface TrueHourlyFigures {
	readonly hoursPerWeek: number;
	readonly daysCovered: number;
	/** Paycheck money in during the period. */
	readonly takeHomeCents: number;
	/** How many paychecks make up the take-home. */
	readonly paycheckCount: number;
	/** Take-home pay for one hour of work, rounded to the cent. */
	readonly perHourCents: number;
	readonly spendCents: number;
	readonly spendHoursTenths: number;
	readonly envelopes: readonly HourlyEnvelope[];
}

/** A store with enough small purchases to list. */
export interface LeakStore {
	readonly key: string;
	readonly name: string;
	readonly cents: number;
	readonly count: number;
}
/** Figures of the leak finder. */
export interface LeakFigures {
	readonly maxCents: number;
	readonly minCount: number;
	readonly daysCovered: number;
	/** The biggest leaking stores, at most {@link LEAK_ROWS}. */
	readonly stores: readonly LeakStore[];
	/** Stores with {@link LEAK_MIN_COUNT} or more small purchases (all of them, not only the rows). */
	readonly storeCount: number;
	readonly totalCents: number;
	readonly count: number;
	/** Small purchases the viewer may not read: counted here, never named. */
	readonly privateCents: number;
	readonly privateCount: number;
	/** `totalCents * 365 / daysCovered`, rounded down; left out under {@link LEAK_PACE_MIN_DAYS} days. */
	readonly perYearCents?: number;
}

/** A subscription's yearly cost. */
export interface SubscriptionItem {
	readonly id: string;
	readonly name: string;
	readonly yearCents: number;
}
/** Figures of the yearly subscription cost. */
export interface SubscriptionFigures {
	readonly items: readonly SubscriptionItem[];
	readonly totalYearCents: number;
}

/** Figures of the runway. */
export interface RunwayFigures {
	/** Checking less what is held back, never under 0. */
	readonly spendableCents: number;
	/** The average week of the days looked at. */
	readonly weeklySpendCents: number;
	/** The days of spending the average is made from: {@link RUNWAY_DAYS} or fewer. */
	readonly daysCovered: number;
	/** How long the spendable money lasts at that pace, in tenths of a week. */
	readonly weeksTenths: number;
}

/** Whether paychecks rose enough to count as a raise. */
export type DriftOutcome = "raise" | "no-raise";
/** Figures of the paycheck drift. */
export interface DriftFigures {
	readonly outcome: DriftOutcome;
	/** The whole months of each half, oldest first. */
	readonly firstMonths: readonly MonthKey[];
	readonly secondMonths: readonly MonthKey[];
	/** Average paycheck money in a month, in each half. */
	readonly firstAvgCents: number;
	readonly secondAvgCents: number;
	readonly raiseCents: number;
	/** The raise as a whole percent of the first half's average (negative when it fell). */
	readonly raisePercent: number;
	/** Only for a raise: the rise in the average month's money moved to savings and funds, and in its spending. */
	readonly savingsRiseCents?: number;
	readonly spendRiseCents?: number;
	/** Whole percent of the raise (may pass 100 or be negative). */
	readonly savingsSharePercent?: number;
	readonly spendSharePercent?: number;
}

/** An envelope that keeps running over. */
export interface HonestyRow {
	readonly id: string;
	readonly name: string;
	readonly hidden: boolean;
	readonly monthsOver: number;
	/** The whole months this envelope had a weekly amount for. */
	readonly monthsCounted: number;
	/** The middle month's spending: a budget that would have fitted. */
	readonly typicalMonthCents: number;
	/** What the envelope's weekly amounts came to in an average month of those. */
	readonly budgetMonthCents: number;
	readonly sentence: string;
}
/** Figures of the envelope honesty check. */
export interface HonestyFigures {
	readonly wholeMonths: number;
	readonly rows: readonly HonestyRow[];
}

/** A set of weeks taken together. */
export interface WeekGroup {
	/** The first days of the weeks, oldest first. */
	readonly weekStarts: readonly IsoDate[];
	readonly totalCents: number;
	readonly averageCents: number;
	readonly purchaseCount: number;
	/** Purchases under {@link LEAK_MAX_CENTS}. */
	readonly smallCount: number;
}
/** The envelope that differs most between cheap and costly weeks. */
export interface WeekDifference {
	readonly id: string;
	readonly name: string;
	readonly hidden: boolean;
	readonly cheapCents: number;
	readonly costlyCents: number;
}
/** Figures of the best and worst weeks. */
export interface WeeksFigures {
	readonly weeksCounted: number;
	readonly cheap: WeekGroup;
	readonly costly: WeekGroup;
	/** The envelope whose spending differs most between the two groups, when any does. */
	readonly biggestDifference?: WeekDifference;
}

interface InsightBase<Id extends string, Figures> {
	readonly id: Id;
	readonly state: YearInsightState;
	/** A whole plain sentence; present in every state. */
	readonly sentence: string;
	/** Only in the state `figures`. */
	readonly figures?: Figures;
}

/** Spending in hours of work. */
export type TrueHourlyInsight = InsightBase<"true-hourly-cost", TrueHourlyFigures>;
/** Small purchases that add up. */
export type LeakInsight = InsightBase<"leak-finder", LeakFigures>;
/** Subscriptions over a year. */
export type SubscriptionInsight = InsightBase<"annualized-subscriptions", SubscriptionFigures>;
/** How long the money lasts. */
export type RunwayInsight = InsightBase<"runway", RunwayFigures>;
/** Where a raise went. */
export type DriftInsight = InsightBase<"paycheck-drift", DriftFigures>;
/** Budgets that are too small. */
export type HonestyInsight = InsightBase<"envelope-honesty", HonestyFigures>;
/** Cheapest against costliest weeks. */
export type WeeksInsight = InsightBase<"best-and-worst-weeks", WeeksFigures>;

/** Any of the seven, told apart by `id`. */
export type YearInsight =
	| TrueHourlyInsight
	| LeakInsight
	| SubscriptionInsight
	| RunwayInsight
	| DriftInsight
	| HonestyInsight
	| WeeksInsight;

/** The insights in the order they are shown. */
export const YEAR_INSIGHT_IDS = [
	"true-hourly-cost",
	"leak-finder",
	"annualized-subscriptions",
	"runway",
	"paycheck-drift",
	"envelope-honesty",
	"best-and-worst-weeks",
] as const;

/** The year in review page's view model. */
export interface YearReviewView {
	/** The household's today. */
	readonly today: IsoDate;
	readonly timeZone: string;
	readonly period: YearPeriod;
	readonly history: YearHistory;
	/** What was spent in the period, in total, and in how many purchases. */
	readonly totalCents: number;
	readonly count: number;
	/**
	 * What an average month cost at this pace (MR-292): `totalCents * 365 / (12 * daysCovered)`, rounded half up. Left out under
	 * {@link LEAK_PACE_MIN_DAYS} days covered, where a pace says nothing.
	 */
	readonly perMonthCents?: number;
	/** Biggest first; the "No envelope" row last among equals. */
	readonly byEnvelope: readonly YearEnvelopeRow[];
	readonly merchants: YearMerchants;
	readonly funds: YearFunds;
	readonly savingsReasons: YearSavingsReasons;
	/** The seven, in {@link YEAR_INSIGHT_IDS} order. */
	readonly insights: readonly YearInsight[];
}
