/**
 * The year in review on the wire: what the endpoint answers, checked by the Worker on the way out and by the app on the way in.
 * Import from `@home-budget/core/wire` (this file is re-exported there).
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "../dates.ts";
import type { YearInsight, YearReviewView } from "./types.ts";

// Zod must be jitless before any schema is built (the app's CSP forbids `eval`); see simplefin-wire.ts.
z.config({ jitless: true });

const day: z.ZodType<IsoDate> = z.string().refine(isIsoDate, { error: "Not a YYYY-MM-DD day." });
const opt = z.exactOptional;
const cents = z.number().int();
const count = z.number().int().nonnegative();
const percent = z.number().int();
const text = z.string().max(2000);
const name = z.string().min(1).max(200);
const monthKey = z.string().regex(/^\d{4}-\d{2}$/);
const kind = z.enum(["weekly", "custom", "fund", "none"]);
const state = z.enum(["figures", "needs-setting", "not-enough-history"]);

const envelopeRow = z.strictObject({
	id: name,
	name,
	hidden: z.boolean(),
	kind,
	cents,
	count,
	sharePercent: count,
});

const merchantRow = z.strictObject({ key: name, name, cents, count, sharePercent: count });

const fundRow = z.strictObject({
	id: name,
	name,
	hidden: z.boolean(),
	putInCents: cents,
	spentCents: cents,
	returnedCents: cents,
	paidBackCents: cents,
	netCents: cents,
});

const base = { state, sentence: text };

const hourly = z.strictObject({
	id: z.literal("true-hourly-cost"),
	...base,
	figures: opt(
		z.strictObject({
			hoursPerWeek: count,
			daysCovered: count,
			takeHomeCents: cents,
			paycheckCount: count,
			perHourCents: cents,
			spendCents: cents,
			spendHoursTenths: count,
			envelopes: z.array(z.strictObject({ id: name, name, hidden: z.boolean(), cents, hoursTenths: count })),
		}),
	),
});

const leak = z.strictObject({
	id: z.literal("leak-finder"),
	...base,
	figures: opt(
		z.strictObject({
			maxCents: cents,
			minCount: count,
			daysCovered: count,
			stores: z.array(z.strictObject({ key: name, name, cents, count })),
			storeCount: count,
			totalCents: cents,
			count,
			privateCents: cents,
			privateCount: count,
			perYearCents: opt(cents),
		}),
	),
});

const subscriptions = z.strictObject({
	id: z.literal("annualized-subscriptions"),
	...base,
	figures: opt(
		z.strictObject({
			items: z.array(z.strictObject({ id: name, name, yearCents: cents })),
			totalYearCents: cents,
		}),
	),
});

const runway = z.strictObject({
	id: z.literal("runway"),
	...base,
	figures: opt(
		z.strictObject({
			spendableCents: cents,
			weeklySpendCents: cents,
			daysCovered: count,
			weeksTenths: count,
		}),
	),
});

const drift = z.strictObject({
	id: z.literal("paycheck-drift"),
	...base,
	figures: opt(
		z.strictObject({
			outcome: z.enum(["raise", "no-raise"]),
			firstMonths: z.array(monthKey),
			secondMonths: z.array(monthKey),
			firstAvgCents: cents,
			secondAvgCents: cents,
			raiseCents: cents,
			raisePercent: percent,
			savingsRiseCents: opt(cents),
			spendRiseCents: opt(cents),
			savingsSharePercent: opt(percent),
			spendSharePercent: opt(percent),
		}),
	),
});

const honesty = z.strictObject({
	id: z.literal("envelope-honesty"),
	...base,
	figures: opt(
		z.strictObject({
			wholeMonths: count,
			rows: z.array(
				z.strictObject({
					id: name,
					name,
					hidden: z.boolean(),
					monthsOver: count,
					monthsCounted: count,
					typicalMonthCents: cents,
					budgetMonthCents: cents,
					sentence: text,
				}),
			),
		}),
	),
});

const weekGroup = z.strictObject({
	weekStarts: z.array(day),
	totalCents: cents,
	averageCents: cents,
	purchaseCount: count,
	smallCount: count,
});

const weeks = z.strictObject({
	id: z.literal("best-and-worst-weeks"),
	...base,
	figures: opt(
		z.strictObject({
			weeksCounted: count,
			cheap: weekGroup,
			costly: weekGroup,
			biggestDifference: opt(
				z.strictObject({
					id: name,
					name,
					hidden: z.boolean(),
					cheapCents: cents,
					costlyCents: cents,
				}),
			),
		}),
	),
});

/** Checks one insight of the review. */
export const yearInsightSchema: z.ZodType<YearInsight> = z.discriminatedUnion("id", [
	hourly,
	leak,
	subscriptions,
	runway,
	drift,
	honesty,
	weeks,
]);

/** Checks the answer of `GET /api/year-review`, on the way out of the Worker and into the app. */
export const yearReviewViewSchema: z.ZodType<YearReviewView> = z.strictObject({
	today: day,
	timeZone: name,
	period: z.strictObject({
		year: count,
		start: day,
		end: day,
		toDate: z.boolean(),
		label: name,
	}),
	history: z.strictObject({
		state: z.enum(["empty", "partial", "full"]),
		firstDay: opt(day),
		coverStart: opt(day),
		daysCovered: count,
		sinceText: z.string().max(100),
		coverText: name,
	}),
	totalCents: cents,
	count,
	perMonthCents: opt(cents),
	byEnvelope: z.array(envelopeRow),
	merchants: z.strictObject({
		rows: z.array(merchantRow),
		privateCents: cents,
		privateCount: count,
		unnamedCents: cents,
		unnamedCount: count,
	}),
	funds: z.strictObject({
		rows: z.array(fundRow),
		putInCents: cents,
		spentCents: cents,
		returnedCents: cents,
		netCents: cents,
		sentence: text,
	}),
	savingsReasons: z.strictObject({
		rows: z.array(z.strictObject({ reason: z.string().max(200), cents, count, sharePercent: percent })),
		otherCents: cents,
		otherCount: count,
		noReasonCents: cents,
		noReasonCount: count,
		privateCents: cents,
		privateCount: count,
		totalCents: cents,
		count,
		sentence: text,
	}),
	insights: z.array(yearInsightSchema),
});
