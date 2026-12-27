/**
 * What Bob suggested that writes (ADR 0030), as the page holds it: one state per turn whose answer is a proposal. A press only ever
 * sends the id of the choice taken; the server holds what was proposed, so no word or figure on this page can change what is saved.
 * Every outcome (saved, refused, expired, cancelled, not yours, gone) is an answer in words; only a lost connection is a failure,
 * and then nothing was changed and the same buttons are still there.
 */

import { signal } from "@preact/signals";
import type { BobAnswer } from "@home-budget/core";
import type { BobProposalResult } from "@home-budget/core/wire";
import type { DataSource } from "../../data/data-source.ts";

/** An answer from Bob that offers to write something, for the person to confirm or cancel. */
export type ProposalAnswer = Extract<BobAnswer, { readonly kind: "proposal" }>;

/** Where one turn's suggestion stands: what is picked, which press is on its way and what came back. */
export interface ProposalState {
	/** The choice taken (a lone suggestion is taken already; with several, none until one is picked). */
	readonly picked: string | undefined;
	/** The press on its way. */
	readonly working: "confirm" | "cancel" | "undo" | undefined;
	/** What Confirm or Cancel came to. */
	readonly outcome: BobProposalResult | undefined;
	/** What the Undo came to. */
	readonly undone: BobProposalResult | undefined;
	/** The last press never reached the server: nothing was changed. */
	readonly unreachable: boolean;
}

/** Where focus may go in a proposal: its card (when it arrives), or its result (after a press: the buttons are gone). */
export type ProposalFocusId = `proposal:${string}` | `result:${string}`;

/**
 * Holds each turn's suggestion and runs Confirm, Cancel and Undo; call `open` when one arrives. A press that fails only
 * sets `unreachable`, so it can be pressed again.
 */
export function createProposals(
	source: DataSource,
	choicesOf: (turnId: number) => ProposalAnswer["choices"] | undefined,
	focusOn: (id: ProposalFocusId) => void,
) {
	const states = signal<ReadonlyMap<number, ProposalState>>(new Map());

	const set = (turnId: number, change: Partial<ProposalState>): void => {
		const now = states.value.get(turnId);
		if (now === undefined) return;
		states.value = new Map(states.value).set(turnId, { ...now, ...change });
	};

	/** Runs one press; `unreachable` is the only failure. */
	async function press(
		turnId: number,
		working: "confirm" | "cancel" | "undo",
		id: string,
		done: (result: BobProposalResult) => Partial<ProposalState>,
	): Promise<void> {
		const now = states.value.get(turnId);
		if (now === undefined || now.working !== undefined) return;
		set(turnId, { working, unreachable: false });
		try {
			const result =
				working === "cancel" ? await source.bobProposalCancel(id) : await source.bobProposalConfirm(id);
			set(turnId, { ...done(result), working: undefined });
		} catch {
			set(turnId, { working: undefined, unreachable: true });
		}
		focusOn(`result:${String(turnId)}`);
	}

	return {
		states,
		/** A proposal arrived as the answer of turn `turnId`. */
		open(turnId: number, answer: ProposalAnswer): void {
			const [only] = answer.choices;
			states.value = new Map(states.value).set(turnId, {
				picked: answer.choices.length === 1 ? only?.id : undefined,
				working: undefined,
				outcome: undefined,
				undone: undefined,
				unreachable: false,
			});
			focusOn(`proposal:${String(turnId)}`);
		},
		pick(turnId: number, id: string): void {
			const state = states.value.get(turnId);
			if (state === undefined || state.working !== undefined || state.outcome !== undefined) return;
			if (choicesOf(turnId)?.some((choice) => choice.id === id) === true) set(turnId, { picked: id });
		},
		confirm(turnId: number): Promise<void> {
			const picked = states.value.get(turnId)?.picked;
			if (picked === undefined || states.value.get(turnId)?.outcome !== undefined) return Promise.resolve();
			return press(turnId, "confirm", picked, (outcome) => ({ outcome }));
		},
		cancel(turnId: number): Promise<void> {
			const first = choicesOf(turnId)?.at(0);
			const state = states.value.get(turnId);
			if (first === undefined || state === undefined || state.outcome !== undefined) return Promise.resolve();
			return press(turnId, "cancel", first.id, (outcome) => ({ outcome }));
		},
		undo(turnId: number): Promise<void> {
			const state = states.value.get(turnId);
			const offer = state?.outcome?.result === "saved" ? state.outcome.undo : undefined;
			if (offer === undefined || state?.undone !== undefined) return Promise.resolve();
			return press(turnId, "undo", offer.id, (undone) => ({ undone }));
		},
	};
}
