/**
 * "Always put X in Y?" after a fix (core's `ruleFromFix`): the signals and the two writes behind the offer. One controller is
 * shared by every page that can move a charge to another envelope (the Ledger's edit form, Find and fix), so they all ask and
 * answer the same way. It reads and writes only through the DataSource, with the Aliases page's own calls: the table (to decide),
 * the question about earlier entries (only when the box is ticked) and the save. Nothing is written until the admin says Yes.
 */

import { batch, signal } from "@preact/signals";
import {
	ruleDoneWords,
	ruleFromFix,
	ruleOnceWords,
	type RuleFromFix,
	type RuleFromFixInput,
} from "@home-budget/core";
import type { DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";

export type RuleQuestion = Extract<RuleFromFix, { kind: "offer" | "change" }>;
export type RuleInput = Omit<RuleFromFixInput, "table">;

const UNREACHABLE = "Couldn't reach the server, so the rule was not saved. Check the Aliases page.";
const CHANGED = "The Aliases changed while this was open, so no rule was saved. Check the Aliases page.";

export function createRuleOffer(source: DataSource, makeRequestId: () => string = newRequestId) {
	const question = signal<RuleQuestion | undefined>(undefined);
	/** The "Also apply to earlier entries" box: off every time an offer opens. */
	const applyEarlier = signal(false);
	const busy = signal(false);
	/** What the last answer said; it stays until the next offer. */
	const said = signal("");
	/** Counters that move focus: to the question when it opens, to the status line after an answer. */
	const questionSeq = signal(0);
	const saidSeq = signal(0);
	let input: RuleInput | undefined;
	/** The press's request id, made on the first Yes and kept until the server answers, so a retry writes once. */
	let pressId: string | undefined;
	let epoch = 0;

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
		});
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
			said.value = text;
			saidSeq.value += 1;
		});
	};

	const once = (): void => {
		const asked = question.value;
		if (asked === undefined || busy.value) return;
		epoch += 1;
		finish(ruleOnceWords(asked.merchant));
	};

	/** Yes: the table is read again and the offer worked out afresh, so an old copy of a row is never written over a newer one. */
	const yes = async (): Promise<void> => {
		const asked = question.value;
		if (asked === undefined || input === undefined || busy.value) return;
		busy.value = true;
		try {
			const table = await readTable();
			if (table === undefined) {
				said.value = UNREACHABLE;
				saidSeq.value += 1;
				return;
			}
			const fresh = ruleFromFix({ ...input, table });
			if (
				fresh.kind === "nothing" ||
				fresh.kind !== asked.kind ||
				fresh.envelopeId !== asked.envelopeId ||
				(fresh.kind === "change" && asked.kind === "change" && fresh.aliasId !== asked.aliasId)
			) {
				finish(CHANGED);
				return;
			}
			let apply: { readonly asOf: string; readonly count: number } | undefined;
			if (applyEarlier.value) {
				const preview = await source.previewAliasApply(fresh.request);
				if (preview.kind === "preview" && preview.count > 0)
					apply = { asOf: preview.asOf, count: preview.count };
			}
			const result = await source.saveAlias({
				...fresh.request,
				requestId: (pressId ??= makeRequestId()),
				...(apply === undefined ? {} : { apply }),
			});
			if (result.kind === "saved") {
				finish(ruleDoneWords(fresh, result.applied?.words));
			} else if (result.kind === "refused") {
				finish(`The rule was not saved. ${result.errors[result.first] ?? "Check the Aliases page."}`);
			} else {
				finish(`The rule was not saved. ${result.message}`);
			}
			pressId = undefined;
		} catch {
			// The same press id is kept, so a second try writes once.
			said.value = UNREACHABLE;
			saidSeq.value += 1;
		} finally {
			busy.value = false;
		}
	};

	return {
		question,
		applyEarlier,
		busy,
		said,
		questionSeq,
		saidSeq,
		propose,
		setApplyEarlier: (on: boolean): void => {
			applyEarlier.value = on;
		},
		yes,
		once,
	};
}

export type RuleOfferController = ReturnType<typeof createRuleOffer>;
