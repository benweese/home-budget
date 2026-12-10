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

/** Where a question came from: the field, or a suggested question (by id). */
export type AskedFrom = { readonly kind: "field" } | { readonly kind: "chip"; readonly id: string };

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

	/** `retrying` is a Try again: focus goes back to where the question came from (a chip, or the field), never to the other. */
	async function ask(question: string, from: AskedFrom, retrying: boolean): Promise<void> {
		const asked = question.trim();
		if (asked === "" || pending.value !== undefined) return;
		batch(() => {
			pending.value = asked;
			failed.value = undefined;
			if (from.kind === "field" && !retrying) draft.value = "";
		});
		if (from.kind === "field") focusOn("field");
		else if (retrying) focusOn(`chip:${from.id}`);
		try {
			const answer = await source.askBob(asked);
			const back = answer.kind === "resting" ? await backWords(answer.resetsAt) : undefined;
			made += 1;
			batch(() => {
				turns.value = [
					...turns.value,
					{ id: made, question: asked, answer, ...(back === undefined ? {} : { back }) },
				];
				pending.value = undefined;
			});
			if (answer.kind === "proposal") proposals.open(made, answer);
		} catch (error) {
			const why = error instanceof DataSourceError && error.message !== "" ? [error.message] : [];
			batch(() => {
				failed.value = { question: asked, lines: [...why, W.errorBody], from };
				pending.value = undefined;
			});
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
		/** Reads the suggested questions. A failure leaves the field working: only the chips are missing. */
		async start(): Promise<void> {
			chips.value = { kind: "loading" };
			try {
				chips.value = { kind: "ready", chips: await source.bobChips() };
			} catch {
				chips.value = { kind: "error" };
			}
		},
		setDraft(text: string): void {
			draft.value = text;
		},
		/** Asks what is typed (nothing happens while it is empty or Bob is already answering). */
		submit(): Promise<void> {
			return ask(draft.value, { kind: "field" }, false);
		},
		/** Asks a suggested question in its own words; what is typed stays. */
		askChip(chip: BobSuggestion): Promise<void> {
			return ask(chip.text, { kind: "chip", id: chip.id }, false);
		},
		/** Sends the question that failed again. */
		retry(): Promise<void> {
			const last = failed.value;
			return last === undefined ? Promise.resolve() : ask(last.question, last.from, true);
		},
	};
}

export type BobController = ReturnType<typeof createBobController>;
