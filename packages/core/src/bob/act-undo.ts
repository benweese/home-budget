/**
 * The inverse of a confirmed proposal, built by core: what an "Undo" button would confirm. It goes through the same confirm path
 * as any proposal (the Worker holds it, the person presses a button), so an undo is never a second write mechanism.
 *
 *   create -> close the plan, edit -> the edit that puts the old values back, close <-> reopen, deposit -> take it back,
 *   charge -> the app's own Undo for an entry. A take-back has no undo of its own (no ping-pong).
 */

import type { PlanChanges } from "../plans/proposal.ts";
import type { Plan } from "../plans/types.ts";
import type { BobProposalPayload } from "./act-types.ts";

/** The ids a confirm made (the Worker derives them from the proposal's request id). */
export interface BobMadeIds {
	readonly planId: string;
	readonly depositId: string;
	readonly entryId: string;
}

/** `before` is the plan as it stood before the proposal (needed for an edit). */
export function bobUndoOf(
	payload: BobProposalPayload,
	before: Plan | undefined,
	made: BobMadeIds,
): BobProposalPayload | undefined {
	if (payload.kind === "charge") return { kind: "undo-charge", entryId: made.entryId };
	if (payload.kind === "undo-charge") return undefined;
	const proposal = payload.proposal;
	switch (proposal.kind) {
		case "create":
			return { kind: "plan", proposal: { kind: "close", planId: made.planId } };
		case "close":
			return { kind: "plan", proposal: { kind: "reopen", planId: proposal.planId } };
		case "reopen":
			return { kind: "plan", proposal: { kind: "close", planId: proposal.planId } };
		case "deposit":
			return {
				kind: "plan",
				proposal: { kind: "undeposit", planId: proposal.planId, depositId: made.depositId },
			};
		case "undeposit":
			return undefined;
		case "edit": {
			if (before === undefined) return undefined;
			const c = proposal.changes;
			const back: { -readonly [K in keyof PlanChanges]: PlanChanges[K] } = {};
			if (c.name !== undefined) back.name = before.name;
			if (c.costCents !== undefined) back.costCents = before.costCents;
			if (c.savedCents !== undefined) back.savedCents = before.openingCents;
			if (c.targetDate !== undefined) back.targetDate = before.targetDate;
			if (c.planCents !== undefined) back.planCents = before.planCents;
			if (c.period !== undefined) back.period = before.period;
			if (c.private !== undefined) back.private = before.private;
			if (c.note !== undefined) back.note = before.note;
			return { kind: "plan", proposal: { kind: "edit", planId: proposal.planId, changes: back } };
		}
	}
}
