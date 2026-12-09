/**
 * Bob on the wire: the request `POST /api/bob` takes and the answer it returns. The same shapes are what the Discord side
 * hands `askBob`. Import from `@home-budget/core/wire` (this file is re-exported there), not from the package root: only the
 * app and the Worker pay for Zod.
 */

import { z } from "zod";
import { BOB_QUESTION_MAX, BOB_TEXT_MAX, type BobAnswer } from "./types.ts";

// Zod must be jitless before any schema is built (the app's CSP forbids `eval`); see simplefin-wire.ts.
z.config({ jitless: true });

/** What the app sends: just the question, trimmed, 1 to {@link BOB_QUESTION_MAX} characters. Nothing else is taken. */
export interface BobAskBody {
	readonly question: string;
}

export const bobAskBodySchema: z.ZodType<BobAskBody> = z.strictObject({
	question: z.string().trim().min(1).max(BOB_QUESTION_MAX),
});

const text = z.string().min(1).max(BOB_TEXT_MAX);

/** What Bob answers. `resetsAt` is an ISO 8601 instant (UTC) when a resting Bob wakes up. */
export const bobAnswerSchema: z.ZodType<BobAnswer> = z.union([
	z.strictObject({ kind: z.literal("answer"), text }),
	z.strictObject({ kind: z.literal("resting"), text, resetsAt: z.iso.datetime() }),
	z.strictObject({ kind: z.literal("refused"), text }),
	z.strictObject({ kind: z.literal("unavailable"), text }),
]);
