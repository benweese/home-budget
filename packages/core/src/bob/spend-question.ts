/**
 * "Can I spend $12.50?" without a model (MR-182, docs/bob.md). `parseSpendQuestion` reads the ordinary ways a person asks the spend
 * check and returns the `can_i_spend` call the question means, so Bob can answer from the app's own check: no model, no neurons,
 * the same words every time. It is deliberately strict. The WHOLE question has to fit the grammar: a spending lead ("can I spend",
 * "can we afford", "is it ok to buy", "is $25 on groceries ok", ...), exactly one amount, at most one day, and nothing that makes it
 * another question (a condition, a time span, a bill, a second thing to look up). Anything else returns nothing and goes on to the
 * model, which can ask the person what they meant. Pure: the question, the envelope names and today come in, a call comes out.
 *
 * What it recognises:
 * - the amount: "$1,200.50", "$12", "12.50 dollars", "12 bucks", or one bare number with a spending lead ("can we afford 40 at the
 *   hardware store"). A bare number followed by anything but a place, an envelope, a day or a tax word ("2 hours", "40 percent") is
 *   not an amount. A question that says two amounts is not read.
 * - the day: today, tonight, tomorrow, "2026-12-05", "Dec 5", "12/5" (a month and day is the next one that is not more than 28 days
 *   gone, so it needs `today`).
 * - the envelope: an envelope's name (from `names`) standing in the question as whole words. Two different envelopes is not read.
 * - the place: "in Omaha", "at Sioux Falls", "in council bluffs, iowa": a place from the tax places table (`placeInQuestion`); left
 *   out it is the household's default place. Two different places is not read.
 * - the tax: "no tax", "without sales tax", "tax free", "tax exempt" and the like mean no sales tax on this one; "tax included",
 *   "including tax", "after tax", "out the door" mean the amount already has the tax in it, so none is added; "plus tax" and
 *   "before tax" say what is already the default. Any other mention of tax ("with tax" could mean either) is not read.
 */

import { isIsoDate, addDays, parseIsoDate, type IsoDate } from "../dates.ts";
import { parseAmountText } from "../format.ts";
import { BOB_MAX_SPEND_CENTS } from "./prompts.ts";
import { bobMentions } from "./guess.ts";
import { placeInQuestion } from "../sales-tax-places.ts";
import { refusalFor } from "./refuse.ts";
import { BOB_QUESTION_MAX, type BobAnswer, type BobToolCall } from "./types.ts";

type SpendCall = Extract<BobToolCall, { tool: "can_i_spend" }>;

/** A "Can I spend?" question read without a model (MR-182). */
export interface ParsedSpendQuestion {
	readonly call: SpendCall;
	/**
	 * The question with the tax phrases taken out. The refusal check reads this (a question that only says "no tax" is a spend check,
	 * not tax advice), so what is left is still checked for orders, investing and the rest.
	 */
	readonly rest: string;
}

/** What the reader needs to know about the asker to read envelope names and dates. */
export interface SpendQuestionOptions {
	/** The names of the envelopes the asker may use, as they see them. */
	readonly names?: readonly string[];
	/** The household's today, for "Dec 5" and "12/5". Without it a month and day is not read. */
	readonly today?: IsoDate;
}

// ---------------------------------------------------------------------------------------------------------------
// Tax

// The question is squashed to single spaces before these read it, so a space is written as one space. Each pattern is small, so
// none of them can take long on a long question (the lint rule for unsafe patterns is on, and not turned off).

/** "no tax", "without sales tax", "w/o tax", "tax free", "tax-exempt", "untaxed", "non-taxable": no sales tax on this one. */
const NO_TAX: readonly RegExp[] = [
	/\b(?:no|without|excluding|zero)(?: sales)? tax(?:es)?\b/gi,
	/\bw\/o(?: sales)? tax(?:es)?\b/gi,
	/\b(?:sales )?tax[- ]?(?:free|exempt)\b/gi,
	/\b(?:untaxed|non[- ]?taxable)\b/gi,
	/\bexempt from(?: sales)? tax\b/gi,
];
/** "tax included", "including tax", "after tax", "out the door", "all in": the amount already has the tax in it. */
const TAX_IN: readonly RegExp[] = [
	/\b(?:including|incl\.?|inc\.?|after)(?: the)?(?: sales)? tax(?:es)?\b/gi,
	/\b(?:sales )?tax(?:es)?(?: is| are)?(?: already)? (?:included|in)\b/gi,
	/\b(?:out[- ]the[- ]door|all[- ]in)\b/gi,
];
/** "plus tax", "before tax", "+ tax", "pre-tax": the price is before tax, which is what the check assumes. */
const TAX_ADDED: readonly RegExp[] = [
	/\b(?:plus|before|pre-?) ?(?:the )?(?:sales )?tax(?:es)?\b/gi,
	/\+ ?(?:sales )?tax(?:es)?\b/gi,
];
const ANY_TAX = /\b(?:tax|taxes|taxed|taxable|irs)\b/i;

const anyOf = (patterns: readonly RegExp[], text: string): boolean =>
	patterns.some((p) => text.search(p) !== -1);
const scrub = (patterns: readonly RegExp[], text: string): string =>
	patterns.reduce((left, p) => left.replace(p, " "), text);

/** Which way the question says the tax goes: none to add (`"none"`), or what is already the default. Undefined when it says nothing. */
function taxOf(
	text: string,
): { readonly tax: "none" | "apply" | undefined; readonly rest: string } | undefined {
	const none = anyOf(NO_TAX, text) || anyOf(TAX_IN, text);
	const added = anyOf(TAX_ADDED, text);
	if (none && added) return undefined;
	const rest = scrub(TAX_ADDED, scrub(TAX_IN, scrub(NO_TAX, text)))
		.replace(/\s+/g, " ")
		.replace(/[\s,]+$/, "")
		.trim();
	// Tax in any other way ("with tax", "tax on this", "taxes") is a question this does not read.
	if (ANY_TAX.test(rest)) return undefined;
	return { tax: none ? "none" : added ? "apply" : undefined, rest };
}

/** Whether a question says there is no sales tax to add to its amount (the model's pick of `tax: "none"` has to be this). */
export function bobQuestionSaysNoTax(question: string): boolean {
	const squashed = question.replace(/\s+/g, " ");
	return anyOf(NO_TAX, squashed) || anyOf(TAX_IN, squashed);
}

// ---------------------------------------------------------------------------------------------------------------
// The lead: how the question starts

const VERB = "(?:spend|afford|buy|purchase|pay|get|grab|order|splurge|swing|charge|put|drop|blow|pick up)";
const PREFIX =
	"(?:(?:hey|hi|hello|yo|ok|okay|so|um|uh|well|please|bob|budget bob|quick question|question)\\b[,:]?\\s+)*";
const GOOD = "(?:ok|okay|fine|alright|all right|good|safe|allowed|affordable)";

const LEADS: readonly RegExp[] = [
	// can I spend ..., could we afford ..., should I buy ...
	new RegExp(
		`^${PREFIX}(?:can|could|may|should|would) (?:i|we) (?:(?:possibly|really|actually|just|maybe|safely) )?${VERB}\\b`,
		"i",
	),
	// is it ok to buy ..., would it be fine for us to spend ..., is it ok if we spend ...
	new RegExp(
		`^${PREFIX}(?:is|are|would) (?:it|that|this)(?: be)? ${GOOD}(?: for (?:me|us))? (?:to|if (?:i|we)) ${VERB}\\b`,
		"i",
	),
	// am I ok to spend ..., are we good to buy ...
	new RegExp(`^${PREFIX}(?:am i|are we) (?:${GOOD}|able) to ${VERB}\\b`, "i"),
	// do we have room for ..., do we have enough to spend ...
	new RegExp(
		`^${PREFIX}(?:do|will) (?:i|we) have (?:room|enough|the money|money|budget|enough money|enough room|cash)(?: for| to ${VERB}\\b)`,
		"i",
	),
	// is $25 on groceries ok, are 40 at the hardware store fine
	new RegExp(`^${PREFIX}(?:is|are) .+ ${GOOD}(?: to (?:spend|buy|get|pay))?$`, "i"),
];

// ---------------------------------------------------------------------------------------------------------------
// Words that make it another question

/** A condition, a time span, a bill, a comparison, a second thing to look up: not a plain "can I spend this". */
const NOT_PLAIN_TEXT =
	"how|what|when|why|which|who|whether|if|unless|until|after|before|since|while|instead|rather|payday|paycheck|paychecks|bill|bills|mortgage|balance|monday|tuesday|wednesday|thursday|friday|saturday|sunday|week|weekend|weeks|month|months|year|years|daily|weekly|monthly|yearly|per|each|every|yesterday|next|last|later|soon|percent|minute|minutes|hour|hours|day|days|times|than|more|less|total|only|also|then|tell|show|explain|list|give|two|three|four|five|six|seven|eight|nine|ten|twelve|dozen|couple|pair|pairs|few|several|both|apiece";
/**
 * Words and patterns that show a question asks more than a plain spend or borrow, so the model-free readers leave it
 * alone.
 */
export const NOT_PLAIN = new RegExp(
	`\\b(?:${NOT_PLAIN_TEXT})\\b|\\d\\s?%|\\d{1,2}:\\d{2}|\\b\\d{1,2}\\s?(?:am|pm)\\b|\\bw\\/|\\/(?:week|month|day|year|mo|wk)\\b`,
	"i",
);

// ---------------------------------------------------------------------------------------------------------------
// The day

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
const MONTH_WORD =
	"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
/** The days said in a word, and the day each means (the Worker's own words: `today` and `tomorrow`). */
const WORD_DAYS: ReadonlyMap<string, string> = new Map([
	["today", "today"],
	["tonight", "today"],
	["tomorrow", "tomorrow"],
]);
const DATE_PLACE = "⁣date⁣";
const DAY_PATTERNS: readonly RegExp[] = [
	/\b\d{4}-\d{2}-\d{2}\b/g,
	new RegExp(`\\b${MONTH_WORD}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?!\\s?[\\d,])`, "gi"),
	new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_WORD}\\b`, "gi"),
	/\b\d{1,2}\/\d{1,2}\b(?!\/)/g,
	/\b(?:today|tonight|tomorrow)\b/gi,
];
/** Said as plain noise: it is the same as no day at all. */
const NOISE = /\b(?:right now|this week|now)\b/gi;

function monthNumber(word: string): number {
	return MONTHS.findIndex((m) => m.startsWith(word.toLowerCase().slice(0, 3))) + 1;
}

function pad(n: number): string {
	return String(n).padStart(2, "0");
}

/** The next real day with that month and day that is not more than 28 days before `today`; none for a day that isn't real. */
function monthDay(month: number, day: number, today: IsoDate): IsoDate | undefined {
	const year = Number(today.slice(0, 4));
	for (const candidateYear of [year, year + 1]) {
		const text = `${String(candidateYear)}-${pad(month)}-${pad(day)}`;
		if (!isIsoDate(text)) continue;
		if (text >= addDays(today, -28)) return parseIsoDate(text);
	}
	return undefined;
}

/** Reads the one day the question names; "unset" when it names none; undefined when it names one this can't read. */
export function dayOf(text: string, today: IsoDate | undefined): { rest: string; date: string } | undefined {
	const found: string[] = [];
	let rest = text.replace(NOISE, " ");
	let bad = false;
	for (const pattern of DAY_PATTERNS) {
		rest = rest.replace(pattern, (match) => {
			found.push(match);
			return ` ${DATE_PLACE} `;
		});
	}
	if (found.length === 0) return { rest, date: "unset" };
	if (found.length > 1) return undefined;
	const token = (found[0] ?? "").toLowerCase();
	let date: string | undefined;
	const worded = WORD_DAYS.get(token);
	if (worded !== undefined) date = worded;
	else if (/^\d{4}-\d{2}-\d{2}$/.test(token)) date = isIsoDate(token) ? token : undefined;
	else if (today !== undefined) {
		const slash = /^(\d{1,2})\/(\d{1,2})$/.exec(token);
		const named = new RegExp(`(${MONTH_WORD})\\.?\\s+(\\d{1,2})`).exec(token);
		const flipped = new RegExp(`(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_WORD})`).exec(token);
		if (slash !== null) date = monthDay(Number(slash[1]), Number(slash[2]), today);
		else if (named !== null) date = monthDay(monthNumber(named[1] ?? ""), Number(named[2]), today);
		else if (flipped !== null) date = monthDay(monthNumber(flipped[2] ?? ""), Number(flipped[1]), today);
	}
	if (date === undefined) bad = true;
	return bad || date === undefined ? undefined : { rest, date };
}

// ---------------------------------------------------------------------------------------------------------------
// The amount

/** "$12", "$1,200.50", "$.50" */
const DOLLAR_SIGN = /\$ ?([\d,.]*\d)/g;
/** "12 dollars", "12.50 bucks" */
const DOLLAR_WORD = /(?<![\w.,$])([\d,.]*\d) ?(?:dollars?|bucks?|bux|usd)\b/gi;
/** A number on its own. */
const BARE = /(?<![\w.,$#/-])([\d,.]*\d)(?![\w.,%/-])/g;
/** What may follow a bare number for it to be money: a place, an envelope, a day, a tax word, or nothing. */
const AFTER_BARE = new Set(["at", "on", "for", "from", "out", "with", "ok", "okay", "fine", "good", "using"]);

/** Whole cents from the digits as typed, or undefined when they aren't a clean amount of dollars. */
function cents(digits: string): number | undefined {
	const [whole = "", fraction = ""] = digits.split(".");
	// Commas only between groups of three ("1,200") and none in the cents; the rest (the decimals, how big) is the amount parser's.
	const [first = "", ...more] = whole.split(",");
	const grouped = more.length === 0 || (/^\d{1,3}$/.test(first) && more.every((g) => /^\d{3}$/.test(g)));
	if (!grouped || fraction.includes(",")) return undefined;
	const parsed = parseAmountText(digits);
	if ("problem" in parsed) return undefined;
	return parsed.cents > 0 && parsed.cents <= BOB_MAX_SPEND_CENTS ? parsed.cents : undefined;
}

/** The one amount the question names, in cents; undefined when there is none, more than one, or one that isn't clean. */
export function amountOf(text: string): number | undefined {
	const marked = [...text.matchAll(DOLLAR_SIGN), ...text.matchAll(DOLLAR_WORD)];
	if (marked.length > 1) return undefined;
	const only = marked.at(0);
	if (only !== undefined) {
		// Another number beside the marked one ("2 tickets at $40", "$40 x 2") may be a count the price is per: not plain.
		const others = text.replace(DOLLAR_SIGN, " ").replace(DOLLAR_WORD, " ");
		if (/\d/.test(others)) return undefined;
		return cents(only[1] ?? "");
	}
	const bare = [...text.matchAll(BARE)];
	const one = bare.at(0);
	if (bare.length !== 1 || one === undefined) return undefined;
	const after = text
		.slice(one.index + one[0].length)
		.trim()
		.split(" ")
		.at(0);
	const next = after === undefined ? "" : after.toLowerCase();
	if (!(next === "" || next === DATE_PLACE || AFTER_BARE.has(next))) return undefined;
	return cents(one[1] ?? "");
}

// ---------------------------------------------------------------------------------------------------------------

/** The envelope the question names: one name, as whole words (the longest when one name holds another); none, or undefined for two. */
function envelopeOf(text: string, names: readonly string[]): { name?: string } | undefined {
	const named = names.filter((n) => n.trim() !== "" && bobMentions(text, n));
	const longest = named.filter(
		(n) => !named.some((m) => m !== n && m.toLowerCase().includes(n.toLowerCase())),
	);
	const distinct = new Set(longest.map((n) => n.toLowerCase()));
	if (distinct.size > 1) return undefined;
	const [name] = longest;
	return name === undefined ? {} : { name };
}

/**
 * The spend check a question asks for, or nothing when it isn't a plain one (see the file's header). The call has the amount, the
 * envelope's name when the question names one, the day when it says one and `tax: "none"` when it says no sales tax applies.
 */
export function parseSpendQuestion(
	question: string,
	options: SpendQuestionOptions = {},
): ParsedSpendQuestion | undefined {
	const squashed = question.normalize("NFKC").replace(/\s+/g, " ").trim();
	if (squashed === "" || squashed.length > BOB_QUESTION_MAX) return undefined;
	// A run of dots ("buy ... for $40") is a pause, not the end of a sentence.
	const text = squashed.replace(/[?!.\s]+$/, "").replace(/\.{2,}/g, " ");
	// One sentence: a break inside it means there is more than one thing being asked.
	if (/[?!;]|\.(?=\s|$)/.test(text)) return undefined;

	const taxed = taxOf(text);
	if (taxed === undefined) return undefined;
	if (!LEADS.some((lead) => lead.test(taxed.rest))) return undefined;
	const placed = placeInQuestion(taxed.rest);
	if (placed === undefined) return undefined;
	const when = dayOf(placed.rest, options.today);
	if (when === undefined) return undefined;
	if (NOT_PLAIN.test(when.rest)) return undefined;
	const amountCents = amountOf(when.rest);
	if (amountCents === undefined) return undefined;
	const envelope = envelopeOf(when.rest, options.names ?? []);
	if (envelope === undefined) return undefined;
	return {
		call: {
			tool: "can_i_spend",
			amountCents,
			...(envelope.name === undefined ? {} : { envelope: envelope.name }),
			...(when.date === "unset" ? {} : { date: when.date }),
			...(taxed.tax === "none" ? { tax: "none" as const } : {}),
			...(placed.place === undefined ? {} : { place: placed.place.id }),
		},
		rest: taxed.rest,
	};
}

/** A leap year's day, so a refusal check reads any month and day as real without knowing today. */
const ANY_DAY: IsoDate = parseIsoDate("2024-01-01");

/** Whether a question reads as a plain spend check, whatever day it names (no data needed). */
export function isPlainSpendQuestion(question: string): boolean {
	return parseSpendQuestion(question, { today: ANY_DAY }) !== undefined;
}

/**
 * The refusal check for a question (`refusalFor`), except that a plain spend check that says whether sales tax applies ("can I
 * spend $40 no tax") is not read as tax advice: its tax words are set aside, and everything else in it is still checked.
 */
export function bobRefusalFor(question: string): Extract<BobAnswer, { kind: "refused" }> | undefined {
	const spend = parseSpendQuestion(question, { today: ANY_DAY });
	return refusalFor(spend === undefined ? question : spend.rest);
}
