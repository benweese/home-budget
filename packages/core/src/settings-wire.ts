/**
 * The Settings editor on the wire (MR-121): the snapshot the page reads, the save request and what it answers. A refused save
 * carries the same per-field words as `settingFormCheck`, because the Worker runs that check again on its own rows; a refusal,
 * a stale save and a question to confirm are answers, not errors.
 */

import { z } from "zod";
import { isIsoDate, type IsoDate } from "./dates.ts";
import type {
	SettingChoice,
	SettingConfirm,
	SettingFormField,
	SettingRecord,
	SettingRowFact,
	SettingsSnapshot,
} from "./settings-page.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const day = z.custom<IsoDate>((value) => typeof value === "string" && isIsoDate(value), {
	error: "Not a YYYY-MM-DD day.",
});

const choiceSchema: z.ZodType<SettingChoice> = z.object({ value: z.string(), label: z.string() });

const rowSchema: z.ZodType<SettingRowFact> = z.object({
	effectiveFrom: day,
	value: z.string(),
	label: z.string(),
});

const recordSchema: z.ZodType<SettingRecord> = z.object({
	key: z.string(),
	version: z.string(),
	rows: z.array(rowSchema),
});

/** Checks the answer of `GET /api/settings/snapshot` (admin only, like every settings route). */
export const settingsSnapshotSchema: z.ZodType<SettingsSnapshot> = z.object({
	today: day,
	timeZone: z.string(),
	people: z.array(choiceSchema),
	settings: z.array(recordSchema),
	other: z.array(z.string()),
});

/** The body of a save (the key is in the path). */
export interface SettingSaveBody {
	/** The press's id, so a retry writes once. */
	readonly requestId: string;
	/** The value as typed (the Worker works out what is stored). */
	readonly value: string;
	readonly effectiveFrom: string;
	/** The stamp of the key's rows the page was shown. */
	readonly expected: string;
	/** The person answered the question the first try asked (going live). */
	readonly confirmed?: boolean;
}

/** Checks the body of `PUT /api/settings/:key`. */
export const settingSaveBodySchema: z.ZodType<SettingSaveBody> = z
	.object({
		// The id is kept in the audit line; keep it short enough for any id field.
		requestId: z.string().min(1).max(100),
		// The longest value is the tag-spelling JSON (2000 characters); a little more is still refused in words by the check.
		value: z.string().max(4000),
		effectiveFrom: z.string().max(20),
		expected: z.string().min(1).max(40),
		confirmed: z.exactOptional(z.boolean()),
	})
	.strict();

/** The body of turning an optional key off from a day (the key is in the path). */
export interface SettingOffBody {
	readonly requestId: string;
	readonly effectiveFrom: string;
	readonly expected: string;
}

/** Checks the body of `POST /api/settings/:key/off`. */
export const settingOffBodySchema: z.ZodType<SettingOffBody> = z
	.object({
		requestId: z.string().min(1).max(100),
		effectiveFrom: z.string().max(20),
		expected: z.string().min(1).max(40),
	})
	.strict();

/** The body of editing a waiting row's value (the key and the row's day are in the path). */
export interface SettingEditBody {
	readonly requestId: string;
	readonly value: string;
	readonly expected: string;
	readonly confirmed?: boolean;
}

/** Checks the body of `PUT /api/settings/:key/:day`. */
export const settingEditBodySchema: z.ZodType<SettingEditBody> = z
	.object({
		requestId: z.string().min(1).max(100),
		value: z.string().max(4000),
		expected: z.string().min(1).max(40),
		confirmed: z.exactOptional(z.boolean()),
	})
	.strict();

/** The body of removing a waiting row (the key and the row's day are in the path). */
export interface SettingRemoveBody {
	readonly requestId: string;
	readonly expected: string;
}

/** Checks the body of `POST /api/settings/:key/:day/remove`. */
export const settingRemoveBodySchema: z.ZodType<SettingRemoveBody> = z
	.object({
		requestId: z.string().min(1).max(100),
		expected: z.string().min(1).max(40),
	})
	.strict();

const FIELDS = ["value", "effectiveFrom"] as const satisfies readonly SettingFormField[];

/** A save's answer; a refusal or a question to confirm writes nothing. */
export type SettingSaveResult =
	| { readonly kind: "saved"; readonly key: string; readonly effectiveFrom: IsoDate }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<SettingFormField, string>>>;
			readonly first: SettingFormField;
	  }
	/** Someone changed the key since the page was shown. */
	| { readonly kind: "stale"; readonly message: string }
	/** The change needs the person's yes first (nothing was written). */
	| { readonly kind: "confirm"; readonly confirm: SettingConfirm }
	/** Not a key this page changes (unknown, or the sealed connection). */
	| { readonly kind: "unknown"; readonly message: string };

const confirmSchema: z.ZodType<SettingConfirm> = z.object({ title: z.string(), lines: z.array(z.string()) });

/** Checks a {@link SettingSaveResult}. */
export const settingSaveResultSchema: z.ZodType<SettingSaveResult> = z.union([
	z.object({ kind: z.literal("saved"), key: z.string(), effectiveFrom: day }),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(z.enum(FIELDS), z.string()),
		first: z.enum(FIELDS),
	}),
	z.object({ kind: z.literal("stale"), message: z.string() }),
	z.object({ kind: z.literal("confirm"), confirm: confirmSchema }),
	z.object({ kind: z.literal("unknown"), message: z.string() }),
]);

/** An edit's answer: a save's, or "gone" (the row isn't waiting for a later day: removed by someone, or it has started). */
export type SettingEditResult = SettingSaveResult | { readonly kind: "gone"; readonly message: string };

/** Checks a {@link SettingEditResult}. */
export const settingEditResultSchema: z.ZodType<SettingEditResult> = z.union([
	settingSaveResultSchema,
	z.object({ kind: z.literal("gone"), message: z.string() }),
]);

/** A remove's answer. Nothing is deleted: the row is archived. */
export type SettingRemoveResult =
	| { readonly kind: "removed"; readonly key: string; readonly effectiveFrom: IsoDate }
	| { readonly kind: "stale"; readonly message: string }
	| { readonly kind: "gone"; readonly message: string }
	| { readonly kind: "unknown"; readonly message: string };

/** Checks a {@link SettingRemoveResult}. */
export const settingRemoveResultSchema: z.ZodType<SettingRemoveResult> = z.union([
	z.object({ kind: z.literal("removed"), key: z.string(), effectiveFrom: day }),
	z.object({ kind: z.literal("stale"), message: z.string() }),
	z.object({ kind: z.literal("gone"), message: z.string() }),
	z.object({ kind: z.literal("unknown"), message: z.string() }),
]);
