/**
 * The year in review in a few lines (MR-301): the Year in review dashboard card and Bob's no-model answers read the same headlines,
 * so the two never say different things. Every line is an existing sentence of the view (an insight's own `sentence`, never
 * rebuilt) or the one line about the year's total, and nothing is added up here beyond writing the total as money.
 */

import { money, plural } from "./words.ts";
import type {
	LeakInsight,
	SubscriptionInsight,
	TrueHourlyInsight,
	YearInsight,
	YearReviewView,
} from "./types.ts";

/** The name each insight goes by (the page's headings and Bob's labels). */
export const YEAR_INSIGHT_TITLES: Readonly<Record<YearInsight["id"], string>> = {
	"true-hourly-cost": "True hourly cost",
	"leak-finder": "Leak finder",
	"annualized-subscriptions": "Subscriptions over a year",
	runway: "Runway",
	"paycheck-drift": "Paycheck drift",
	"envelope-honesty": "Envelope honesty",
	"best-and-worst-weeks": "Best and worst weeks",
};

/** Which headline a line is. */
export type YearHeadlineId =
	"spent" | "leak-finder" | "true-hourly-cost" | "annualized-subscriptions" | "runway";

/** One headline sentence (MR-301). */
export interface YearHeadline {
	readonly id: YearHeadlineId;
	/** The line's name for a list or a label. */
	readonly label: string;
	/** A whole sentence. */
	readonly text: string;
}

/** What the card shows: figures, or that there is not enough history yet (nothing on record in the period). */
export type YearCardView =
	| { readonly state: "not-enough-history"; readonly text: string }
	| { readonly state: "figures"; readonly lines: readonly YearHeadline[] };

/** "You spent $12,345.00 so far in 2026, in 87 purchases.": the year's total, in plain money (MR-160: a size, not a coloured figure). */
export function yearSpentSentence(view: YearReviewView): string {
	return `You spent ${money(view.totalCents)} ${view.history.coverText}, in ${plural(view.count, "purchase", "purchases")}.`;
}

const insightOf = <Id extends YearInsight["id"]>(
	view: YearReviewView,
	id: Id,
): Extract<YearInsight, { id: Id }> | undefined =>
	view.insights.find((insight): insight is Extract<YearInsight, { id: Id }> => insight.id === id);

/** The second line: the biggest leak when a store leaks, else the hours spending cost, else what subscriptions cost in a year. */
function secondLine(view: YearReviewView): YearHeadline | undefined {
	const leak: LeakInsight | undefined = insightOf(view, "leak-finder");
	if (leak !== undefined && (leak.figures?.stores.length ?? 0) > 0) {
		return { id: "leak-finder", label: YEAR_INSIGHT_TITLES["leak-finder"], text: leak.sentence };
	}
	const hours: TrueHourlyInsight | undefined = insightOf(view, "true-hourly-cost");
	if (hours?.state === "figures")
		return { id: "true-hourly-cost", label: YEAR_INSIGHT_TITLES["true-hourly-cost"], text: hours.sentence };
	const subs: SubscriptionInsight | undefined = insightOf(view, "annualized-subscriptions");
	if (subs !== undefined && (subs.figures?.items.length ?? 0) > 0) {
		return {
			id: "annualized-subscriptions",
			label: YEAR_INSIGHT_TITLES["annualized-subscriptions"],
			text: subs.sentence,
		};
	}
	return undefined;
}

/** The three headline lines (the total, the second line when there is one, the runway) or the empty state. */
export function yearReviewCard(view: YearReviewView): YearCardView {
	if (view.history.state === "empty") {
		return {
			state: "not-enough-history",
			text: `There is no history for ${view.period.label} yet, so there is nothing to show.`,
		};
	}
	const runway = insightOf(view, "runway");
	const second = secondLine(view);
	return {
		state: "figures",
		lines: [
			{ id: "spent", label: "Spent", text: yearSpentSentence(view) },
			...(second === undefined ? [] : [second]),
			...(runway === undefined
				? []
				: [{ id: "runway" as const, label: YEAR_INSIGHT_TITLES.runway, text: runway.sentence }]),
		],
	};
}
