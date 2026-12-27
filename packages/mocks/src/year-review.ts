/**
 * What the Year in review reads for the Addams household on `today`, for Gomez (the admin) or Morticia (the member): the
 * Insights history (every merchant, name and amount is made up) widened to reach back before New Year, the household's recurring
 * items, its hours a week and a made-up pair of balances. Each viewer gets the other's private things masked the way the Worker
 * masks them.
 */

import {
	addMonths,
	monthOf,
	monthStart,
	type ForecastRecurring,
	type IsoDate,
	type RecurringRecord,
	type YearReviewInput,
} from "@home-budget/core";
import { settings } from "./addams.ts";
import { insightsInput } from "./insights.ts";
import { recurringRecords } from "./recurring.ts";

/**
 * How much history the year in review has: `full` reaches back before New Year (fifteen months), `partial` is the four months of
 * the Insights history, `one-month` only this month, `empty` nothing, and `no-hours` is `full` in a household that has not set its
 * hours a week.
 */
export type YearReviewScenario = "full" | "partial" | "one-month" | "empty" | "no-hours";

/** Made-up balances: checking, and the money the open envelopes hold back from it. */
export const yearReviewBalances = { checkingCents: 640_000, heldBackCents: 85_000 } as const;

/** The recurring items as the year in review reads them (the same table the Recurring page shows). */
export function yearReviewRecurring(
	records: readonly RecurringRecord[] = recurringRecords(),
): ForecastRecurring[] {
	return records.map((item) => ({
		id: item.id,
		name: item.name,
		amountCents: item.amountCents,
		schedule: item.schedule,
		kind: item.kind,
		...(item.paycheck === undefined ? {} : { paycheck: item.paycheck }),
		...(item.setAside === true ? { setAside: true } : {}),
	}));
}

export function yearReviewInput(
	today: IsoDate,
	scenario: YearReviewScenario = "full",
	viewerId: "gomez" | "morticia" = "gomez",
	records: readonly RecurringRecord[] = recurringRecords(),
): YearReviewInput {
	const wide = scenario === "full" || scenario === "no-hours";
	// Fifteen months back from this one: the period (this year) and the 13 weeks before it are both on record.
	const first = wide ? monthStart(addMonths(monthOf(today), -15)) : undefined;
	const base = insightsInput(
		today,
		scenario === "one-month" ? "one-month" : scenario === "empty" ? "empty" : "history",
		viewerId,
		first,
	);
	const dividends = yearReviewRecurring(records).find((item) => item.name === "Gomez's dividends")?.id;
	return {
		...base,
		// A paycheck is money in from a recurring item the Recurring page flags as one: the dividends here.
		entries: base.entries.map((entry) =>
			dividends !== undefined && entry.note === "Gomez's dividends"
				? { ...entry, recurring: { itemId: dividends, scheduled: entry.date } }
				: entry,
		),
		recurring: scenario === "empty" ? [] : yearReviewRecurring(records),
		...(scenario === "no-hours" ? {} : { hoursPerWeek: settings.hoursPerWeek }),
		balances: yearReviewBalances,
	};
}
