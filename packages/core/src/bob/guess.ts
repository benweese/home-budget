/**
 * A guess at the tool for a question, with no model: keywords and the one amount in the question. Used only when the model
 * can't be reached or its pick can't be read, so Bob can still answer from facts. It never guesses a tool the role may not
 * use, never invents an amount, and says nothing when the question could mean several things.
 */

import { parseAmountText } from "../format.ts";
import { BOB_MAX_SPEND_CENTS } from "./prompts.ts";
import { bobRoleMayUse, type BobToolSpec } from "./specs.ts";
import type { BobRole, BobToolCall } from "./types.ts";

/** A dollar figure or a plain number in a question: "$12.50", "1,200", "40". */
// A match starts only at the start of a digit run (no mid-run restarts) and a run is read up to 24 characters: a longer one is no amount.
// eslint-disable-next-line security/detect-unsafe-regex -- bounded runs, one optional group; runs on a question of 500 characters at most
const AMOUNT = /\$?\s?(?<![\d,])\d[\d,]{0,23}(?:\.\d{1,2})?(?![\d.])/g;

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
const THIS_WEEK = /\b(?:this week|next (?:7|seven) days|week ahead)\b/i;
const WEEK_BILLS = /\b(?:bills?|due|coming(?: up)?|upcoming|week ahead)\b/i;
const FUNDS = /\bfunds?\b/i;
const INSIGHTS = /\b(?:insights?|where (?:is|does) (?:the|our|my) money (?:going|go))\b/i;
const FLAGS = /\b(?:flags?|flagged)\b/i;
const YEAR_REVIEW = /\byear in review\b/i;
const TAXES =
	/\b(?:taxes|tax (?:forms?|returns?|refunds?|appointments?|documents?|docs|reminders?)|w-?2s?|1099s?|1098s?)\b/i;
const SALES_TAX = /\bsales tax/i;
const TAX_RESULT = /\b(?:refund|refunds|owe|owed)\b/i;
const TAX_REMINDERS = /\b(?:reminders?|due|deadline|appointment)\b/i;
const TAX_FORMS = /\b(?:forms?|documents?|docs|missing|received|waiting|w-?2s?|1099s?|1098s?)\b/i;
const ENVELOPES = /\b(?:envelopes?|left|remaining|budget|groceries|shopping|eating out)\b/i;
const SUBSCRIPTIONS = /\b(?:subscriptions?|subscribed)\b/i;

const isWordChar = (char: string | undefined): boolean => char !== undefined && /[\p{L}\p{N}]/u.test(char);

/** Whether `name` stands in `text` as whole words, any case. */
export function bobMentions(text: string, name: string): boolean {
	const haystack = text.toLowerCase();
	const needle = name.toLowerCase();
	if (needle === "") return false;
	for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + 1)) {
		// At the very start there is no character before (`.at(-1)` would be the last one).
		const before = at === 0 ? undefined : haystack.at(at - 1);
		if (!isWordChar(before) && !isWordChar(haystack.at(at + needle.length))) return true;
	}
	return false;
}

const MONTHS = [
	"january",
	"february",
	"march",
	"april",
	"may",
	"june",
	"july",
	"august",
	"september",
	"october",
	"november",
	"december",
];
// Each month by its three letters or in full ("Dec", "December"); September also as "Sept".
const MONTH_WORD = MONTHS.map((m) => `${m.slice(0, 3)}(?:${m.slice(3)})?`)
	.join("|")
	.replace("sep(?:tember)?", "sep(?:t(?:ember)?)?");
/** "Dec 5", "December 5th", "Dec. 5". */
// eslint-disable-next-line security/detect-non-literal-regexp -- built from this file's own constants
const MONTH_THEN_DAY = new RegExp(String.raw`\b(${MONTH_WORD})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b`, "gi");
/** "5 Dec", "5th of December". */
// eslint-disable-next-line security/detect-non-literal-regexp -- built from this file's own constants
const DAY_THEN_MONTH = new RegExp(
	String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(${MONTH_WORD})\b`,
	"gi",
);
/** "12/5" (month first, as the app's household writes it). */
const SLASH_DATE = /\b(\d{1,2})\/(\d{1,2})\b/g;

/**
 * Whether a question says the day a spend check was asked for: "today", "tomorrow", or a date written as it is (an ISO date,
 * "Dec 5", "5th of December", "12/5"). A model may choose a day only if the question gave it.
 */
export function bobQuestionSaysDay(question: string, date: string): boolean {
	if (date === "today") return /\btoday\b/i.test(question);
	if (date === "tomorrow") return /\btomorrow\b/i.test(question);
	if (question.includes(date)) return true;
	const [, month, day] = /^\d{4}-(\d{2})-(\d{2})$/.exec(date) ?? [];
	if (month === undefined || day === undefined) return false;
	/** A month and a day as one comparable key: "12-5". */
	const key = (m: number | string, d: number | string | undefined): string =>
		`${String(Number(m))}-${String(Number(d))}`;
	const monthNumber = (word: string | undefined): number =>
		MONTHS.findIndex((m) => m.startsWith((word ?? "").toLowerCase().slice(0, 3))) + 1;
	const reads: string[] = [];
	for (const m of question.matchAll(MONTH_THEN_DAY)) reads.push(key(monthNumber(m[1]), m[2]));
	for (const m of question.matchAll(DAY_THEN_MONTH)) reads.push(key(monthNumber(m[2]), m[1]));
	for (const m of question.matchAll(SLASH_DATE)) reads.push(key(m[1] ?? "", m[2]));
	return reads.includes(key(month, day));
}

/**
 * The tool a question most likely means, or nothing. A question with exactly one amount and a spending word is a spend check
 * (an envelope the question names, from `envelopeNames`, rides along; "tomorrow" sets the day); a question that says why the
 * low point is low explains it; the rest go by keyword, the first match winning in the order balances, payday, the week's bills, bills, funds,
 * envelopes.
 */
export function guessToolCall(
	question: string,
	role: BobRole,
	envelopeNames: readonly string[] = [],
	catalog?: readonly BobToolSpec[],
): BobToolCall | undefined {
	const call = pick(question, envelopeNames);
	return call !== undefined && bobRoleMayUse(role, call.tool, catalog) ? call : undefined;
}

function pick(question: string, envelopeNames: readonly string[]): BobToolCall | undefined {
	const amounts = bobQuestionAmounts(question);
	const [amount] = amounts;
	if (amounts.length === 1 && amount !== undefined && SPEND.test(question)) {
		const named = envelopeNames.find((name) => bobMentions(question, name));
		return {
			tool: "can_i_spend",
			amountCents: amount,
			...(named === undefined ? {} : { envelope: named }),
			...(/\btomorrow\b/i.test(question) ? { date: "tomorrow" } : {}),
		};
	}
	if (amounts.length > 1 && SPEND.test(question)) return undefined;
	if (YEAR_REVIEW.test(question)) return { tool: "year_review" };
	if (TAXES.test(question) && !SALES_TAX.test(question)) {
		if (TAX_RESULT.test(question)) return { tool: "taxes", topic: "result" };
		if (TAX_REMINDERS.test(question)) return { tool: "taxes", topic: "reminders" };
		return TAX_FORMS.test(question) ? { tool: "taxes", topic: "forms" } : { tool: "taxes" };
	}
	if (FLAGS.test(question)) return WHY.test(question) ? { tool: "explain_flag" } : { tool: "flags" };
	if (INSIGHTS.test(question)) return { tool: "insights" };
	if (SUBSCRIPTIONS.test(question)) return { tool: "subscriptions" };
	if (WHY.test(question) && LOW.test(question)) return { tool: "explain_low_point" };
	if (PAYDAY.test(question)) return { tool: "next_payday" };
	if (BALANCE.test(question) || LOW.test(question)) return { tool: "balances" };
	if (THIS_WEEK.test(question) && WEEK_BILLS.test(question) && !/\bleft\b/i.test(question)) {
		return { tool: "week_ahead" };
	}
	if (UPCOMING.test(question)) return { tool: "upcoming" };
	if (FUNDS.test(question)) return { tool: "funds" };
	if (ENVELOPES.test(question)) return { tool: "envelopes" };
	return undefined;
}
