/**
 * Insights: the shapes `buildInsights` takes and gives (MR-230). Plain JSON throughout, so the Worker, the app, the demo and
 * (later) Bob hold the same types. Every amount is whole cents; a spending figure is a positive size (the page draws it as
 * money out, MR-160).
 */

import type { IsoDate } from "../dates.ts";
import type { Envelope } from "../envelopes.ts";
import type { ForecastEntry } from "../forecast.ts";
import type { LedgerEntryFacts } from "../ledger.ts";
import type { AliasRow, BankLineWords, MovementRow } from "../matching.ts";
import type { PickerTag, TagWord } from "../defined-tags.ts";
import type { TagTotalsView } from "../tag-totals.ts";
import type { MonthKey } from "./months.ts";

/** How many calendar months the page looks back, this one included, when none is asked for. */
export const INSIGHTS_DEFAULT_MONTHS = 6;
/** The fewest and most months a caller may ask for (a number outside it is moved to the nearest). */
export const INSIGHTS_MIN_MONTHS = 2;
/** The furthest back Insights looks, in calendar months. */
export const INSIGHTS_MAX_MONTHS = 12;
/** Rows kept in "By store" before the rest are added up as "other stores". */
export const INSIGHTS_STORE_ROWS = 12;
/** Rows in each top-stores list. */
export const INSIGHTS_TOP_STORES = 5;
/** How many months the "last 3 months" top-stores list adds (this one included). */
export const INSIGHTS_TOP_MONTHS = 3;

/** The row for money that no envelope took (a `#none` part, or a charge with no envelope at all). */
export const NO_ENVELOPE_ROW_ID = "no-envelope";
/** The row for spending no envelope took. */
export const NO_ENVELOPE_ROW_NAME = "No envelope";
/** What every purchase the viewer may not read is called: the amount is counted, the name is not shown. */
export const PRIVATE_STORE_NAME = "Private purchases";
/** What another person's private envelope is called. */
export const PRIVATE_ENVELOPE_NAME = "Private";

/**
 * What Insights reads. `envelopes` are EVERY envelope, archived ones too (an old purchase keeps its envelope's name), already
 * masked for the viewer by the caller (another person's private envelope has an opaque id), and core hides the name by
 * `envelopeNameFor` besides. `entries` are the household's entries of the months asked for (earlier ones are ignored);
 * `entryFacts` say which are money movements and which are Private. `historyStart` is the day of the household's very first
 * entry, so "no history yet" is told from "nothing spent": left out, the earliest entry given is used.
 */
export interface InsightsInput {
	readonly viewerId: string;
	readonly timeZone: string;
	readonly envelopes: readonly Envelope[];
	readonly entries: readonly ForecastEntry[];
	readonly entryFacts: readonly LedgerEntryFacts[];
	readonly aliases: readonly AliasRow[];
	readonly movements: readonly MovementRow[];
	readonly words: BankLineWords;
	readonly historyStart?: IsoDate;
	/**
	 * What the tag totals card reads (MR-276): the defined tag list, the words that already mean something in notes, and the entries the
	 * viewer may not read (their notes are masked already; their amounts still count, as Private). Left out: no tag totals in the view.
	 */
	readonly tags?: {
		readonly defined: readonly PickerTag[];
		readonly words: readonly TagWord[];
		readonly hiddenEntryIds: readonly string[];
		readonly quiet?: readonly string[];
	};
}

/** When and how far back Insights is read. */
export interface InsightsOptions {
	/** The moment the page is read at (the server's clock). */
	readonly now: Date;
	/** How many calendar months to look back, this one included. Default {@link INSIGHTS_DEFAULT_MONTHS}. */
	readonly months?: number;
}

/** Whether the month's history is whole, or started part-way through it. */
export type MonthCoverage = "full" | "from-mid-month";

/** One calendar month's spending. */
export interface InsightsMonth {
	readonly month: MonthKey;
	/** "December 2026". */
	readonly label: string;
	/** "Dec". */
	readonly short: string;
	/** What was spent in it (this month: so far). */
	readonly totalCents: number;
	/** How many purchases (entries) make it up. */
	readonly count: number;
	/** This month is still going. */
	readonly current: boolean;
	/** The days it covers: the days so far for this month, else all of them. */
	readonly days: number;
	readonly coverage: MonthCoverage;
}

/** How much there is to compare. */
export type InsightsHistoryState =
	/** Nothing has been spent in the months looked at. */
	| "empty"
	/** Only this month has anything: there is nothing to compare it with yet. */
	| "one-month"
	/** Two or more months. */
	| "ok";

/** How far the record goes, so the page doesn't compare what isn't there. */
export interface InsightsHistory {
	readonly state: InsightsHistoryState;
	/** The household's first day on record, when there is one. */
	readonly firstDay?: IsoDate;
	/** How many months the page has figures for. */
	readonly monthCount: number;
}

/** Why this month can't be set against last month. */
export type CompareGap = "no-history" | "last-month-partial";

/** This month against last month, like for like: the same number of days from the 1st. */
export interface InsightsCompare {
	readonly available: boolean;
	readonly gap?: CompareGap;
	readonly thisMonth: MonthKey;
	readonly lastMonth: MonthKey;
	readonly thisLabel: string;
	readonly lastLabel: string;
	/** Days of this month so far (today's day number). */
	readonly dayCount: number;
	/** The days of last month that match them: the same count, or the whole month when it is shorter. */
	readonly lastDayCount: number;
	readonly thisCents: number;
	/** Last month's first `lastDayCount` days. */
	readonly lastLikeForLikeCents: number;
	/** All of last month. */
	readonly lastFullCents: number;
	/** `thisCents - lastLikeForLikeCents`: positive is more spending. */
	readonly changeCents: number;
	/** Whole percent of last month's like-for-like figure; null when that is 0. */
	readonly changePercent: number | null;
	/** "Dec 1 to 3, against Nov 1 to 3". */
	readonly rangeText: string;
}

/** What kind of row an envelope figure belongs to. */
export type EnvelopeKindWord = "weekly" | "custom" | "fund" | "none";

/** One envelope's spending this month against last month. */
export interface EnvelopeRow {
	readonly id: string;
	/** "Private" for another person's private envelope. */
	readonly name: string;
	/** Another person's private envelope: its amounts show, its name does not. */
	readonly hidden: boolean;
	readonly kind: EnvelopeKindWord;
	readonly thisCents: number;
	readonly lastCents: number;
	readonly lastFullCents: number;
	readonly changeCents: number;
	readonly changePercent: number | null;
	/** "Up $12.40 (12%) on last month", "Down ...", "Same as last month", "New this month". */
	readonly changeText: string;
	/** This month's share of all spending, whole percent. */
	readonly sharePercent: number;
}

/** One store's spending this month against last month. */
export interface StoreRow {
	readonly key: string;
	/** The canonical merchant ("Private purchases" for what the viewer may not read). */
	readonly name: string;
	readonly hidden: boolean;
	readonly thisCents: number;
	readonly lastCents: number;
	readonly lastFullCents: number;
	readonly changeCents: number;
	readonly changePercent: number | null;
	readonly changeText: string;
	/** How many purchases this month. */
	readonly count: number;
	readonly sharePercent: number;
}

/** One place in a top list. */
export interface StoreRank {
	readonly key: string;
	readonly name: string;
	readonly cents: number;
	readonly count: number;
	readonly sharePercent: number;
}

/** Where the most went, this month and over three months. */
export interface TopStores {
	/** The top few by what was spent this month. */
	readonly thisMonth: readonly StoreRank[];
	/** The top few by the last three months added up (this one included). */
	readonly lastThreeMonths: readonly StoreRank[];
	/** The months the second list adds, oldest first, e.g. "October, November and December". */
	readonly threeMonthsText: string;
	/**
	 * What went on purchases the viewer may not read, which no list names (the amount is counted and shown, the name is not):
	 * this month, and over the same three months.
	 */
	readonly privateThisCents: number;
	readonly privateLastThreeCents: number;
}

/** One envelope across the months, aligned with `months`. */
export interface TrendRow {
	readonly id: string;
	readonly name: string;
	readonly hidden: boolean;
	readonly kind: EnvelopeKindWord;
	readonly cents: readonly number[];
	readonly totalCents: number;
}

/** The sentences, each with the kind and facts it was built from. */
export const HIGHLIGHT_KINDS = [
	"month-vs-last",
	"envelope-up",
	"envelope-down",
	"top-store",
	"top-envelope",
	"monthly-average",
	"quiet-month",
	"history-short",
	"history-empty",
] as const;
/** Which rule made a highlight sentence. */
export type HighlightKind = (typeof HIGHLIGHT_KINDS)[number];

/** A fact a sentence was built from: a number (cents or a count or a percent), a name, or nothing. */
export type HighlightFact = string | number | null;

/** A plain sentence with the numbers behind it. */
export interface Highlight {
	readonly kind: HighlightKind;
	/** A whole plain sentence; every figure in it is also in `facts`. */
	readonly text: string;
	readonly facts: Readonly<Record<string, HighlightFact>>;
}

/** Everything the Insights page shows. */
export interface InsightsView {
	/** The household's today. */
	readonly today: IsoDate;
	readonly timeZone: string;
	readonly history: InsightsHistory;
	/** Oldest first; only months the household has history for. */
	readonly months: readonly InsightsMonth[];
	readonly compare: InsightsCompare;
	/** This month, biggest first (also envelopes that were spent from last month and not yet this month). */
	readonly byEnvelope: readonly EnvelopeRow[];
	/** This month, biggest first, at most {@link INSIGHTS_STORE_ROWS}. */
	readonly byStore: readonly StoreRow[];
	/** Stores past the rows kept: how many and what they came to this month. */
	readonly otherStores?: { readonly count: number; readonly thisCents: number; readonly lastCents: number };
	readonly topStores: TopStores;
	readonly trend: readonly TrendRow[];
	readonly highlights: readonly Highlight[];
	/** This month's money by defined tag (MR-276); only when the input carried the tag list. */
	readonly tagTotals?: TagTotalsView;
}
