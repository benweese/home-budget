/**
 * Everything the Ask Bob box does beyond drawing, as signals: the suggested questions, the questions asked this visit and the
 * one on its way, and what Bob suggests that writes. It reads and writes only through a {@link DataSource} (`bobChips`,
 * `askBob`) and does no money maths: every figure in an answer was written by core. The questions live in memory for this
 * visit and are never saved anywhere. The components only show these signals, so this is also what the tests drive.
 */

import { batch, signal } from "@preact/signals";
import type { BobAnswer } from "@home-budget/core";
import { DataSourceError, type BobSuggestion, type DataSource } from "../../data/data-source.ts";
import { backWhen } from "./bob-lines.ts";
import { createProposals, type ProposalFocusId } from "./bob-proposals.ts";
import { BOB_WORDS as W } from "./bob-words.ts";

/** Where reading the suggested questions stands. */
export type ChipsState =
	| { readonly kind: "loading" }
	| { readonly kind: "error" }
	| { readonly kind: "ready"; readonly chips: readonly BobSuggestion[] };

/** One question and Bob's answer. `back` is when a resting Bob returns, in words, when that is known. */
export interface Turn {
	readonly id: number;
	readonly question: string;
	readonly answer: BobAnswer;
	readonly back?: string;
}

/** The question that couldn't be asked, and why in words (Ask again sends the same question). */
export interface Failed {
	readonly question: string;
	readonly lines: readonly string[];
}

/**
 * Where focus goes next: a suggestion's card or its result, or nowhere in particular. `seq` counts up so the box moves focus
 * again to the same place. (The box moves its own focus between the field and the suggested questions.)
 */
export interface FocusTarget {
	readonly id: "none" | ProposalFocusId;
	readonly seq: number;
}

/** The state and actions of one conversation with Bob, kept for this visit only. */
export function createBobController(source: DataSource) {
	const chips = signal<ChipsState>({ kind: "loading" });
	/** Oldest first. */
	const turns = signal<readonly Turn[]>([]);
	/** The question on its way (Bob is thinking), or none. */
	const pending = signal<string | undefined>(undefined);
	const failed = signal<Failed | undefined>(undefined);
	const focusTarget = signal<FocusTarget>({ id: "none", seq: 0 });
	/** The turn the box shows, until Close or the next question: kept here so it, and its card, survive a change of page. */
	const shown = signal<number | undefined>(undefined);
	/** Counts the suggestions (and Undos) that saved something, so whichever page is up then reads its numbers again. */
	const saves = signal(0);
	let made = 0;

	const focusOn = (id: FocusTarget["id"]): void => {
		focusTarget.value = { id, seq: focusTarget.value.seq + 1 };
	};

	/** What Bob suggested that writes: one state per turn whose answer is a proposal (see `bob-proposals.ts`). */
	const proposals = createProposals(
		source,
		(turnId) => {
			const answer = turns.value.find((turn) => turn.id === turnId)?.answer;
			return answer?.kind === "proposal" ? answer.choices : undefined;
		},
		focusOn,
	);

	/** Runs a press on a suggestion's card, and counts it when the answer it brought back says something was saved. */
	async function counted(
		turnId: number,
		key: "outcome" | "undone",
		press: () => Promise<void>,
	): Promise<void> {
		const before = proposals.states.value.get(turnId)?.[key];
		await press();
		const after = proposals.states.value.get(turnId)?.[key];
		if (after !== before && after?.result === "saved") saves.value += 1;
	}

	/** When a resting Bob is back, in the household's own time (read from the household's snapshot; no words when it can't be read). */
	async function backWords(resetsAt: string): Promise<string | undefined> {
		try {
			const { timeZone } = await source.partnerSnapshot();
			const when = backWhen(resetsAt, source.now(), timeZone);
			if (when === undefined) return undefined;
			if (when.kind === "passed") return W.backNow;
			// A resting Bob's own words already say "tomorrow": then only the time is new.
			return when.tomorrow ? W.backTime(when.time) : W.backAt(when.text);
		} catch {
			return undefined;
		}
	}

	/** Resolves to the finished turn (none when nothing was asked, or the question couldn't be asked). */
	async function ask(question: string): Promise<Turn | undefined> {
		const asked = question.trim();
		if (asked === "" || pending.value !== undefined) return undefined;
		batch(() => {
			pending.value = asked;
			failed.value = undefined;
			shown.value = undefined;
		});
		try {
			const answer = await source.askBob(asked);
			const back = answer.kind === "resting" ? await backWords(answer.resetsAt) : undefined;
			made += 1;
			const turn: Turn = { id: made, question: asked, answer, ...(back === undefined ? {} : { back }) };
			batch(() => {
				turns.value = [...turns.value, turn];
				pending.value = undefined;
				shown.value = turn.id;
			});
			if (answer.kind === "proposal") proposals.open(made, answer);
			return turn;
		} catch (error) {
			const why = error instanceof DataSourceError && error.message !== "" ? [error.message] : [];
			batch(() => {
				failed.value = { question: asked, lines: [...why, W.errorBody] };
				pending.value = undefined;
			});
			return undefined;
		}
	}

	let chipsLoad: Promise<void> | undefined;
	/** Reads the suggested questions. A failure leaves the field working: only the chips are missing. */
	async function start(): Promise<void> {
		chips.value = { kind: "loading" };
		try {
			chips.value = { kind: "ready", chips: await source.bobChips() };
		} catch {
			chips.value = { kind: "error" };
		}
	}

	return {
		chips,
		turns,
		pending,
		failed,
		focusTarget,
		proposals,
		shown,
		saves,
		confirm: (turnId: number): Promise<void> => counted(turnId, "outcome", () => proposals.confirm(turnId)),
		undo: (turnId: number): Promise<void> => counted(turnId, "undone", () => proposals.undo(turnId)),
		/** Close: puts the answer (and any card with it) away. */
		dismiss(): void {
			shown.value = undefined;
		},
		start,
		/**
		 * The suggested questions, read once: nothing happens when they are already there or on their way (a page change
		 * doesn't read them again).
		 */
		ensureChips(): Promise<void> {
			if (chips.value.kind === "ready") return Promise.resolve();
			chipsLoad ??= start().finally(() => {
				chipsLoad = undefined;
			});
			return chipsLoad;
		},
		ask,
		/** Sends the question that failed again; resolves to its turn. */
		retry(): Promise<Turn | undefined> {
			const last = failed.value;
			return last === undefined ? Promise.resolve(undefined) : ask(last.question);
		},
	};
}

/** What the Ask Bob box is wired to. */
export type BobController = ReturnType<typeof createBobController>;
