/**
 * Amounts and days said in words, for the no-model reader of a request that writes (`act-parse.ts`) and for the check on what the
 * model picked (`act-model.ts`). Both read the question THROUGH these functions, so "four hundred dollars" is $400 to the parser and
 * to the check alike, and a model can't make a figure up: the figure has to be one this code reads out of the question's own words.
 *
 * - `withSpokenAmounts` rewrites number words as a dollar figure: "four hundred" (with a scale word), "twelve hundred and fifty",
 *   "a grand", "two grand", "twenty bucks", "five dollars". A bare number word with no scale and no money word after it ("two
 *   laptops", "Five Guys") is left alone. An amount in words beside one in digits makes two amounts, which a request refuses.
 * - `bobActEndOfDay` reads "end of June", "the end of the month", "end of next month", "end of the year" as a real day.
 */

import { addDays, type IsoDate, isIsoDate } from "../dates.ts";

const UNITS: ReadonlyMap<string, number> = new Map(
	Object.entries({
		one: 1,
		two: 2,
		three: 3,
		four: 4,
		five: 5,
		six: 6,
		seven: 7,
		eight: 8,
		nine: 9,
		ten: 10,
		eleven: 11,
		twelve: 12,
		thirteen: 13,
		fourteen: 14,
		fifteen: 15,
		sixteen: 16,
		seventeen: 17,
		eighteen: 18,
		nineteen: 19,
	}),
);
const TENS: ReadonlyMap<string, number> = new Map(
	Object.entries({
		twenty: 20,
		thirty: 30,
		forty: 40,
		fifty: 50,
		sixty: 60,
		seventy: 70,
		eighty: 80,
		ninety: 90,
	}),
);
const MONEY_WORD = /^(?:dollars?|bucks?)$/;

type Kind = "unit" | "tens" | "hundred" | "thousand" | "and" | "a" | "money" | "other";

function kindOf(word: string): Kind {
	if (UNITS.has(word)) return "unit";
	if (TENS.has(word)) return "tens";
	if (word === "hundred") return "hundred";
	if (word === "thousand" || word === "grand") return "thousand";
	if (word === "and") return "and";
	if (word === "a") return "a";
	return MONEY_WORD.test(word) ? "money" : "other";
}

interface Token {
	readonly word: string;
	readonly kind: Kind;
	readonly at: number;
	readonly end: number;
}

/** What a run of number words is worth, or none when the words are not one number in order ("twenty thirty", "hundred"). */
function valueOf(run: readonly Token[]): number | undefined {
	let total = 0;
	let current = 0;
	let last: Kind | undefined;
	for (const [index, token] of run.entries()) {
		const { kind, word } = token;
		if (kind === "a") {
			// Only "a hundred", "a thousand", "a grand".
			const next = run.at(index + 1)?.kind;
			if (index !== 0 || (next !== "hundred" && next !== "thousand")) return undefined;
			current = 1;
		} else if (kind === "and") {
			if (last !== "hundred" && last !== "thousand") return undefined;
		} else if (kind === "unit") {
			// "twenty five" and "five" start or follow a tens or a scale; "five six" and "fifteen five" are not one number.
			if (last === "unit" || last === "a") return undefined;
			if (last === "tens" && (UNITS.get(word) ?? 10) > 9) return undefined;
			current += UNITS.get(word) ?? 0;
		} else if (kind === "tens") {
			if (last === "unit" || last === "tens" || last === "a") return undefined;
			current += TENS.get(word) ?? 0;
		} else if (kind === "hundred") {
			if (current < 1 || current > 99 || last === "hundred") return undefined;
			current *= 100;
		} else if (kind === "thousand") {
			if (current < 1 || current > 999 || last === "thousand") return undefined;
			total += current * 1000;
			current = 0;
		} else {
			return undefined;
		}
		last = kind;
	}
	if (last === "and" || last === "a") return undefined;
	return total + current;
}

/** Whether the text says a number in words anywhere ("laptop four hundred"): such words are never a name. */
export const hasNumberWord = (text: string): boolean =>
	[...text.matchAll(/[a-z]+/gi)].some(
		(m) => !["other", "money", "a", "and"].includes(kindOf(m[0].toLowerCase())),
	);

/** Words that may follow "a grand" or "two thousand" in a sentence about money, as opposed to a name ("grand piano"). */
const AFTER_AMOUNT = new Set([
	"for",
	"by",
	"at",
	"on",
	"to",
	"in",
	"of",
	"toward",
	"towards",
	"each",
	"per",
	"a",
	"an",
	"the",
	"or",
	"and",
	"if",
	"so",
	"but",
	"it",
	"is",
	"that",
	"total",
	"max",
	"tops",
	"please",
	"thanks",
	"maybe",
	"give",
	"plus",
	"before",
	"until",
	"due",
]);

/** The text with each amount said in words written as a dollar figure ("four hundred dollars" -> "$400"). */
export function withSpokenAmounts(text: string): string {
	const tokens: Token[] = [...text.matchAll(/[a-z]+/gi)].map((m) => {
		const word = m[0].toLowerCase();
		return { word, kind: kindOf(word), at: m.index, end: m.index + m[0].length };
	});
	const joined = (a: Token, b: Token): boolean => /^[\s-]+$/.test(text.slice(a.end, b.at));
	let out = "";
	let copied = 0;
	for (let i = 0; i < tokens.length; i += 1) {
		const first = tokens.at(i);
		if (first === undefined || !["unit", "tens", "a"].includes(first.kind)) continue;
		// The longest run of number words that follows, with "and" only between two of them.
		let stop = i;
		for (let j = i + 1; j < tokens.length; j += 1) {
			const token = tokens.at(j);
			const before = tokens[j - 1];
			if (token === undefined || before === undefined || !joined(before, token)) break;
			if (!["unit", "tens", "hundred", "thousand", "and"].includes(token.kind)) break;
			if (token.kind === "and" && !["unit", "tens"].includes(tokens[j + 1]?.kind ?? "other")) break;
			stop = j;
		}
		const run = tokens.slice(i, stop + 1);
		const money = tokens.at(stop + 1);
		const end = run.at(-1);
		const moneyFollows =
			money !== undefined && end !== undefined && money.kind === "money" && joined(end, money);
		const scaled = run.some((t) => t.kind === "hundred" || t.kind === "thousand");
		const value = valueOf(run);
		if (value === undefined) {
			// Not one number ("five six", "fifteen five hundred"): none of its words is read as one.
			i = stop;
			continue;
		}
		if (end === undefined || (!scaled && !moneyFollows)) continue;
		// "twelve dollars fifty", "four hundred dollars and fifty cents": the cents are not read, so the amount is not either.
		const after = tokens.at(moneyFollows ? stop + 2 : stop + 1);
		const afterMoney = moneyFollows ? money : end;
		const centsFollow =
			moneyFollows &&
			after !== undefined &&
			joined(afterMoney, after) &&
			(["unit", "tens", "hundred", "thousand"].includes(after.kind) ||
				/^cents?$/.test(after.word) ||
				after.kind === "and");
		if (centsFollow) {
			i = stop + 1;
			continue;
		}
		// A name that starts with a number word ("Ten Thousand Villages", "a grand piano") is a name, not an amount.
		const next = tokens.at(stop + 1);
		if (
			!moneyFollows &&
			next !== undefined &&
			joined(end, next) &&
			(/^[A-Z]/.test(text.charAt(next.at)) ||
				(run.some((t) => t.word === "grand") && !AFTER_AMOUNT.has(next.word)))
		) {
			i = stop;
			continue;
		}
		const to = moneyFollows ? money.end : end.end;
		out += `${text.slice(copied, first.at)}$${String(value)}`;
		copied = to;
		i = moneyFollows ? stop + 1 : stop;
	}
	return copied === 0 ? text : out + text.slice(copied);
}

// ---------------------------------------------------------------------------------------------------------------
// "end of June"

const MONTH_NAMES = [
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

/** The last day of a month (1 to 12) of a year, as an ISO day: the day before the first of the next month. */
function lastDayOf(year: number, month: number): IsoDate | undefined {
	const [y, m] = month === 12 ? [year + 1, 1] : [year, month + 1];
	const first = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
	return isIsoDate(first) ? addDays(first, -1) : undefined;
}

/** "end of June", "the end of the month", "end of next month", "end of the year": the words that name a month's last day. */
export const END_OF_PATTERN =
	// eslint-disable-next-line security/detect-unsafe-regex -- many optional groups, no (a+)+ loop; questions are 500 characters at most and timed worst-case in bob-act-redos.test.ts.
	/(?:\b(?:by|before|until|on|for|due|the)\s+)?\bend\s+of\s+(?:(?<month>jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)|(?:(?:the|this)\s+)?(?<which>month|year)|(?<next>next)\s+month)\b/gi;

/** The day an "end of ..." phrase means, given what it captured: the next such last day on or after `today`. */
export function bobActEndOfDay(
	groups: Readonly<Record<string, string | undefined>>,
	today: IsoDate,
): IsoDate | undefined {
	const year = Number(today.slice(0, 4));
	const thisMonth = Number(today.slice(5, 7));
	if (groups["which"]?.toLowerCase() === "year") return lastDayOf(year, 12);
	if (groups["which"]?.toLowerCase() === "month") return lastDayOf(year, thisMonth);
	if (groups["next"] !== undefined) {
		return thisMonth === 12 ? lastDayOf(year + 1, 1) : lastDayOf(year, thisMonth + 1);
	}
	const word = groups["month"]?.toLowerCase().slice(0, 3);
	const month = MONTH_NAMES.findIndex((m) => m.startsWith(word ?? "~")) + 1;
	if (month === 0) return undefined;
	const days = [year, year + 1].flatMap((y) => lastDayOf(y, month) ?? []);
	return days.find((d) => d >= today);
}
