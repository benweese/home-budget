/**
 * The Recurring items page on the wire (MR-124): the snapshot the page reads, the write requests (save, end, remove) and what
 * they answer. A refused save carries the same per-field words as `recurringFormCheck`, because the Worker runs the same
 * check on its own rows; a refusal, a stale page and an item that is gone are answers, not errors.
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "./dates.ts";
import type { Schedule } from "./schedule.ts";
import {
	RECURRING_ITEM_KINDS,
	RECURRING_MAX_CENTS,
	RECURRING_NAME_MAX,
	type RecurringFormField,
	type RecurringRecord,
	type RecurringSaveRequest,
	type RecurringSnapshot,
} from "./recurring-page.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const opt = z.exactOptional;

const day: z.ZodType<IsoDate> = z.string().refine(isIsoDate, { error: "Not a YYYY-MM-DD day." });

const weekdaySchema = z.union([
	z.literal(0),
	z.literal(1),
	z.literal(2),
	z.literal(3),
	z.literal(4),
	z.literal(5),
	z.literal(6),
]);

const scheduleBase = {
	every: z.number().int().min(1).max(999),
	start: day,
	end: opt(day),
	shift: z.enum(["before", "after", "none"]),
};

const recurringScheduleSchema: z.ZodType<Schedule> = z.union([
	z.strictObject({ ...scheduleBase, unit: z.literal("week"), weekday: weekdaySchema }),
	z.strictObject({
		...scheduleBase,
		unit: z.enum(["month", "year"]),
		day: z.union([z.number().int().min(1).max(31), z.literal("last")]),
	}),
]);

const kindSchema = z.enum(RECURRING_ITEM_KINDS);
const paycheckSchema = z.enum(["paycheck", "mortgage paycheck"]);
const cents = z.number().int().min(-RECURRING_MAX_CENTS).max(RECURRING_MAX_CENTS);

const recordSchema: z.ZodType<RecurringRecord> = z.object({
	id: z.string(),
	name: z.string(),
	amountCents: z.number().int(),
	kind: kindSchema,
	paycheck: opt(paycheckSchema),
	schedule: recurringScheduleSchema,
	entriesAhead: z.number().int().min(0),
	setAside: opt(z.boolean()),
});

/** Checks the answer of `GET /api/recurring/snapshot` (admin only, like every recurring route). */
export const recurringSnapshotSchema: z.ZodType<RecurringSnapshot> = z.object({
	today: day,
	items: z.array(recordSchema),
});

/** A save: the item's fields and the press's id, so a retry writes once. */
export interface RecurringSaveBody extends RecurringSaveRequest {
	readonly requestId: string;
}

/** Checks the body of `POST /api/recurring` (adds or changes an item). */
export const recurringSaveBodySchema: z.ZodType<RecurringSaveBody> = z.strictObject({
	// A new row's id is made from this one (the Worker adds a prefix), and an id is at most 64 characters long.
	requestId: z.string().min(1).max(50),
	id: opt(z.string().min(1).max(100)),
	basis: opt(z.string().min(1).max(500)),
	name: z.string().max(RECURRING_NAME_MAX * 2),
	amountCents: cents,
	kind: kindSchema,
	paycheck: opt(paycheckSchema),
	schedule: recurringScheduleSchema,
});

/** Ending an item: the row is named in the path. `on: null` clears the last day (no end). */
export interface RecurringEndBody {
	readonly requestId: string;
	readonly basis: string;
	readonly on: IsoDate | null;
}

/** Checks the body of `POST /api/recurring/:id/end`. */
export const recurringEndBodySchema: z.ZodType<RecurringEndBody> = z.strictObject({
	requestId: z.string().min(1).max(100),
	basis: z.string().min(1).max(500),
	on: day.nullable(),
});

/** Removing an item: the row is named in the path. */
export interface RecurringRemoveBody {
	readonly requestId: string;
	readonly basis: string;
}

/** Checks the body of `POST /api/recurring/:id/remove`. */
export const recurringRemoveBodySchema: z.ZodType<RecurringRemoveBody> = z.strictObject({
	requestId: z.string().min(1).max(100),
	basis: z.string().min(1).max(500),
});

const FIELDS = [
	"name",
	"amount",
	"kind",
	"paycheck",
	"unit",
	"every",
	"weekday",
	"day",
	"shift",
	"start",
	"effective",
	"end",
] as const satisfies readonly RecurringFormField[];
const fieldSchema = z.enum(FIELDS);

/** What a save did: a new row, a change in place, a new rule (the old row ended), or nothing (nothing was different). */
export type RecurringChange = "created" | "edited" | "changed" | "same";

/** A save's answer. A refusal, a stale page and a missing item are answers, not errors. */
export type RecurringSaveResult =
	| {
			readonly kind: "saved";
			readonly id: string;
			readonly change: RecurringChange;
			/** For a new rule: the last day of the old row. */
			readonly endedOn?: IsoDate;
	  }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<RecurringFormField, string>>>;
			readonly first: RecurringFormField;
	  }
	/** The item changed since the page read it. */
	| { readonly kind: "stale"; readonly message: string }
	/** The item isn't there any more. */
	| { readonly kind: "gone"; readonly message: string };

/** Checks a {@link RecurringSaveResult} on the way back to the app. */
export const recurringSaveResultSchema: z.ZodType<RecurringSaveResult> = z.union([
	z.object({
		kind: z.literal("saved"),
		id: z.string(),
		change: z.enum(["created", "edited", "changed", "same"]),
		endedOn: opt(day),
	}),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(fieldSchema, z.string()),
		first: fieldSchema,
	}),
	z.object({ kind: z.literal("stale"), message: z.string() }),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);

/** What setting or clearing an item's last day answers. */
export type RecurringEndResult =
	/** `on` is the last day now, or null when the item has no last day. */
	| { readonly kind: "ended"; readonly on: IsoDate | null; readonly same: boolean }
	| { readonly kind: "refused"; readonly message: string }
	| { readonly kind: "stale"; readonly message: string }
	| { readonly kind: "gone"; readonly message: string };

/** Checks a {@link RecurringEndResult}. */
export const recurringEndResultSchema: z.ZodType<RecurringEndResult> = z.union([
	z.object({ kind: z.literal("ended"), on: day.nullable(), same: z.boolean() }),
	z.object({ kind: z.literal("refused"), message: z.string() }),
	z.object({ kind: z.literal("stale"), message: z.string() }),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);

/** What a remove answers. */
export type RecurringRemoveResult =
	| { readonly kind: "removed" }
	| { readonly kind: "stale"; readonly message: string }
	| { readonly kind: "gone"; readonly message: string };

/** Checks a {@link RecurringRemoveResult}; the Worker also uses it to replay a repeated request. */
export const recurringRemoveResultSchema: z.ZodType<RecurringRemoveResult> = z.union([
	z.object({ kind: z.literal("removed") }),
	z.object({ kind: z.literal("stale"), message: z.string() }),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);
