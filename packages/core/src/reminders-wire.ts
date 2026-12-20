/**
 * The Reminders page on the wire (MR-471): the list, the write requests (save, tick, remove) and what they answer. A refused save
 * carries the same per-field words as `reminderFormCheck`, because the Worker runs the same check on its own rows; a refusal, a stale
 * page and a row that is gone are answers, not errors.
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "./dates.ts";
import {
	REMINDER_FIELD_ORDER,
	REMINDER_TEXT_MAX,
	type Reminder,
	type ReminderField,
	type ReminderSaveRequest,
	type RemindersData,
} from "./reminders.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const isoDay = z.custom<IsoDate>((value) => typeof value === "string" && isIsoDate(value), {
	error: "Not a real day.",
});

/** A stored reminder on the wire. */
export const reminderSchema: z.ZodType<Reminder> = z.object({
	id: z.string().min(1).max(64),
	text: z
		.string()
		.min(1)
		.max(REMINDER_TEXT_MAX * 2),
	date: isoDay,
	done: z.boolean(),
	createdBy: z.string().min(1).max(64),
});

export const remindersDataSchema: z.ZodType<RemindersData> = z.object({
	today: isoDay,
	reminders: z.array(reminderSchema),
});

/** A save: the row's fields and the press's id, so a retry writes once. */
export interface ReminderSaveBody extends ReminderSaveRequest {
	readonly requestId: string;
}

export const reminderSaveBodySchema: z.ZodType<ReminderSaveBody> = z.strictObject({
	// A new row's id is made from this one (the Worker adds a prefix), and an id is at most 64 characters long.
	requestId: z.string().min(1).max(50),
	id: z.exactOptional(z.string().min(1).max(64)),
	basis: z.exactOptional(z.string().min(1).max(1_000)),
	text: z.string().max(REMINDER_TEXT_MAX * 2),
	date: isoDay,
});

const fieldSchema = z.enum(REMINDER_FIELD_ORDER as [ReminderField, ...ReminderField[]]);

export type ReminderChange = "created" | "edited" | "same";

export type ReminderSaveResult =
	| { readonly kind: "saved"; readonly id: string; readonly change: ReminderChange }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<ReminderField, string>>>;
			readonly first: ReminderField;
	  }
	| { readonly kind: "stale" | "gone" | "full"; readonly message: string };

export const reminderSaveResultSchema: z.ZodType<ReminderSaveResult> = z.union([
	z.object({ kind: z.literal("saved"), id: z.string(), change: z.enum(["created", "edited", "same"]) }),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(fieldSchema, z.string()),
		first: fieldSchema,
	}),
	z.object({ kind: z.enum(["stale", "gone", "full"]), message: z.string() }),
]);

/** Tick a reminder off (`done` true) or put it back (false). */
export interface ReminderDoneBody {
	readonly requestId: string;
	readonly done: boolean;
}

export const reminderDoneBodySchema: z.ZodType<ReminderDoneBody> = z.strictObject({
	requestId: z.string().min(1).max(50),
	done: z.boolean(),
});

export type ReminderDoneResult =
	| { readonly kind: "done"; readonly done: boolean; readonly changed: boolean }
	| { readonly kind: "gone"; readonly message: string };

export const reminderDoneResultSchema: z.ZodType<ReminderDoneResult> = z.union([
	z.object({ kind: z.literal("done"), done: z.boolean(), changed: z.boolean() }),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);

export interface ReminderRemoveBody {
	readonly requestId: string;
}

export const reminderRemoveBodySchema: z.ZodType<ReminderRemoveBody> = z.strictObject({
	requestId: z.string().min(1).max(50),
});

export type ReminderRemoveResult =
	{ readonly kind: "removed" } | { readonly kind: "gone"; readonly message: string };

export const reminderRemoveResultSchema: z.ZodType<ReminderRemoveResult> = z.union([
	z.object({ kind: z.literal("removed") }),
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);
