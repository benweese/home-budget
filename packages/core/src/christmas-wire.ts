/**
 * The Christmas page on the wire (MR-491): what `GET /api/christmas` answers and what the four writes send and answer. The rules are in
 * `christmas.ts`; a refusal, a stale page, a gift that is gone, a closed year and a full list are answers (200), not errors.
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "./dates.ts";
import {
	CHRISTMAS_BUYERS,
	CHRISTMAS_FIELD_ORDER,
	CHRISTMAS_ITEM_MAX,
	CHRISTMAS_NOTE_MAX,
	CHRISTMAS_RECIPIENT_MAX,
	CHRISTMAS_FIRST_YEAR,
	CHRISTMAS_LAST_YEAR,
	type ChristmasBudget,
	type ChristmasData,
	type ChristmasField,
	type ChristmasFund,
	type ChristmasGift,
	type ChristmasSaveRequest,
} from "./christmas.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const isoDay = z.custom<IsoDate>((value) => typeof value === "string" && isIsoDate(value), {
	error: "Not a real day.",
});
const buyerSchema = z.enum(CHRISTMAS_BUYERS);
const yearSchema = z.number().int().min(CHRISTMAS_FIRST_YEAR).max(CHRISTMAS_LAST_YEAR);
// The same bound as MAX_REQUEST_CENTS in wire.ts (which re-exports this file, so it can't be imported back).
const cents = z.number().int().min(0).max(1_000_000_000);
const fieldSchema = z.enum(CHRISTMAS_FIELD_ORDER as [ChristmasField, ...ChristmasField[]]);

export const christmasGiftSchema: z.ZodType<ChristmasGift> = z.object({
	id: z.string().min(1).max(64),
	year: yearSchema,
	recipient: z
		.string()
		.min(1)
		.max(CHRISTMAS_RECIPIENT_MAX * 2),
	item: z
		.string()
		.min(1)
		.max(CHRISTMAS_ITEM_MAX * 2),
	plannedCents: cents,
	actualCents: z.exactOptional(cents),
	buyer: buyerSchema,
	purchasedOn: z.exactOptional(isoDay),
	note: z.exactOptional(
		z
			.string()
			.min(1)
			.max(CHRISTMAS_NOTE_MAX * 2),
	),
	fundId: z.exactOptional(z.string().min(1).max(64)),
	fundName: z.exactOptional(z.string().min(1).max(200)),
	archived: z.boolean(),
});

const budgetSchema: z.ZodType<ChristmasBudget> = z.object({ buyer: buyerSchema, cents });
const fundSchema: z.ZodType<ChristmasFund> = z.object({
	id: z.string().min(1).max(64),
	name: z.string().min(1).max(200),
});

/** What the page reads for one season. */
export const christmasDataSchema: z.ZodType<ChristmasData> = z.object({
	today: isoDay,
	year: yearSchema,
	years: z.array(yearSchema).max(200),
	closedOn: z.exactOptional(isoDay),
	gifts: z.array(christmasGiftSchema).max(1_000),
	budgets: z.array(budgetSchema).max(4),
	funds: z.array(fundSchema).max(200),
	viewerRole: z.enum(["admin", "member"]),
});

export const christmasQuerySchema = z.strictObject({
	year: z.exactOptional(z.coerce.number().int().min(CHRISTMAS_FIRST_YEAR).max(CHRISTMAS_LAST_YEAR)),
});

export interface ChristmasSaveBody extends ChristmasSaveRequest {
	readonly requestId: string;
}

export const christmasSaveBodySchema: z.ZodType<ChristmasSaveBody> = z.strictObject({
	requestId: z.string().min(1).max(50),
	id: z.exactOptional(z.string().min(1).max(64)),
	basis: z.exactOptional(z.string().min(1).max(2_000)),
	year: yearSchema,
	recipient: z.string().max(CHRISTMAS_RECIPIENT_MAX * 2),
	item: z.string().max(CHRISTMAS_ITEM_MAX * 2),
	plannedCents: cents,
	actualCents: z.union([cents, z.null()]),
	buyer: buyerSchema,
	purchasedOn: z.union([isoDay, z.null()]),
	note: z.union([z.string().max(CHRISTMAS_NOTE_MAX * 2), z.null()]),
	fundId: z.union([z.string().min(1).max(64), z.null()]),
});

export type ChristmasSaveResult =
	| { readonly kind: "saved"; readonly id: string; readonly change: "created" | "edited" | "same" }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<ChristmasField, string>>>;
			readonly first: ChristmasField;
	  }
	| { readonly kind: "stale" | "gone" | "closed" | "full"; readonly message: string };

export const christmasSaveResultSchema: z.ZodType<ChristmasSaveResult> = z.union([
	z.object({ kind: z.literal("saved"), id: z.string(), change: z.enum(["created", "edited", "same"]) }),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(fieldSchema, z.string()),
		first: fieldSchema,
	}),
	z.object({ kind: z.enum(["stale", "gone", "closed", "full"]), message: z.string() }),
]);

export interface ChristmasRemoveBody {
	readonly requestId: string;
	readonly year: number;
	readonly basis: string;
}

export const christmasRemoveBodySchema: z.ZodType<ChristmasRemoveBody> = z.strictObject({
	requestId: z.string().min(1).max(50),
	year: yearSchema,
	basis: z.string().min(1).max(2_000),
});

export type ChristmasRemoveResult =
	{ readonly kind: "removed" } | { readonly kind: "stale" | "gone" | "closed"; readonly message: string };

export const christmasRemoveResultSchema: z.ZodType<ChristmasRemoveResult> = z.union([
	z.object({ kind: z.literal("removed") }),
	z.object({ kind: z.enum(["stale", "gone", "closed"]), message: z.string() }),
]);

export interface ChristmasBudgetBody {
	readonly requestId: string;
	readonly year: number;
	readonly buyer: ChristmasData["budgets"][number]["buyer"];
	readonly cents: number;
}

export const christmasBudgetBodySchema: z.ZodType<ChristmasBudgetBody> = z.strictObject({
	requestId: z.string().min(1).max(50),
	year: yearSchema,
	buyer: buyerSchema,
	cents,
});

export type ChristmasBudgetResult =
	| { readonly kind: "saved"; readonly same: boolean }
	| { readonly kind: "refused" | "closed"; readonly message: string };

export const christmasBudgetResultSchema: z.ZodType<ChristmasBudgetResult> = z.union([
	z.object({ kind: z.literal("saved"), same: z.boolean() }),
	z.object({ kind: z.enum(["refused", "closed"]), message: z.string() }),
]);

export interface ChristmasCloseBody {
	readonly requestId: string;
	readonly year: number;
}

export const christmasCloseBodySchema: z.ZodType<ChristmasCloseBody> = z.strictObject({
	requestId: z.string().min(1).max(50),
	year: yearSchema,
});

export type ChristmasCloseResult =
	| {
			readonly kind: "closed";
			readonly keptCount: number;
			readonly archivedCount: number;
			readonly words: string;
	  }
	| { readonly kind: "already"; readonly message: string };

export const christmasCloseResultSchema: z.ZodType<ChristmasCloseResult> = z.union([
	z.object({
		kind: z.literal("closed"),
		keptCount: z.number().int().min(0),
		archivedCount: z.number().int().min(0),
		words: z.string(),
	}),
	z.object({ kind: z.literal("already"), message: z.string() }),
]);
