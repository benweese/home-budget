/**
 * The Aliases page on the wire (MR-118): the snapshot the page reads, the write requests (save a row, remove a row) and what
 * they answer. A refused save carries the same per-field words as `aliasFormCheck`, because the Worker runs that check again
 * on its own rows; a refusal is an answer, not an error.
 */

import { z } from "zod";
import type {
	AliasChoice,
	AliasFormField,
	AliasRecord,
	AliasSaveRequest,
	AliasesSnapshot,
	SampleLine,
} from "./aliases-page.ts";
import { ALIAS_MAX_MATCH_ALL, ALIAS_MAX_MERCHANT, ALIAS_MAX_NOTES } from "./aliases-page.ts";
import type { AliasName } from "./aliases-names.ts";
import { ALIAS_APPLY_CAP } from "./aliases-apply.ts";
import type { AliasMergeField, AliasMergeRequest } from "./aliases-merge.ts";
import { isIsoDate, type IsoDate } from "./dates.ts";
import {
	VARY_MONTHS,
	VARY_SAMPLE,
	type VaryAmount,
	type VaryMonth,
	type VaryingStore,
} from "./varying-spend.ts";
import { MOVEMENT_KINDS, type BankLineWords, type MovementKind, type MovementRow } from "./matching.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const opt = z.exactOptional;

const isoDateSchema: z.ZodType<IsoDate> = z.string().refine(isIsoDate, { error: "Not a YYYY-MM-DD day." });

const choiceSchema: z.ZodType<AliasChoice> = z.object({ value: z.string(), label: z.string() });

const aliasRecordSchema: z.ZodType<AliasRecord> = z.object({
	id: z.string(),
	match: z.string(),
	merchant: z.string(),
	envelopeId: opt(z.string()),
	owner: opt(z.string()),
	cardPayment: opt(z.boolean()),
	notes: z.string(),
});

const centsOut = z.number().int().min(0);
const varyAmountSchema: z.ZodType<VaryAmount> = z.object({
	entryId: z.string(),
	date: isoDateSchema,
	cents: centsOut,
	daysAgo: z.number().int().min(0),
});
const varyMonthSchema: z.ZodType<VaryMonth> = z.object({
	month: z.string().regex(/^\d{4}-\d{2}$/),
	label: z.string(),
	totalCents: centsOut,
	count: z.number().int().min(0),
});
/** Checks one store's recent-amounts figures (MR-211) inside the Aliases snapshot. */
export const varyingStoreSchema: z.ZodType<VaryingStore> = z.object({
	aliasId: z.string(),
	merchant: z.string(),
	count: z.number().int().min(0),
	recent: z.array(varyAmountSchema).max(VARY_SAMPLE),
	typicalCents: centsOut.nullable(),
	lowestCents: centsOut,
	highestCents: centsOut,
	lastVsTypicalCents: z.number().int().nullable(),
	months: z.array(varyMonthSchema).max(VARY_MONTHS),
});

const movementKindSchema = z.custom<MovementKind>((value) => MOVEMENT_KINDS.some((kind) => kind === value), {
	error: "Not a money movement kind.",
});

const movementRowSchema: z.ZodType<MovementRow> = z.object({
	match: z.string(),
	moneyIn: opt(movementKindSchema),
	moneyOut: opt(movementKindSchema),
	personId: opt(z.string()),
});

const bankLineWordsSchema: z.ZodType<BankLineWords> = z.object({
	virtualCard: z.object({ start: z.string(), marker: z.string() }),
	debitLeads: z.array(z.string()),
	cardWord: z.string(),
	placeCodes: z.array(z.string()),
	transferWords: z.array(z.string()),
});

const sampleLineSchema: z.ZodType<SampleLine> = z.object({ text: z.string(), amountCents: z.number().int() });

/** Checks what the Aliases page reads before it draws anything (MR-118). */
export const aliasesSnapshotSchema: z.ZodType<AliasesSnapshot> = z.object({
	aliases: z.array(aliasRecordSchema),
	envelopes: z.array(choiceSchema),
	people: z.array(choiceSchema),
	movements: z.array(movementRowSchema),
	words: bankLineWordsSchema,
	lines: z.array(sampleLineSchema),
	varying: opt(z.array(varyingStoreSchema)),
});

/**
 * The alias names the type-ahead suggests from (MR-201), for either role: the live aliases' names, and for the admin only each
 * alias's Match (the bank's words). The Worker leaves out an alias tied to an envelope the viewer can't see.
 */
export interface AliasNames {
	readonly names: readonly AliasName[];
}

/** Checks the type-ahead's name list (MR-201). */
export const aliasNamesSchema: z.ZodType<AliasNames> = z.object({
	names: z.array(z.object({ name: z.string(), match: opt(z.string()) })),
});

/**
 * "Yes, apply it to the earlier entries" (MR-123): the moment the question was worked out (`asOf`, from the preview) and how many
 * entries it said. The Worker applies only entries that were already there and untouched at `asOf`, and no more than `count`.
 */
export interface AliasApplyAsk {
	readonly asOf: string;
	readonly count: number;
}

/** A save: the row's fields and the press's id, so a retry writes once. `apply` (none = "No, save only the alias") also applies the alias to earlier entries. */
export interface AliasSaveBody extends AliasSaveRequest {
	readonly requestId: string;
	readonly apply?: AliasApplyAsk;
}

/** Checks a save request's shape and size; `aliasFormCheck` words the real mistakes. */
export const aliasSaveBodySchema: z.ZodType<AliasSaveBody> = z
	.object({
		// A new row's id is made from this one (the Worker adds a prefix), and an id is at most 64 characters long.
		requestId: z.string().min(1).max(54),
		id: opt(z.string().min(1).max(100)),
		match: z.string().max(ALIAS_MAX_MATCH_ALL * 2),
		merchant: z.string().max(ALIAS_MAX_MERCHANT * 2),
		envelopeId: opt(z.string().min(1).max(100)),
		owner: opt(z.string().min(1).max(100)),
		cardPayment: z.boolean(),
		notes: z.string().max(ALIAS_MAX_NOTES * 2),
		apply: opt(
			z
				.object({ asOf: z.string().min(1).max(40), count: z.number().int().min(1).max(ALIAS_APPLY_CAP) })
				.strict(),
		),
	})
	.strict();

/** Removing a row: the press's id, so a retry writes once. The row is archived, never deleted. */
export interface AliasRemoveBody {
	readonly requestId: string;
}

/** Checks a remove request. */
export const aliasRemoveBodySchema: z.ZodType<AliasRemoveBody> = z
	.object({ requestId: z.string().min(1).max(100) })
	.strict();

const FIELDS = [
	"match",
	"merchant",
	"envelope",
	"owner",
	"notes",
] as const satisfies readonly AliasFormField[];

/** What an "apply to earlier entries" did: how many it changed, how many changed meanwhile and were left, how many still wait. */
export interface AliasApplied {
	readonly applied: number;
	readonly skipped: number;
	readonly rest: number;
	/** The result in words ("12 applied, 2 changed meanwhile and were skipped."). */
	readonly words: string;
}

/** What a save answers. A refused or vanished row is an answer, not an HTTP error. */
export type AliasSaveResult =
	| { readonly kind: "saved"; readonly id: string; readonly applied?: AliasApplied }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<AliasFormField, string>>>;
			readonly first: AliasFormField;
	  }
	/** The row to change isn't there any more (removed, or never was). */
	| { readonly kind: "gone"; readonly message: string };

/** Checks the answer to a save. */
export const aliasSaveResultSchema: z.ZodType<AliasSaveResult> = z.union([
	z.object({
		kind: z.literal("saved"),
		id: z.string(),
		applied: opt(
			z.object({
				applied: z.number().int().min(0),
				skipped: z.number().int().min(0),
				rest: z.number().int().min(0),
				words: z.string(),
			}),
		),
	}),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(z.enum(FIELDS), z.string()),
		first: z.enum(FIELDS),
	}),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);

/** What a remove answers. */
export type AliasRemoveResult =
	{ readonly kind: "removed" } | { readonly kind: "gone"; readonly message: string };

/** Checks the answer to a remove. */
export const aliasRemoveResultSchema: z.ZodType<AliasRemoveResult> = z.union([
	z.object({ kind: z.literal("removed") }),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);

/** The words for a row that isn't there (shared by the Worker and the mock). */
export const ALIAS_GONE_WORDS = "That alias is already gone. The list has been read again.";

/**
 * The question before a save (MR-123): the form's fields (or a saved row's own, for "Apply the rest", with `again`) and nothing
 * else. Nothing is written.
 */
export interface AliasApplyPreviewBody extends AliasSaveRequest {
	/** Ask even when the edit changed nothing an entry keeps. */
	readonly again?: boolean;
}

/** Checks the request for the "apply to earlier entries?" question (MR-123). */
export const aliasApplyPreviewBodySchema: z.ZodType<AliasApplyPreviewBody> = z
	.object({
		id: opt(z.string().min(1).max(100)),
		match: z.string().max(ALIAS_MAX_MATCH_ALL * 2),
		merchant: z.string().max(ALIAS_MAX_MERCHANT * 2),
		envelopeId: opt(z.string().min(1).max(100)),
		owner: opt(z.string().min(1).max(100)),
		cardPayment: z.boolean(),
		notes: z.string().max(ALIAS_MAX_NOTES * 2),
		again: opt(z.boolean()),
	})
	.strict();

/** What the question says: the count, a few changes in words, and what was left alone. `count` 0 means there is nothing to ask. */
export interface AliasApplyPreview {
	readonly kind: "preview";
	/** The moment it was worked out: Yes sends it back, so only what was untouched then is applied. */
	readonly asOf: string;
	readonly count: number;
	readonly total: number;
	readonly rest: number;
	readonly question: string;
	readonly sample: readonly string[];
	readonly sampleMore: string;
	readonly heldWords: readonly string[];
	readonly capWords: string;
}

/** The question for the admin (MR-123), or why it can't be worked out. */
export type AliasApplyPreviewResult =
	| AliasApplyPreview
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<AliasFormField, string>>>;
			readonly first: AliasFormField;
	  }
	| { readonly kind: "gone"; readonly message: string };

/** Checks the answer to an apply preview. */
export const aliasApplyPreviewResultSchema: z.ZodType<AliasApplyPreviewResult> = z.union([
	z.object({
		kind: z.literal("preview"),
		asOf: z.string(),
		count: z.number().int().min(0),
		total: z.number().int().min(0),
		rest: z.number().int().min(0),
		question: z.string(),
		sample: z.array(z.string()),
		sampleMore: z.string(),
		heldWords: z.array(z.string()),
		capWords: z.string(),
	}),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(z.enum(FIELDS), z.string()),
		first: z.enum(FIELDS),
	}),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);

// ---------------------------------------------------------------------------------------------------------------
// Merge aliases (MR-175)
// ---------------------------------------------------------------------------------------------------------------

/** A merge: the request core checks, the press's id (so a retry writes once) and, for "Yes, also apply it", the answer to the question. */
export interface AliasMergeBody extends AliasMergeRequest {
	readonly requestId: string;
	readonly apply?: AliasApplyAsk;
}

const MERGE_FIELDS = [
	"ids",
	"keep",
	"merchant",
	"envelope",
	"owner",
] as const satisfies readonly AliasMergeField[];

// A body is read leniently on the ids' count (core says "Pick at least 2" in words); the sizes only keep a body small.
const mergeRequestShape = {
	ids: z.array(z.string().min(1).max(100)).max(200),
	keepId: z.string().max(100),
	merchant: z.string().max(ALIAS_MAX_MERCHANT * 2),
	envelopeId: opt(z.string().min(1).max(100)),
	owner: opt(z.string().min(1).max(100)),
	removeCovered: z.boolean(),
};

/** Checks a merge request (MR-175), with the yes to earlier entries when given. */
export const aliasMergeBodySchema: z.ZodType<AliasMergeBody> = z
	.object({
		...mergeRequestShape,
		requestId: z.string().min(1).max(100),
		apply: opt(
			z
				.object({ asOf: z.string().min(1).max(40), count: z.number().int().min(1).max(ALIAS_APPLY_CAP) })
				.strict(),
		),
	})
	.strict();

/** The question before a merge: the request alone; `again` asks even when the first answer was "nothing to apply". */
export interface AliasMergePreviewBody extends AliasMergeRequest {
	readonly again?: boolean;
}

/** Checks the request to preview a merge; nothing is written. */
export const aliasMergePreviewBodySchema: z.ZodType<AliasMergePreviewBody> = z
	.object({ ...mergeRequestShape, again: opt(z.boolean()) })
	.strict();

/** What a merge write answers. */
export type AliasMergeResult =
	| {
			readonly kind: "merged";
			/** The row that kept its words. */
			readonly id: string;
			/** How many rows were archived, and how many rows were saved with other fields. */
			readonly removed: number;
			readonly changed: number;
			readonly applied?: AliasApplied;
	  }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<AliasMergeField, string>>>;
			readonly first: AliasMergeField;
	  }
	/** One of the rows isn't there any more (removed, or never was). */
	| { readonly kind: "gone"; readonly message: string };

const mergeRefusedSchema = z.object({
	kind: z.literal("refused"),
	errors: z.partialRecord(z.enum(MERGE_FIELDS), z.string()),
	first: z.enum(MERGE_FIELDS),
});

/** Checks the answer to a merge. */
export const aliasMergeResultSchema: z.ZodType<AliasMergeResult> = z.union([
	z.object({
		kind: z.literal("merged"),
		id: z.string(),
		removed: z.number().int().min(0),
		changed: z.number().int().min(0),
		applied: opt(
			z.object({
				applied: z.number().int().min(0),
				skipped: z.number().int().min(0),
				rest: z.number().int().min(0),
				words: z.string(),
			}),
		),
	}),
	mergeRefusedSchema,
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);

/** The "apply to earlier entries?" question for a merge, or why the merge can't be previewed. */
export type AliasMergePreviewResult =
	| AliasApplyPreview
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<AliasMergeField, string>>>;
			readonly first: AliasMergeField;
	  }
	| { readonly kind: "gone"; readonly message: string };

/** Checks the answer to a merge preview. */
export const aliasMergePreviewResultSchema: z.ZodType<AliasMergePreviewResult> = z.union([
	z.object({
		kind: z.literal("preview"),
		asOf: z.string(),
		count: z.number().int().min(0),
		total: z.number().int().min(0),
		rest: z.number().int().min(0),
		question: z.string(),
		sample: z.array(z.string()),
		sampleMore: z.string(),
		heldWords: z.array(z.string()),
		capWords: z.string(),
	}),
	mergeRefusedSchema,
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);
