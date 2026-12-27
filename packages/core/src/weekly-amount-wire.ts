/**
 * Changing a weekly envelope's amount on the wire (MR-183): the request and what it answers. A refused form carries the same
 * per-field words as `weeklyAmountCheck`, because the Worker runs that check again on its own rows; a refusal, a stale save and
 * "not for this person" are answers, not errors.
 */

import { z } from "zod";
import type { WeeklyAmountField, WeeklyLater, WeeklyStart } from "./weekly-amount.ts";
import { WEEKLY_MAX_CENTS, WEEKLY_STARTS } from "./weekly-amount.ts";
import { isIsoDate, type IsoDate } from "./dates.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const isoDateSchema: z.ZodType<IsoDate> = z.string().refine(isIsoDate, { error: "Not a YYYY-MM-DD day." });

/** The next change that has not started yet, as a snapshot row carries it. */
export const weeklyLaterSchema: z.ZodType<WeeklyLater> = z.object({
	from: isoDateSchema,
	cents: z.number().int().min(0),
});

/** The press's id (a retry writes once), the version the page was showing, and the change. */
export interface WeeklyAmountBody {
	readonly requestId: string;
	readonly version: number;
	readonly cents: number;
	readonly start: WeeklyStart;
}

/** Checks the body of `PUT /api/envelopes/:id/weekly-amounts` (admin only, MR-183). */
export const weeklyAmountBodySchema: z.ZodType<WeeklyAmountBody> = z
	.object({
		requestId: z.string().min(1).max(100),
		version: z.number().int().min(0),
		cents: z.number().int().min(0).max(WEEKLY_MAX_CENTS),
		start: z.enum(WEEKLY_STARTS),
	})
	.strict();

const FIELDS = ["amount", "start"] as const satisfies readonly WeeklyAmountField[];

/** What a weekly amount change answers; anything but `saved` wrote nothing. */
export type WeeklyAmountResult =
	/** Written. `from` is the first day the new amount is in force. */
	| { readonly kind: "saved"; readonly from: IsoDate }
	| {
			readonly kind: "refused";
			readonly errors: Readonly<Partial<Record<WeeklyAmountField, string>>>;
			readonly first: WeeklyAmountField;
	  }
	/** The envelope isn't there any more. */
	| { readonly kind: "gone"; readonly message: string }
	/** It changed after the person opened the form. */
	| { readonly kind: "stale"; readonly message: string }
	/** Not a weekly envelope, or archived. */
	| { readonly kind: "blocked"; readonly message: string };

/** Checks a {@link WeeklyAmountResult}. */
export const weeklyAmountResultSchema: z.ZodType<WeeklyAmountResult> = z.union([
	z.object({ kind: z.literal("saved"), from: isoDateSchema }),
	z.object({
		kind: z.literal("refused"),
		errors: z.partialRecord(z.enum(FIELDS), z.string()),
		first: z.enum(FIELDS),
	}),
	z.object({ kind: z.literal("gone"), message: z.string() }),
	z.object({ kind: z.literal("stale"), message: z.string() }),
	z.object({ kind: z.literal("blocked"), message: z.string() }),
]);

/** The words for an envelope that is not a weekly one (the Worker and the mock say the same). */
export const WEEKLY_ONLY_WORDS = "Only a weekly envelope has a weekly amount.";
