/**
 * Flags on the wire: what `GET /api/flags` returns and what the dismiss and undo routes take and answer. Import from
 * `@home-budget/core/wire` (this file is re-exported there). The answer is checked on the way out and parsed again in the app.
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "../dates.ts";
import { FLAG_RULES, FLAG_SEVERITIES, type Flag, type FlagFacts, type FlagSubject } from "./types.ts";
import type { FlagsView } from "./compute.ts";
import { MARK_LIMIT_WORDS } from "./look-later.ts";

export { MARK_LIMIT_WORDS };

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const opt = z.exactOptional;

const day = z.custom<IsoDate>((value) => typeof value === "string" && isIsoDate(value), {
	error: "Use a real day written YYYY-MM-DD.",
});

const cents = z.number().int().min(0).max(1_000_000_000);
const signedCents = z.number().int().min(-1_000_000_000).max(1_000_000_000);
const days = z.number().int().min(0).max(4_000);

const facts: z.ZodType<FlagFacts> = z.union([
	z.strictObject({
		rule: z.literal("big-charge"),
		chargeCents: cents,
		usualCents: cents,
		timesTenths: days,
		priorCount: days,
	}),
	z.strictObject({
		rule: z.literal("double-charge"),
		chargeCents: cents,
		firstDate: day,
		secondDate: day,
	}),
	z.strictObject({
		rule: z.literal("new-subscription"),
		chargeCents: cents,
		every: z.enum(["week", "month", "year"]),
		times: days,
		firstDate: day,
		lastDate: day,
	}),
	z.strictObject({
		rule: z.literal("missing-bill"),
		recurringId: z.string().min(1).max(64),
		amountCents: cents,
		dueDate: day,
		daysLate: days,
	}),
	z.strictObject({
		rule: z.literal("envelope-pace"),
		basis: z.enum(["pace", "planned"]),
		spentCents: cents,
		budgetCents: cents,
		leftCents: signedCents,
		expectedCents: cents,
		elapsedDays: days,
		totalDays: days,
	}),
	z.strictObject({
		rule: z.literal("canary-hit"),
		count: days,
		prefixes: z.array(z.string().min(1).max(3)).max(100),
	}),
	z.strictObject({
		rule: z.literal("look-later"),
		markedOn: day,
	}),
	z.strictObject({
		rule: z.literal("price-up"),
		recurringId: z.string().min(1).max(64),
		chargeCents: cents,
		oldCents: cents,
		riseCents: cents,
		risePercent: days,
		previousDate: day,
	}),
	z.strictObject({
		rule: z.literal("large-deposit"),
		depositCents: cents,
		movedCents: cents,
	}),
	z.strictObject({
		rule: z.literal("big-bill"),
		recurringId: z.string().min(1).max(64),
		amountCents: cents,
		dueDate: day,
		daysAway: days,
		stage: z.union([z.literal(30), z.literal(90)]),
		estimate: z.boolean(),
		paychecksLeft: days,
		perPaycheckCents: cents,
	}),
	z.strictObject({
		rule: z.literal("probably-ended"),
		recurringId: z.string().min(1).max(64),
		amountCents: cents,
		cycles: days,
		firstDueDate: day,
		firstScheduledDate: day,
		lastDueDate: day,
		daysSinceLast: days,
	}),
	z.strictObject({
		rule: z.literal("bank-account"),
		state: z.enum(["needs-login", "stuck", "error"]),
		since: day,
		accounts: days,
	}),
	z.strictObject({
		rule: z.literal("debt-payment"),
		debtId: z.string().min(1).max(64),
		dueDate: day,
		monthlyCents: cents,
		daysLate: days,
	}),
	z.strictObject({
		rule: z.literal("closed-card-charge"),
		debtId: z.string().min(1).max(64),
		chargeCents: cents,
	}),
]);

const id64 = z.string().min(1).max(64);

/** A flag's id: `flag-<rule>-<11 characters>` (see `flagId`). */
const flagIdSchema = z.string().regex(/^flag-[a-z-]{3,24}-[0-9a-z]{11}$/);

const subject: z.ZodType<FlagSubject> = z.strictObject({
	entryIds: z.array(id64).max(10),
	recurringId: opt(id64),
	envelopeId: opt(id64),
});

const text = z.string().min(1).max(600);

/** One flag as a person is sent it; strict, so nothing unlisted (such as a private owner) can ride along. */
export const flagSchema: z.ZodType<Flag> = z.strictObject({
	id: flagIdSchema,
	rule: z.enum(FLAG_RULES),
	severity: z.enum(FLAG_SEVERITIES),
	title: text,
	chip: text,
	reason: text,
	amountCents: signedCents,
	date: day,
	subject,
	facts,
	name: opt(z.string().min(1).max(200)),
	hidden: z.boolean(),
	asked: opt(z.strictObject({ byName: z.string().min(1).max(200), byYou: z.boolean() })),
});

/** What `GET /api/flags` answers. */
export const flagsViewSchema: z.ZodType<FlagsView> = z.strictObject({
	today: day,
	flags: z.array(flagSchema).max(100),
	moreCount: days,
	dismissedCount: days,
	markedEntryIds: z.array(id64).max(100),
	checkedText: text,
	emptyText: text,
});

/** The same shape as `requestIdSchema` in wire.ts (not imported: wire.ts re-exports this file, and a cycle would leave it unset). */
const requestId = z
	.string()
	.regex(/^[A-Za-z0-9_-]{8,58}$/, { error: "Use 8 to 58 letters, digits, - or _." });

/** Hides a flag, for good or until a day. */
export interface FlagDismissBody {
	readonly flagId: string;
	readonly requestId: string;
	/**
	 * The last day it stays hidden; it is raised again the day after (the app sends none for "It's fine", which is for good, and a
	 * week out for "Remind me in a week"). After today and within a year.
	 */
	readonly snoozeUntil?: IsoDate;
}

/** {@link FlagDismissBody} on the wire. */
export const flagDismissBodySchema: z.ZodType<FlagDismissBody> = z.strictObject({
	flagId: flagIdSchema,
	requestId,
	snoozeUntil: opt(day),
});

/** Shows a dismissed flag again. */
export interface FlagUndoBody {
	readonly flagId: string;
	readonly requestId: string;
}

/** {@link FlagUndoBody} on the wire. */
export const flagUndoBodySchema: z.ZodType<FlagUndoBody> = z.strictObject({
	flagId: flagIdSchema,
	requestId,
});

/** What `POST /api/flags/ask` takes: a Member asks the admin to update the recurring amount behind a price that went up (MR-282). */
export interface FlagAskBody {
	readonly flagId: string;
	readonly requestId: string;
}

/** {@link FlagAskBody} on the wire. */
export const flagAskBodySchema: z.ZodType<FlagAskBody> = z.strictObject({
	flagId: flagIdSchema,
	requestId,
});

/**
 * The answer to answering a flag ("It's fine" or a reminder: the `dismiss` route) or to an undo: `done` (it is hidden / shown again now, `repeat` when the same press was already
 * answered), or `unknown`: no such flag is raised right now (a stale page, or an id that was never one), and nothing was written.
 */
export type FlagWriteAnswer =
	| { readonly kind: "done"; readonly flagId: string; readonly repeat: boolean }
	| { readonly kind: "unknown"; readonly message: string };

/** The words for a flag id that nothing raises right now (a stale page, or an id that was never one). */
export const FLAG_UNKNOWN_WORDS = "That flag isn't raised any more. Nothing was changed.";

/** {@link FlagWriteAnswer} on the wire. */
export const flagWriteAnswerSchema: z.ZodType<FlagWriteAnswer> = z.union([
	z.strictObject({ kind: z.literal("done"), flagId: flagIdSchema, repeat: z.boolean() }),
	z.strictObject({ kind: z.literal("unknown"), message: text }),
]);

/** What `POST /api/flags/marks` takes: put a "look at this later" mark on a Ledger line, or take it off (MR-248). */
export interface FlagMarkBody {
	readonly entryId: string;
	/** True = mark it, false = take the mark off. */
	readonly marked: boolean;
	readonly requestId: string;
}

/** {@link FlagMarkBody} on the wire. */
export const flagMarkBodySchema: z.ZodType<FlagMarkBody> = z.strictObject({
	entryId: id64,
	marked: z.boolean(),
	requestId,
});

/**
 * The answer to a mark press: `done` (the line is marked / not marked now; `repeat` when the same press was already written, or
 * the line already was that way, so nothing new was written), or `unknown`: nothing was written and the message says why (no such
 * line, removed or never there: {@link MARK_UNKNOWN_WORDS}; or a new mark refused because the most at once are on: {@link MARK_LIMIT_WORDS}).
 */
export type FlagMarkAnswer =
	| { readonly kind: "done"; readonly entryId: string; readonly marked: boolean; readonly repeat: boolean }
	| { readonly kind: "unknown"; readonly message: string };

/** The words for a line that is not on the Ledger. */
export const MARK_UNKNOWN_WORDS = "That transaction isn't on the Ledger any more. Nothing was changed.";

/** {@link FlagMarkAnswer} on the wire. */
export const flagMarkAnswerSchema: z.ZodType<FlagMarkAnswer> = z.union([
	z.strictObject({ kind: z.literal("done"), entryId: id64, marked: z.boolean(), repeat: z.boolean() }),
	z.strictObject({ kind: z.literal("unknown"), message: text }),
]);
