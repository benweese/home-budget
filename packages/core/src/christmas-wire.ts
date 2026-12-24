/**
 * The Christmas page on the wire (MR-491): what `GET /api/christmas` answers and what the four writes send and answer. The rules are in
 * `christmas.ts`; a refusal, a stale page, a gift that is gone, a closed year and a full list are answers (200), not errors.
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "./dates.ts";
import {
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
	CHRISTMAS_STORE_MAX,
	type ChristmasSaveRequest,
} from "./christmas.ts";
import {
	CHRISTMAS_BUYER_NAME_MAX,
	type ChristmasBuyerField,
	type ChristmasBuyerInfo,
} from "./christmas-buyers.ts";
import {
	CHRISTMAS_DELIVERIES,
	CHRISTMAS_LISTS,
	type ChristmasCard,
	type ChristmasEntry,
	type ChristmasList,
	type ChristmasPerson,
	type ChristmasPlanItem,
} from "./christmas-entry.ts";
import { CHRISTMAS_LINK_MAX, CHRISTMAS_LINKS_MAX } from "./christmas-links.ts";
import {
	CHRISTMAS_ADDRESS_MAX,
	CHRISTMAS_CARD_NAME_MAX,
	CHRISTMAS_ENTRY_FIELD_ORDER,
	CHRISTMAS_WHAT_MAX,
	type ChristmasEntryField,
} from "./christmas-lists.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const isoDay = z.custom<IsoDate>((value) => typeof value === "string" && isIsoDate(value), {
	error: "Not a real day.",
});
// Buyers are a list the admin keeps: an id, checked against the list by core.
const buyerSchema = z.string().min(1).max(64);
const yearSchema = z.number().int().min(CHRISTMAS_FIRST_YEAR).max(CHRISTMAS_LAST_YEAR);
// The same bound as MAX_REQUEST_CENTS in wire.ts (which re-exports this file, so it can't be imported back).
const cents = z.number().int().min(0).max(1_000_000_000);
const idSchema = z.string().min(1).max(64);
const linksSchema = z.array(z.string().max(CHRISTMAS_LINK_MAX)).max(CHRISTMAS_LINKS_MAX);
// A basis holds the fields it was made from, the links included.
const basisSchema = z.string().min(1).max(40_000);
const fieldSchema = z.enum(CHRISTMAS_FIELD_ORDER);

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
	links: linksSchema,
	plannedCents: z.exactOptional(cents),
	actualCents: z.exactOptional(cents),
	buyer: z.exactOptional(buyerSchema),
	store: z.exactOptional(
		z
			.string()
			.min(1)
			.max(CHRISTMAS_STORE_MAX * 2),
	),
	purchasedOn: z.exactOptional(isoDay),
	wrapped: z.boolean(),
	sent: z.boolean(),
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

const personSchema: z.ZodType<ChristmasPerson> = z.object({
	id: idSchema,
	year: yearSchema,
	name: z
		.string()
		.min(1)
		.max(CHRISTMAS_RECIPIENT_MAX * 2),
});

// Stored text, with room for letters outside the Basic Multilingual Plane (two code units each).
const stored = (max: number) =>
	z
		.string()
		.min(1)
		.max(max * 2);
const deliverySchema = z.enum(CHRISTMAS_DELIVERIES);
const daySchema = z.number().int().min(1).max(31);
const timeSchema = z.string().regex(/^\d{2}:\d{2}$/);

const cardSchema: z.ZodType<ChristmasCard> = z.object({
	id: idSchema,
	name: stored(CHRISTMAS_CARD_NAME_MAX),
	delivery: deliverySchema,
	address: z.exactOptional(stored(CHRISTMAS_ADDRESS_MAX)),
	fromBuyer: z.exactOptional(buyerSchema),
	note: z.exactOptional(stored(CHRISTMAS_NOTE_MAX)),
	sentYear: z.exactOptional(yearSchema),
});

const planSchema: z.ZodType<ChristmasPlanItem> = z.object({
	id: idSchema,
	year: yearSchema,
	day: daySchema,
	time: z.exactOptional(timeSchema),
	what: stored(CHRISTMAS_WHAT_MAX),
	done: z.boolean(),
});

const buyerInfoSchema: z.ZodType<ChristmasBuyerInfo> = z.object({
	id: z.string().min(1).max(64),
	name: z
		.string()
		.min(1)
		.max(CHRISTMAS_BUYER_NAME_MAX * 2),
	tag: z.exactOptional(z.string().min(1).max(60)),
	archived: z.boolean(),
});

/** What the page reads for one season. */
export const christmasDataSchema: z.ZodType<ChristmasData> = z.object({
	today: isoDay,
	year: yearSchema,
	years: z.array(yearSchema).max(200),
	closedOn: z.exactOptional(isoDay),
	gifts: z.array(christmasGiftSchema).max(1_000),
	people: z.array(personSchema).max(1_000),
	cards: z.array(cardSchema).max(1_000),
	plans: z.array(planSchema).max(1_000),
	budgets: z.array(budgetSchema).max(100),
	funds: z.array(fundSchema).max(200),
	buyers: z.array(buyerInfoSchema).max(100),
	tagged: z.exactOptional(z.record(z.string(), z.number().int().min(0))),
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
	basis: z.exactOptional(basisSchema),
	year: yearSchema,
	recipient: z.string().max(CHRISTMAS_RECIPIENT_MAX * 2),
	item: z.string().max(CHRISTMAS_ITEM_MAX * 2),
	// Longer than core allows, so a bad address comes back as core's words on the field, not as a bare 400.
	links: z.array(z.string().max(CHRISTMAS_LINK_MAX * 2)).max(CHRISTMAS_LINKS_MAX * 2),
	plannedCents: z.union([cents, z.null()]),
	actualCents: z.union([cents, z.null()]),
	buyer: z.union([buyerSchema, z.null()]),
	store: z.union([z.string().max(CHRISTMAS_STORE_MAX * 2), z.null()]),
	purchasedOn: z.union([isoDay, z.null()]),
	wrapped: z.boolean(),
	sent: z.boolean(),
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
	basis: basisSchema,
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

// ---------------------------------------------------------------------------------------------------------------
// The other lists (MR-498)

const listSchema = z.enum(CHRISTMAS_LISTS);
const entryFieldSchema = z.enum(CHRISTMAS_ENTRY_FIELD_ORDER);
// Longer than core allows, so too long a text comes back as core's words on the field, not as a bare 400.
const typed = z.string().max(400);
const orNone = z.union([typed, z.null()]);

const entrySchema: z.ZodType<ChristmasEntry> = z.discriminatedUnion("list", [
	z.strictObject({ list: z.literal("person"), name: typed }),
	z.strictObject({
		list: z.literal("card"),
		name: typed,
		delivery: deliverySchema,
		address: orNone,
		fromBuyer: z.union([buyerSchema, z.null()]),
		note: orNone,
		sent: z.boolean(),
	}),
	z.strictObject({
		list: z.literal("plan"),
		day: daySchema,
		time: z.union([z.string().max(10), z.null()]),
		what: typed,
		done: z.boolean(),
	}),
]);

export interface ChristmasEntryBody {
	readonly requestId: string;
	readonly id?: string;
	readonly basis?: string;
	readonly year: number;
	readonly entry: ChristmasEntry;
}

export const christmasEntryBodySchema: z.ZodType<ChristmasEntryBody> = z.strictObject({
	requestId: z.string().min(1).max(50),
	id: z.exactOptional(idSchema),
	basis: z.exactOptional(basisSchema),
	year: yearSchema,
	entry: entrySchema,
});

export type ChristmasEntryResult =
	| { readonly kind: "saved"; readonly id: string; readonly change: "created" | "edited" | "same" }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<ChristmasEntryField, string>>>;
			readonly first: ChristmasEntryField;
	  }
	| { readonly kind: "stale" | "gone" | "closed" | "full"; readonly message: string };

export const christmasEntryResultSchema: z.ZodType<ChristmasEntryResult> = z.union([
	z.object({ kind: z.literal("saved"), id: z.string(), change: z.enum(["created", "edited", "same"]) }),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(entryFieldSchema, z.string()),
		first: entryFieldSchema,
	}),
	z.object({ kind: z.enum(["stale", "gone", "closed", "full"]), message: z.string() }),
]);

export interface ChristmasEntryRemoveBody {
	readonly requestId: string;
	readonly list: ChristmasList;
	readonly year: number;
	readonly basis: string;
}

export const christmasEntryRemoveBodySchema: z.ZodType<ChristmasEntryRemoveBody> = z.strictObject({
	requestId: z.string().min(1).max(50),
	list: listSchema,
	year: yearSchema,
	basis: basisSchema,
});

export type ChristmasEntryRemoveResult =
	| { readonly kind: "removed" }
	| { readonly kind: "stale" | "gone" | "closed" | "refused"; readonly message: string };

export const christmasEntryRemoveResultSchema: z.ZodType<ChristmasEntryRemoveResult> = z.union([
	z.object({ kind: z.literal("removed") }),
	z.object({ kind: z.enum(["stale", "gone", "closed", "refused"]), message: z.string() }),
]);

// ---------------------------------------------------------------------------------------------------------------
// The buyer list (MR-560 to MR-562), the admin's to change

const buyerFieldSchema = z.enum(["name", "tag"]);

export interface ChristmasBuyerBody {
	readonly requestId: string;
	readonly id?: string;
	readonly basis?: string;
	readonly name: string;
	readonly tag: string | null;
}

export const christmasBuyerBodySchema: z.ZodType<ChristmasBuyerBody> = z.strictObject({
	requestId: z.string().min(1).max(50),
	id: z.exactOptional(idSchema),
	basis: z.exactOptional(basisSchema),
	name: typed,
	tag: orNone,
});

export type ChristmasBuyerResult =
	| {
			readonly kind: "saved";
			readonly id: string;
			readonly change: "created" | "edited" | "same";
			readonly warnings: readonly string[];
	  }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<ChristmasBuyerField, string>>>;
			readonly first: ChristmasBuyerField;
	  }
	| { readonly kind: "stale" | "gone" | "full"; readonly message: string };

export const christmasBuyerResultSchema: z.ZodType<ChristmasBuyerResult> = z.union([
	z.object({
		kind: z.literal("saved"),
		id: z.string(),
		change: z.enum(["created", "edited", "same"]),
		warnings: z.array(z.string()),
	}),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(buyerFieldSchema, z.string()),
		first: buyerFieldSchema,
	}),
	z.object({ kind: z.enum(["stale", "gone", "full"]), message: z.string() }),
]);

export interface ChristmasBuyerArchiveBody {
	readonly requestId: string;
	readonly basis: string;
	/** True removes the buyer; false restores it. */
	readonly archived: boolean;
}

export const christmasBuyerArchiveBodySchema: z.ZodType<ChristmasBuyerArchiveBody> = z.strictObject({
	requestId: z.string().min(1).max(50),
	basis: basisSchema,
	archived: z.boolean(),
});

export type ChristmasBuyerArchiveResult =
	{ readonly kind: "saved" } | { readonly kind: "stale" | "gone"; readonly message: string };

export const christmasBuyerArchiveResultSchema: z.ZodType<ChristmasBuyerArchiveResult> = z.union([
	z.object({ kind: z.literal("saved") }),
	z.object({ kind: z.enum(["stale", "gone"]), message: z.string() }),
]);
