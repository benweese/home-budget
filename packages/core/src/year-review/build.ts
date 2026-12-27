/**
 * The year in review (MR-291 to MR-300): where a calendar year's money went, as a view model. `buildYearReview(input, options)`
 * reads the household's entries the way Insights does (MR-230: money out only, no transfers, money movements or fund give-backs)
 * and gives spending by envelope, the top stores, what the funds saved, and seven insights, each with a plain sentence built here.
 * Pure and read-only: whole cents, no clock (the moment and time zone come in), and nothing asked of a model.
 */

import { allInsights } from "./insights.ts";
import { yearContext } from "./context.ts";
import { envelopeRows, funds, merchants, savingsReasons } from "./sections.ts";
import { distinctEntries, roundDiv, sumCents } from "./context.ts";
import {
	LEAK_PACE_MIN_DAYS,
	type YearReviewInput,
	type YearReviewOptions,
	type YearReviewView,
} from "./types.ts";

/** Builds the year in review for the viewer's already-masked data (MR-291 to MR-300). */
export function buildYearReview(input: YearReviewInput, options: YearReviewOptions): YearReviewView {
	const ctx = yearContext(input, options);
	const total = sumCents(ctx.lines);
	const days = ctx.history.daysCovered;
	return {
		today: ctx.today,
		timeZone: input.timeZone,
		period: ctx.period,
		history: ctx.history,
		totalCents: total,
		count: distinctEntries(ctx.lines),
		...(days >= LEAK_PACE_MIN_DAYS ? { perMonthCents: roundDiv(total * 365, days * 12) } : {}),
		byEnvelope: envelopeRows(ctx),
		merchants: merchants(ctx),
		funds: funds(ctx),
		savingsReasons: savingsReasons(ctx),
		insights: allInsights(ctx),
	};
}
