/**
 * Sale events on the wire (MR-440 to MR-443): the section's page (the view every signed-in person reads, and for the admin what the
 * form checks against), the write request and what it answers. A refused save carries the same per-field words as
 * `saleEventFormCheck`, because the Worker runs the same check on its own rows; a refusal, a stale row and a row that is gone are
 * answers, not errors.
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "./dates.ts";
import type { PickerTag, TagWord } from "./defined-tags.ts";
import {
	SALE_EVENT_LIMITS,
	type SaleEvent,
	type SaleEventContext,
	type SaleEventField,
	type SaleEventFields,
	type SaleEventRow,
	type SaleEventsView,
	type SaleEventSaveRequest,
} from "./sale-events.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const isoDateSchema: z.ZodType<IsoDate> = z.string().refine(isIsoDate, { error: "Not a YYYY-MM-DD day." });
const cents = z.number().int().min(0).max(SALE_EVENT_LIMITS.maxCents);

const fieldsSchema: z.ZodType<SaleEventFields> = z.object({
	name: z.string(),
	tag: z.string(),
	start: isoDateSchema,
	end: isoDateSchema,
	budgetCents: cents,
});

const rowSchema: z.ZodType<SaleEventRow> = z.object({
	id: z.string(),
	name: z.string(),
	tagText: z.string(),
	status: z.enum(["upcoming", "active", "closed"]),
	statusText: z.string(),
	datesText: z.string(),
	budgetCents: cents,
	spentCents: z.number().int().min(0),
	remainingCents: z.number().int(),
	over: z.boolean(),
	usedPercent: z.number().int().min(0).max(100),
	lineCount: z.number().int().min(0),
	figuresText: z.string(),
	spentText: z.string(),
	warningText: z.exactOptional(z.string()),
	leftoverText: z.exactOptional(z.string()),
	fields: fieldsSchema,
	basis: z.string(),
});

const viewSchema: z.ZodType<SaleEventsView> = z.object({
	state: z.enum(["empty", "ok"]),
	canEdit: z.boolean(),
	rows: z.array(rowSchema),
	emptyText: z.exactOptional(z.string()),
});

const eventSchema: z.ZodType<SaleEvent> = z.object({
	id: z.string(),
	name: z.string(),
	tag: z.string(),
	start: isoDateSchema,
	end: isoDateSchema,
	budgetCents: cents,
});

const wordSchema: z.ZodType<TagWord> = z.object({
	tag: z.string(),
	kind: z.enum(["envelope", "fund", "owner", "debt", "hidden"]),
});

const pickerSchema: z.ZodType<PickerTag> = z.object({
	id: z.string(),
	name: z.string(),
	label: z.string(),
	archived: z.boolean(),
});

const contextSchema: z.ZodType<SaleEventContext> = z.object({
	events: z.array(eventSchema),
	words: z.array(wordSchema),
	defined: z.array(pickerSchema),
});

/** What the section reads: the view for the person, and (the admin only) what the form checks against. */
export interface SaleEventsPage {
	readonly view: SaleEventsView;
	readonly form?: SaleEventContext;
}

/** Checks the answer of `GET /api/sale-events` (both people). */
export const saleEventsPageSchema: z.ZodType<SaleEventsPage> = z.object({
	view: viewSchema,
	form: z.exactOptional(contextSchema),
});

/** A save: the event's fields and the press's id, so a retry writes once. */
export interface SaleEventSaveBody extends SaleEventSaveRequest {
	readonly requestId: string;
}

/** Checks the body of `POST /api/sale-events` (admin only, MR-443). */
export const saleEventSaveBodySchema: z.ZodType<SaleEventSaveBody> = z.strictObject({
	// A new row's id is made from this one (the Worker adds a prefix), and an id is at most 64 characters long.
	requestId: z.string().min(1).max(50),
	id: z.exactOptional(z.string().min(1).max(100)),
	basis: z.exactOptional(z.string().min(1).max(500)),
	name: z.string().max(SALE_EVENT_LIMITS.name * 4),
	tag: z.string().max(100),
	start: z.string().max(10),
	end: z.string().max(10),
	budgetCents: z
		.number()
		.int()
		.min(0)
		.max(SALE_EVENT_LIMITS.maxCents * 2),
});

const FIELDS = ["name", "tag", "start", "end", "budget"] as const satisfies readonly SaleEventField[];
const fieldSchema = z.enum(FIELDS);

/** A save's answer. A refusal, a stale row and a missing row are answers, not errors. */
export type SaleEventSaveResult =
	| { readonly kind: "saved"; readonly id: string; readonly change: "created" | "edited" | "same" }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<SaleEventField, string>>>;
			readonly first: SaleEventField;
	  }
	| { readonly kind: "stale"; readonly message: string }
	| { readonly kind: "gone"; readonly message: string };

/** Checks a {@link SaleEventSaveResult}. */
export const saleEventSaveResultSchema: z.ZodType<SaleEventSaveResult> = z.union([
	z.object({ kind: z.literal("saved"), id: z.string(), change: z.enum(["created", "edited", "same"]) }),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(fieldSchema, z.string()),
		first: fieldSchema,
	}),
	z.object({ kind: z.literal("stale"), message: z.string() }),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);
