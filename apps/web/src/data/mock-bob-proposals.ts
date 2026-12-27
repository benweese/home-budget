/**
 * Held proposals on the mock data source (the public demo and every test): what Bob suggests that writes is kept in memory until
 * the person confirms or cancels it, with the SAME core checks the Worker runs (`bobAct` made the drafts, the plan and charge writes
 * are the mock's own validated ones, `bobUndoOf` makes the Undo). No model is involved anywhere. The demo's clock stands still, so a
 * demo suggestion never runs out of time; the 15-minute limit is the Worker's (and tested there).
 */

import {
	BOB_PROPOSAL_CANCELLED_WORDS,
	BOB_PROPOSAL_DONE_ELSEWHERE_WORDS,
	BOB_PROPOSAL_GONE_WORDS,
	BOB_PROPOSAL_MINUTES,
	BOB_UNDO_CHARGE_WORDS,
	BOB_UNDO_LABEL,
	bobUndoOf,
	describeProposal,
	planFor,
	type BobChargeRequest,
	type BobDraft,
	type BobProposalChoice,
	type BobProposalPayload,
	type Plan,
	type PlanProposal,
	type PlansSnapshot,
	type UndoResult,
} from "@home-budget/core";
import type { BobProposalResult, PlanWriteResult } from "@home-budget/core/wire";

/** The writes the demo's data source already has, as Bob needs them. */
export interface MockBobWrites {
	plans(): Promise<PlansSnapshot>;
	writePlan(requestId: string, proposal: PlanProposal): Promise<PlanWriteResult>;
	addCharge(
		request: BobChargeRequest,
		requestId: string,
	): Promise<
		| { readonly ok: true; readonly message: string; readonly entryId: string }
		| { readonly ok: false; readonly message: string }
	>;
	undoEntry(entryId: string, requestId: string): Promise<UndoResult>;
}

interface Held {
	readonly id: string;
	readonly groupId: string;
	readonly payload: BobProposalPayload;
	readonly label: string;
	readonly text: string;
	readonly undoOf: boolean;
	status: "open" | "done" | "cancelled";
	result?: BobProposalResult;
}

/** Holds what the mock Bob suggests until the person confirms or cancels it. */
export interface MockProposals {
	/** Keeps drafts as one group of open proposals and returns what the person is shown. */
	hold(
		now: Date,
		drafts: readonly BobDraft[],
	): { readonly choices: readonly BobProposalChoice[]; readonly expiresAt: string };
	confirm(id: string): Promise<BobProposalResult>;
	cancel(id: string): Promise<BobProposalResult>;
}

/** Builds the held-proposal store over the mock's own writes. */
export function createMockProposals(writes: MockBobWrites, viewerId: string): MockProposals {
	const held = new Map<string, Held>();
	let made = 0;
	const next = (): string => {
		made += 1;
		return `bp_demo${String(made).padStart(4, "0")}`;
	};
	const refuse = (
		result: Exclude<BobProposalResult["result"], "saved">,
		message: string,
	): BobProposalResult => ({ result, message });

	const put = (drafts: readonly BobDraft[], undoOf: boolean): readonly BobProposalChoice[] => {
		const groupId = next();
		return drafts.map((draft) => {
			const id = next();
			held.set(id, {
				id,
				groupId,
				payload: draft.payload,
				label: draft.label,
				text: draft.text,
				undoOf,
				status: "open",
			});
			return { id, label: draft.label, text: draft.text };
		});
	};

	async function write(row: Held): Promise<{ saved: boolean; message: string; entryId: string }> {
		const requestId = `bob-${row.id}`;
		const payload = row.payload;
		if (payload.kind === "plan") {
			const answer = await writes.writePlan(requestId, payload.proposal);
			return { saved: answer.result === "saved", message: answer.message, entryId: "" };
		}
		if (payload.kind === "charge") {
			const answer = await writes.addCharge(payload.request, requestId);
			return { saved: answer.ok, message: answer.message, entryId: answer.ok ? answer.entryId : "" };
		}
		const undone = await writes.undoEntry(payload.entryId, requestId);
		return { saved: undone.kind === "undone", message: undone.message, entryId: "" };
	}

	async function offerUndo(
		row: Held,
		before: readonly Plan[],
		entryId: string,
	): Promise<{ readonly undo?: { id: string; label: string; text: string } }> {
		const requestId = `bob-${row.id}`;
		const planId =
			row.payload.kind === "plan" && "planId" in row.payload.proposal
				? row.payload.proposal.planId
				: `plan-${requestId}`;
		const inverse = bobUndoOf(
			row.payload,
			before.find((p) => p.id === planId),
			{ planId: `plan-${requestId}`, depositId: `dep-${requestId}`, entryId },
		);
		if (inverse === undefined) return {};
		let text = BOB_UNDO_CHARGE_WORDS;
		if (inverse.kind === "plan") {
			const after = await writes.plans();
			text = describeProposal(
				inverse.proposal,
				planFor(after.plans, viewerId, "planId" in inverse.proposal ? inverse.proposal.planId : ""),
			);
		}
		const [choice] = put([{ payload: inverse, label: BOB_UNDO_LABEL, text }], true);
		return choice === undefined ? {} : { undo: { id: choice.id, label: BOB_UNDO_LABEL, text } };
	}

	return {
		hold(now, drafts) {
			return {
				choices: put(drafts, false),
				expiresAt: new Date(now.getTime() + BOB_PROPOSAL_MINUTES * 60_000).toISOString(),
			};
		},
		async confirm(id) {
			const row = held.get(id);
			if (row === undefined) return refuse("gone", BOB_PROPOSAL_GONE_WORDS);
			if (row.status === "done") return row.result ?? refuse("refused", BOB_PROPOSAL_DONE_ELSEWHERE_WORDS);
			if (row.status === "cancelled") return refuse("cancelled", BOB_PROPOSAL_CANCELLED_WORDS);
			row.status = "done";
			for (const other of held.values()) {
				if (other.groupId === row.groupId && other.id !== row.id && other.status === "open") {
					other.status = "cancelled";
				}
			}
			const before = row.payload.kind === "plan" ? (await writes.plans()).plans : [];
			const done = await write(row);
			let answer: BobProposalResult;
			if (!done.saved) answer = refuse("refused", done.message);
			else {
				const offered = row.undoOf ? undefined : await offerUndo(row, before, done.entryId);
				answer = {
					result: "saved",
					message: done.message,
					...(offered?.undo === undefined ? {} : { undo: offered.undo }),
				};
			}
			row.result = answer;
			return answer;
		},
		cancel(id) {
			const row = held.get(id);
			if (row === undefined) return Promise.resolve(refuse("gone", BOB_PROPOSAL_GONE_WORDS));
			if (row.status === "done" && row.result !== undefined) return Promise.resolve(row.result);
			for (const other of held.values()) {
				if (other.groupId === row.groupId && other.status === "open") other.status = "cancelled";
			}
			return Promise.resolve(refuse("cancelled", BOB_PROPOSAL_CANCELLED_WORDS));
		},
	};
}
