/**
 * Words from facts, with no model: the answer Bob gives a chip, the answer he falls back to when a model's text fails the
 * validator, and the demo's answer. Each fact is a whole sentence already, so the answer is the sentences, one to a line.
 */

import { signedMoney } from "../format.ts";
import { BOB_TEXT_MAX, type BobAnswer, type BobFacts } from "./types.ts";

/** A figure as the app writes it (MR-160): money out has the minus (U+2212), money in has no sign. */
export const money = (cents: number): string => signedMoney(cents).text;

/** A sentence that ends in a full stop (or a question or exclamation mark) and holds no line break. */
export function sentence(text: string): string {
	const one = text.replace(/\s+/g, " ").trim();
	return /[.!?]$/.test(one) ? one : `${one}.`;
}

/**
 * The answer from the facts alone: each fact's sentence on its own line, in order, and no more than fit in one message (a
 * fact is dropped whole, never cut in the middle, and the first always stays). Deterministic: the same facts, the same words.
 */
export function factsAnswer(facts: BobFacts): Extract<BobAnswer, { kind: "answer" }> {
	const lines: string[] = [];
	let length = 0;
	for (const fact of facts.facts) {
		const line = sentence(fact.text);
		const next = length + line.length + (lines.length === 0 ? 0 : 1);
		if (lines.length > 0 && next > BOB_TEXT_MAX) break;
		lines.push(line);
		length = next;
	}
	return { kind: "answer", text: lines.join("\n").slice(0, BOB_TEXT_MAX) };
}
