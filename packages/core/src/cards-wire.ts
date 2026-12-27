/**
 * The Cards page on the wire (MR-126): the snapshot the page reads, the write requests (save, end, remove) and what they answer.
 * A refused save carries the same per-field words as `cardFormCheck`, because the Worker runs the same check on its own rows;
 * a refusal, a stale page and a row that is gone are answers, not errors. A pasted bank line never appears here: the look-up runs
 * in the page, on the snapshot.
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "./dates.ts";
import {
	CARD_MAX_NOTES,
	type CardChoice,
	type CardFormField,
	type CardRecord,
	type CardSaveRequest,
	type CardsSnapshot,
} from "./cards-page.ts";
import {
	MOVEMENT_KINDS,
	type AliasRow,
	type BankLineWords,
	type MovementKind,
	type MovementRow,
} from "./matching.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const opt = z.exactOptional;

const day: z.ZodType<IsoDate> = z.string().refine(isIsoDate, { error: "Not a YYYY-MM-DD day." });

const choiceSchema: z.ZodType<CardChoice> = z.object({ value: z.string(), label: z.string() });

const cardRecordSchema: z.ZodType<CardRecord> = z.object({
	id: z.string(),
	last4: z.string(),
	owner: z.string(),
	from: opt(day),
	to: opt(day),
	notes: z.string(),
});

const aliasRowSchema: z.ZodType<AliasRow> = z.object({
	match: z.string(),
	merchant: z.string(),
	owner: opt(z.string()),
	cardPayment: opt(z.boolean()),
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

/** Checks what the Cards page reads before it draws anything. */
export const cardsSnapshotSchema: z.ZodType<CardsSnapshot> = z.object({
	today: day,
	cards: z.array(cardRecordSchema),
	people: z.array(choiceSchema),
	aliases: z.array(aliasRowSchema),
	movements: z.array(movementRowSchema),
	words: bankLineWordsSchema,
	virtualCardOwner: z.string(),
});

/** A save: the row's fields and the press's id, so a retry writes once. */
export interface CardSaveBody extends CardSaveRequest {
	readonly requestId: string;
}

/** Checks a card save's shape and size; `cardFormCheck` words the real mistakes. */
export const cardSaveBodySchema: z.ZodType<CardSaveBody> = z.strictObject({
	// A new row's id is made from this one (the Worker adds a prefix), and an id is at most 64 characters long.
	requestId: z.string().min(1).max(50),
	id: opt(z.string().min(1).max(100)),
	basis: opt(z.string().min(1).max(500)),
	last4: z.string().max(20),
	owner: z.string().max(100),
	from: opt(day),
	to: opt(day),
	notes: z.string().max(CARD_MAX_NOTES * 2),
});

/** Ending a row (a day, or null for no last day): the row is named in the path. */
export interface CardEndBody {
	readonly requestId: string;
	readonly basis: string;
	readonly on: IsoDate | null;
}

/** Checks an end-or-reopen request. */
export const cardEndBodySchema: z.ZodType<CardEndBody> = z.strictObject({
	requestId: z.string().min(1).max(100),
	basis: z.string().min(1).max(500),
	on: day.nullable(),
});

/** Removing a row: the row is named in the path. */
export interface CardRemoveBody {
	readonly requestId: string;
	readonly basis: string;
}

/** Checks a card remove request. */
export const cardRemoveBodySchema: z.ZodType<CardRemoveBody> = z.strictObject({
	requestId: z.string().min(1).max(100),
	basis: z.string().min(1).max(500),
});

const FIELDS = ["last4", "owner", "from", "to", "notes"] as const satisfies readonly CardFormField[];
const fieldSchema = z.enum(FIELDS);

/** What a save did: a new row, a change in place, or nothing (nothing was different). */
export type CardChange = "created" | "edited" | "same";

/** What a card save answers. A refusal, stale page or missing row is an answer, not an HTTP error. */
export type CardSaveResult =
	| { readonly kind: "saved"; readonly id: string; readonly change: CardChange }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<CardFormField, string>>>;
			readonly first: CardFormField;
	  }
	/** The row changed since the page read it. */
	| { readonly kind: "stale"; readonly message: string }
	/** The row isn't there any more. */
	| { readonly kind: "gone"; readonly message: string };

/** Checks the answer to a card save. */
export const cardSaveResultSchema: z.ZodType<CardSaveResult> = z.union([
	z.object({ kind: z.literal("saved"), id: z.string(), change: z.enum(["created", "edited", "same"]) }),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(fieldSchema, z.string()),
		first: fieldSchema,
	}),
	z.object({ kind: z.literal("stale"), message: z.string() }),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);

/** What ending a card answers. */
export type CardEndResult =
	| { readonly kind: "ended"; readonly on: IsoDate | null; readonly same: boolean }
	| { readonly kind: "refused"; readonly message: string }
	| { readonly kind: "stale"; readonly message: string }
	| { readonly kind: "gone"; readonly message: string };

/** Checks the answer to ending a card. */
export const cardEndResultSchema: z.ZodType<CardEndResult> = z.union([
	z.object({ kind: z.literal("ended"), on: day.nullable(), same: z.boolean() }),
	z.object({ kind: z.literal("refused"), message: z.string() }),
	z.object({ kind: z.literal("stale"), message: z.string() }),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);

/** What removing a card answers. */
export type CardRemoveResult =
	| { readonly kind: "removed" }
	| { readonly kind: "stale"; readonly message: string }
	| { readonly kind: "gone"; readonly message: string };

/** Checks the answer to removing a card. */
export const cardRemoveResultSchema: z.ZodType<CardRemoveResult> = z.union([
	z.object({ kind: z.literal("removed") }),
	z.object({ kind: z.literal("stale"), message: z.string() }),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);
