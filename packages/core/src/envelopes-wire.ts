/**
 * The Envelopes page on the wire (MR-130 to MR-133): the snapshot the page reads, the write requests (save, close, reopen) and
 * what they answer. A refused save carries the same per-field words as `envelopeFormCheck`, because the Worker runs that check
 * again on its own rows; a refusal, a stale save and "not yours" are answers, not errors.
 */

import { z } from "zod";
import type {
	EditorKind,
	FundFacts,
	EnvelopeFormField,
	EnvelopeRecord,
	EnvelopeSaveRequest,
	EnvelopesSnapshot,
	TakenTag,
} from "./envelopes-page.ts";
import { ENVELOPE_MAX_CENTS, ENVELOPE_MAX_NAME, ENVELOPE_MAX_TAG } from "./envelopes-page.ts";
import {
	FUND_CORRECTION_MAX_CENTS,
	FUND_MAX_CENTS,
	FUND_MAX_NOTE,
	type FundCorrectionField,
	type FundMoneyField,
	type FundMoneyKind,
} from "./fund.ts";
import { isIsoDate, type IsoDate } from "./dates.ts";
import {
	FUND_GOAL_LAST_DAY,
	FUND_GOAL_MAX_CENTS,
	type FundGoalField,
	type FundGoalTarget,
} from "./fund-goal.ts";
import { weeklyLaterSchema } from "./weekly-amount-wire.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const opt = z.exactOptional;
// Not imported from wire.ts, which re-exports this file: the import cycle would read it before it exists.
const isoDateSchema: z.ZodType<IsoDate> = z.string().refine(isIsoDate, { error: "Not a YYYY-MM-DD day." });
const kindSchema: z.ZodType<EditorKind> = z.enum(["budget", "fund"]);
const nullable = <T extends z.ZodType>(schema: T) => z.union([schema, z.null()]);

const fundFactsSchema: z.ZodType<FundFacts> = z.object({
	startCents: z.number().int(),
	spentCents: z.number().int(),
	returnedCents: z.number().int(),
	paidBackCents: z.number().int(),
	adjustedCents: opt(z.number().int()),
	goal: opt(z.object({ cents: z.number().int().min(1).max(FUND_GOAL_MAX_CENTS), date: opt(isoDateSchema) })),
});

const recordSchema: z.ZodType<EnvelopeRecord> = z.object({
	id: z.string(),
	hidden: z.boolean(),
	name: nullable(z.string()),
	tag: nullable(z.string()),
	kind: nullable(kindSchema),
	builtIn: z.boolean(),
	cadence: z.enum(["weekly", "custom"]),
	start: nullable(isoDateSchema),
	end: nullable(isoDateSchema),
	amountCents: nullable(z.number().int()),
	spentCents: z.number().int(),
	leftCents: nullable(z.number().int()),
	closedOn: nullable(isoDateSchema),
	private: z.boolean(),
	mine: z.boolean(),
	madeBy: z.string(),
	version: z.number().int().min(0),
	fund: nullable(fundFactsSchema),
	closedThisWeek: opt(z.literal(true)),
	later: opt(weeklyLaterSchema),
});

const takenSchema: z.ZodType<TakenTag> = z.object({
	tag: z.string(),
	by: opt(z.string()),
	word: opt(z.literal(true)),
});

/** What the Envelopes page reads. */
export const envelopesSnapshotSchema: z.ZodType<EnvelopesSnapshot> = z.object({
	today: isoDateSchema,
	envelopes: z.array(recordSchema),
	taken: z.array(takenSchema),
});

/** A save: the envelope's fields and the press's id, so a retry writes once. An edit also says which version it was read at. */
export interface EnvelopeSaveBody extends EnvelopeSaveRequest {
	readonly requestId: string;
	/** The envelope's `version` when the form was opened; required with `id`, never sent for a new envelope. */
	readonly version?: number;
}

/** The request that makes or edits an envelope. */
export const envelopeSaveBodySchema: z.ZodType<EnvelopeSaveBody> = z
	.object({
		// A new envelope's id is made from this one (the Worker adds a prefix), and an id is at most 64 characters long.
		requestId: z.string().min(1).max(54),
		id: opt(z.string().min(1).max(100)),
		version: opt(z.number().int().min(0)),
		name: z.string().max(ENVELOPE_MAX_NAME * 2),
		tag: z.string().max(ENVELOPE_MAX_TAG * 2),
		kind: kindSchema,
		start: isoDateSchema,
		end: isoDateSchema,
		cents: z.number().int().min(1).max(ENVELOPE_MAX_CENTS),
		private: z.boolean(),
	})
	.strict()
	.refine((body) => (body.id === undefined) === (body.version === undefined), {
		error: "An edit names the envelope and the version it was read at; a new envelope names neither.",
	});

/** Closing or reopening: the press's id and the version the page was showing. */
export interface EnvelopeChangeBody {
	readonly requestId: string;
	readonly version: number;
}

/** The request that closes or reopens an envelope (MR-133). */
export const envelopeChangeBodySchema: z.ZodType<EnvelopeChangeBody> = z
	.object({ requestId: z.string().min(1).max(100), version: z.number().int().min(0) })
	.strict();

/**
 * Closing or reopening a weekly envelope for a week (MR-184): the press's id, the version the page was showing, and the week it was
 * showing (the first day of the week holding the page's "today"). The Worker answers `stale` when that is no longer the current
 * week, so a page left open across the Monday-to-Tuesday midnight can't close or reopen the new week by pressing for the old one.
 */
export interface WeekChangeBody extends EnvelopeChangeBody {
	readonly weekStart: IsoDate;
}

/** The admin's request to close or reopen a weekly envelope for one week (MR-184). */
export const weekChangeBodySchema: z.ZodType<WeekChangeBody> = z
	.object({
		requestId: z.string().min(1).max(100),
		version: z.number().int().min(0),
		weekStart: isoDateSchema,
	})
	.strict();

const FIELDS = [
	"name",
	"tag",
	"kind",
	"start",
	"end",
	"amount",
	"private",
] as const satisfies readonly EnvelopeFormField[];

/** How a save of an envelope went. */
export type EnvelopeSaveResult =
	| { readonly kind: "saved"; readonly id: string }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<EnvelopeFormField, string>>>;
			readonly first: EnvelopeFormField;
	  }
	/** The envelope isn't there any more. */
	| { readonly kind: "gone"; readonly message: string }
	/** It changed after the person opened the form. */
	| { readonly kind: "stale"; readonly message: string }
	/** Not for this person to change (a weekly envelope, or another person's private one). */
	| { readonly kind: "blocked"; readonly message: string };

/** {@link EnvelopeSaveResult} on the wire. */
export const envelopeSaveResultSchema: z.ZodType<EnvelopeSaveResult> = z.union([
	z.object({ kind: z.literal("saved"), id: z.string() }),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(z.enum(FIELDS), z.string()),
		first: z.enum(FIELDS),
	}),
	z.object({ kind: z.literal("gone"), message: z.string() }),
	z.object({ kind: z.literal("stale"), message: z.string() }),
	z.object({ kind: z.literal("blocked"), message: z.string() }),
]);

/** How a close or reopen went. */
export type EnvelopeChangeResult =
	| { readonly kind: "closed" }
	| { readonly kind: "reopened" }
	| { readonly kind: "gone"; readonly message: string }
	| { readonly kind: "stale"; readonly message: string }
	| { readonly kind: "blocked"; readonly message: string };

/** {@link EnvelopeChangeResult} on the wire. */
export const envelopeChangeResultSchema: z.ZodType<EnvelopeChangeResult> = z.union([
	z.object({ kind: z.literal("closed") }),
	z.object({ kind: z.literal("reopened") }),
	z.object({ kind: z.literal("gone"), message: z.string() }),
	z.object({ kind: z.literal("stale"), message: z.string() }),
	z.object({ kind: z.literal("blocked"), message: z.string() }),
]);

/** The words shared by the Worker and the mock. */
export const ENVELOPE_GONE_WORDS = "That envelope is already gone. The list has been read again.";
/** What a save made from an out-of-date page is told. */
export const ENVELOPE_STALE_WORDS =
	"That envelope changed since you opened it. The list has been read again.";

/** What a week press says when the week the page showed is over (MR-184): nothing was changed. */
export const WEEK_ROLLED_WORDS =
	"A new week has started since you opened this page, so nothing was changed. The list has been read again.";

/** The words shared by the Worker and the mock for an envelope that is archived (MR-136): closed, and its closing week has passed. */
export const ENVELOPE_ARCHIVED_WORDS =
	"That envelope is archived: it was closed in an earlier week. Its history stays, but it can't be changed. The list has been read again.";

// ---------------------------------------------------------------------------------------------------------------
// A fund's money in and its check back (MR-135)

/**
 * Putting money into a fund, or giving some back: the press's id and what is typed. An entry is written (money in for a deposit,
 * money out marked as a return for a check back), so it needs no version: entries only ever add.
 */
export interface FundMoneyBody {
	readonly requestId: string;
	readonly kind: FundMoneyKind;
	readonly cents: number;
	readonly day: IsoDate;
	readonly note: string;
}

/** The admin's request to record money back from savings, or fund money given back (MR-135). */
export const fundMoneyBodySchema: z.ZodType<FundMoneyBody> = z
	.object({
		// The entry's id is made from this one (a prefix is added), and an id is at most 64 characters long.
		requestId: z.string().min(8).max(50),
		kind: z.enum(["deposit", "return"]),
		cents: z.number().int().min(1).max(FUND_MAX_CENTS),
		// The days the API answers for (2000 to 2100), as every other day in a request.
		day: isoDateSchema.refine((day) => day >= "2000-01-01" && day <= "2100-12-31", {
			error: "Pick a day from 2000 through 2100.",
		}),
		note: z.string().max(FUND_MAX_NOTE * 2),
	})
	.strict();

const MONEY_FIELDS = ["amount", "day", "note"] as const satisfies readonly FundMoneyField[];

/** How a fund money request went. */
export type FundMoneyResult =
	| { readonly kind: "recorded"; readonly entryId: string }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<FundMoneyField, string>>>;
			readonly first: FundMoneyField;
	  }
	| { readonly kind: "gone"; readonly message: string }
	| { readonly kind: "blocked"; readonly message: string };

/** {@link FundMoneyResult} on the wire. */
export const fundMoneyResultSchema: z.ZodType<FundMoneyResult> = z.union([
	z.object({ kind: z.literal("recorded"), entryId: z.string() }),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(z.enum(MONEY_FIELDS), z.string()),
		first: z.enum(MONEY_FIELDS),
	}),
	z.object({ kind: z.literal("gone"), message: z.string() }),
	z.object({ kind: z.literal("blocked"), message: z.string() }),
]);

/** Said when a fund can't take money (not a fund, or no longer there). */
export const FUND_ONLY_WORDS = "Only a fund takes money in or gives a check back.";

// ---------------------------------------------------------------------------------------------------------------
// A fund's correction and its Undo (MR-138)

/**
 * Correcting what a fund has left: the press's id, what Left should be (signed cents: a fund that is over has a negative one), the
 * day the correction counts from and an optional note. The Worker works out the difference from its own numbers, so a page that
 * was open a while still ends with Left as typed.
 */
export interface FundCorrectionBody {
	readonly requestId: string;
	readonly leftCents: number;
	readonly day: IsoDate;
	readonly note: string;
}

/** The admin's request to set what a fund should have left (MR-138). */
export const fundCorrectionBodySchema: z.ZodType<FundCorrectionBody> = z
	.object({
		requestId: z.string().min(8).max(50),
		leftCents: z.number().int().min(-FUND_CORRECTION_MAX_CENTS).max(FUND_CORRECTION_MAX_CENTS),
		day: isoDateSchema.refine((day) => day >= "2000-01-01" && day <= "2100-12-31", {
			error: "Pick a day from 2000 through 2100.",
		}),
		note: z.string().max(FUND_MAX_NOTE * 2),
	})
	.strict();

const CORRECTION_FIELDS = ["left", "day", "note"] as const satisfies readonly FundCorrectionField[];

/** How a fund correction went. */
export type FundCorrectionResult =
	| {
			readonly kind: "recorded";
			readonly correctionId: string;
			/** What it did, in words ("The fund now has $650.00 left. Owed to checking went up by $50.00."). */
			readonly message: string;
	  }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<FundCorrectionField, string>>>;
			readonly first: FundCorrectionField;
	  }
	| { readonly kind: "gone"; readonly message: string }
	| { readonly kind: "blocked"; readonly message: string };

/** {@link FundCorrectionResult} on the wire. */
export const fundCorrectionResultSchema: z.ZodType<FundCorrectionResult> = z.union([
	z.object({ kind: z.literal("recorded"), correctionId: z.string(), message: z.string() }),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(z.enum(CORRECTION_FIELDS), z.string()),
		first: z.enum(CORRECTION_FIELDS),
	}),
	z.object({ kind: z.literal("gone"), message: z.string() }),
	z.object({ kind: z.literal("blocked"), message: z.string() }),
]);

/** Undoing one correction: only the press's id; the correction is in the path. */
export interface FundCorrectionUndoBody {
	readonly requestId: string;
}

/** The admin's request to undo a fund correction (MR-138). */
export const fundCorrectionUndoBodySchema: z.ZodType<FundCorrectionUndoBody> = z
	.object({ requestId: z.string().min(8).max(50) })
	.strict();

/** How undoing a correction went. */
export type FundCorrectionUndoResult =
	| { readonly kind: "undone"; readonly message: string }
	| { readonly kind: "gone"; readonly message: string }
	| { readonly kind: "blocked"; readonly message: string };

/** {@link FundCorrectionUndoResult} on the wire. */
export const fundCorrectionUndoResultSchema: z.ZodType<FundCorrectionUndoResult> = z.union([
	z.object({ kind: z.literal("undone"), message: z.string() }),
	z.object({ kind: z.literal("gone"), message: z.string() }),
	z.object({ kind: z.literal("blocked"), message: z.string() }),
]);

/** Said when a correction can't be made or undone: not a fund, or no longer there. */
export const FUND_CORRECTION_ONLY_WORDS = "Only a fund can be corrected.";
/** Said when the correction to undo is not there (it was undone already, or never was). */
export const FUND_CORRECTION_GONE_WORDS = "That correction is already undone. The list has been read again.";

// ---------------------------------------------------------------------------------------------------------------
// A fund's goal (MR-320)

/**
 * Setting or clearing a fund's goal: the press's id and the goal (`null` clears it). The goal replaces what was there, so it needs
 * no version: the last save wins, as a correction does (the Worker alone refuses two writes at the same instant).
 */
export interface FundGoalBody {
	readonly requestId: string;
	readonly goal: FundGoalTarget | null;
}

/** Sets, changes or (with `goal: null`) clears a fund's goal (MR-320). */
export const fundGoalBodySchema: z.ZodType<FundGoalBody> = z
	.object({
		requestId: z.string().min(8).max(50),
		goal: nullable(
			z
				.object({
					cents: z.number().int().min(1).max(FUND_GOAL_MAX_CENTS),
					date: opt(
						isoDateSchema.refine((day) => day <= FUND_GOAL_LAST_DAY, { error: "Pick a day before 2101." }),
					),
				})
				.strict(),
		),
	})
	.strict();

const GOAL_FIELDS = ["target", "date"] as const satisfies readonly FundGoalField[];

/** How saving a fund's goal went. */
export type FundGoalResult =
	| { readonly kind: "saved"; readonly message: string }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<FundGoalField, string>>>;
			readonly first: FundGoalField;
	  }
	| { readonly kind: "gone"; readonly message: string }
	| { readonly kind: "blocked"; readonly message: string };

/** {@link FundGoalResult} on the wire. */
export const fundGoalResultSchema: z.ZodType<FundGoalResult> = z.union([
	z.object({ kind: z.literal("saved"), message: z.string() }),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(z.enum(GOAL_FIELDS), z.string()),
		first: z.enum(GOAL_FIELDS),
	}),
	z.object({ kind: z.literal("gone"), message: z.string() }),
	z.object({ kind: z.literal("blocked"), message: z.string() }),
]);

/** Said when a goal can't be set: not a fund (a budget envelope or a savings plan has its own), or no longer there. */
export const FUND_GOAL_ONLY_WORDS = "Only a fund takes a goal. A savings plan has its own.";
