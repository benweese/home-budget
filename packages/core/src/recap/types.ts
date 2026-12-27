/**
 * The monthly recap (MR-410 to MR-416): one calendar month's spending set against the average of the months before it, with
 * who spent it. Plain JSON throughout, so the Worker, the app, Discord and Bob hold the same types. Every amount is whole
 * cents; a spending figure is a positive size (the page draws it as money out, MR-160).
 */

import type { IsoDate } from "../dates.ts";
import type { InsightsInput } from "../insights/types.ts";
import type { MonthKey } from "../insights/months.ts";
import type { EnvelopeKindWord } from "../insights/types.ts";

/** How many months before the recap's month the average looks back. */
export const RECAP_AVERAGE_MONTHS = 6;
/** The fewest prior months with history an average needs. */
export const RECAP_MIN_AVERAGE_MONTHS = 2;
/** Stores named before the rest are added up as "other stores". */
export const RECAP_TOP_STORES = 10;
/** How many months the month picker offers, this one included. */
export const RECAP_CHOICE_MONTHS = 12;
/** The owner filter's value for the household's own spending (the same word the owners use, MR-040). */
export const RECAP_HOUSEHOLD_OWNER = "household";

/** What the recap calls the money no envelope took (Insights calls the same row "No envelope"). */
export const RECAP_FLEX_NAME = "Flex";
/** What the household's own spending is called in "who spent it". */
export const RECAP_HOUSEHOLD_NAME = "Household";
/** Who an owner id that matches no person is called (a person who has since left). */
export const RECAP_UNKNOWN_OWNER_NAME = "Someone else";

/**
 * A card breakdown is not possible: an entry stores its owner, not the card it was paid with, and the owner already follows
 * the card rules (MR-040, MR-186). Said on the page so nobody looks for it.
 */
export const RECAP_CARD_LIMIT_TEXT =
	"The recap can say who spent the money, not which card it was paid with: an entry keeps its owner, and the owner already follows the card rules.";

/** One person of the household, as the recap names them. */
export interface RecapPerson {
	readonly id: string;
	readonly name: string;
}

/** What the recap reads: Insights' input, and who each entry belongs to. */
export interface RecapInput extends InsightsInput {
	/** Entry id to owner (a person id or `household`); an entry with no owner here belongs to the household. */
	readonly entryOwners: Readonly<Record<string, string>>;
	/** The household's people, to name an owner. */
	readonly people: readonly RecapPerson[];
}

/** Which month and whose spending to recap. */
export interface RecapOptions {
	/** The moment the recap is read at (the server's clock). */
	readonly now: Date;
	/** The month to recap. Default: last month. A month that has not started is read as the default. */
	readonly month?: string;
	/** Limit every section to one owner: a person id or `household`. Default: everyone. */
	readonly ownerId?: string;
}

/** `no-history`: the month is before the household's first entry. `nothing-spent`: history, but no spending that month. */
export type RecapState = "no-history" | "nothing-spent" | "ok";

/** Whether there is enough history for an average. */
export type RecapCompareState = "ok" | "not-enough-history";

/** The month set against the average of the months before it. */
export interface RecapCompare {
	readonly state: RecapCompareState;
	/** The months the average is made of, oldest first (only months with whole history). */
	readonly months: readonly MonthKey[];
	/** "6-month average", or "3-month average" when only three months have history. */
	readonly averageLabel: string;
	readonly averageCents: number;
	/** The month's total minus the average: positive is more spending. 0 when not `ok`. */
	readonly changeCents: number;
	readonly changePercent: number | null;
	/** "Up $12.40 (12%) on the 6-month average", or why there is no comparison. */
	readonly text: string;
}

/** One envelope's spending in the month against its own average. */
export interface RecapEnvelopeRow {
	readonly id: string;
	/** "Private" for another person's private envelope. */
	readonly name: string;
	/** Another person's private envelope: its amount shows, its name does not. */
	readonly hidden: boolean;
	readonly kind: EnvelopeKindWord;
	readonly spentCents: number;
	readonly averageCents: number;
	readonly changeCents: number;
	readonly changePercent: number | null;
	readonly changeText: string;
	readonly sharePercent: number;
}

/** One store's spending in the month against its own average. */
export interface RecapStoreRow {
	readonly key: string;
	/** The canonical merchant ("Private purchases" for what the viewer may not read). */
	readonly name: string;
	readonly hidden: boolean;
	readonly spentCents: number;
	readonly averageCents: number;
	readonly changeCents: number;
	readonly changePercent: number | null;
	readonly changeText: string;
	readonly count: number;
	readonly sharePercent: number;
}

/** The stores past the top few. */
export interface RecapOtherStores {
	readonly count: number;
	readonly spentCents: number;
	readonly averageCents: number;
}

/** Money no envelope took. */
export interface RecapFlex {
	readonly spentCents: number;
	readonly averageCents: number;
	readonly changeCents: number;
	readonly changePercent: number | null;
	readonly changeText: string;
	readonly count: number;
	readonly sharePercent: number;
}

/** One owner's spending in the month against their own average. */
export interface RecapOwnerRow {
	/** A person id, or `household`. */
	readonly ownerId: string;
	/** The person's name, "Household", or "Someone else". Only the person's own rows hold a name to draw with their avatar. */
	readonly name: string;
	readonly person: boolean;
	readonly spentCents: number;
	readonly averageCents: number;
	readonly changeCents: number;
	readonly changePercent: number | null;
	readonly changeText: string;
	readonly count: number;
	readonly sharePercent: number;
}

/** The sentences a recap can say. */
export const RECAP_SENTENCE_KINDS = [
	"total",
	"envelope-up",
	"envelope-down",
	"top-store",
	"flex",
	"top-spender",
	"history-none",
	"nothing-spent",
] as const;
/** One of {@link RECAP_SENTENCE_KINDS}. */
export type RecapSentenceKind = (typeof RECAP_SENTENCE_KINDS)[number];

/** A fact a sentence was built from: a number (cents, a count or a percent), a name, or nothing. */
export type RecapFact = string | number | null;

/** A plain sentence with the numbers behind it. */
export interface RecapSentence {
	readonly kind: RecapSentenceKind;
	/** A whole plain sentence; every figure in it is also in `facts`. */
	readonly text: string;
	/** The sentence names a person: the page leaves it out (a person is named on screen only beside their avatar). */
	readonly namesPerson: boolean;
	readonly facts: Readonly<Record<string, RecapFact>>;
}

/** One owner the filter offers: a person, or the household. */
export interface RecapOwnerChoice {
	/** A person id, or `household`. */
	readonly id: string;
	readonly name: string;
	readonly person: boolean;
}

/** One month the picker offers. */
export interface RecapChoice {
	readonly month: MonthKey;
	/** "November 2026". */
	readonly label: string;
	/** The month is still going. */
	readonly current: boolean;
}

/** Everything the monthly recap shows. */
export interface RecapView {
	/** The household's today. */
	readonly today: IsoDate;
	readonly timeZone: string;
	readonly month: MonthKey;
	/** "November 2026". */
	readonly label: string;
	/** The month is still going: every figure is "so far", and the average covers the same days of each month. */
	readonly current: boolean;
	/** The days the figures cover: the whole month, or the days so far. */
	readonly days: number;
	/** Whether the household's history began part-way through this month. */
	readonly coverage: "full" | "from-mid-month";
	readonly state: RecapState;
	/** Who the recap is limited to: `null` is everyone. */
	readonly ownerId: string | null;
	/** "Everyone", "Household" or the person's name (drawn with their avatar). */
	readonly ownerName: string;
	readonly totalCents: number;
	/** How many purchases (entries) make it up. */
	readonly count: number;
	readonly compare: RecapCompare;
	/** Biggest first; another person's private envelope reads "Private". Money no envelope took is {@link flex}. */
	readonly envelopes: readonly RecapEnvelopeRow[];
	/** The top stores, biggest first (never a store the viewer may not read). */
	readonly stores: readonly RecapStoreRow[];
	readonly otherStores?: RecapOtherStores;
	/** What went on purchases the viewer may not read: counted, never named. */
	readonly privateStore?: RecapStoreRow;
	readonly flex: RecapFlex;
	/** Who spent it, biggest first. */
	readonly whoSpent: readonly RecapOwnerRow[];
	readonly sentences: readonly RecapSentence[];
	/** The months the picker offers, newest first. */
	readonly choices: readonly RecapChoice[];
	/** The owners the filter offers: each person of the household, then the household itself. */
	readonly owners: readonly RecapOwnerChoice[];
	readonly cardLimitText: string;
}
