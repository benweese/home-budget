/**
 * The answer validator: every figure in a model's text must come from the tool's facts. A dollar figure must be one the
 * facts wrote (same value, same sign: a rounded or a made-up amount fails, and so does money out written as money in), and
 * so must a number with a money word ("40 dollars", "USD 40", a fullwidth dollar sign). A count of days, weeks, months or
 * years, or a percent, must be one a fact states with that unit; any other number must appear in the facts too (a date, a
 * year in a name). Text with markup, a link of any shape, a mention or a number said in words (a third, twice, the ninth)
 * is refused, and so is any wording that approves a purchase. When it fails the caller says the facts instead
 * (`factsAnswer`). Pure, and strict on purpose: a false alarm costs only a plainer answer.
 */

import { BOB_TEXT_MAX, type BobFacts } from "./types.ts";

/** The signs that read as a minus: the app's own (U+2212), dashes of every width and the plain hyphen (last, so it is literal). */
const MINUS_SIGNS = "\u2212\u2013\u2014\u2012\ufe63\uff0d-";
/** A minus written as a word, right before a dollar figure. */
const MINUS_WORDS = String.raw`\b(?:minus|negative)\s+`;

/** A number with a unit: `key` is "12 day" or "80 percent", `written` is how the text wrote it. */
export interface BobUnitFigure {
	readonly key: string;
	readonly written: string;
}

/** What a text holds, apart from its words. */
export interface BobFigures {
	/** Each dollar figure (a dollar sign, or a number with a money word), in signed cents (dollar-sign figures first, then those with a money word). */
	readonly money: readonly number[];
	/** Each money figure as written (after Unicode normalising), in the same order as `money`. */
	readonly written: readonly string[];
	/** Every other number, normalised (no commas, no leading zeros), in the order written. */
	readonly numbers: readonly string[];
	/** Each number with a unit that has to be stated by a fact: "12 day", "80 percent". Singular, in the order written. */
	readonly units: readonly BobUnitFigure[];
	/** Figures that can't be checked: not exact cents ($12.505), with a suffix ($2k, $3 million) or spelled out in words. */
	readonly bad: readonly string[];
}

const SUFFIX = String.raw`(?:\s?(?:thousand|million|billion|grand)|[kmb])(?![a-z0-9])`;
/** A plain amount: "1,234", "1,234.50", "5.5". */
const AMOUNT = String.raw`(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?`;
/** The words that make a plain number money. */
const MONEY_WORDS = String.raw`(?:dollars?|bucks?|usd|us\s?dollars?)`;

// eslint-disable-next-line security/detect-non-literal-regexp -- built from this file's own constants
const MONEY = new RegExp(
	String.raw`(${MINUS_WORDS}|[${MINUS_SIGNS}])?\$\s?([${MINUS_SIGNS}])?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(${SUFFIX})?`,
	"gi",
);
/** "40 dollars", "minus 40.00 bucks", "225 USD": a number with a money word after it. */
// eslint-disable-next-line security/detect-non-literal-regexp -- built from this file's own constants
const MONEY_AFTER = new RegExp(
	String.raw`(?<![\p{L}\p{N}])(${MINUS_WORDS}|[${MINUS_SIGNS}]\s?)?${AMOUNT}\s?${MONEY_WORDS}(?![\p{L}\p{N}])`,
	"giu",
);
/** "USD 40", "usd -40": a money word before the number. */
// eslint-disable-next-line security/detect-non-literal-regexp -- built from this file's own constants
const MONEY_BEFORE = new RegExp(
	String.raw`(?<![\p{L}\p{N}])(?:usd|us\s?dollars?)\s?(${MINUS_WORDS}|[${MINUS_SIGNS}]\s?)?${AMOUNT}(?![\p{L}\p{N}])`,
	"giu",
);
/** A currency the app never writes ("€225", "£3"), and "50 cents": figures that can't be checked. */
const FOREIGN_MONEY =
	// eslint-disable-next-line security/detect-unsafe-regex -- bounded digit runs, then a currency sign or "cents"; runs on an answer of 1,900 characters at most
	/[€£¥₹]\s?\d{1,20}(?:,\d{3}){0,6}(?:\.\d{1,20})?|\d{1,20}(?:,\d{3}){0,6}(?:\.\d{1,20})?\s?cents?\b/giu;
/** "12 days", "2 weeks", "80%", "80 percent": a number the facts must state with that very unit. */
const UNIT_NUMBER =
	// eslint-disable-next-line security/detect-unsafe-regex -- one number then one unit word; runs on an answer of 1,900 characters at most
	/(\d+(?:,\d{3})*(?:\.\d+)?)\s?(days?|weeks?|months?|years?|%|per\s?cent|pct)(?![\p{L}\p{N}])/giu;
/** "9th", "1st". */
const ORDINAL_DIGITS = /(\d+)(?:st|nd|rd|th)(?![\p{L}\p{N}])/giu;
/** A month's name or abbreviation at the end of a text: "Dec", "December", "Dec.". */
const ENDS_IN_MONTH = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*$/i;
// eslint-disable-next-line security/detect-non-literal-regexp -- built from this file's own constants
const NUMBER = new RegExp(String.raw`\d+(?:,\d{3})*(?:\.\d+)?(${SUFFIX})?`, "gi");

const NUMBER_WORDS =
	"zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|couple";

/**
 * A number said in words: counts, fractions ("half", "a third"), ordinals from the third on ("the ninth"), multiples ("twice")
 * and loose amounts ("hundreds", "dozens"). "one", "first" and "second" are left out: "one of", "no one", "the first bill" and
 * "a second look" are ordinary words, and a figure goes by its digits.
 */
const NUMBER_WORD_ONLY = [
	"zero|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen",
	"twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|dozen|score|couple",
	"hundreds|thousands|millions|billions|dozens|scores",
	"half|halves|halved|quarter|quarters|twice|thrice|double|doubled|triple|tripled|quadruple",
	"third|thirds|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth",
	"twentieth|thirtieth|fortieth|fiftieth|sixtieth|seventieth|eightieth|ninetieth|hundredth|thousandth|millionth",
].join("|");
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

/** "Days" → "day", "per cent" → "percent": the key a unit is kept under. */
function unitKey(unit: string): string {
	const lower = unit.toLowerCase().replace(/\s/g, "");
	if (lower === "%" || lower === "percent" || lower === "pct") return "percent";
	return lower.endsWith("s") ? lower.slice(0, -1) : lower;
}

/**
 * Every figure in a text: dollar amounts (signed cents), other numbers, counts with a unit, and anything that can't be
 * checked. A number beside a money word ("40 dollars", "USD 40") is money, and a fullwidth dollar sign is a dollar sign.
 */
export function bobFigures(raw: string): BobFigures {
	const money: number[] = [];
	const written: string[] = [];
	const numbers: string[] = [];
	const units: BobUnitFigure[] = [];
	const bad: string[] = [];
	// Scientific notation hides a figure ("1e3"), and any numeral that isn't a plain digit (full-width, Arabic-Indic, a
	// vulgar fraction, a Roman numeral character) would slip past the digit checks below. Read before normalising.
	for (const m of raw.matchAll(/\d[eE][+-]?\d/g)) bad.push(m[0]);
	for (const m of raw.matchAll(/(?![0-9])\p{N}/gu)) bad.push(m[0]);
	// A fullwidth dollar sign, a compatibility form of a letter, a ligature: read as the plain character it stands for.
	const text = raw.normalize("NFKC");
	for (const m of text.matchAll(WORDED_MONEY)) bad.push(m[0].trim());
	for (const m of text.matchAll(FOREIGN_MONEY)) bad.push(m[0].trim());

	/** The cents of a written amount, or undefined when it isn't exact cents (a bad figure, already noted). */
	const cents = (
		whole: string,
		int: string,
		frac: string | undefined,
		minus: boolean,
	): number | undefined => {
		const fraction = frac ?? "";
		if (fraction.length > 2 && /[1-9]/.test(fraction.slice(2))) {
			bad.push(whole.trim());
			return undefined;
		}
		const amount =
			Number(stripZeros(int.replaceAll(",", ""))) * 100 + Number(fraction.slice(0, 2).padEnd(2, "0"));
		if (!Number.isSafeInteger(amount)) {
			bad.push(whole.trim());
			return undefined;
		}
		return minus ? -amount : amount;
	};
	const add = (whole: string, value: number | undefined): string => {
		if (value !== undefined) {
			money.push(value);
			written.push(whole.trim());
		}
		return " ";
	};

	let rest = text.replace(FOREIGN_MONEY, " ");
	rest = rest.replace(
		MONEY,
		(whole, sign1: string | undefined, sign2: string | undefined, int: string, frac, suffix) => {
			if (typeof suffix === "string" && suffix !== "") {
				bad.push(whole.trim());
				return " ";
			}
			const minus = sign1 !== undefined || sign2 !== undefined;
			return add(whole, cents(whole, int, typeof frac === "string" ? frac : undefined, minus));
		},
	);
	rest = rest.replace(MONEY_AFTER, (whole, sign: string | undefined, int: string, frac) =>
		add(whole, cents(whole, int, typeof frac === "string" ? frac : undefined, sign !== undefined)),
	);
	rest = rest.replace(MONEY_BEFORE, (whole, sign: string | undefined, int: string, frac) =>
		add(whole, cents(whole, int, typeof frac === "string" ? frac : undefined, sign !== undefined)),
	);
	rest = rest.replace(UNIT_NUMBER, (whole, count: string, unit: string) => {
		units.push({ key: `${normalise(count)} ${unitKey(unit)}`, written: whole.trim() });
		return " ";
	});
	// "Dec 9th" reads as the date; any other ordinal ("the 9th payday") would borrow a number.
	rest = rest.replace(ORDINAL_DIGITS, (whole, digits: string, offset: number, all: string) => {
		if (ENDS_IN_MONTH.test(all.slice(0, offset))) return ` ${digits} `;
		bad.push(whole.trim());
		return " ";
	});
	for (const m of rest.matchAll(NUMBER)) {
		if (m[1] !== undefined) bad.push(m[0].trim());
		else numbers.push(normalise(m[0]));
	}
	return { money, written, numbers, units, bad };
}

/** The figures a set of facts allows. */
export interface BobAllowedTokens {
	/** Signed cents. */
	readonly money: ReadonlySet<number>;
	/** Normalised plain numbers: a date, a count, a year in a name. Never an amount: money is checked as money. */
	readonly numbers: ReadonlySet<string>;
	/** The counts with a unit a fact states ("12 day", "80 percent"). */
	readonly units: ReadonlySet<string>;
	/** The lower-case words of the facts' sentences and labels: a number word is allowed only when it is one of them. */
	readonly words: ReadonlySet<string>;
}

/**
 * What a model may say: every dollar figure in the facts' sentences and their `cents`, every other number in a sentence or a
 * label, and each count with its unit ("in 12 days"). Nothing else: no rounding, no sum, no amount without its sign, and no
 * number borrowed from a date to count days.
 */
export function bobAllowedTokens(facts: BobFacts): BobAllowedTokens {
	const money = new Set<number>();
	const numbers = new Set<string>();
	const units = new Set<string>();
	const words = new Set<string>();
	for (const fact of facts.facts) {
		if (fact.cents !== undefined) money.add(fact.cents);
		for (const text of [fact.text, fact.label]) {
			for (const word of text.toLowerCase().matchAll(/[a-z]+/g)) words.add(word[0]);
			const figures = bobFigures(text);
			for (const cents of figures.money) money.add(cents);
			for (const number of figures.numbers) numbers.add(number);
			for (const unit of figures.units) units.add(unit.key);
		}
	}
	return { money, numbers, units, words };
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

/** Whether the model's wording may be shown, and if not, what in it failed. */
export type BobValidation =
	| { readonly ok: true }
	| { readonly ok: false; readonly reason: BobValidationReason; readonly offending: string };

/** What can't be in a text that is posted as it is: markup, links, mentions. */
const MARKUP = ["@", "<", ">", "`", "](", "http", "www.", "://"] as const;
/** An HTML entity, which could spell a dollar sign or a digit: "&#36;", "&amp;". */
const ENTITY = /&(?:#\d+|#x[\da-f]+|[a-z]+);/i;
/** A control or invisible character (zero-width, bidi override): anything but a line break or a tab. */
const HIDDEN = /(?![\n\r\t])[\p{Cc}\p{Cf}]/u;
/** Whether a dotted token reads as a web address: its last label is two or more letters ("evil.com", "discord.gg"). */
export const bobIsAddress = (token: string): boolean => /\.[a-z]{2,24}$/i.test(token);

/** The first bare web address in a text (lower case): "evil.com", "discord.gg". "Dec. 9", "5.50" and "e.g." are not. */
export function bobAddressIn(lower: string): string | undefined {
	// No regex over the whole text: split on anything that can't be in an address, then read each piece's dotted labels.
	for (const piece of lower.split(/[^a-z0-9.-]+/)) {
		const chain: string[] = [];
		const found = [...piece.split("."), ""].flatMap((label) => {
			if (label !== "") {
				chain.push(label);
				return [];
			}
			const joined = chain.length >= 2 ? [chain.join(".")] : [];
			chain.length = 0;
			return joined;
		});
		const address = found.find(bobIsAddress);
		if (address !== undefined) return address;
	}
	return undefined;
}

/**
 * Words that would approve a purchase: Bob reports the app's check, never decides. Whatever the tool.
 */
// eslint-disable-next-line security/detect-non-literal-regexp -- built from this file's own constants
const APPROVAL = new RegExp(
	[
		String.raw`approv\w*`,
		"go ahead",
		String.raw`go for it`,
		String.raw`green[\s-]?light`,
		"good to go",
		"feel free",
		String.raw`permission`,
		String.raw`authori[sz]\w*`,
		String.raw`cleared`,
		"you have my blessing",
		// ("you can afford it", "you can buy it": the buying verbs are caught for any subject by BUYING_MODAL)
		String.raw`(?:you|we|they)\s+(?:can|may|could|should)\s+(?:still\s+)?get`,
		String.raw`(?:safe|fine|ok(?:ay)?|good|clear|free)\s+to\s+(?:spend|buy|purchase|splurge)`,
		String.raw`no\s+problem\s+(?:buying|spending|purchasing)`,
	]
		.map((pattern) => `\\b${pattern}\\b`)
		.join("|"),
	"i",
);

/**
 * A modal verb about buying ("you could afford a treat", "Groceries can still buy that", "ought to spend less"): a tool that
 * only explains says what the facts say, and never what anyone may, can or should buy. Not "can't" or "cannot".
 */
const BUYING_MODAL =
	// eslint-disable-next-line security/detect-unsafe-regex -- a short bounded run of words; runs on an answer of 1,900 characters at most
	/\b(?:can|could|may|might|should|ought\s+to|able\s+to|allowed\s+to)(?:\s+[a-z]+){0,3}?\s+(?:afford|spend|buy|purchase|splurge)\b/i;

/**
 * Whether a model's text may be shown. Checks, in order: not empty, not longer than a message, no hidden character, no
 * markup or link, no approval, no figure that can't be checked, every dollar figure, count and other number one of the
 * facts', and no number said in words.
 */
export function validateAnswer(text: string, facts: BobFacts): BobValidation {
	const trimmed = text.trim();
	if (trimmed === "") return { ok: false, reason: "empty", offending: "" };
	if (trimmed.length > BOB_TEXT_MAX) return { ok: false, reason: "too-long", offending: "" };
	const hidden = HIDDEN.exec(trimmed);
	if (hidden !== null) return { ok: false, reason: "hidden-character", offending: hidden[0] };
	// Everything below reads the text as its plain characters (a fullwidth "＠" is "@", "ｅｖｉｌ．ｃｏｍ" is "evil.com").
	const plain = trimmed.normalize("NFKC");
	const lower = plain.toLowerCase();
	const found = MARKUP.find((mark) => lower.includes(mark));
	if (found !== undefined) return { ok: false, reason: "markup", offending: found };
	const address = bobAddressIn(lower);
	if (address !== undefined) return { ok: false, reason: "markup", offending: address };
	const entity = ENTITY.exec(plain);
	if (entity !== null) return { ok: false, reason: "markup", offending: entity[0] };
	const approval = APPROVAL.exec(plain) ?? BUYING_MODAL.exec(plain);
	if (approval !== null) return { ok: false, reason: "approval", offending: approval[0].toLowerCase() };
	const figures = bobFigures(trimmed);
	const [unchecked] = figures.bad;
	if (unchecked !== undefined) return { ok: false, reason: "bad-figure", offending: unchecked };
	const allowed = bobAllowedTokens(facts);
	// Report the figure as written, so the sign and the dollar sign are in the log line.
	for (const [i, cents] of figures.money.entries()) {
		if (!allowed.money.has(cents)) {
			return { ok: false, reason: "invented-money", offending: figures.written.at(i) ?? "" };
		}
	}
	const unit = figures.units.find((u) => !allowed.units.has(u.key));
	if (unit !== undefined) return { ok: false, reason: "invented-number", offending: unit.written };
	const number = figures.numbers.find((n) => !allowed.numbers.has(n));
	if (number !== undefined) return { ok: false, reason: "invented-number", offending: number };
	// A number in words is as good as a made-up figure, unless the facts use that very word (a name like "Two Rivers").
	const spoken = [...plain.matchAll(SPOKEN)].find((m) => !allowed.words.has(m[0].toLowerCase()));
	if (spoken !== undefined)
		return { ok: false, reason: "invented-number", offending: spoken[0].toLowerCase() };
	return { ok: true };
}
