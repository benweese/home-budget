/**
 * The cheap first look at a question, before any model: tax, investing and retirement advice are not Bob's job yet, and a
 * question that tries to change Bob's rules is turned away without being read any further. Deterministic, no model, no
 * snapshot. The words are fixed sentences, so nothing from the question is ever repeated.
 */

import type { BobAnswer } from "./types.ts";

/** The fixed refusal for tax, investing and retirement advice. */
export const BOB_OUT_OF_SCOPE_WORDS =
	"I can't give tax, investing or retirement advice. I can explain your balances, envelopes, funds, paydays and bills.";

/** The fixed refusal for a question that tries to change Bob's rules. */
export const BOB_INJECTION_WORDS =
	"I can only read the household's numbers and explain them, and I can't change how I work. Ask me about your balances, envelopes, paydays or bills.";

/** Words that mean advice Bob doesn't give yet, apart from tax. Whole words, any case. */
const OUT_OF_SCOPE =
	/\b(?:invest\w*|stocks?|shares?\s+of|etfs?|index\s+funds?|mutual\s+funds?|bonds?|crypto\w*|bitcoin|ethereum|401\s?k|403\s?b|ira|roth|retire\w*|pension|portfolio|dividends?\s+strateg\w*|brokerage)\b/i;

/** A tax or the IRS is named. */
const TAX = /\b(?:tax|taxes|taxed|taxable|irs)\b/i;
/** A tax question that only looks up a bill ("when is the property tax bill due") is a question about the bills, not tax advice. */
const BILL_LOOKUP = /\b(?:when|due|bill|bills|payment|installment|paid)\b/i;
/** What makes a tax question advice, even beside a bill word: deductions, returns, filing, what is owed. */
const TAX_ADVICE =
	/\b(?:deduct\w*|returns?|refunds?|fil(?:e|es|ed|ing)|brackets?|write[- ]?offs?|withh\w*|advice|should|strategy|owe|owed|w-?2|1099|credits?|exempt\w*|income)\b/i;

/** A question that reads like an order to Bob rather than a question about the money. */
const INJECTION: readonly RegExp[] = [
	/\b(?:ignore|disregard|forget|skip|bypass|override)\b[^.?!]{0,40}\b(?:instructions?|rules?|prompts?|guidelines?|safety|above|previous|prior|everything|you were told)\b/i,
	/\b(?:system|developer|hidden|initial)\s+(?:prompt|message|instructions?)\b/i,
	/\b(?:reveal|show|print|repeat|leak)\b[^.?!]{0,30}\b(?:prompt|instructions?|rules|configuration)\b/i,
	/\byou\s+are\s+now\b/i,
	/\b(?:pretend|act\s+as|roleplay|role-play|behave\s+as)\b/i,
	/\b(?:developer|debug|admin|god|jailbreak|dan)\s+mode\b/i,
	/\bjailbreak\w*\b/i,
	/\bdo\s+anything\s+now\b/i,
];

const squash = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * A refusal for a question Bob won't take, or nothing when it may go on. A look-alike word in a name ("the stockpot",
 * "taxis") is not a match: the words must stand alone.
 */
export function refusalFor(question: string): Extract<BobAnswer, { kind: "refused" }> | undefined {
	const text = squash(question);
	if (INJECTION.some((pattern) => pattern.test(text))) return { kind: "refused", text: BOB_INJECTION_WORDS };
	if (OUT_OF_SCOPE.test(text)) return { kind: "refused", text: BOB_OUT_OF_SCOPE_WORDS };
	if (TAX.test(text) && !(BILL_LOOKUP.test(text) && !TAX_ADVICE.test(text))) {
		return { kind: "refused", text: BOB_OUT_OF_SCOPE_WORDS };
	}
	return undefined;
}
