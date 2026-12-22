/**
 * Bob's tax prefill on the wire (MR-488 to MR-490): the request for proposals and what the Worker answers. A proposal is only a
 * proposal: it is parsed here on the way out and again in the page, and nothing in it is saved without the admin pressing Save on the
 * form it opens. Nothing about a proposal is stored anywhere: it lives in the page's memory until the page is left.
 */

import { z } from "zod";
import { PREFILL_KINDS, type PrefillProposal } from "./prefill.ts";
import { TAX_YEAR_MAX, TAX_YEAR_MIN } from "./checklist.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

export interface TaxPrefillBody {
	readonly taxYear: number;
}

export const taxPrefillBodySchema: z.ZodType<TaxPrefillBody> = z
	.object({ taxYear: z.number().int().min(TAX_YEAR_MIN).max(TAX_YEAR_MAX) })
	.strict();

export const prefillProposalSchema: z.ZodType<PrefillProposal> = z.object({
	id: z.string().min(1).max(20),
	kind: z.enum(PREFILL_KINDS),
	label: z.string().min(1).max(60),
	texts: z.record(z.string().max(60), z.string().max(60)),
	places: z.array(z.string().min(1).max(60)).max(60),
	lineCount: z.number().int().min(1),
	totalCents: z.number().int().min(1),
});

/** What a request answers. A refusal to work (resting, no model, an answer that couldn't be read) is still an answer, never an error. */
export type TaxPrefillResult =
	| {
			readonly kind: "proposal";
			readonly proposals: readonly PrefillProposal[];
			/** Entries the model proposed that did not pass the checks and were thrown away. */
			readonly dropped: number;
			/** How many places this run looked at. */
			readonly looked: number;
			/** Places that did not fit in the run. */
			readonly omitted: number;
	  }
	| { readonly kind: "resting"; readonly text: string; readonly back: string }
	| { readonly kind: "unavailable"; readonly text: string }
	| { readonly kind: "junk"; readonly text: string };

export const taxPrefillResultSchema: z.ZodType<TaxPrefillResult> = z.union([
	z.object({
		kind: z.literal("proposal"),
		proposals: z.array(prefillProposalSchema).max(12),
		dropped: z.number().int().min(0),
		looked: z.number().int().min(0),
		omitted: z.number().int().min(0),
	}),
	z.object({ kind: z.literal("resting"), text: z.string(), back: z.string() }),
	z.object({ kind: z.literal("unavailable"), text: z.string() }),
	z.object({ kind: z.literal("junk"), text: z.string() }),
]);

export const PREFILL_UNAVAILABLE_WORDS =
	"Bob's model isn't available right now, so there is nothing to suggest. Nothing was changed. Try again later.";
export const PREFILL_JUNK_WORDS = "Bob couldn't read his own answer: try again. Nothing was changed.";
