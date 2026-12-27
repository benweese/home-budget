/**
 * "Plan a borrow" on the wire (MR-285): the commit's request and what it answers. The preview is never sent: the page works it
 * out from the snapshot it already has with core's `planBorrow`, and the Worker runs the same plan again on its own rows before
 * it writes. A plan that is blocked is refused (an answer, not an error); a warning needs the form to say it was seen.
 */

import { z } from "zod";
import type { BorrowIssue, BorrowPlan, BorrowRefill } from "./borrow-plan.ts";
import { BORROW_MAX_CENTS } from "./borrow-plan.ts";
import { isIsoDate, type IsoDate } from "./dates.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const opt = z.exactOptional;
// Not imported from wire.ts: it re-exports this file, so its schemas would not exist yet when these are built.
const isoDateSchema: z.ZodType<IsoDate> = z.string().refine(isIsoDate, { error: "Not a YYYY-MM-DD day." });
const cents = z.number().int();

const issueSchema: z.ZodType<BorrowIssue> = z.object({
	code: z.enum(["amount", "date", "pot-too-small", "locked", "not-refilled", "lock-note"]),
	severity: z.enum(["block", "warn", "note"]),
	text: z.string().max(300),
});

const refillSchema: z.ZodType<BorrowRefill> = z.object({
	date: isoDateSchema,
	beforeCents: cents,
	afterCents: cents,
	extraCents: cents,
});

/** Checks a plan inside a commit's answer (MR-285). */
export const borrowPlanSchema: z.ZodType<BorrowPlan> = z.object({
	request: z.object({ date: isoDateSchema, cents }),
	status: z.enum(["ok", "warn", "blocked"]),
	issues: z.array(issueSchema),
	potNowCents: cents,
	potBeforeCents: cents,
	potAfterCents: cents,
	refills: z.array(refillSchema),
	refillTotalCents: cents,
	shortCents: cents,
	locked: z.boolean(),
	lockedUntil: opt(isoDateSchema),
	spendRoomBeforeCents: cents,
	spendRoomAfterCents: cents,
});

/** The commit: the day and the amount as the form checked them, whether a warning was seen, and the press's id (a retry writes once). */
export interface BorrowCommitBody {
	readonly requestId: string;
	readonly date: string;
	readonly cents: number;
	readonly acknowledged: boolean;
}

/** Checks a commit request; the Worker runs the plan again before it writes. */
export const borrowCommitBodySchema: z.ZodType<BorrowCommitBody> = z
	.object({
		requestId: z.string().min(1).max(54),
		date: z.string().max(32),
		cents: z.number().int().min(1).max(BORROW_MAX_CENTS),
		acknowledged: z.boolean(),
	})
	.strict();

/** What committing a borrow answers. */
export type BorrowCommitResult =
	/** Written: the planned entry's id (Undo takes it) and the plan as it was checked. */
	| { readonly kind: "saved"; readonly entryId: string; readonly plan: BorrowPlan }
	/** Not written: the plan is blocked, or it has a warning that wasn't acknowledged. The plan says which. */
	| { readonly kind: "refused"; readonly plan: BorrowPlan };

/** Checks the answer to a commit. */
export const borrowCommitResultSchema: z.ZodType<BorrowCommitResult> = z.union([
	z.object({ kind: z.literal("saved"), entryId: z.string(), plan: borrowPlanSchema }),
	z.object({ kind: z.literal("refused"), plan: borrowPlanSchema }),
]);
