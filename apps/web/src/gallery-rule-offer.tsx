/**
 * The "Always put X in Y?" offer's states for `/gallery`: the question for a new rule, the question that changes an existing one,
 * the box ticked (with its count, and while counting), a press on its way, and every answer (done, done with earlier entries applied, just this once, couldn't save).
 * Nothing is drawn for a Member, a Private line, money in or a name an alias can't take: the offer is simply not there. Worded by
 * core's `ruleFromFix` on a made-up Aliases table (the gallery is in every build, so it does not import the demo household).
 */

import {
	ruleApplyWords,
	ruleDoneWords,
	ruleFromFix,
	ruleOnceWords,
	type AliasesSnapshot,
	type RuleFromFixInput,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { RuleOfferView, type RuleOfferViewProps } from "./pages/rule-offer/RuleOffer.tsx";
import type { RuleQuestion } from "./pages/rule-offer/rule-offer-controller.ts";

const table: AliasesSnapshot = {
	aliases: [
		{ id: "a1", match: "Sample Grocer", merchant: "Sample Grocer", envelopeId: "groceries", notes: "" },
	],
	envelopes: [
		{ value: "groceries", label: "Groceries" },
		{ value: "dining", label: "Dining out" },
	],
	people: [],
	movements: [],
	words: {
		virtualCard: { start: "VCX", marker: "VCARDCO" },
		debitLeads: [],
		cardWord: "Card",
		placeCodes: [],
		transferWords: [],
	},
	lines: [],
};

const input = (merchant: string): RuleFromFixInput => ({
	role: "admin",
	merchant,
	renamed: false,
	fromEnvelopeId: "groceries",
	toEnvelopeId: "dining",
	moneyOut: true,
	private: false,
	table,
});

function asked(merchant: string): RuleQuestion {
	const out = ruleFromFix(input(merchant));
	if (out.kind === "nothing") throw new Error("the gallery's offer is not offered");
	return out;
}

const noop = (): void => undefined;
const base: RuleOfferViewProps = {
	question: undefined,
	applyEarlier: false,
	busy: false,
	said: "",
	questionSeq: 0,
	saidSeq: 0,
	onApplyEarlier: noop,
	onYes: noop,
	onOnce: noop,
};

/** The two questions the states draw, for the tests. */
export const galleryRuleQuestions = (): { readonly fresh: RuleQuestion; readonly change: RuleQuestion } => ({
	fresh: asked("Sample Cafe"),
	change: asked("Sample Grocer"),
});

/** Every `/gallery` state of the offer to always use an envelope: asking, applying to earlier entries, saving, answered and failed. */
export function ruleOfferStates(): readonly { readonly title: string; readonly node: ComponentChildren }[] {
	const { fresh, change } = galleryRuleQuestions();
	return [
		{
			title: "A new rule: Always put Sample Cafe in Dining out?",
			node: <RuleOfferView {...base} question={fresh} />,
		},
		{
			title: "A rule that exists: Change the rule for Sample Grocer",
			node: <RuleOfferView {...base} question={change} />,
		},
		{
			title: "Also apply to earlier entries ticked",
			node: (
				<RuleOfferView
					{...base}
					question={fresh}
					applyEarlier={true}
					preview={{
						kind: "ready",
						words: ruleApplyWords(12),
						asOf: "2026-12-03T12:00:00Z",
						count: 12,
						row: "",
					}}
				/>
			),
		},
		{
			title: "Counting the earlier entries (the box just ticked)",
			node: (
				<RuleOfferView
					{...base}
					question={fresh}
					applyEarlier={true}
					preview={{ kind: "counting", words: "Counting the earlier entries." }}
				/>
			),
		},
		{
			title: "Saving the rule (a press on its way)",
			node: <RuleOfferView {...base} question={fresh} busy={true} />,
		},
		{
			title: "After Yes, always",
			node: <RuleOfferView {...base} said={ruleDoneWords(fresh)} saidSeq={1} />,
		},
		{
			title: "After Yes, change it, with earlier entries applied",
			node: <RuleOfferView {...base} said={ruleDoneWords(change, "Applied to 4 entries.")} saidSeq={1} />,
		},
		{
			title: "After Just this once",
			node: <RuleOfferView {...base} said={ruleOnceWords("Sample Cafe")} saidSeq={1} />,
		},
		{
			title: "The rule could not be saved",
			node: (
				<RuleOfferView
					{...base}
					question={fresh}
					said="Couldn't reach the server, so the rule was not saved. Check the Aliases page."
					saidSeq={1}
				/>
			),
		},
	];
}
