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
import { ALIAS_MAX_MATCH, ALIAS_MAX_MERCHANT, ALIAS_MAX_NOTES } from "./aliases-page.ts";
import { MOVEMENT_KINDS, type BankLineWords, type MovementKind, type MovementRow } from "./matching.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const opt = z.exactOptional;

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

export const aliasesSnapshotSchema: z.ZodType<AliasesSnapshot> = z.object({
	aliases: z.array(aliasRecordSchema),
	envelopes: z.array(choiceSchema),
	people: z.array(choiceSchema),
	movements: z.array(movementRowSchema),
	words: bankLineWordsSchema,
	lines: z.array(sampleLineSchema),
});

/** A save: the row's fields and the press's id, so a retry writes once. */
export interface AliasSaveBody extends AliasSaveRequest {
	readonly requestId: string;
}

export const aliasSaveBodySchema: z.ZodType<AliasSaveBody> = z
	.object({
		// A new row's id is made from this one (the Worker adds a prefix), and an id is at most 64 characters long.
		requestId: z.string().min(1).max(54),
		id: opt(z.string().min(1).max(100)),
		match: z.string().max(ALIAS_MAX_MATCH * 2),
		merchant: z.string().max(ALIAS_MAX_MERCHANT * 2),
		envelopeId: opt(z.string().min(1).max(100)),
		owner: opt(z.string().min(1).max(100)),
		cardPayment: z.boolean(),
		notes: z.string().max(ALIAS_MAX_NOTES * 2),
	})
	.strict();

/** Removing a row: the press's id, so a retry writes once. The row is archived, never deleted. */
export interface AliasRemoveBody {
	readonly requestId: string;
}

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

export type AliasSaveResult =
	| { readonly kind: "saved"; readonly id: string }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<AliasFormField, string>>>;
			readonly first: AliasFormField;
	  }
	/** The row to change isn't there any more (removed, or never was). */
	| { readonly kind: "gone"; readonly message: string };

export const aliasSaveResultSchema: z.ZodType<AliasSaveResult> = z.union([
	z.object({ kind: z.literal("saved"), id: z.string() }),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(z.enum(FIELDS), z.string()),
		first: z.enum(FIELDS),
	}),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);

export type AliasRemoveResult =
	{ readonly kind: "removed" } | { readonly kind: "gone"; readonly message: string };

export const aliasRemoveResultSchema: z.ZodType<AliasRemoveResult> = z.union([
	z.object({ kind: z.literal("removed") }),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);

/** The words for a row that isn't there (shared by the Worker and the mock). */
export const ALIAS_GONE_WORDS = "That alias is already gone. The list has been read again.";
