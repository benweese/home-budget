/**
 * The Planned costs page on the wire (MR-430): the write requests (save, remove) and what they answer. A refused save carries the same
 * per-field words as `plannedFormCheck`, because the Worker runs the same check on its own rows; a refusal, a stale page, a row that is
 * gone, a row that isn't yours and a full list are answers, not errors. The page's snapshot is in `wire.ts` (it holds Partner's).
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "./dates.ts";
import {
	PLANNED_EVENT_MAX,
	PLANNED_FIELD_ORDER,
	PLANNED_NAME_MAX,
	type PlannedCost,
	type PlannedField,
	type PlannedSaveRequest,
} from "./planned-costs.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const isoDay = z.custom<IsoDate>((value) => typeof value === "string" && isIsoDate(value), {
	error: "Not a real day.",
});

/** A stored planned cost on the wire. */
export const plannedCostSchema: z.ZodType<PlannedCost> = z.object({
	id: z.string().min(1).max(64),
	name: z
		.string()
		.min(1)
		.max(PLANNED_NAME_MAX * 2),
	amountCents: z.number().int().min(1),
	kind: z.enum(["need", "want"]),
	date: z.exactOptional(isoDay),
	event: z.exactOptional(
		z
			.string()
			.min(1)
			.max(PLANNED_EVENT_MAX * 2),
	),
	addedBy: z.string().min(1).max(64),
});

/** A save: the row's fields and the press's id, so a retry writes once. */
export interface PlannedSaveBody extends PlannedSaveRequest {
	readonly requestId: string;
}

/** The request that adds or edits a planned cost. */
export const plannedSaveBodySchema: z.ZodType<PlannedSaveBody> = z.strictObject({
	// A new row's id is made from this one (the Worker adds a prefix), and an id is at most 64 characters long.
	requestId: z.string().min(1).max(50),
	id: z.exactOptional(z.string().min(1).max(64)),
	basis: z.exactOptional(z.string().min(1).max(1_000)),
	name: z.string().max(PLANNED_NAME_MAX * 2),
	// The same bound as MAX_REQUEST_CENTS in wire.ts (which re-exports this file, so it can't be imported back); core's check gives the friendly refusal above $1,000,000.00.
	amountCents: z.number().int().max(1_000_000_000),
	kind: z.enum(["need", "want"]),
	date: z.union([isoDay, z.null()]),
	event: z.union([z.string().max(PLANNED_EVENT_MAX * 2), z.null()]),
});

/** The request that removes one. */
export interface PlannedRemoveBody {
	readonly requestId: string;
	readonly basis: string;
}

/** {@link PlannedRemoveBody} on the wire. */
export const plannedRemoveBodySchema: z.ZodType<PlannedRemoveBody> = z.strictObject({
	requestId: z.string().min(1).max(50),
	basis: z.string().min(1).max(1_000),
});

const fieldSchema = z.enum(PLANNED_FIELD_ORDER as [PlannedField, ...PlannedField[]]);

/** What a successful save did. */
export type PlannedChange = "created" | "edited" | "same";

/** How a save went. */
export type PlannedSaveResult =
	| { readonly kind: "saved"; readonly id: string; readonly change: PlannedChange }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<PlannedField, string>>>;
			readonly first: PlannedField;
	  }
	| { readonly kind: "stale" | "gone" | "not yours" | "full"; readonly message: string };

/** {@link PlannedSaveResult} on the wire. */
export const plannedSaveResultSchema: z.ZodType<PlannedSaveResult> = z.union([
	z.object({ kind: z.literal("saved"), id: z.string(), change: z.enum(["created", "edited", "same"]) }),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(fieldSchema, z.string()),
		first: fieldSchema,
	}),
	z.object({ kind: z.enum(["stale", "gone", "not yours", "full"]), message: z.string() }),
]);

/** How a removal went. */
export type PlannedRemoveResult =
	| { readonly kind: "removed"; readonly same: boolean }
	| { readonly kind: "stale" | "gone" | "not yours"; readonly message: string };

/** {@link PlannedRemoveResult} on the wire. */
export const plannedRemoveResultSchema: z.ZodType<PlannedRemoveResult> = z.union([
	z.object({ kind: z.literal("removed"), same: z.boolean() }),
	z.object({ kind: z.enum(["stale", "gone", "not yours"]), message: z.string() }),
]);
