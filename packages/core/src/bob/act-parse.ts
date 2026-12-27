/**
 * Reading a typed request that WRITES (ADR 0030): "add a charge of $12.50 at Corner Market on Groceries", "I want to buy a laptop
 * for $400", "change my trip plan to $350", "close the trip plan", "I put $50 toward the trip". No model: patterns, written down,
 * golden-tested. Every figure and day in the result is one the question wrote (the amount, the date); the words that name a
 * store, an item, a plan or an envelope are cut out of the question as typed. Nothing is looked up here and nothing is checked
 * against the household: that is {@link bobAct}'s job, with core's own checks. A question that is not a request to write is
 * `undefined` (it goes on to the model or the spend check); one that is a request but can't be read is `{ ok: false }` with fixed
 * words, and nothing is written.
 *
 * What each phrase means (one reading each, never a guess between two):
 *  - "change my <plan> to $350 [each week]" sets the amount set aside each period (not the cost: say "the cost of <plan> to $350").
 *  - "pause" and "close" both close the plan (it can be reopened; nothing is deleted).
 *  - a date written without a year is the next one on or after today for a goal day and the nearest one for a charge or deposit.
 */

import { addDays, compareDates, daysBetween, isIsoDate, type IsoDate } from "../dates.ts";
import { parseAmountText } from "../format.ts";
import type { PlanPeriod } from "../plans/types.ts";
import { bobActEndOfDay, END_OF_PATTERN, withSpokenAmounts } from "./act-spoken.ts";

/** A request to write, read from the words. */
export type BobAct =
	| {
			readonly kind: "charge";
			readonly amountCents: number;
			/** The store (or what it is for), as typed, tags and links cut out. */
			readonly store: string | undefined;
			/** The envelope's name as typed, or none. */
			readonly envelope: string | undefined;
			readonly day: IsoDate | undefined;
	  }
	| {
			readonly kind: "plan-options";
			readonly costCents: number;
			readonly item: string;
			readonly day: IsoDate | undefined;
			readonly period: PlanPeriod;
			readonly private: boolean;
	  }
	| {
			readonly kind: "plan-set";
			/** The plan as typed, or none ("move the date to ..." when she has one plan). */
			readonly plan: string | undefined;
			/** The question says "plan": a name that matches none is then said so, instead of being let go as some other question. */
			readonly planWord: boolean;
			readonly set:
				| { readonly field: "amount"; readonly cents: number; readonly period: PlanPeriod | undefined }
				| { readonly field: "cost"; readonly cents: number }
				| { readonly field: "date"; readonly day: IsoDate | null };
	  }
	| { readonly kind: "plan-close"; readonly plan: string; readonly planWord: boolean }
	| {
			readonly kind: "plan-deposit";
			readonly plan: string;
			readonly planWord: boolean;
			readonly cents: number;
			readonly day: IsoDate | undefined;
	  };

/** A write request as read from the question, or the sentence saying what is missing. */
export type BobActParse =
	{ readonly ok: true; readonly act: BobAct } | { readonly ok: false; readonly words: string };

/** Asks again when a request doesn't hold exactly one usable amount. */
export const BOB_ACT_AMOUNT_WORDS =
	"I couldn't read one amount in dollars and cents, more than $0, like $12.50. Say it again with one amount.";
/** Asks again when the day can't be read. */
export const BOB_ACT_DATE_WORDS =
	"I couldn't read that day. Write it like June 30, 6/30 or 2027-06-30, and make it a real day.";
/** Asks for the store of a charge. */
export const BOB_ACT_STORE_WORDS =
	"Tell me where it was, like: add a charge of $12.50 at Corner Market on Groceries. Use plain words: no # or @.";
/** Asks which savings plan is meant. */
export const BOB_ACT_PLAN_WORDS =
	"Tell me which plan, like: close the Trip plan. I match a plan by the name it was saved with.";

/** The longest store, item or plan name read from a question. */
export const BOB_ACT_NAME_MAX = 60;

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
] as const;
const MONTH_WORD = String.raw`(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
const monthNumber = (word: string): number =>
	MONTHS.findIndex((m) => m.startsWith(word.toLowerCase().slice(0, 3))) + 1;

/** A date as written: where it stood, what it said and how to read it. */
interface DateMatch {
	readonly at: number;
	readonly length: number;
	/** `relative` words, or the month and day (and year when written). */
	readonly read:
		| { readonly kind: "word"; readonly word: "today" | "tomorrow" | "yesterday" }
		| { readonly kind: "iso"; readonly day: string }
		| { readonly kind: "end"; readonly groups: Readonly<Record<string, string | undefined>> }
		| {
				readonly kind: "md";
				readonly month: number;
				readonly day: number;
				readonly year: number | undefined;
		  };
}

/**
 * A pattern put together from this file's own constant pieces ({@link LEAD}, `MONTH_WORD`). It is the one place a `RegExp` is built
 * from a string, and the string never holds a word from a question, so there is nothing to inject.
 */
// eslint-disable-next-line security/detect-non-literal-regexp -- the pieces are constants in this file, never a question's words.
const fromParts = (source: string, flags: string): RegExp => new RegExp(source, flags);

// A leading "on", "by", "before", "until", "for", "due" or "dated" goes with the date.
const LEAD = String.raw`(?:\b(?:on|by|before|until|for|due|dated|the)\s+)?`;
const DATE_PATTERNS: readonly {
	readonly re: RegExp;
	readonly to: (m: RegExpExecArray) => DateMatch["read"];
}[] = [
	{
		re: fromParts(String.raw`${LEAD}(?<![\d-])(\d{4}-\d{2}-\d{2})(?![\d-])`, "gi"),
		to: (m) => ({ kind: "iso", day: m[1] ?? "" }),
	},
	{
		re: fromParts(
			String.raw`${LEAD}\b(${MONTH_WORD})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b(?!:)`,
			"gi",
		),
		to: (m) => ({
			kind: "md",
			month: monthNumber(m[1] ?? ""),
			day: Number(m[2]),
			year: m[3] === undefined ? undefined : Number(m[3]),
		}),
	},
	{
		re: fromParts(
			String.raw`${LEAD}\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(${MONTH_WORD})\b(?:,?\s+(\d{4}))?`,
			"gi",
		),
		to: (m) => ({
			kind: "md",
			month: monthNumber(m[2] ?? ""),
			day: Number(m[1]),
			year: m[3] === undefined ? undefined : Number(m[3]),
		}),
	},
	{
		re: fromParts(String.raw`${LEAD}(?<![\d/$.,])(\d{1,2})/(\d{1,2})(?:/(\d{4}))?(?![\d/])`, "gi"),
		to: (m) => ({
			kind: "md",
			month: Number(m[1]),
			day: Number(m[2]),
			year: m[3] === undefined ? undefined : Number(m[3]),
		}),
	},
	{
		// "end of June", "by the end of the month": a month's last day.
		re: fromParts(END_OF_PATTERN.source, "gi"),
		to: (m) => ({ kind: "end", groups: { ...m.groups } }),
	},
	{
		re: fromParts(String.raw`${LEAD}\b(today|tomorrow|yesterday)\b`, "gi"),
		to: (m) => {
			const word = (m[1] ?? "").toLowerCase();
			return {
				kind: "word",
				word: word === "tomorrow" ? "tomorrow" : word === "yesterday" ? "yesterday" : "today",
			};
		},
	},
];

/** Amounts said in words read as dollar figures ("four hundred dollars" -> "$400"). */
export const bobActSpoken = withSpokenAmounts;

function dateMatches(text: string): DateMatch[] {
	const found: DateMatch[] = [];
	for (const { re, to } of DATE_PATTERNS) {
		for (const m of text.matchAll(re)) {
			found.push({ at: m.index, length: m[0].length, read: to(m) });
		}
	}
	// Two patterns may read the same words ("2027-06-30" is not a month name, but "June 30" and "30 June" never overlap): drop overlaps.
	found.sort((a, b) => a.at - b.at);
	return found.filter(
		(d, i) => i === 0 || d.at >= (found.at(i - 1)?.at ?? 0) + (found.at(i - 1)?.length ?? 0),
	);
}

/** The real day a month and day name, with no year: the next one on or after `today` (`future`) or the nearest to today. */
function resolveMonthDay(
	month: number,
	day: number,
	year: number | undefined,
	today: IsoDate,
	mode: "future" | "nearest",
): IsoDate | undefined {
	const make = (y: number): IsoDate | undefined => {
		const text = `${String(y).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
		return isIsoDate(text) ? text : undefined;
	};
	if (year !== undefined) return make(year);
	const thisYear = Number(today.slice(0, 4));
	const candidates = [thisYear - 1, thisYear, thisYear + 1].flatMap((y) => make(y) ?? []);
	if (mode === "future") return candidates.find((d) => compareDates(d, today) >= 0);
	const gap = (d: IsoDate): number => Math.abs(daysBetween(today, d));
	return candidates.toSorted((a, b) => gap(a) - gap(b)).at(0);
}

interface DateRead {
	/** The text with the day's words taken out. */
	readonly rest: string;
	/** The day, or none when the question named none. */
	readonly day: IsoDate | undefined;
	/** The words are a day but not a real one, or there are two. */
	readonly bad: boolean;
}

/** The one day a question's own words name, read exactly as a request is (`undefined` for none, or for words that are not one real day). */
export function bobActDayIn(
	question: string,
	today: IsoDate,
	mode: "future" | "nearest",
): IsoDate | undefined {
	const read = readDay(bobActSpoken(question), today, mode);
	return read.bad ? undefined : read.day;
}

function readDay(text: string, today: IsoDate, mode: "future" | "nearest"): DateRead {
	const found = dateMatches(text);
	const first = found.at(0);
	if (first === undefined) return { rest: text, day: undefined, bad: false };
	if (found.length > 1) return { rest: text, day: undefined, bad: true };
	const rest = `${text.slice(0, first.at)} ${text.slice(first.at + first.length)}`
		.replace(/\s+/g, " ")
		.trim();
	const { read } = first;
	let day: IsoDate | undefined;
	if (read.kind === "word") {
		day = addDays(today, read.word === "tomorrow" ? 1 : read.word === "yesterday" ? -1 : 0);
	} else if (read.kind === "iso") {
		day = isIsoDate(read.day) ? read.day : undefined;
	} else if (read.kind === "end") {
		day = bobActEndOfDay(read.groups, today);
	} else {
		day = resolveMonthDay(read.month, read.day, read.year, today, mode);
	}
	return day === undefined ? { rest, day: undefined, bad: true } : { rest, day, bad: false };
}

// ---------------------------------------------------------------------------------------------------------------
// Amounts

/**
 * A money figure: an optional minus (before or after the dollar sign), an optional dollar sign, digits with commas and cents.
 * Not part of a longer word or number. Groups: 1 a minus before, 2 the dollar sign, 3 a minus after it, 4 the digits.
 */
const AMOUNT =
	// eslint-disable-next-line security/detect-unsafe-regex -- many quantifiers and optional groups, no (a+)+ loop; questions are 500 characters at most and timed worst-case in bob-act-redos.test.ts.
	/(?<![\p{L}\p{N}_.,$])(minus\s+|[-−]\s?)?(\$)?\s?([-−]\s?)?(\d[\d,]*(?:\.\d+)?)(?![\p{L}\p{N}_%]|[.,]\d)/giu;

/** The text without the characters in `chars` (or any white space, with `space`) at its end: one pass, no backtracking. */
function trimEndChars(text: string, chars: string, space: boolean): string {
	let end = text.length;
	while (end > 0) {
		const ch = text.charAt(end - 1);
		if (chars.includes(ch) || (space && /\s/.test(ch))) end -= 1;
		else break;
	}
	return text.slice(0, end);
}

/** `text` without a polite closing word and the commas or spaces before it, or unchanged when it has none. */
function withoutClosingWord(text: string): string {
	const lower = text.toLowerCase();
	for (const word of ["thank you", "thanks", "please", "pls"]) {
		if (!lower.endsWith(word)) continue;
		const before = text.slice(0, text.length - word.length);
		const kept = trimEndChars(before, ",", true);
		if (kept.length < before.length) return kept;
	}
	return text;
}

/**
 * The digits of a figure, once a trailing comma is dropped: plain digits, or thousands in groups of exactly three ("1,234.56").
 * "5,00" is neither (some people write five dollars that way): it is refused, never read as $500.
 */
function digitsOk(text: string): boolean {
	const parts = text.split(".");
	const [whole = "", fraction] = parts;
	if (parts.length > 2 || (fraction !== undefined && !/^\d+$/.test(fraction))) return false;
	if (!whole.includes(",")) return /^\d+$/.test(whole);
	const [head = "", ...groups] = whole.split(",");
	return /^[1-9]\d{0,2}$/.test(head) && groups.every((group) => /^\d{3}$/.test(group));
}
const digitsOf = (match: RegExpMatchArray): string => trimEndChars(match[4] ?? "", ",", false);

interface AmountRead {
	/** The text with the amount taken out. */
	readonly rest: string;
	readonly cents: number | undefined;
	/** None, two, a minus, zero, or not exact cents. */
	readonly bad: boolean;
}

/** The ONE amount a request names. With a dollar sign anywhere, only dollar-sign figures count; without, plain numbers do. */
function readAmount(text: string, max: number): AmountRead {
	const all = [...text.matchAll(AMOUNT)];
	const signed = all.filter((m) => m[2] !== undefined);
	const used = signed.length > 0 ? signed : all;
	const only = used.at(0);
	if (used.length !== 1 || only === undefined) return { rest: text, cents: undefined, bad: true };
	const rest = `${text.slice(0, only.index)} ${text.slice(only.index + only[0].length)}`
		.replace(/\s+/g, " ")
		.trim();
	if (only[1] !== undefined || only[3] !== undefined) return { rest, cents: undefined, bad: true };
	if (!digitsOk(digitsOf(only))) return { rest, cents: undefined, bad: true };
	const parsed = parseAmountText(digitsOf(only));
	if (!("cents" in parsed) || parsed.cents <= 0 || parsed.cents > max)
		return { rest, cents: undefined, bad: true };
	return { rest, cents: parsed.cents, bad: false };
}

/** The most an amount in a request may be, in cents (the app's own ceiling for a plan or a deposit). */
export const BOB_ACT_MAX_CENTS = 100_000_000;

/**
 * Every amount a question writes, in cents, read by the same rules the parser uses (a day's own words are cut first; with a dollar
 * sign anywhere only dollar figures count). `undefined` when any counted figure is one the parser would refuse (a minus, commas
 * that are not thousands): then nothing in the question can be taken as an amount, by a model or anyone else.
 */
export function bobActFigures(question: string, today: IsoDate): readonly number[] | undefined {
	const spoken = bobActSpoken(question);
	const day = readDay(spoken, today, "nearest");
	const text = day.bad ? spoken : day.rest;
	const all = [...text.matchAll(AMOUNT)];
	const signed = all.filter((m) => m[2] !== undefined);
	const found: number[] = [];
	for (const m of signed.length > 0 ? signed : all) {
		if (m[1] !== undefined || m[3] !== undefined || !digitsOk(digitsOf(m))) return undefined;
		const parsed = parseAmountText(digitsOf(m));
		if ("cents" in parsed && parsed.cents > 0 && parsed.cents <= BOB_ACT_MAX_CENTS) found.push(parsed.cents);
	}
	return found;
}

// ---------------------------------------------------------------------------------------------------------------
// Names

const NAME_OK = /^[\p{L}\p{N}][\p{L}\p{N} '&.,\-/()]{0,59}$/u;

/** A store, item, plan or envelope name as typed: one line, plain characters only, never a tag or a link. */
export function bobActCleanName(raw: string): string | undefined {
	const name = trimEndChars(raw.replace(/^(?:the|a|an|my|our)\s+/i, ""), ".,;:!?", true)
		.replace(/\s+/g, " ")
		.trim();
	if (name === "" || name.length > BOB_ACT_NAME_MAX || !NAME_OK.test(name)) return undefined;
	if (/https?:|www\.|\.(?:com|net|org|gg|io|app)\b/i.test(name)) return undefined;
	return name;
}

/** "the trip plan", "my Trip", "trip" -> "trip". */
const planWords = (raw: string): string =>
	raw
		.replace(/^(?:my|our|the)\s+/i, "")
		.replace(/\s+plan$/i, "")
		.trim();

// ---------------------------------------------------------------------------------------------------------------
// The phrases

/* eslint-disable security/detect-unsafe-regex -- many quantifiers and optional groups, no (a+)+ loop; questions are 500 characters at most and timed worst-case in bob-act-redos.test.ts. */
const PREFIX =
	/^(?:(?:hey\s+)?bob[,:]?\s+)?(?:(?:please|pls)[,]?\s+)?(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?)?/i;

/** "I'm" and "we'd like" are read as "I am" and "we would like", so each phrase below is written once. */
const withoutContractions = (text: string): string =>
	text
		.replace(/[\u2018\u2019]/g, "'")
		.replace(/\b(i|we)'m\b/gi, "$1 am")
		.replace(/\b(i|we)'re\b/gi, "$1 are")
		.replace(/\b(i|we)'d\b/gi, "$1 would");

/** The question without its politeness, its trailing punctuation and its extra spaces. */
function cleaned(question: string): string {
	const plain = withoutContractions(question.replace(/\s+/g, " ").trim()).replace(PREFIX, "");
	return bobActSpoken(withoutClosingWord(trimEndChars(plain, ".!?", true)));
}

const NOT_A_REQUEST =
	/^(?:can|could|should|would|will|may|do|does|did|is|are|am|what|when|where|why|how|which|who)\b/i;
const PRIVATE_WORD = /\b(?:private|secret|surprise|hidden)\b/i;
const WEEKLY = /\b(?:each|every|per|a)\s+week\b|\bweekly\b/i;
const PAYCHECK = /\b(?:each|every|per|a)\s+(?:paycheck|payday|pay\s?check)\b/i;

const CHARGE =
	/^(?:add|log|record|enter|put|make)\s+(?:in\s+)?(?:a|an|the)?\s*(?:new\s+)?(?:charge|purchase|expense|transaction|spend)\b(?<rest>.*)$/i;
/** How a person says they want something: "I want to", "we need to", "I would like to", "I am trying to", "we are hoping to". */
const WISH = String.raw`(?:i|we)(?:\s+(?:really|just))?\s+(?:want|need|would\s+like|would\s+love|wanna|plan|hope|am\s+planning|are\s+planning|am\s+looking|are\s+looking|am\s+trying|are\s+trying|am\s+hoping|are\s+hoping)(?:\s+to)?`;
const BUY = fromParts(String.raw`^${WISH}\s+(?:buy|get|purchase|save\s+(?:up\s+)?for)\s+(?<rest>.+)$`, "i");
const SAVE_FOR =
	/^(?:help\s+me\s+|let'?s\s+|i\s+want\s+to\s+|we\s+want\s+to\s+)?(?:save|saving)(?:\s+up)?\s+for\s+(?<rest>.+)$/i;
const MAKE_PLAN =
	/^(?:help\s+me\s+)?(?:make|build|start|create|set\s+up|plan)\s+(?:me\s+|us\s+)?(?:a|an|the)?\s*(?:new\s+)?(?:savings?\s+)?plan\s+(?:for|to\s+(?:buy|get|save\s+for))\s+(?<rest>.+)$/i;
/**
 * "I want to put away $400 for a laptop", "help me set aside money for a trip, $900", "we are trying to save $400 for a washer": it
 * needs the wish (or "help me", "let's") in front, because "set aside $50 for the trip" alone is money going toward a plan.
 */
const SAVE_AWAY = fromParts(
	String.raw`^(?:help\s+me\s+|let's\s+|${WISH}\s+)(?:start\s+|begin\s+)?(?:(?:save|saving)(?:\s+up)?|put\s+(?:away|aside)|set\s+aside|stash|sock\s+away|squirrel\s+away)(?:\s+(?:money|cash))?\s+(?:for\s+)?(?<rest>.+)$`,
	"i",
);
/**
 * The same asked as a question: "Can I save for a laptop, $400?", "How can we save $900 for a trip by June 30?", "How long to save
 * $400 for a laptop?", "How much should I save each paycheck for a laptop, $400?". "put away" is left out on purpose (a spend question
 * opens "can I put ..."). A question with no amount is not a request (it goes on as any other question); the statements above ask for one.
 */
const SAVE_QUESTION_VERB = String.raw`(?:(?:start\s+)?(?:save|saving)(?:\s+up)?|set\s+aside)(?:\s+(?:money|cash))?\s+(?:for\s+)?`;
const SAVE_QUESTIONS: readonly RegExp[] = [
	fromParts(
		String.raw`^(?:(?:can|could|should|may|would)\s+(?:i|we)|how\s+(?:can|could|should|would|do)\s+(?:i|we)(?:\s+go\s+about)?|how\s+much\s+(?:should|do|can|would)\s+(?:i|we)(?:\s+(?:need|have)\s+to)?)\s+${SAVE_QUESTION_VERB}(?<rest>.+)$`,
		"i",
	),
	fromParts(
		String.raw`^how\s+(?:long|soon|many\s+(?:paychecks|paydays|weeks|months))\s+(?:(?:would|will|does|should|might)\s+it\s+take(?:\s+(?:me|us))?\s+)?to\s+${SAVE_QUESTION_VERB}(?<rest>.+)$`,
		"i",
	),
];
const CLOSE = /^(?:pause|close|stop|end|cancel|archive)\s+(?<rest>.+)$/i;
const DEPOSIT =
	/^(?:i|we)?\s*(?:just\s+)?(?:put|moved|move|set\s+aside|saved|added|add|transferred|sent|deposited|set)\s+(?<rest>.+?)\s+(?:toward|towards|to|into|for|on)\s+(?<plan>.+)$/i;
const SET_COST =
	/^(?:change|set|update|make)\s+(?:the\s+)?(?:cost|price)\s+(?:of|for)\s+(?<plan>.+?)\s+to\s+(?<rest>.+)$/i;
const SET_COST_B = /^(?<plan>.+?)\s+(?:now\s+)?costs\s+(?<rest>.+)$/i;
const SET_DATE =
	/^(?:move|change|set|push|update)\s+(?:the\s+)?(?:date|deadline|target(?:\s+date)?|due\s+date)(?:\s+(?:of|for|on)\s+(?<plan>.+?))?\s+to\s+(?<rest>.+)$/i;
const SET_DATE_B = /^(?:move|push)\s+(?<plan>.+?)\s+(?:plan\s+)?(?:date\s+)?to\s+(?<rest>.+)$/i;
const NO_DATE =
	/^(?:take|remove|clear|drop)\s+(?:off\s+)?the\s+(?:date|deadline)\s+(?:from|of|on|for)\s+(?<plan>.+)$/i;
const SET_AMOUNT =
	/^(?:change|set|update|make|raise|lower|increase|decrease|reduce)\s+(?<plan>.+?)\s+(?:plan\s+)?(?:amount\s+)?(?:to|at)\s+(?<rest>.+)$/i;

/* eslint-enable security/detect-unsafe-regex */

const invalid = (words: string): BobActParse => ({ ok: false, words });
const good = (act: BobAct): BobActParse => ({ ok: true, act });
const PLAN_WORD = /\bplan\b/i;

/** The words in a request that is plain, with a plan name read out of what is left once the figure and day are cut. */
function planName(raw: string): string | undefined {
	const name = bobActCleanName(planWords(raw));
	return name === undefined || /^(?:it|this|that|them|one|plan|a plan|the plan)$/i.test(name)
		? undefined
		: name;
}

function parseCharge(rest: string, today: IsoDate): BobActParse {
	const date = readDay(rest, today, "nearest");
	if (date.bad) return invalid(BOB_ACT_DATE_WORDS);
	const money = readAmount(date.rest, BOB_ACT_MAX_CENTS);
	if (money.bad || money.cents === undefined) return invalid(BOB_ACT_AMOUNT_WORDS);
	// What is left: "of at Corner Market on Groceries". The store runs from "at" to the next small word; the envelope follows one.
	const left = money.rest.replace(/^(?:of|for)\s+/i, "");
	const atMatch =
		/(?:^|\s)(?:at|from|@)\s+(?<store>.+?)(?=\s+(?:on|to|in|under|for|against|from|using)\s|$)/i.exec(left);
	let store: string | undefined;
	if (atMatch?.groups?.["store"] !== undefined) {
		store = bobActCleanName(atMatch.groups["store"]);
		if (store === undefined) return invalid(BOB_ACT_STORE_WORDS);
	} else if (/[#@]/.test(left)) {
		return invalid(BOB_ACT_STORE_WORDS);
	}
	const after = atMatch === null ? left : left.replace(atMatch[0], " ");
	const envMatch =
		// eslint-disable-next-line security/detect-unsafe-regex -- many quantifiers and optional groups, no (a+)+ loop; questions are 500 characters at most and timed worst-case in bob-act-redos.test.ts.
		/(?:^|\s)(?:on|to|in|under|against|from|for)\s+(?:the\s+)?(?<env>.+?)(?:\s+envelope)?\s*$/i.exec(after);
	let envelope: string | undefined;
	if (envMatch?.groups?.["env"] !== undefined) {
		envelope = bobActCleanName(envMatch.groups["env"]);
		if (envelope === undefined) return invalid(BOB_ACT_STORE_WORDS);
	}
	return good({ kind: "charge", amountCents: money.cents, store, envelope, day: date.day });
}

function periodOf(text: string): PlanPeriod | undefined {
	if (WEEKLY.test(text)) return "week";
	if (PAYCHECK.test(text)) return "paycheck";
	return undefined;
}

/**
 * A "save" request is for a THING: "for a laptop". Without a "for" it is something else ("save $400 a month", "save 10 percent",
 * "put away $50 toward the trip", "save $20 on groceries"), and a request that names a plan is money toward it, never a new plan.
 */
const savesForSomething = (text: string, rest: string): boolean =>
	/\bfor\s+\S/i.test(text) && !PLAN_WORD.test(rest);

/** A buy-or-save request: the item, the one cost, the day it is wanted by. */
function parseOptions(rest: string, today: IsoDate): BobActParse | undefined {
	const priv = PRIVATE_WORD.test(rest);
	const withoutFlags = rest.replace(PRIVATE_WORD, " ").replace(WEEKLY, " ").replace(PAYCHECK, " ");
	const date = readDay(withoutFlags, today, "future");
	if (date.bad) return invalid(BOB_ACT_DATE_WORDS);
	if (date.rest.match(AMOUNT) === null) return undefined;
	const money = readAmount(date.rest, BOB_ACT_MAX_CENTS);
	if (money.bad || money.cents === undefined) return invalid(BOB_ACT_AMOUNT_WORDS);
	const item = bobActCleanName(
		money.rest
			.replace(/\b(?:that|which|it)\s+costs?\b/gi, " ")
			.replace(
				/\b(?:costing|priced at|for|at|about|around|of|is|totaling|totalling|dollars?|bucks?)\b/gi,
				" ",
			)
			.replace(/\s+/g, " ")
			.trim()
			// What is left of a day cut out of "a laptop by June 30": the word that led it.
			.replace(/\s+(?:by|before|until|due|on)$/i, ""),
	);
	if (item === undefined) return undefined;
	return good({
		kind: "plan-options",
		costCents: money.cents,
		item,
		day: date.day,
		period: periodOf(rest) ?? "paycheck",
		private: priv,
	});
}

/** Reads the amount and day from the text after "to" ("$350 each week"); the period words are cut. */
function readSet(rest: string): {
	readonly cents: number | undefined;
	readonly period: PlanPeriod | undefined;
	readonly bad: boolean;
} {
	const period = periodOf(rest);
	const text = rest.replace(WEEKLY, " ").replace(PAYCHECK, " ").replace(/\s+/g, " ").trim();
	const money = readAmount(text, BOB_ACT_MAX_CENTS);
	if (money.bad || money.rest !== "") return { cents: undefined, period, bad: true };
	return { cents: money.cents, period, bad: false };
}

/**
 * Reads one typed request that writes, or `undefined` when the words are not one. `today` is the household's day (a date written
 * without a year is read against it).
 */
export function parseBobAct(question: string, today: IsoDate): BobActParse | undefined {
	const text = cleaned(question);
	if (text === "") return undefined;
	if (NOT_A_REQUEST.test(text)) {
		for (const re of SAVE_QUESTIONS) {
			const rest = re.exec(text)?.groups?.["rest"];
			if (rest !== undefined) return savesForSomething(text, rest) ? parseOptions(rest, today) : undefined;
		}
		return undefined;
	}
	const planWord = PLAN_WORD.test(text);

	const charge = CHARGE.exec(text);
	if (charge?.groups?.["rest"] !== undefined) return parseCharge(charge.groups["rest"].trim(), today);

	for (const re of [BUY, SAVE_FOR, MAKE_PLAN, SAVE_AWAY]) {
		const m = re.exec(text);
		// "I want to set aside $50 for the trip plan" names a plan that may exist: that is money toward it, not a new plan.
		if (re === SAVE_AWAY && m?.groups?.["rest"] !== undefined && !savesForSomething(text, m.groups["rest"]))
			continue;
		if (m?.groups?.["rest"] !== undefined) {
			const read = parseOptions(m.groups["rest"], today);
			if (read !== undefined) return read;
			// A wish with no number ("I want to buy a laptop") is a plan with no cost: say what is missing.
			return invalid("How much does it cost? Say it like: I want to buy a laptop for $400.");
		}
	}

	const noDate = NO_DATE.exec(text);
	if (noDate?.groups?.["plan"] !== undefined) {
		const plan = planName(noDate.groups["plan"]);
		return plan === undefined
			? invalid(BOB_ACT_PLAN_WORDS)
			: good({ kind: "plan-set", plan, planWord, set: { field: "date", day: null } });
	}

	const cost = SET_COST.exec(text) ?? SET_COST_B.exec(text);
	if (cost?.groups?.["plan"] !== undefined && cost.groups["rest"] !== undefined) {
		const plan = planName(cost.groups["plan"]);
		const read = readSet(cost.groups["rest"]);
		if (plan === undefined) return invalid(BOB_ACT_PLAN_WORDS);
		if (read.bad || read.cents === undefined) return invalid(BOB_ACT_AMOUNT_WORDS);
		return good({ kind: "plan-set", plan, planWord, set: { field: "cost", cents: read.cents } });
	}

	const dateSet = SET_DATE.exec(text) ?? SET_DATE_B.exec(text);
	if (dateSet?.groups?.["rest"] !== undefined) {
		const day = readDay(dateSet.groups["rest"], today, "future");
		if (day.bad || day.day === undefined || day.rest !== "") return invalid(BOB_ACT_DATE_WORDS);
		const named = dateSet.groups["plan"];
		const plan = named === undefined ? undefined : planName(named);
		if (named !== undefined && plan === undefined) return invalid(BOB_ACT_PLAN_WORDS);
		return good({ kind: "plan-set", plan, planWord, set: { field: "date", day: day.day } });
	}

	const amount = SET_AMOUNT.exec(text);
	if (amount?.groups?.["plan"] !== undefined && amount.groups["rest"] !== undefined) {
		const plan = planName(amount.groups["plan"]);
		const read = readSet(amount.groups["rest"]);
		// "change the date to ..." and "change my settings to dark" name no money: not this request.
		if (read.cents === undefined && !/\d/.test(amount.groups["rest"])) return undefined;
		if (plan === undefined) return invalid(BOB_ACT_PLAN_WORDS);
		if (read.bad || read.cents === undefined) return invalid(BOB_ACT_AMOUNT_WORDS);
		return good({
			kind: "plan-set",
			plan,
			planWord,
			set: { field: "amount", cents: read.cents, period: read.period },
		});
	}

	const deposit = DEPOSIT.exec(text);
	if (deposit?.groups?.["rest"] !== undefined && deposit.groups["plan"] !== undefined) {
		// "set 350 to ..." belongs to the amount phrase above; a deposit needs a dollar figure in the first part.
		const day = readDay(deposit.groups["plan"], today, "nearest");
		if (day.bad) return invalid(BOB_ACT_DATE_WORDS);
		const money = readAmount(deposit.groups["rest"], BOB_ACT_MAX_CENTS);
		if (!/[\d]/.test(deposit.groups["rest"])) return undefined;
		const plan = planName(day.rest);
		if (money.bad || money.cents === undefined || money.rest !== "") return invalid(BOB_ACT_AMOUNT_WORDS);
		if (plan === undefined) return invalid(BOB_ACT_PLAN_WORDS);
		return good({ kind: "plan-deposit", plan, planWord, cents: money.cents, day: day.day });
	}

	const close = CLOSE.exec(text);
	if (close?.groups?.["rest"] !== undefined) {
		// "close the trip plan" is a plan; "stop the car" is only one if a plan is called that (`bobAct` looks).
		const named = planName(close.groups["rest"]);
		return named === undefined ? undefined : good({ kind: "plan-close", plan: named, planWord });
	}
	return undefined;
}

/** Whether a question might be a request to write, for the one question to the model that only picks a tool. */
export const bobLooksLikeAct = (question: string): boolean =>
	/\b(?:add|log|record|charge|purchase|plan|save|saving|buy|put|set\s+aside|change|move|pause|close|stop|cancel|toward|towards)\b/i.test(
		question,
	) && !NOT_A_REQUEST.test(cleaned(question));
