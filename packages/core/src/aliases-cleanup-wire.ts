/**
 * "Tidy up with Bob" on the wire (MR-212 to MR-214): the request for a batch of proposals and what the Worker answers. A proposal
 * is only a proposal: it is parsed here on the way out and again in the page, and nothing in it is applied without the admin.
 * Nothing about a proposal is stored anywhere: it lives in the page's memory until the page is left.
 */

import { z } from "zod";
import type { TidyGroup } from "./aliases-cleanup.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const opt = z.exactOptional;

/** The request: nothing for the first batch, or the previous answer's `next` for the one after it. */
export interface AliasCleanupBody {
	readonly cursor?: string;
}

/** Checks a "Tidy up with Bob" request: only where the next batch starts (MR-212). */
export const aliasCleanupBodySchema: z.ZodType<AliasCleanupBody> = z
	.object({ cursor: opt(z.string().min(1).max(600)) })
	.strict();

/** Checks one proposed group on its way to the page, with the limits on how much it may name. */
export const tidyGroupSchema: z.ZodType<TidyGroup> = z.object({
	id: z.string().min(1).max(20),
	keepId: opt(z.string().min(1).max(100)),
	name: z.string().min(1).max(80),
	aliasIds: z.array(z.string().min(1).max(100)).max(40),
	bankNames: z.array(z.string().min(1).max(80)).max(200),
});

/**
 * What a batch answers. A refusal to work (resting, no model, an answer that couldn't be read) is still an answer, never an
 * error: only a body that doesn't fit, or a person who isn't the admin, is.
 */
export type AliasCleanupResult =
	| {
			readonly kind: "proposal";
			readonly groups: readonly TidyGroup[];
			/** Groups the model proposed that did not pass the checks and were thrown away. */
			readonly dropped: number;
			/** How many aliases and bank names this batch looked at. */
			readonly looked: number;
			/** How many are left for another batch, and where it starts. */
			readonly remaining: number;
			readonly next?: string;
	  }
	| { readonly kind: "resting"; readonly text: string; readonly back: string }
	| { readonly kind: "unavailable"; readonly text: string }
	| { readonly kind: "junk"; readonly text: string };

/** Checks the Worker's answer: a proposal, or why there is none (Bob resting, unavailable or unreadable). */
export const aliasCleanupResultSchema: z.ZodType<AliasCleanupResult> = z.union([
	z.object({
		kind: z.literal("proposal"),
		groups: z.array(tidyGroupSchema).max(30),
		dropped: z.number().int().min(0),
		looked: z.number().int().min(0),
		remaining: z.number().int().min(0),
		next: opt(z.string().min(1).max(600)),
	}),
	z.object({ kind: z.literal("resting"), text: z.string(), back: z.string() }),
	z.object({ kind: z.literal("unavailable"), text: z.string() }),
	z.object({ kind: z.literal("junk"), text: z.string() }),
]);

/** The words for each way a batch can fail to give a proposal (the Worker and the mock say the same). */
export const CLEANUP_UNAVAILABLE_WORDS =
	"Bob's model isn't available right now, so there is nothing to propose. Nothing was changed. Try again later.";
/** Shown when the model's reply can't be read as a proposal; nothing is applied from it. */
export const CLEANUP_JUNK_WORDS = "Bob couldn't read his own answer: try again. Nothing was changed.";
