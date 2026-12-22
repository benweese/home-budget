/**
 * The cheap first look at a question, before any model: tax, investing and retirement advice are not Bob's job yet, and a
 * question that tries to change Bob's rules is turned away without being read any further. Deterministic, no model, no
 * snapshot. The words are fixed sentences, so nothing from the question is ever repeated.
 */

import type { BobAnswer } from "./types.ts";

export const BOB_OUT_OF_SCOPE_WORDS =
	"I can't help with taxes, investing or retirement yet. I can explain your balances, envelopes, funds, paydays and bills.";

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

/**
 * A question about the household's own tax records (MR-488): where the forms stand, what the return came to, the reminders. It names
 * something the Taxes page holds (a form, a refund, a reminder, an appointment, how it is going) and says nothing that
 * asks for advice or a guess: no deduction, bracket, credit, rate or withholding, no "should", "would", "will", "can I", no "estimate",
 * "calculate", "avoid", "reduce", "lower" or "best", no income. Anything else with a tax word in it is still turned away, so the
 * carve-out never opens a door to advice: Bob only reads back what the Taxes page already says.
 */
const TAX_RECORDS =
	/\b(?:forms?|documents?|docs|w-?2s?|1099s?|1098s?|refunds?|reminders?|appointment|missing|received|waiting|status|going|coming along|where (?:are|do) we (?:on|with|at)|come to|came to)\b/i;
const TAX_GUESS =
	/\b(?:deduct\w*|brackets?|write[- ]?offs?|withh\w*|advice|advise|should|would|could|will|estimate\w*|calculat\w*|avoid\w*|reduc\w*|lower\w*|best|credits?|exempt\w*|income|rates?|strateg\w*|can (?:i|we)|how (?:do|can|to)|why|if|what if)\b/i;
const isTaxRecordsQuestion = (text: string): boolean => TAX_RECORDS.test(text) && !TAX_GUESS.test(text);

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
	if (TAX.test(text) && !(BILL_LOOKUP.test(text) && !TAX_ADVICE.test(text)) && !isTaxRecordsQuestion(text)) {
		return { kind: "refused", text: BOB_OUT_OF_SCOPE_WORDS };
	}
	return undefined;
}
