/**
 * The monthly recap on the wire: what `GET /api/recap` answers, checked by the Worker on the way out and by the app on the way in.
 * Import from `@home-budget/core/wire` (this file is re-exported there).
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "../dates.ts";
import { RECAP_SENTENCE_KINDS, type RecapFact, type RecapView } from "./types.ts";

// Zod must be jitless before any schema is built (the app's CSP forbids `eval`); see simplefin-wire.ts.
z.config({ jitless: true });

const day: z.ZodType<IsoDate> = z.string().refine(isIsoDate, { error: "Not a YYYY-MM-DD day." });
const opt = z.exactOptional;
const cents = z.number().int();
const percent = z.number().int().nullable();
const count = z.number().int().nonnegative();
const text = z.string().max(600);
const name = z.string().min(1).max(200);
const monthKey = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const fact: z.ZodType<RecapFact> = z.union([z.string().max(200), z.number(), z.null()]);

const change = {
	averageCents: cents,
	changeCents: cents,
	changePercent: percent,
	changeText: text,
	sharePercent: count,
};

const envelopeRow = z.strictObject({
	id: name,
	name,
	hidden: z.boolean(),
	kind: z.enum(["weekly", "custom", "fund", "none"]),
	spentCents: cents,
	...change,
});

const storeRow = z.strictObject({
	key: name,
	name,
	hidden: z.boolean(),
	spentCents: cents,
	...change,
	count,
});

/** What `GET /api/recap` answers. */
export const recapViewSchema: z.ZodType<RecapView> = z.strictObject({
	today: day,
	timeZone: name,
	month: monthKey,
	label: name,
	current: z.boolean(),
	days: count,
	coverage: z.enum(["full", "from-mid-month"]),
	state: z.enum(["no-history", "nothing-spent", "ok"]),
	ownerId: name.nullable(),
	ownerName: name,
	totalCents: cents,
	count,
	compare: z.strictObject({
		state: z.enum(["ok", "not-enough-history"]),
		months: z.array(monthKey),
		averageLabel: name,
		averageCents: cents,
		changeCents: cents,
		changePercent: percent,
		text,
	}),
	envelopes: z.array(envelopeRow),
	stores: z.array(storeRow),
	otherStores: opt(z.strictObject({ count, spentCents: cents, averageCents: cents })),
	privateStore: opt(storeRow),
	flex: z.strictObject({ spentCents: cents, ...change, count }),
	whoSpent: z.array(
		z.strictObject({
			ownerId: name,
			name,
			person: z.boolean(),
			spentCents: cents,
			...change,
			count,
		}),
	),
	sentences: z.array(
		z.strictObject({
			kind: z.enum(RECAP_SENTENCE_KINDS),
			text,
			namesPerson: z.boolean(),
			facts: z.record(z.string(), fact),
		}),
	),
	choices: z.array(z.strictObject({ month: monthKey, label: name, current: z.boolean() })),
	owners: z.array(z.strictObject({ id: name, name, person: z.boolean() })),
	cardLimitText: text,
});
