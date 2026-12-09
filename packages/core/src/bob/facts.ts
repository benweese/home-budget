/**
 * Words from facts, with no model: the answer Bob gives a chip, the answer he falls back to when a model's text fails the
 * validator, and the demo's answer. Each fact is a whole sentence already, so the answer is the sentences, one to a line.
 */

import { signedMoney } from "../format.ts";
import { BOB_TEXT_MAX, type BobAnswer, type BobFacts } from "./types.ts";
import { bobIsAddress } from "./validate.ts";

/** A figure as the app writes it: money out has the minus (U+2212), money in has no sign. */
export const bobMoney = (cents: number): string => signedMoney(cents).text;

/** Control and format characters: a bell, a zero-width space, a right-to-left override. */
const CONTROL = /\p{Cc}/gu;
const FORMAT = /\p{Cf}/gu;
/** What could ping someone, open a link, tag a channel or format a message where it is posted: `@ < > \` [ ] * _ ~ | # \ { }`. */
const UNSAFE = /[@<>`[\]*_~|#\\{}]/g;
/** Something dotted that may be an address: "evil.com", "discord.gg". */
// eslint-disable-next-line security/detect-unsafe-regex -- character classes split by a literal dot; runs on one fact of a few hundred characters
const DOTTED = /[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;

/**
 * Text from the household (a name, a note) made safe to show or post as it is: control and format characters gone, the
 * characters that mention, tag or format (`@ < > \` [ ] * _ ~ | # \`) gone, and an address or a link broken up so it can't be
 * opened ("discord.gg/abc" reads "discord gg/abc", "https://" reads "https "). Parentheses, apostrophes, dollar signs and the
 * minus stay: they are the app's own words. Applied to every fact, so nothing a note says can reach a chat as a link.
 */
export function bobCleanText(text: string): string {
	return text
		.normalize("NFKC")
		.replace(CONTROL, " ")
		.replace(FORMAT, "")
		.replace(UNSAFE, "")
		.replaceAll("://", " ")
		.replace(DOTTED, (token) => (bobIsAddress(token) ? token.replaceAll(".", " ") : token));
}

/** The longest name a fact carries. */
const NAME_MAX = 60;

/**
 * A name from the household (an envelope, a bill, a person) as a short plain label for a sentence: cleaned as above, with
 * no dollar sign either (so a name can't pass for the app's own amount), one line, at most 60 characters.
 */
export function bobName(name: string): string {
	return bobCleanText(name).replaceAll("$", "").replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
}

/** A sentence that ends in a full stop (or a question or exclamation mark) and holds no line break. */
export function bobSentence(text: string): string {
	const one = text.replace(/\s+/g, " ").trim();
	return /[.!?]$/.test(one) ? one : `${one}.`;
}

/**
 * The answer from the facts alone: each fact's sentence on its own line, in order, and no more than fit in one message (a
 * fact is dropped whole, never cut in the middle, and the first always stays). Whatever could mention someone, open markup or a link
 * is left out of what a note or a name brought in (`bobCleanText`). Deterministic: the same facts, the same words.
 */
export function factsAnswer(facts: BobFacts): Extract<BobAnswer, { kind: "answer" }> {
	const lines: string[] = [];
	let length = 0;
	for (const fact of facts.facts) {
		// Notes and names come from the household, so they may hold anything: nothing in an answer can mention, tag or link.
		const line = bobSentence(bobCleanText(fact.text));
		const next = length + line.length + (lines.length === 0 ? 0 : 1);
		if (lines.length > 0 && next > BOB_TEXT_MAX) break;
		lines.push(line);
		length = next;
	}
	return { kind: "answer", text: lines.join("\n").slice(0, BOB_TEXT_MAX) };
}
