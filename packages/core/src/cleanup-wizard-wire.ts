/**
 * The merchant cleanup wizard on the wire (MR-228): what `GET /api/aliases/cleanup-wizard` answers (the steps, the names that
 * need another fix, the places to pick from). The write is the Aliases page's own save, so there is no body of its own here.
 */

import { z } from "zod";
import {
	WIZARD_ID_MAX,
	WIZARD_PLACE_MAX,
	WIZARD_TEXT_MAX,
	WIZARD_WHY_MAX,
	type CleanupWizardSnapshot,
} from "./cleanup-wizard.ts";
import { ALIAS_MAX_MATCH } from "./aliases-page.ts";
import { isIsoDate, type IsoDate } from "./dates.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const isoDateSchema: z.ZodType<IsoDate> = z.string().refine(isIsoDate, { error: "Not a YYYY-MM-DD day." });

/** Checks what the cleanup wizard reads (MR-228). */
export const cleanupWizardSnapshotSchema: z.ZodType<CleanupWizardSnapshot> = z.object({
	groups: z.array(
		z.object({
			id: z.string().min(1).max(WIZARD_ID_MAX),
			name: z.string().max(WIZARD_TEXT_MAX),
			match: z.string().max(ALIAS_MAX_MATCH),
			count: z.number().int().min(1),
			examples: z
				.array(
					z.object({
						date: isoDateSchema,
						text: z.string().max(WIZARD_TEXT_MAX),
						amountCents: z.number().int(),
					}),
				)
				.max(10),
			more: z.number().int().min(0),
		}),
	),
	elsewhere: z.array(
		z.object({
			id: z.string().min(1).max(WIZARD_ID_MAX),
			name: z.string().max(WIZARD_TEXT_MAX),
			count: z.number().int().min(1),
			why: z.string().max(WIZARD_WHY_MAX),
		}),
	),
	merchants: z.array(
		z.object({ aliasId: z.string().min(1).max(100), name: z.string().max(WIZARD_PLACE_MAX) }),
	),
	looked: z.number().int().min(0),
	since: isoDateSchema,
	truncated: z.boolean(),
});
