/**
 * Insights on the wire: what `GET /api/insights` answers, checked by the Worker on the way out and by the app on the way in.
 * Import from `@home-budget/core/wire` (this file is re-exported there).
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "../dates.ts";
import type { HighlightFact, InsightsView } from "./types.ts";

// Zod must be jitless before any schema is built (the app's CSP forbids `eval`); see simplefin-wire.ts.
z.config({ jitless: true });

const day: z.ZodType<IsoDate> = z.string().refine(isIsoDate, { error: "Not a YYYY-MM-DD day." });
const opt = z.exactOptional;
const cents = z.number().int();
const percent = z.number().int().nullable();
const count = z.number().int().nonnegative();
const text = z.string().max(400);
const name = z.string().min(1).max(200);
const kind = z.enum(["weekly", "custom", "fund", "none"]);
const fact: z.ZodType<HighlightFact> = z.union([z.string().max(200), z.number(), z.null()]);

const month = z.strictObject({
	month: z.string().regex(/^\d{4}-\d{2}$/),
	label: name,
	short: name,
	totalCents: cents,
	count,
	current: z.boolean(),
	days: count,
	coverage: z.enum(["full", "from-mid-month"]),
});

const envelopeRow = z.strictObject({
	id: name,
	name,
	hidden: z.boolean(),
	kind,
	thisCents: cents,
	lastCents: cents,
	lastFullCents: cents,
	changeCents: cents,
	changePercent: percent,
	changeText: text,
	sharePercent: count,
});

const storeRow = z.strictObject({
	key: name,
	name,
	hidden: z.boolean(),
	thisCents: cents,
	lastCents: cents,
	lastFullCents: cents,
	changeCents: cents,
	changePercent: percent,
	changeText: text,
	count,
	sharePercent: count,
});

const rank = z.strictObject({ key: name, name, cents, count, sharePercent: count });

const tagTotals = z.strictObject({
	state: z.enum(["empty", "ok"]),
	rangeText: text,
	rows: z.array(z.strictObject({ tagId: name, label: name, count, outCents: count, inCents: count, text })),
	moreCount: count,
	private: opt(z.strictObject({ count, outCents: count, inCents: count, text })),
	untaggedCount: count,
	unlistedCount: count,
	emptyText: opt(text),
});

/** What `GET /api/insights` answers. */
export const insightsViewSchema: z.ZodType<InsightsView> = z.strictObject({
	today: day,
	timeZone: name,
	history: z.strictObject({
		state: z.enum(["empty", "one-month", "ok"]),
		firstDay: opt(day),
		monthCount: count,
	}),
	months: z.array(month),
	compare: z.strictObject({
		available: z.boolean(),
		gap: opt(z.enum(["no-history", "last-month-partial"])),
		thisMonth: z.string(),
		lastMonth: z.string(),
		thisLabel: name,
		lastLabel: name,
		dayCount: count,
		lastDayCount: count,
		thisCents: cents,
		lastLikeForLikeCents: cents,
		lastFullCents: cents,
		changeCents: cents,
		changePercent: percent,
		rangeText: text,
	}),
	byEnvelope: z.array(envelopeRow),
	byStore: z.array(storeRow),
	otherStores: opt(z.strictObject({ count, thisCents: cents, lastCents: cents })),
	topStores: z.strictObject({
		thisMonth: z.array(rank),
		lastThreeMonths: z.array(rank),
		threeMonthsText: text,
		privateThisCents: cents,
		privateLastThreeCents: cents,
	}),
	trend: z.array(
		z.strictObject({
			id: name,
			name,
			hidden: z.boolean(),
			kind,
			cents: z.array(cents),
			totalCents: cents,
		}),
	),
	highlights: z.array(
		z.strictObject({
			kind: z.enum([
				"month-vs-last",
				"envelope-up",
				"envelope-down",
				"top-store",
				"top-envelope",
				"monthly-average",
				"quiet-month",
				"history-short",
				"history-empty",
			]),
			text,
			facts: z.record(z.string(), fact),
		}),
	),
	tagTotals: opt(tagTotals),
});
