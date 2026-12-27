/**
 * "Always put X in Y?" after a fix (core's `ruleFromFix`): the signals and the two writes behind the offer. One controller is
 * shared by every page that can move a charge to another envelope (the Ledger's edit form, Find and fix), so they all ask and
 * answer the same way. It reads and writes only through the DataSource, with the Aliases page's own calls: the table (to decide),
 * the question about earlier entries (only when the box is ticked) and the save. Nothing is written until the admin says Yes.
 */

import { batch, signal } from "@preact/signals";
import {
	ruleApplyWords,
	ruleDoneWords,
	ruleFromFix,
	ruleOnceWords,
	type RuleFromFix,
	type RuleFromFixInput,
} from "@home-budget/core";
import type { DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";

/** An offer to make a new rule or change one, waiting for the admin's answer. */
export type RuleQuestion = Extract<RuleFromFix, { kind: "offer" | "change" }>;
/** The fix just made, from which core decides whether to offer a rule. */
export type RuleInput = Omit<RuleFromFixInput, "table">;

const UNREACHABLE = "Couldn't reach the server, so the rule was not saved. Check the Aliases page.";
const COUNT_FAILED =
	"Couldn't count the earlier entries, so no rule was saved. Untick the box to save the rule alone, or tick it to try again.";
const CHANGED = "The Aliases changed while this was open, so no rule was saved. Check the Aliases page.";

/** What ticking "Also apply to earlier entries" has shown: counting, the count (kept so Yes applies exactly it), or no count. */
export type EarlierPreview =
	| { readonly kind: "counting"; readonly words: string }
	| {
			readonly kind: "ready";
			readonly words: string;
			readonly asOf: string;
			readonly count: number;
			/** The row the count was worked out for: Yes applies it only to the same row. */
			readonly row: string;
	  }
	| { readonly kind: "problem"; readonly words: string };

/** The state and writes behind the rule offer shown after the admin moves a charge. */
export function createRuleOffer(source: DataSource, makeRequestId: () => string = newRequestId) {
	const question = signal<RuleQuestion | undefined>(undefined);
	/** The "Also apply to earlier entries" box: off every time an offer opens. */
	const applyEarlier = signal(false);
	/** The count behind that box, shown before Yes (set when the box is ticked, gone when it is not). */
	const preview = signal<EarlierPreview | undefined>(undefined);
	const busy = signal(false);
	/** What the last answer said; it stays until the next offer. */
	const said = signal("");
	/** Counters that move focus: to the question when it opens, to the status line after an answer. */
	const questionSeq = signal(0);
	const saidSeq = signal(0);
	let input: RuleInput | undefined;
	/** The press's request id, made on the first Yes and kept until the server answers, so a retry writes once. */
	let pressId: string | undefined;
	/** The row that id was used for: a retry that would write a different row gets a new id (never the old one with new words). */
	let pressRow: string | undefined;
	let epoch = 0;
	let previewSeq = 0;

	const readTable = async () => {
		try {
			return await source.aliasesSnapshot();
		} catch {
			return undefined;
		}
	};

	/** After a fix: decide, and open the question only for an offer or a change. Anything else says nothing. */
	const propose = async (next: RuleInput): Promise<void> => {
		epoch += 1;
		const mine = epoch;
		batch(() => {
			question.value = undefined;
			said.value = "";
			applyEarlier.value = false;
			preview.value = undefined;
		});
		previewSeq += 1;
		if (next.role !== "admin") return;
		const table = await readTable();
		if (mine !== epoch) return;
		const result = ruleFromFix({ ...next, table });
		if (result.kind === "nothing") return;
		input = next;
		pressId = undefined;
		batch(() => {
			question.value = result;
			questionSeq.value += 1;
		});
	};

	const finish = (text: string): void => {
		batch(() => {
			question.value = undefined;
			preview.value = undefined;
			said.value = text;
			saidSeq.value += 1;
		});
	};

	/** The box was ticked or cleared: ticked, ask the Aliases page's own question now, so the count is on the page before Yes. */
	const setApplyEarlier = (on: boolean): void => {
		applyEarlier.value = on;
		previewSeq += 1;
		const mine = previewSeq;
		const asked = question.value;
		if (!on || asked === undefined) {
			preview.value = undefined;
			return;
		}
		preview.value = { kind: "counting", words: "Counting the earlier entries." };
		void (async () => {
			let next: EarlierPreview;
			try {
				const result = await source.previewAliasApply(asked.request);
				next =
					result.kind === "preview"
						? {
								kind: "ready",
								words: ruleApplyWords(result.count, result.capWords),
								asOf: result.asOf,
								count: result.count,
								row: JSON.stringify(asked.request),
							}
						: {
								kind: "problem",
								words:
									result.kind === "refused" ? (result.errors[result.first] ?? COUNT_FAILED) : result.message,
							};
			} catch {
				next = { kind: "problem", words: COUNT_FAILED };
			}
			if (mine === previewSeq) preview.value = next;
		})();
	};

	const once = (): void => {
		const asked = question.value;
		if (asked === undefined || busy.value) return;
		epoch += 1;
		previewSeq += 1;
		preview.value = undefined;
		finish(ruleOnceWords(asked.merchant));
	};

	/**
	 * Yes: the table is read again and the offer worked out afresh, so an old copy of a row is never written over a newer one.
	 * With the box ticked it applies exactly the count that was shown. A new offer that opens while this waits is never clobbered.
	 */
	const yes = async (): Promise<void> => {
		const asked = question.value;
		const given = input;
		if (asked === undefined || given === undefined || busy.value) return;
		const shown = preview.value;
		if (applyEarlier.value && shown?.kind === "counting") return;
		if (applyEarlier.value && shown?.kind !== "ready") {
			said.value = COUNT_FAILED;
			saidSeq.value += 1;
			return;
		}
		const mine = epoch;
		const current = (): boolean => mine === epoch;
		busy.value = true;
		try {
			const table = await readTable();
			if (!current()) return;
			if (table === undefined) {
				said.value = UNREACHABLE;
				saidSeq.value += 1;
				return;
			}
			const fresh = ruleFromFix({ ...given, table });
			if (
				fresh.kind === "nothing" ||
				fresh.kind !== asked.kind ||
				fresh.envelopeId !== asked.envelopeId ||
				(fresh.kind === "change" && asked.kind === "change" && fresh.aliasId !== asked.aliasId) ||
				(shown?.kind === "ready" && applyEarlier.value && shown.row !== JSON.stringify(fresh.request))
			) {
				finish(CHANGED);
				return;
			}
			const apply =
				applyEarlier.value && shown?.kind === "ready" && shown.count > 0
					? { asOf: shown.asOf, count: shown.count }
					: undefined;
			const row = JSON.stringify(fresh.request) + JSON.stringify(apply ?? null);
			if (pressRow !== row) pressId = undefined;
			pressRow = row;
			const result = await source.saveAlias({
				...fresh.request,
				requestId: (pressId ??= makeRequestId()),
				...(apply === undefined ? {} : { apply }),
			});
			pressId = undefined;
			const words =
				result.kind === "saved"
					? ruleDoneWords(fresh, result.applied?.words)
					: result.kind === "refused"
						? `The rule was not saved. ${result.errors[result.first] ?? "Check the Aliases page."}`
						: `The rule was not saved. ${result.message}`;
			if (current()) finish(words);
			// Another offer opened meanwhile: say what was done, quietly, without taking its question or its focus.
			else said.value = words;
		} catch {
			// The same press id is kept, so a second try writes once.
			if (current()) {
				said.value = UNREACHABLE;
				saidSeq.value += 1;
			}
		} finally {
			busy.value = false;
		}
	};

	return {
		question,
		applyEarlier,
		preview,
		busy,
		said,
		questionSeq,
		saidSeq,
		propose,
		setApplyEarlier,
		yes,
		once,
	};
}

/** What the rule offer is wired to. */
export type RuleOfferController = ReturnType<typeof createRuleOffer>;
