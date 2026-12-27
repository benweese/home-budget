/**
 * The Money movements page on the wire (MR-122): the snapshot the page reads, the write requests (save a row, remove a row)
 * and what they answer. A refused save carries the same per-field words as `movementFormCheck`, because the Worker runs that
 * check again on its own rows; a refusal is an answer, not an error.
 */

import { z } from "zod";
import type { AliasChoice } from "./aliases-page.ts";
import { MOVEMENT_KINDS, type BankLineWords, type MovementKind } from "./matching.ts";
import {
	MOVEMENT_MAX_MATCH,
	type MovementAliasWords,
	type MovementFormField,
	type MovementLine,
	type MovementRecord,
	type MovementSaveRequest,
	type MovementsSnapshot,
} from "./movements-page.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const opt = z.exactOptional;

const choiceSchema: z.ZodType<AliasChoice> = z.object({ value: z.string(), label: z.string() });

const kindSchema = z.custom<MovementKind>((value) => MOVEMENT_KINDS.some((kind) => kind === value), {
	error: "Not a money movement kind.",
});

const recordSchema: z.ZodType<MovementRecord> = z.object({
	id: z.string(),
	match: z.string(),
	moneyIn: opt(kindSchema),
	moneyOut: opt(kindSchema),
	personId: opt(z.string()),
});

const aliasWordsSchema: z.ZodType<MovementAliasWords> = z.object({ match: z.string(), merchant: z.string() });

const wordsSchema: z.ZodType<BankLineWords> = z.object({
	virtualCard: z.object({ start: z.string(), marker: z.string() }),
	debitLeads: z.array(z.string()),
	cardWord: z.string(),
	placeCodes: z.array(z.string()),
	transferWords: z.array(z.string()),
});

const lineSchema: z.ZodType<MovementLine> = z.object({
	text: z.string(),
	note: opt(z.string()),
	amountCents: z.number().int(),
});

/** What the Money movements page reads. */
export const movementsSnapshotSchema: z.ZodType<MovementsSnapshot> = z.object({
	movements: z.array(recordSchema),
	people: z.array(choiceSchema),
	aliases: z.array(aliasWordsSchema),
	words: wordsSchema,
	lines: z.array(lineSchema),
});

/** A save: the row's fields and the press's id, so a retry writes once. */
export interface MovementSaveBody extends MovementSaveRequest {
	readonly requestId: string;
}

/** The request that adds or changes a row. */
export const movementSaveBodySchema: z.ZodType<MovementSaveBody> = z
	.object({
		// A new row's id is made from this one (the Worker adds a prefix), and an id is at most 64 characters long.
		requestId: z.string().min(1).max(54),
		id: opt(z.string().min(1).max(100)),
		match: z.string().max(MOVEMENT_MAX_MATCH * 2),
		moneyIn: opt(kindSchema),
		moneyOut: opt(kindSchema),
		personId: opt(z.string().min(1).max(100)),
	})
	.strict();

/** Removing a row: the press's id, so a retry writes once. The row is archived, never deleted. */
export interface MovementRemoveBody {
	readonly requestId: string;
}

/** The request that removes a row. */
export const movementRemoveBodySchema: z.ZodType<MovementRemoveBody> = z
	.object({ requestId: z.string().min(1).max(100) })
	.strict();

const FIELDS = ["match", "moneyIn", "moneyOut", "person"] as const satisfies readonly MovementFormField[];

/** How a save went. */
export type MovementSaveResult =
	| { readonly kind: "saved"; readonly id: string }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<MovementFormField, string>>>;
			readonly first: MovementFormField;
	  }
	/** The row to change isn't there any more (removed, or never was). */
	| { readonly kind: "gone"; readonly message: string };

/** {@link MovementSaveResult} on the wire. */
export const movementSaveResultSchema: z.ZodType<MovementSaveResult> = z.union([
	z.object({ kind: z.literal("saved"), id: z.string() }),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(z.enum(FIELDS), z.string()),
		first: z.enum(FIELDS),
	}),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);

/** How a removal went. */
export type MovementRemoveResult =
	{ readonly kind: "removed" } | { readonly kind: "gone"; readonly message: string };

/** {@link MovementRemoveResult} on the wire. */
export const movementRemoveResultSchema: z.ZodType<MovementRemoveResult> = z.union([
	z.object({ kind: z.literal("removed") }),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);

/** The words for a row that isn't there (shared by the Worker and the mock). */
export const MOVEMENT_GONE_WORDS = "That money movement is already gone. The list has been read again.";
