/**
 * Bob on the wire: the request `POST /api/bob` takes and the answer it returns. The same shapes are what the Discord side
 * hands `askBob`. Import from `@home-budget/core/wire` (this file is re-exported there), not from the package root: only the
 * app and the Worker pay for Zod.
 */

import { z } from "zod";
import { planProposalSchema } from "../plans/wire.ts";
import { isIsoDate } from "../dates.ts";
import type { BobChargeRequest, BobProposalPayload } from "./act-types.ts";
import { BOB_QUESTION_MAX, BOB_TEXT_MAX, type BobAnswer, type BobLink } from "./types.ts";

// Zod must be jitless before any schema is built (the app's CSP forbids `eval`); see simplefin-wire.ts.
z.config({ jitless: true });

/** What the app sends: just the question, trimmed, 1 to {@link BOB_QUESTION_MAX} characters. Nothing else is taken. */
export interface BobAskBody {
	readonly question: string;
}

/** Checks a question sent to Bob; unknown fields are refused. */
export const bobAskBodySchema: z.ZodType<BobAskBody> = z.strictObject({
	question: z.string().trim().min(1).max(BOB_QUESTION_MAX),
});

const text = z.string().min(1).max(BOB_TEXT_MAX);

/** What Bob answers. `resetsAt` is an ISO 8601 instant (UTC) when a resting Bob wakes up. */
/** A proposal's id: unguessable, made by the Worker (`bp_` and 22 URL-safe characters). */
export const BOB_PROPOSAL_ID = /^bp_[A-Za-z0-9_-]{22}$/;
const proposalId = z.string().regex(BOB_PROPOSAL_ID);

const bobChoiceSchema = z.strictObject({
	id: proposalId,
	label: z.string().min(1).max(100),
	text: z.string().min(1).max(BOB_TEXT_MAX),
});

const QUERY_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-.,=&%";

/** `/what-if`, then nothing or `?` and query characters only (the shape of `^/what-if(\?[A-Za-z0-9_\-.,=&%]*)?$`, checked in one pass). */
export function isWhatIfLinkPath(path: string): boolean {
	if (!path.startsWith("/what-if")) return false;
	const rest = path.slice("/what-if".length);
	if (rest === "") return true;
	if (!rest.startsWith("?")) return false;
	for (let i = 1; i < rest.length; i++) if (!QUERY_CHARS.includes(rest.charAt(i))) return false;
	return true;
}

/** A link is the What if page, alone or with a query of plain characters (no whitespace, no `#`, no `..`): only a path inside the app. */
const bobLinkSchema: z.ZodType<BobLink> = z.strictObject({
	label: z.string().min(1).max(60),
	path: z.string().min(1).max(2_100).refine(isWhatIfLinkPath, { error: "Not a What if path." }),
});

/** Checks Bob's answer before it is shown. */
export const bobAnswerSchema: z.ZodType<BobAnswer> = z.union([
	z.strictObject({ kind: z.literal("answer"), text, link: z.exactOptional(bobLinkSchema) }),
	z.strictObject({
		kind: z.literal("proposal"),
		text,
		choices: z.array(bobChoiceSchema).min(1).max(4),
		expiresAt: z.iso.datetime(),
	}),
	z.strictObject({ kind: z.literal("resting"), text, resetsAt: z.iso.datetime() }),
	z.strictObject({ kind: z.literal("refused"), text }),
	z.strictObject({ kind: z.literal("unavailable"), text }),
]);

const day = z.string().refine(isIsoDate, { error: "Not a YYYY-MM-DD day." });
const chargeSchema: z.ZodType<BobChargeRequest> = z.strictObject({
	amountCents: z.number().int().min(1).max(100_000_000),
	note: z.string().min(1).max(200),
	date: day,
	envelopeId: z.exactOptional(z.string().min(1).max(100)),
});

/** What the Worker keeps for a proposal: the one thing a confirm writes. Read back with this schema, so a stored row can't say more. */
export const bobProposalPayloadSchema: z.ZodType<BobProposalPayload> = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("plan"), proposal: planProposalSchema }),
	z.strictObject({ kind: z.literal("charge"), request: chargeSchema }),
	z.strictObject({ kind: z.literal("undo-charge"), entryId: z.string().min(1).max(100) }),
]);

/** What a confirm or a cancel answers. Every one is an answer, not an error; only "saved" wrote anything. */
export type BobProposalResult =
	| {
			readonly result: "saved";
			readonly message: string;
			/** An Undo to offer: another proposal (the inverse), confirmed through the same path. */
			readonly undo?: { readonly id: string; readonly label: string; readonly text: string };
	  }
	| {
			readonly result: "refused" | "expired" | "cancelled" | "not-yours" | "gone";
			readonly message: string;
	  };

/** Checks what a confirm or cancel answers. */
export const bobProposalResultSchema: z.ZodType<BobProposalResult> = z.union([
	z.strictObject({
		result: z.literal("saved"),
		message: z.string().min(1).max(BOB_TEXT_MAX),
		undo: z.exactOptional(
			z.strictObject({
				id: proposalId,
				label: z.string().min(1).max(100),
				text: z.string().min(1).max(BOB_TEXT_MAX),
			}),
		),
	}),
	z.strictObject({
		result: z.enum(["refused", "expired", "cancelled", "not-yours", "gone"]),
		message: z.string().min(1).max(BOB_TEXT_MAX),
	}),
]);

/** The id in a route's path. */
export const bobProposalIdSchema = proposalId;
