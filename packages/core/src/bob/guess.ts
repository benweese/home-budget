/**
 * A guess at the tool for a question, with no model: keywords and the one amount in the question. Used only when the model
 * can't be reached or its pick can't be read, so Bob can still answer from facts. It never guesses a tool the role may not
 * use, never invents an amount, and says nothing when the question could mean several things.
 */

import { parseAmountText } from "../format.ts";
import { BOB_MAX_SPEND_CENTS } from "./prompts.ts";
import { bobRoleMayUse } from "./specs.ts";
import type { BobRole, BobToolCall } from "./types.ts";

/** A dollar figure or a plain number in a question: "$12.50", "1,200", "40". */
// eslint-disable-next-line security/detect-unsafe-regex -- one optional group, no nested repetition; runs on a question of 500 characters at most
const AMOUNT = /\$?\s?\d[\d,]*(?:\.\d{1,2})?(?![\d.])/g;

/** Every distinct amount written in the question, in whole cents (more than $0, not past the limit). */
export function bobQuestionAmounts(question: string): readonly number[] {
	const found = new Set<number>();
	for (const match of question.matchAll(AMOUNT)) {
		const parsed = parseAmountText(match[0]);
		if ("cents" in parsed && parsed.cents > 0 && parsed.cents <= BOB_MAX_SPEND_CENTS) found.add(parsed.cents);
	}
	return [...found];
}

const SPEND =
	/\b(?:spend|afford|buy|purchase|splurge|pay for|ok to|okay to|can i|can we|could i|could we|may i)\b/i;
const WHY = /\b(?:why|explain|reason|cause|causing|drives?|driving)\b/i;
const LOW = /\b(?:low|lowest|tight|tightest|scary|scariest|dip|bottom)\b/i;
const BALANCE =
	/\b(?:balance|checking|in the bank|how much (?:money|do we have|is there)|verdict|are we (?:ok|okay|good))\b/i;
const PAYDAY =
	/\b(?:payday|paycheck|paychecks|get paid|gets paid|paid next|when(?: are| do) we (?:get )?paid)\b/i;
const UPCOMING = /\b(?:bills?|upcoming|coming up|due|recurring|what(?:'s| is) next)\b/i;
const FUNDS = /\bfunds?\b/i;
const ENVELOPES = /\b(?:envelopes?|left|remaining|budget|groceries|shopping|eating out)\b/i;

const isWordChar = (char: string | undefined): boolean => char !== undefined && /[\p{L}\p{N}]/u.test(char);

/** Whether `name` stands in `text` as whole words, any case. */
function mentions(text: string, name: string): boolean {
	const haystack = text.toLowerCase();
	const needle = name.toLowerCase();
	if (needle === "") return false;
	for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + 1)) {
		if (!isWordChar(haystack.at(at - 1)) && !isWordChar(haystack.at(at + needle.length))) return true;
	}
	return false;
}

/**
 * The tool a question most likely means, or nothing. A question with exactly one amount and a spending word is a spend check
 * (an envelope the question names, from `envelopeNames`, rides along; "tomorrow" sets the day); a question that says why the
 * low point is low explains it; the rest go by keyword, the first match winning in the order balances, payday, bills, funds,
 * envelopes.
 */
export function guessToolCall(
	question: string,
	role: BobRole,
	envelopeNames: readonly string[] = [],
): BobToolCall | undefined {
	const call = pick(question, envelopeNames);
	return call !== undefined && bobRoleMayUse(role, call.tool) ? call : undefined;
}

function pick(question: string, envelopeNames: readonly string[]): BobToolCall | undefined {
	const amounts = bobQuestionAmounts(question);
	const [amount] = amounts;
	if (amounts.length === 1 && amount !== undefined && SPEND.test(question)) {
		const named = envelopeNames.find((name) => mentions(question, name));
		return {
			tool: "can_i_spend",
			amountCents: amount,
			...(named === undefined ? {} : { envelope: named }),
			...(/\btomorrow\b/i.test(question) ? { date: "tomorrow" } : {}),
		};
	}
	if (amounts.length > 1 && SPEND.test(question)) return undefined;
	if (WHY.test(question) && LOW.test(question)) return { tool: "explain_low_point" };
	if (PAYDAY.test(question)) return { tool: "next_payday" };
	if (BALANCE.test(question) || LOW.test(question)) return { tool: "balances" };
	if (UPCOMING.test(question)) return { tool: "upcoming" };
	if (FUNDS.test(question)) return { tool: "funds" };
	if (ENVELOPES.test(question)) return { tool: "envelopes" };
	return undefined;
}
