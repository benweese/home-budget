/**
 * "What are my insights?", "any flags?" and "why is there a flag on Dec 3?" without a model (MR-260, MR-261). `parseReadQuestion`
 * reads the plain ways of asking and returns the tool call they mean (`insights`, `flags` or `explain_flag`), so Bob can answer from
 * the facts: no model, no neurons, the same words every time, and it works with no `AI` bound. Like the spend question it is strict
 * on purpose: after the one key word (insights, or flag), the day and the kind of flag are taken out, every word left has to be a
 * plain filler word ("what are my ... right now"). Any other word (a store, a verb that asks Bob to do something, a second thing
 * to look up) means the question is not read here, and it goes on to the model as before. Pure: a question in, a call out.
 *
 * The day is read for what it says, not for what year it is: "Dec 3" is any flag on a December 3rd, so a question never has to know
 * today. The flags the call matches are the ones that are open, which the tool decides.
 */

import { isIsoDate } from "../dates.ts";
import { FLAG_RULES, type FlagRule } from "../flags/types.ts";
import { bobRefusalFor } from "./spend-question.ts";
import { bobVerifiedAsker, runBobTool } from "./tools.ts";
import { factsAnswer } from "./facts.ts";
import type { BobRun } from "./answer.ts";
import { BOB_NO_NUMBERS_WORDS } from "./chips.ts";
import {
	BOB_QUESTION_MAX,
	type BobAsker,
	type BobSnapshotLoader,
	type BobSnapshots,
	type BobToolCall,
} from "./types.ts";

// ---------------------------------------------------------------------------------------------------------------
// Reading the words

const MONTH_WORD =
	"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const MONTH_NUMBERS: readonly string[] = [
	"jan",
	"feb",
	"mar",
	"apr",
	"may",
	"jun",
	"jul",
	"aug",
	"sep",
	"oct",
	"nov",
	"dec",
];

/** The question as plain lower-case words: marks and apostrophes gone ("what's" is "whats"), single spaces. */
function plain(question: string): string {
	return question
		.normalize("NFKC")
		.toLowerCase()
		.replace(/[‘’']/g, "")
		.replace(/[^a-z0-9/ -]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

/** Politeness at the start that doesn't change what is asked. "can you" counts only before a word that asks to be told. */
const LEAD = /^(?:hey|hi|hello|ok|okay|so|bob|budget bob|please|pls)\b\s*/;
const ASK_LEAD = /^(?:can|could|would|will) you (?=(?:please )?(?:show|tell|list|explain|give)\b)/;

/** Takes the polite words off the front one at a time (one repeated group would be a pattern that can backtrack for long). */
function withoutPoliteWords(text: string): string {
	let rest = text;
	for (let before = ""; before !== rest;) {
		before = rest;
		rest = rest.replace(LEAD, "");
	}
	return rest;
}

function withoutLead(text: string): string {
	return withoutPoliteWords(withoutPoliteWords(text).replace(ASK_LEAD, "")).trim();
}

const pad = (n: string): string => n.padStart(2, "0");

/** "MM-DD" for a month word and a day number that make a real day (Feb 29 counts), else undefined. */
function monthDay(month: string, day: string): string | undefined {
	const number = MONTH_NUMBERS.indexOf(month.slice(0, 3)) + 1;
	const text = `${pad(String(number))}-${pad(day)}`;
	return isIsoDate(`2024-${text}`) ? text : undefined;
}

const DAY_PATTERNS: readonly RegExp[] = [
	/\b\d{4}-\d{2}-\d{2}\b/g,
	new RegExp(`\\b${MONTH_WORD}\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, "g"),
	new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_WORD}\\b`, "g"),
	/\b\d{1,2}\/\d{1,2}\b/g,
	/\b(?:today|yesterday)\b/g,
];

/** A day the way a flag call carries it: `YYYY-MM-DD`, `MM-DD`, "today" or "yesterday". */
function dayToken(raw: string): string | undefined {
	if (raw === "today" || raw === "yesterday") return raw;
	if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return isIsoDate(raw) ? raw : undefined;
	const slash = /^(\d{1,2})\/(\d{1,2})$/.exec(raw);
	if (slash !== null) {
		const [, month = "", day = ""] = slash;
		const text = `${pad(month)}-${pad(day)}`;
		return isIsoDate(`2024-${text}`) ? text : undefined;
	}
	const named = new RegExp(`^(${MONTH_WORD})\\s+(\\d{1,2})`).exec(raw);
	if (named !== null) {
		const [, month = "", day = ""] = named;
		return monthDay(month, day);
	}
	const flipped = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_WORD})$`).exec(raw);
	if (flipped === null) return undefined;
	const [, day = "", month = ""] = flipped;
	return monthDay(month, day);
}

/** The words that name each kind of flag. */
const RULE_WORDS: readonly (readonly [FlagRule, RegExp])[] = [
	["big-charge", /\b(?:bigger than (?:usual|normal)|big charge|large charge|unusually (?:big|large))\b/g],
	["double-charge", /\b(?:possible )?(?:double charge|doubled charge|duplicate charge|charged twice)\b/g],
	["new-subscription", /\b(?:new )?subscription\b/g],
	["missing-bill", /\b(?:missing bill|late bill|bill hasnt shown up|bill has not shown up|bills?)\b/g],
	["envelope-pace", /\b(?:envelope may run out|running out|run out|envelope pace|envelope)\b/g],
	["canary-hit", /\bcanary(?: token)?\b/g],
	["look-later", /\blook at (?:this )?later\b/g],
	["price-up", /\bprice (?:went up|increase)\b/g],
	["large-deposit", /\b(?:large|big) deposit\b/g],
	["big-bill", /\b(?:big bill|annual bill|yearly bill)\b/g],
	["probably-ended", /\b(?:probably ended|may have ended|ended bill)\b/g],
	["bank-account", /\bfix (?:this |that |the )?account\b/g],
	[
		"debt-payment",
		/\b(?:missed payment|debt payment(?: missing)?|payment hasnt shown up|payment has not shown up)\b/g,
	],
	["closed-card-charge", /\b(?:closed card(?: charge| charged)?|charge on a closed card)\b/g],
];

interface Parts {
	/** The one day named, or `null` when two or an unreadable one are named. Undefined when none is. */
	readonly day: string | null | undefined;
	/** The one kind named, or `null` when two are. Undefined when none is. */
	readonly rule: FlagRule | null | undefined;
	/** What is left once the day and the kind are taken out. */
	readonly rest: string;
}

/** Undefined when nothing was named, null when more than one thing was. */
const theOnly = <T>(named: readonly T[]): T | null | undefined => (named.length > 1 ? null : named[0]);

function partsOf(text: string): Parts {
	let rest = text;
	// A day that can't be read is kept as null, so it isn't taken for no day at all.
	const days: (string | null)[] = [];
	for (const pattern of DAY_PATTERNS) {
		rest = rest.replace(pattern, (match) => {
			days.push(dayToken(match) ?? null);
			return " ";
		});
	}
	const rules: FlagRule[] = [];
	for (const [rule, pattern] of RULE_WORDS) {
		rest = rest.replace(pattern, () => {
			if (!rules.includes(rule)) rules.push(rule);
			return " ";
		});
	}
	return {
		day: theOnly(days),
		rule: theOnly(rules),
		rest: rest.replace(/\s+/g, " ").trim(),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The two grammars

/** Words that may stand around "flags" and "insights" without asking for anything else. */
const FILLER = new Set(
	(
		"the a an this that these those my our on for from of about is are was were there did do does i we me get got have has had " +
		"any all open current active right now here raised show list give tell what which whats how many and or it its please " +
		"see check look at up with as in charge purchase transaction item one thing warning warnings alert alerts " +
		"say tell month spending money"
	).split(" "),
);
const EXPLAIN_WORDS =
	"explain|why|how come|tell me about|whats (?:this|that) about|what does (?:this|that|it) mean";
const EXPLAIN = new RegExp(`\\b(?:${EXPLAIN_WORDS})\\b`);
/** What makes "flags" a question and not an order ("flag this charge" asks Bob to do something he cannot). */
const LIST_WORD =
	/\b(?:what|which|whats|any|are there|is there|do i have|do we have|show|list|give|how many|see)\b/;
/** A bare noun phrase: "my flags", "open warning flags". */
const NOUN_ONLY = new Set("the my our open current active all warning warnings".split(" "));
/**
 * "flag" as a verb: an order ("flag the big charge", "please flag the envelope"), not a question about a flag. The verb opens the
 * sentence (after "now", "also" ...), or has "any" right after it ("do I flag any double charge"; "any" would otherwise make it
 * look like a list question). The noun comes last or before "on", "there", "from" ("the big charge flag", "a flag on Dec 3"),
 * and the plural "flags" is always the noun.
 */
const FLAG_VERB = /^(?:(?:now|also|then|just|and|so) )*flag\b|\bflag any\b/;
const FLAG_WORD = /\b(?:flags?|flagged)\b/;
const INSIGHT_WORD = /\binsights?\b/;

/** Fixed ways to ask where the money is going, with no key word. */
const SPENDING_QUESTIONS: readonly RegExp[] = [
	/^where is (?:the|our|my) money going(?: this month)?$/,
	/^how (?:is|are) (?:the |our |my )?spending(?: going| doing)?(?: this month)?$/,
	/^how does (?:this|the current) month compare (?:to|with|against) last month$/,
];

const onlyFiller = (rest: string): boolean =>
	rest.split(" ").every((word) => word === "" || FILLER.has(word));

/**
 * The call a question asks for, or nothing when it is not one of these plain questions (see the file's header). "What are my
 * insights" is `insights`; "any flags?" is `flags`; "explain this flag", "why is there a flag on Dec 3" and "explain the double
 * charge flag" are `explain_flag` (with the day and the kind when the question says them).
 */
export function parseReadQuestion(question: string): BobToolCall | undefined {
	if (question.length > BOB_QUESTION_MAX) return undefined;
	const text = withoutLead(plain(question));
	if (text === "") return undefined;

	if (SPENDING_QUESTIONS.some((pattern) => pattern.test(text))) return { tool: "insights" };

	if (FLAG_VERB.test(text)) return undefined;
	const asksFlags = FLAG_WORD.test(text);
	const asksInsights = INSIGHT_WORD.test(text);
	if (asksFlags === asksInsights) return undefined;

	if (asksInsights) {
		const rest = text.replace(INSIGHT_WORD, " ").replace(/\s+/g, " ").trim();
		return onlyFiller(rest) ? { tool: "insights" } : undefined;
	}

	const explains = EXPLAIN.test(text);
	const parts = partsOf(text.replace(EXPLAIN, " ").replace(FLAG_WORD, " "));
	if (parts.day === null || parts.rule === null || !onlyFiller(parts.rest)) return undefined;
	const nounOnly = parts.rest.split(" ").every((word) => word === "" || NOUN_ONLY.has(word));
	if (!explains && !LIST_WORD.test(text) && !nounOnly) return undefined;
	if (!explains && parts.day === undefined && parts.rule === undefined) return { tool: "flags" };
	return {
		tool: "explain_flag",
		...(parts.day === undefined ? {} : { date: parts.day }),
		...(parts.rule === undefined ? {} : { rule: parts.rule }),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// A model's pick must be what the question says

/** The flag kinds a question names, for checking a model's pick (it may not make up a kind or a day the question never gave). */
export function questionNamesFlagRule(question: string, rule: FlagRule): boolean {
	return FLAG_RULES.includes(rule) && partsOf(plain(question)).rule === rule;
}

/** Whether the question says the day a flag call carries ("MM-DD" matches the same month and day in any year). */
export function questionNamesFlagDay(question: string, date: string): boolean {
	const said = partsOf(plain(question)).day;
	return said === date || (/^\d{4}-/.test(date) && said === date.slice(5));
}

/**
 * Whether a question about a flag says which one: a day (even one that can't be read, or a second one) or a kind of flag. The
 * keyword guess can't carry either, so it must not explain the top flag for such a question.
 */
export function questionNarrowsFlags(question: string): boolean {
	const { day, rule } = partsOf(plain(question));
	return day !== undefined || rule !== undefined;
}

/** Why a model's `explain_flag` pick isn't about what the question says, or nothing when it is (or the pick is another tool). */
export function explainFlagProblem(call: BobToolCall, question: string): string | undefined {
	if (call.tool !== "explain_flag") return undefined;
	if (call.date !== undefined && !questionNamesFlagDay(question, call.date)) return "date-not-in-question";
	if (call.rule !== undefined && !questionNamesFlagRule(question, call.rule)) return "rule-not-in-question";
	return undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// Answering with no model

/** What answering an insights or flags question without a model needs. */
export interface ReadQuestionInput {
	readonly question: string;
	readonly asker: BobAsker;
	readonly snapshotFor: BobSnapshotLoader;
	readonly now: Date;
}

async function loadFor(call: BobToolCall, loader: BobSnapshotLoader): Promise<BobSnapshots> {
	if (call.tool === "insights") {
		const insights = await loader.insights?.();
		return insights === undefined ? {} : { insights };
	}
	const flags = await loader.flags?.();
	return flags === undefined ? {} : { flags };
}

const NO_USAGE = { inputTokens: 0, outputTokens: 0 } as const;

/**
 * A plain insights or flags question answered from the facts alone, or nothing when the question is not one (it then goes the usual
 * way). It loads only the one view the call reads, and only after the words have matched. No model is called, so the Worker
 * answers it before taking a place in the day's allowance. Never throws.
 */
export async function answerReadQuestion(input: ReadQuestionInput): Promise<BobRun | undefined> {
	const question = input.question.replace(/\s+/g, " ").trim();
	const call = parseReadQuestion(question);
	if (call === undefined || bobRefusalFor(question) !== undefined) return undefined;
	const stop = (detail: string): BobRun => ({
		answer: { kind: "unavailable", text: BOB_NO_NUMBERS_WORDS },
		source: "rules",
		tool: call.tool,
		fallback: "tool-failed",
		detail,
		modelCalls: 0,
		reportedNeurons: 0,
		reportedCalls: 0,
		usage: NO_USAGE,
		usageComplete: true,
	});
	try {
		const snapshots = await loadFor(call, input.snapshotFor);
		const asker = bobVerifiedAsker(input.asker, undefined);
		const result = runBobTool(call, snapshots, input.now, asker);
		if (!result.ok) return stop(result.reason);
		return {
			answer: factsAnswer(result.facts),
			source: "facts",
			tool: call.tool,
			modelCalls: 0,
			reportedNeurons: 0,
			reportedCalls: 0,
			usage: NO_USAGE,
			usageComplete: true,
		};
	} catch {
		return stop("error");
	}
}
