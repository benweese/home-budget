/**
 * The answer validator: every figure in a model's text must come from the tool's facts. A dollar figure must be one the
 * facts wrote (same value, same sign: a rounded or a made-up amount fails, and so does money out written as money in), and
 * every other number must appear in the facts too (a date, a count, a year in a name). Text with markup, links or a mention
 * is refused, and so is any wording that approves a purchase. When it fails the caller says the facts instead
 * (`factsAnswer`). Pure, and strict on purpose: a false alarm costs only a plainer answer.
 */

import { BOB_TEXT_MAX, type BobFacts } from "./types.ts";

/** The signs that read as a minus: the app's own (U+2212), dashes of every width and the plain hyphen (last, so it is literal). */
const MINUS_SIGNS = "\u2212\u2013\u2014\u2012\ufe63\uff0d-";
/** A minus written as a word, right before a dollar figure. */
const MINUS_WORDS = String.raw`\b(?:minus|negative)\s+`;

/** What a text holds, apart from its words. */
export interface BobFigures {
	/** Each dollar figure, in signed cents, in the order written. */
	readonly money: readonly number[];
	/** Every other number, normalised (no commas, no leading zeros), in the order written. */
	readonly numbers: readonly string[];
	/** Figures that can't be checked: not exact cents ($12.505), with a suffix ($2k, $3 million) or spelled out in words. */
	readonly bad: readonly string[];
}

const SUFFIX = String.raw`(?:\s?(?:thousand|million|billion|grand)|[kmb])(?![a-z0-9])`;

// eslint-disable-next-line security/detect-non-literal-regexp -- built from this file's own constants
const MONEY = new RegExp(
	String.raw`(${MINUS_WORDS}|[${MINUS_SIGNS}])?\$\s?([${MINUS_SIGNS}])?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(${SUFFIX})?`,
	"gi",
);
// eslint-disable-next-line security/detect-non-literal-regexp -- built from this file's own constants
const NUMBER = new RegExp(String.raw`\d+(?:,\d{3})*(?:\.\d+)?(${SUFFIX})?`, "gi");

const NUMBER_WORDS =
	"zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|couple";

/** A number said in words. "one" is left out: "one of", "no one" and "one bill" are ordinary words, and a figure goes by its digits. */
const NUMBER_WORD_ONLY =
	"zero|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|dozen|score";
// eslint-disable-next-line security/detect-non-literal-regexp -- built from this file's own constants
const SPOKEN = new RegExp(String.raw`\b(?:${NUMBER_WORD_ONLY})\b`, "gi");
// eslint-disable-next-line security/detect-non-literal-regexp -- built from this file's own constants
const WORDED_MONEY = new RegExp(
	String.raw`\b(?:(?:${NUMBER_WORDS})(?:[-\s]+(?:and\s+)?))+(?:dollars?|bucks?|cents?|grand)\b`,
	"gi",
);

const stripZeros = (digits: string): string => digits.replace(/^0+(?=\d)/, "");

/** '1,234.50' → '1234.50'; '007' → '7'. */
function normalise(number: string): string {
	const [whole = "", fraction] = number.replaceAll(",", "").split(".");
	return fraction === undefined ? stripZeros(whole) : `${stripZeros(whole)}.${fraction}`;
}

/** Every figure in a text: dollar amounts (signed cents), other numbers, and anything that can't be checked. */
export function bobFigures(text: string): BobFigures {
	const money: number[] = [];
	const numbers: string[] = [];
	const bad: string[] = [];
	for (const m of text.matchAll(WORDED_MONEY)) bad.push(m[0].trim());
	// Scientific notation hides a figure ("1e3"), and any numeral that isn't a plain digit (full-width, Arabic-Indic, a
	// vulgar fraction, a Roman numeral character) would slip past the digit checks below.
	for (const m of text.matchAll(/\d[eE][+-]?\d/g)) bad.push(m[0]);
	for (const m of text.matchAll(/(?![0-9])\p{N}/gu)) bad.push(m[0]);
	const rest = text.replace(
		MONEY,
		(whole, sign1: string | undefined, sign2: string | undefined, int, frac, suffix) => {
			const fraction = typeof frac === "string" ? frac : "";
			if (typeof suffix === "string" && suffix !== "") bad.push(whole.trim());
			else if (fraction.length > 2 && /[1-9]/.test(fraction.slice(2))) bad.push(whole.trim());
			else {
				const cents =
					Number(stripZeros(String(int).replaceAll(",", ""))) * 100 +
					Number(fraction.slice(0, 2).padEnd(2, "0"));
				if (!Number.isSafeInteger(cents)) bad.push(whole.trim());
				else money.push(sign1 !== undefined || sign2 !== undefined ? -cents : cents);
			}
			return " ";
		},
	);
	for (const m of rest.matchAll(NUMBER)) {
		if (m[1] !== undefined) bad.push(m[0].trim());
		else numbers.push(normalise(m[0]));
	}
	return { money, numbers, bad };
}

/** The figures a set of facts allows. */
export interface BobAllowedTokens {
	/** Signed cents. */
	readonly money: ReadonlySet<number>;
	/** Normalised plain numbers, including each allowed amount as it reads without its dollar sign. */
	readonly numbers: ReadonlySet<string>;
	/** The lower-case words of the facts' sentences and labels: a number word is allowed only when it is one of them. */
	readonly words: ReadonlySet<string>;
}

/**
 * What a model may say: every dollar figure in the facts' sentences and their `cents`, every other number in a sentence or a
 * label, and each allowed amount written without its dollar sign ("225" and "225.00", "225.50") so "225 dollars" reads.
 * Nothing else: no rounding, no sum.
 */
export function bobAllowedTokens(facts: BobFacts): BobAllowedTokens {
	const money = new Set<number>();
	const numbers = new Set<string>();
	const words = new Set<string>();
	for (const fact of facts.facts) {
		if (fact.cents !== undefined) money.add(fact.cents);
		for (const text of [fact.text, fact.label]) {
			for (const word of text.toLowerCase().matchAll(/[a-z]+/g)) words.add(word[0]);
			const figures = bobFigures(text);
			for (const cents of figures.money) money.add(cents);
			for (const number of figures.numbers) numbers.add(number);
		}
	}
	for (const cents of money) {
		const abs = Math.abs(cents);
		const whole = String(Math.floor(abs / 100));
		const fraction = String(abs % 100).padStart(2, "0");
		numbers.add(`${whole}.${fraction}`);
		if (fraction === "00") numbers.add(whole);
	}
	return { money, numbers, words };
}

/** Why a text was refused. */
export type BobValidationReason =
	| "empty"
	| "too-long"
	| "markup"
	| "hidden-character"
	| "approval"
	| "bad-figure"
	| "invented-money"
	| "invented-number";

export type BobValidation =
	| { readonly ok: true }
	| { readonly ok: false; readonly reason: BobValidationReason; readonly offending: string };

/** What can't be in a text that is posted as it is: markup, links, mentions. */
const MARKUP = ["@", "<", ">", "`", "](", "http", "www.", "://"] as const;
/** An HTML entity, which could spell a dollar sign or a digit: "&#36;", "&amp;". */
const ENTITY = /&(?:#\d+|#x[\da-f]+|[a-z]+);/i;
/** A control or invisible character (zero-width, bidi override): anything but a line break or a tab. */
const HIDDEN = /(?![\n\r\t])[\p{Cc}\p{Cf}]/u;

/** Words that would approve a purchase: Bob reports the app's check, never decides. */
const APPROVAL =
	/\b(?:approv\w*|go ahead|green light|good to go|you can buy|you may buy|clear to buy|you have my blessing)\b/i;

/**
 * Whether a model's text may be shown. Checks, in order: not empty, not longer than a message, no markup, no approval,
 * no figure that can't be checked, every dollar figure and every other number one of the facts'.
 */
export function validateAnswer(text: string, facts: BobFacts): BobValidation {
	const trimmed = text.trim();
	if (trimmed === "") return { ok: false, reason: "empty", offending: "" };
	if (trimmed.length > BOB_TEXT_MAX) return { ok: false, reason: "too-long", offending: "" };
	const hidden = HIDDEN.exec(trimmed);
	if (hidden !== null) return { ok: false, reason: "hidden-character", offending: hidden[0] };
	const lower = trimmed.toLowerCase();
	const found = MARKUP.find((mark) => lower.includes(mark));
	if (found !== undefined) return { ok: false, reason: "markup", offending: found };
	const entity = ENTITY.exec(trimmed);
	if (entity !== null) return { ok: false, reason: "markup", offending: entity[0] };
	const approval = APPROVAL.exec(trimmed);
	if (approval !== null) return { ok: false, reason: "approval", offending: approval[0].toLowerCase() };
	const figures = bobFigures(trimmed);
	const [unchecked] = figures.bad;
	if (unchecked !== undefined) return { ok: false, reason: "bad-figure", offending: unchecked };
	const allowed = bobAllowedTokens(facts);
	// Report the figure as written, so the sign and the dollar sign are in the log line.
	for (const m of trimmed.matchAll(MONEY)) {
		const [one] = bobFigures(m[0]).money;
		if (one !== undefined && !allowed.money.has(one)) {
			return { ok: false, reason: "invented-money", offending: m[0] };
		}
	}
	const number = figures.numbers.find((n) => !allowed.numbers.has(n));
	if (number !== undefined) return { ok: false, reason: "invented-number", offending: number };
	// A number in words is as good as a made-up figure, unless the facts use that very word (a name like "Two Rivers").
	const spoken = [...trimmed.matchAll(SPOKEN)].find((m) => !allowed.words.has(m[0].toLowerCase()));
	if (spoken !== undefined)
		return { ok: false, reason: "invented-number", offending: spoken[0].toLowerCase() };
	return { ok: true };
}
