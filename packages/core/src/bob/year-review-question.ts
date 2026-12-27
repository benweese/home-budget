/**
 * "How many hours did eating out cost?", "what are my small leaks?", "did my raise go to savings?" and the other ways to ask about the
 * year in review, without a model (MR-301). `parseYearReviewQuestion` reads the plain ways of asking and returns the `year_review` call
 * they mean, so Bob can answer from the facts: the insight's own sentence from core, the same words every time, no neurons, and it works
 * with no `AI` bound. Like the spend question it is strict on purpose: after the polite words and a trailing "please" are taken off, the
 * WHOLE question has to be one of the fixed shapes below (a year in the question, a digit, a condition or a second thing to look up
 * fits none of them), and anything else goes on to the model as before. The one open slot is the thing the hours were spent on ("how
 * many hours did <eating out> cost"): it is never read, the answer is always the true hourly cost's own sentence. Pure: a question in,
 * a call out. Only this year is asked about, so no year is ever read from the words.
 */

import { bobRefusalFor } from "./spend-question.ts";
import { runBobTool } from "./tools.ts";
import { factsAnswer } from "./facts.ts";
import type { BobRun } from "./answer.ts";
import { BOB_NO_NUMBERS_WORDS } from "./chips.ts";
import {
	BOB_QUESTION_MAX,
	type BobAsker,
	type BobSnapshotLoader,
	type BobSnapshots,
	type BobToolCall,
	type BobYearTopic,
} from "./types.ts";

// ---------------------------------------------------------------------------------------------------------------
// Reading the words

/** The question as plain lower-case words: marks and apostrophes gone ("what's" is "whats"), single spaces. */
function plain(question: string): string {
	return question
		.normalize("NFKC")
		.toLowerCase()
		.replace(/[‘’']/g, "")
		.replace(/[^a-z0-9 ]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

/** Politeness at the start that doesn't change what is asked. "can you" counts only before a word that asks to be told. */
const LEAD = /^(?:hey|hi|hello|ok|okay|so|bob|budget bob|please|pls)\b\s*/;
const ASK_LEAD = /^(?:can|could|would|will) you (?=(?:please )?(?:show|tell|list|explain|give)\b)/;
/** Politeness at the end. */
const TAIL = /\s+(?:please|pls|thanks|thank you|for me|right now|now)$/;

/** Takes the polite words off one at a time (one repeated group would be a pattern that can backtrack for long). */
function withoutPoliteWords(text: string): string {
	let rest = text;
	for (let before = ""; before !== rest;) {
		before = rest;
		rest = rest.replace(LEAD, "").replace(TAIL, "");
	}
	return rest;
}

function cleaned(question: string): string {
	const text = withoutPoliteWords(plain(question));
	return withoutPoliteWords(text.replace(ASK_LEAD, "")).trim();
}

// ---------------------------------------------------------------------------------------------------------------
// The fixed shapes

/** How a question may start ("what are", "show me") and who the money is ("my", "our", "the"). */
const ASK = "(?:(?:(?:what|which) (?:are|is|were|was)|whats|show me|show|see|list) )?";
const OWN = "(?:(?:my|our|the|all my|all our) )?";
/** The ways to say it is this year's. Never a year in numbers: a digit anywhere is no question here. */
const YEAR = "(?: (?:this year(?: so far)?|so far(?: this year)?|year to date|to date))?";
const A_YEAR = "(?:a year|per year|each year|every year|yearly|annually|over a year|in a year|for a year)";
const MONEY = "(?:money|savings|cash)";
/** What can be said after "how long would my money last". */
const STOPPED =
	"(?: if (?:(?:(?:my|our|the) )?(?:income|pay|paychecks?) (?:stopped|stops|ended|ends|dried up)|(?:i|we) (?:lost|stopped getting) (?:my|our|any) (?:income|pay|paychecks?|jobs?)))?";
const WEEK_ADJ =
	"(?:best and worst|worst and best|cheapest and (?:costliest|most expensive)|costliest and cheapest|best|worst|cheapest|costliest|most expensive)";

// eslint-disable-next-line security/detect-non-literal-regexp -- built from this file's own constants, never from a question
const shape = (body: string): RegExp => new RegExp(`^${body}$`);

/** The fixed wordings that read as each year-in-review topic (MR-301); the whole question must match one. */
export const YEAR_REVIEW_SHAPES: readonly (readonly [BobYearTopic, readonly RegExp[]])[] = [
	[
		"overview",
		[
			shape(`(?:(?:show me|show|see|open) )?${OWN}year in review${YEAR}`),
			shape(
				`(?:what|how much)(?: money)? (?:did|have|has) (?:i|we) (?:spend|spent) (?:this year(?: so far)?|so far(?: this year)?)`,
			),
			shape(`how (?:is|has) (?:my|our|the) year (?:going|gone|been)(?: so far)?`),
		],
	],
	["funds", [shape(`(?:what|how much) (?:did|have|has|do|does) ${OWN}funds? (?:save|saved)${YEAR}`)]],
	[
		"leak-finder",
		[
			shape(`${ASK}${OWN}(?:(?:small|little|tiny) )?leaks?(?: finder)?${YEAR}`),
			shape(
				`where (?:does|do|is|are) ${OWN}(?:small|little|tiny) (?:spending|purchases|purchase|charges|money|buys) (?:go|going|goes)${YEAR}`,
			),
			shape(`where (?:am i|are we) leaking(?: money| cash)?${YEAR}`),
		],
	],
	[
		"annualized-subscriptions",
		[
			shape(
				`(?:what|how much) (?:do|does|will|would|did) ${OWN}(?:subscriptions?|memberships?)(?: all)? (?:cost|come to|add up to|total)(?: us| me)? ${A_YEAR}`,
			),
			shape(`how much (?:are|am) (?:we|i) paying for ${OWN}(?:subscriptions?|memberships?) ${A_YEAR}`),
			shape(`${ASK}${OWN}(?:annuali[sz]ed )?subscriptions ${A_YEAR}`),
		],
	],
	[
		"runway",
		[
			shape(`${ASK}${OWN}runway`),
			shape(`how long (?:would|will|could|can|does|do) ${OWN}${MONEY} (?:last|hold out)${STOPPED}`),
			shape(`how many weeks (?:would|will|could|can) ${OWN}${MONEY} (?:last|cover us)${STOPPED}`),
		],
	],
	[
		"paycheck-drift",
		[
			shape(
				`(?:did|has|have) ${OWN}(?:raise|pay raise|raises) (?:go|went|gone) (?:(?:to|into|toward|towards) )?(?:savings|spending|saving)`,
			),
			shape(`where (?:did|does|has) ${OWN}(?:raise|pay raise) (?:go|gone|went)`),
			shape(`what happened to ${OWN}(?:raise|pay raise)`),
			shape(`(?:did|has) ${OWN}(?:pay|paychecks?|income) (?:go up|rise|rose|increase|increased)${YEAR}`),
			shape(`${OWN}paycheck drift`),
		],
	],
	[
		"envelope-honesty",
		[
			shape(
				`which (?:of )?${OWN}envelopes? (?:do|does|did) (?:i|we) (?:keep going|keep running|always go|always run|often go|often run|usually go|usually run) over(?: budget)?${YEAR}`,
			),
			shape(
				`which ${OWN}envelopes? (?:keep|keeps|always|often) (?:going|running|go|run) over(?: budget)?${YEAR}`,
			),
			shape(`which ${OWN}envelopes? (?:are|is) (?:too small|too tight|always over|often over)${YEAR}`),
			shape(`(?:is|are) ${OWN}(?:budget|budgets|envelopes?) too small${YEAR}`),
			shape(`${OWN}envelope honesty`),
		],
	],
	[
		"best-and-worst-weeks",
		[
			shape(`${ASK}${OWN}${WEEK_ADJ} weeks?${YEAR}`),
			shape(`which weeks (?:were|are|was) ${OWN}${WEEK_ADJ}${YEAR}`),
		],
	],
	[
		"true-hourly-cost",
		[
			shape(`${ASK}${OWN}true hourly (?:cost|rate)(?: of spending)?`),
			shape(
				`(?:what|how much) (?:did|does|has|have) ${OWN}spending cost(?: us| me)? in (?:hours|hours of work|work hours)${YEAR}`,
			),
		],
	],
];

/**
 * "How many hours did <something> cost?": the one open slot. Its words are never read, only checked: a few plain words, none that
 * make it another question. The answer is the true hourly cost's own sentence, which names the envelopes that cost the most hours.
 */
const HOURS_COST = new RegExp(
	`^how many hours (?:of work |of my life |of our lives |of my time |of our time )?(?:did|does|do|has|have) ([a-z ]{1,40}) cost(?: us| me)?${YEAR}$`,
);
/** Words that turn the slot into a condition, a comparison or a second question. */
const SLOT_STOP =
	/\b(?:if|unless|until|than|versus|vs|and|or|not|never|how|what|why|when|which|who|would|could|should|buy|spend|work|worked|stop|stopped|compare)\b/;

function hoursCostSlotOk(slot: string): boolean {
	return !SLOT_STOP.test(slot);
}

/**
 * The call a question asks for, or nothing when it is not one of these plain questions (see the file's header). "What are my small
 * leaks" is the leak finder, "did my raise go to savings" paycheck drift, "show my year in review" the overview.
 */
export function parseYearReviewQuestion(
	question: string,
	/** The fixed shapes; only a test passes others (to prove a question that fits two is not read). */
	shapes: typeof YEAR_REVIEW_SHAPES = YEAR_REVIEW_SHAPES,
): BobToolCall | undefined {
	if (question.length > BOB_QUESTION_MAX) return undefined;
	const text = cleaned(question);
	const topics = shapes
		.filter(([, patterns]) => patterns.some((pattern) => pattern.test(text)))
		.map(([topic]) => topic);
	const slot = HOURS_COST.exec(text)?.[1];
	if (slot !== undefined && hoursCostSlotOk(slot)) topics.push("true-hourly-cost");
	const [topic, ...more] = topics;
	if (topic === undefined || more.length > 0) return undefined;
	return topic === "overview" ? { tool: "year_review" } : { tool: "year_review", insight: topic };
}

// ---------------------------------------------------------------------------------------------------------------
// A model's pick must be what the question says

/** The words that say each topic. */
const TOPIC_WORDS: Readonly<Record<BobYearTopic, RegExp>> = {
	overview: /\b(?:year|so far)\b/,
	funds: /\bfunds?\b/,
	"true-hourly-cost": /\b(?:hours?|hourly)\b/,
	"leak-finder": /\b(?:leaks?|leaking|small|little|tiny)\b/,
	"annualized-subscriptions": /\b(?:subscriptions?|memberships?)\b/,
	runway: /\b(?:runway|last|weeks)\b/,
	"paycheck-drift": /\b(?:raise|paychecks?|pay|income|drift)\b/,
	"envelope-honesty": /\b(?:envelopes?|budgets?|honesty|over)\b/,
	"best-and-worst-weeks": /\b(?:weeks?|best|worst|cheapest|costliest)\b/,
};

/** Whether the question says the topic a call carries (a model may not make up an insight the question never named). */
export function questionNamesYearTopic(question: string, topic: BobYearTopic): boolean {
	// eslint-disable-next-line security/detect-object-injection -- the topic is one of BOB_YEAR_TOPICS
	return TOPIC_WORDS[topic].test(plain(question));
}

/** Why a model's `year_review` pick isn't about what the question says, or nothing when it is (or the pick is another tool). */
export function yearReviewProblem(call: BobToolCall, question: string): string | undefined {
	if (call.tool !== "year_review") return undefined;
	return questionNamesYearTopic(question, call.insight ?? "overview") ? undefined : "insight-not-in-question";
}

// ---------------------------------------------------------------------------------------------------------------
// Answering with no model

/** What answering a year-in-review question without a model needs. */
export interface YearReviewQuestionInput {
	readonly question: string;
	readonly asker: BobAsker;
	readonly snapshotFor: BobSnapshotLoader;
	readonly now: Date;
}

const NO_USAGE = { inputTokens: 0, outputTokens: 0 } as const;

/**
 * A plain year in review question answered from the facts alone, or nothing when the question is not one (it then goes the usual way).
 * It loads the year in review only after the words have matched. No model is called, so the Worker answers it before taking a place
 * in the day's allowance. Never throws.
 */
export async function answerYearReviewQuestion(input: YearReviewQuestionInput): Promise<BobRun | undefined> {
	const question = input.question.replace(/\s+/g, " ").trim();
	const call = parseYearReviewQuestion(question);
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
		const yearReview = await input.snapshotFor.yearReview?.();
		const snapshots: BobSnapshots = yearReview === undefined ? {} : { yearReview };
		const result = runBobTool(call, snapshots, input.now, input.asker);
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
