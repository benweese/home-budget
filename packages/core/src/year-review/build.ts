/**
 * The year in review (MR-291 to MR-300): where a calendar year's money went, as a view model. `buildYearReview(input, options)`
 * reads the household's entries the way Insights does (MR-230: money out only, no transfers, money movements or fund give-backs)
 * and gives spending by envelope, the top stores, what the funds saved, and seven insights, each with a plain sentence built here.
 * Pure and read-only: whole cents, no clock (the moment and time zone come in), and nothing asked of a model.
 */

import { allInsights } from "./insights.ts";
import { yearContext } from "./context.ts";
import { envelopeRows, funds, merchants } from "./sections.ts";
import { distinctEntries, sumCents } from "./context.ts";
import type { YearReviewInput, YearReviewOptions, YearReviewView } from "./types.ts";

export function buildYearReview(input: YearReviewInput, options: YearReviewOptions): YearReviewView {
	const ctx = yearContext(input, options);
	return {
		today: ctx.today,
		timeZone: input.timeZone,
		period: ctx.period,
		history: ctx.history,
		totalCents: sumCents(ctx.lines),
		count: distinctEntries(ctx.lines),
		byEnvelope: envelopeRows(ctx),
		merchants: merchants(ctx),
		funds: funds(ctx),
		insights: allInsights(ctx),
	};
}
