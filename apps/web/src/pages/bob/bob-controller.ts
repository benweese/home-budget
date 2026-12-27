/**
 * Everything the Ask Bob page does, as signals: the suggested questions, the question being typed, the conversation of this
 * visit and the one question on its way. It reads and writes only through a {@link DataSource} (`bobChips`, `askBob`) and does
 * no money maths: every figure in an answer was written by core. The conversation lives in memory for this visit and is never
 * saved anywhere. The components only show these signals, so this is also what the tests drive.
 */

import { batch, computed, signal } from "@preact/signals";
import { BOB_QUESTION_MAX, type BobAnswer } from "@home-budget/core";
import { DataSourceError, type BobSuggestion, type DataSource } from "../../data/data-source.ts";
import { backWhen, charactersLeft } from "./bob-lines.ts";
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

/**
 * Where a question came from: the field, a suggested question (by id), or the docked box at the top of another page (which
 * keeps its own focus, so the controller never moves focus for it and never touches this page's field).
 */
export type AskedFrom =
	{ readonly kind: "field" } | { readonly kind: "chip"; readonly id: string } | { readonly kind: "dock" };

/** The question that couldn't be asked, why in words, and where it came from (Try again sends the same question). */
export interface Failed {
	readonly question: string;
	readonly lines: readonly string[];
	readonly from: AskedFrom;
}

/**
 * Where focus goes next: the field, a suggested question (`chip:<id>`), or nowhere in particular. `seq` counts up so the page
 * moves focus again to the same place.
 */
export interface FocusTarget {
	readonly id: "none" | "field" | `chip:${string}` | ProposalFocusId;
	readonly seq: number;
}

/** The state and actions of one conversation with Bob, kept for this visit only. */
export function createBobController(source: DataSource) {
	const chips = signal<ChipsState>({ kind: "loading" });
	const draft = signal("");
	/** Oldest first; the page shows the newest on top. */
	const turns = signal<readonly Turn[]>([]);
	/** The question on its way (Bob is thinking), or none. */
	const pending = signal<string | undefined>(undefined);
	const failed = signal<Failed | undefined>(undefined);
	const focusTarget = signal<FocusTarget>({ id: "none", seq: 0 });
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

	/** Why Submit can't be pressed right now, in words; none when it can. */
	const submitReason = computed((): string | undefined =>
		pending.value !== undefined ? W.submitBusy : draft.value.trim() === "" ? W.submitEmpty : undefined,
	);
	/** How many characters the field has left, once it is near the limit. */
	const left = computed((): number | undefined => charactersLeft(draft.value.length, BOB_QUESTION_MAX));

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

	/**
	 * `retrying` is a Try again: focus goes back to where the question came from (a chip, or the field), never to the other.
	 * Resolves to the finished turn (none when nothing was asked, or the question couldn't be asked).
	 */
	async function ask(question: string, from: AskedFrom, retrying: boolean): Promise<Turn | undefined> {
		const asked = question.trim();
		if (asked === "" || pending.value !== undefined) return undefined;
		batch(() => {
			pending.value = asked;
			failed.value = undefined;
			if (from.kind === "field" && !retrying) draft.value = "";
		});
		if (from.kind === "field") focusOn("field");
		else if (retrying && from.kind === "chip") focusOn(`chip:${from.id}`);
		try {
			const answer = await source.askBob(asked);
			const back = answer.kind === "resting" ? await backWords(answer.resetsAt) : undefined;
			made += 1;
			const turn: Turn = { id: made, question: asked, answer, ...(back === undefined ? {} : { back }) };
			batch(() => {
				turns.value = [...turns.value, turn];
				pending.value = undefined;
			});
			if (answer.kind === "proposal") proposals.open(made, answer);
			return turn;
		} catch (error) {
			const why = error instanceof DataSourceError && error.message !== "" ? [error.message] : [];
			batch(() => {
				failed.value = { question: asked, lines: [...why, W.errorBody], from };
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
		draft,
		turns,
		pending,
		failed,
		focusTarget,
		proposals,
		submitReason,
		left,
		start,
		/** The page was opened again on this same conversation: focus starts nowhere in particular, as on a first visit. */
		resetFocus(): void {
			focusTarget.value = { id: "none", seq: 0 };
		},
		setDraft(text: string): void {
			draft.value = text;
		},
		/** Asks what is typed (nothing happens while it is empty or Bob is already answering). */
		submit(): Promise<void> {
			return ask(draft.value, { kind: "field" }, false).then(() => undefined);
		},
		/** Asks a suggested question in its own words; what is typed stays. */
		askChip(chip: BobSuggestion): Promise<void> {
			return ask(chip.text, { kind: "chip", id: chip.id }, false).then(() => undefined);
		},
		/** Sends the question that failed again. */
		retry(): Promise<void> {
			const last = failed.value;
			if (last === undefined) return Promise.resolve();
			// A question that came from a docked box has no field or suggestion here to return to: this page's field takes it.
			const from: AskedFrom = last.from.kind === "dock" ? { kind: "field" } : last.from;
			return ask(last.question, from, true).then(() => undefined);
		},
		/**
		 * The suggested questions, read once: nothing happens when they are already there or on their way (the docked box on
		 * another page uses this, so a page change doesn't read them again).
		 */
		ensureChips(): Promise<void> {
			if (chips.value.kind === "ready") return Promise.resolve();
			chipsLoad ??= start().finally(() => {
				chipsLoad = undefined;
			});
			return chipsLoad;
		},
		/**
		 * Asks a question for the docked box: the turn joins this conversation (so the Ask Bob page shows it too) but nothing
		 * of this page's field is touched and focus is left alone. Resolves to the turn, or none when it couldn't be asked.
		 */
		askFromDock(question: string): Promise<Turn | undefined> {
			return ask(question, { kind: "dock" }, false);
		},
		/** Sends the failed question again for the docked box; resolves to its turn. */
		retryFromDock(): Promise<Turn | undefined> {
			const last = failed.value;
			return last === undefined ? Promise.resolve(undefined) : ask(last.question, last.from, true);
		},
	};
}

/** What Ask Bob's view is wired to. */
export type BobController = ReturnType<typeof createBobController>;
