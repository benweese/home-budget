/**
 * "What if we get a 5% raise?" without a model (MR-302, MR-303, docs/bob.md). `parseWhatIfQuestion` reads the few ways a person asks a
 * what-if and returns what it means, so Bob can answer from the app's own what-if view: no model, no neurons, the same words every
 * time. Like the spend question it is strict: the WHOLE question has to fit, or nothing is returned and it goes on the usual way.
 * Pure: the question, the household's people and who is asking come in; a plain description comes out.
 *
 * What it reads (a leading "hey Bob," and a closing "?" are fine):
 * - a raise: "what if we get a 5% raise", "what if Gomez gets a $200 raise", "what if I got a 2.5 percent raise". A percent has at most
 *   two decimals and is 0.01% to 1,000%; an amount is dollars and cents on each paycheck. A raise with no size is not read.
 * - a job loss: "what if Morticia loses her job", "what if we both lose our jobs", "what if I get laid off", "what if Gomez and
 *   Morticia lose their jobs". Always from today.
 * - all income stopping: "what if our income stops", "what if all our income stopped".
 * - the runway: "how long would we last", "how long could we last without income", "how many weeks could we last if we lost our
 *   jobs", "what is our runway". With no change in the words it is the runway as it stands (the income that still arrives counts, and
 *   the answer adds what it would be if all income stopped); "without income", "if we lost our jobs" and the like ask for the
 *   runway with all income stopped.
 * - what to cut: "what can we cut", "what can we cut to stay afloat", "what can we cut if Morticia loses her job", "where could we
 *   trim if our income stops". The change in the question, when there is one, is any of the changes above (a raise, a job loss, all
 *   income stopping); without one the cuts are for the next 90 days as they are.
 * - who: "we" (or "we both", "both of us") is everyone, and everyone losing their jobs is all income stopping; "I" is the asker (and
 *   not read when the asker isn't one of the people); a name is that person; two names joined by "and" are both.
 * A day, an "until", "next month", a second change or any other word is not read: the question goes on.
 */

import { WHAT_IF_MAX_CENTS, type WhatIfPerson, type WhatIfRaise, type WhatIfScenario } from "../what-if.ts";
import type { IsoDate } from "../dates.ts";
import { parseAmountText } from "../format.ts";
import { BOB_QUESTION_MAX } from "./types.ts";

/** A change a question names. */
export type ParsedScenario =
	| {
			readonly kind: "raise";
			/** None = everyone's paychecks. */
			readonly personIds?: readonly string[];
			readonly change: WhatIfRaise;
	  }
	| {
			readonly kind: "job-loss";
			readonly personIds: readonly string[];
			/** "We both lose our jobs": every person's income, which is all income stopping. */
			readonly everyone?: true;
	  }
	| { readonly kind: "income-stops" };

/** What a what-if question means, read without a model (MR-302, MR-303). */
export type ParsedWhatIf =
	| ParsedScenario
	/** How long the money lasts. `withoutIncome`: asked with all income stopped. */
	| { readonly kind: "runway"; readonly withoutIncome: boolean }
	/** What can be cut, with the change the question names (none: the next 90 days as they are). */
	| { readonly kind: "cut"; readonly given?: ParsedScenario };

/** Who the question may name, so a person in it can be matched. */
export interface WhatIfQuestionOptions {
	/** The household's people (their ids and names). */
	readonly people: readonly WhatIfPerson[];
	/** The person asking, when they are one of the people. */
	readonly askerId?: string;
}

const PREFIX =
	// eslint-disable-next-line security/detect-unsafe-regex -- a fixed list of words, run on a question of at most a few hundred characters
	/^(?:(?:hey|hi|hello|yo|ok|okay|so|um|uh|well|please|bob|budget bob|quick question|question)\b[,:]?\s+)+/;
const WHAT_IF = /^(?:what if|what happens if|what would happen if|what will happen if) /;

// Each runway pattern is a whole question; the pieces are small and the question is at most 500 characters. The ending, when it is
// there, is group 1: it asks for the runway with all income stopped.
const RUNWAY_ENDING =
	"( (?:with no income|without (?:any )?income|without paychecks|if (?:our |the )?(?:income|pay|paychecks?) (?:stopped|stops|ended|ends|dried up|disappeared)|if we (?:stopped|stop) (?:getting|being) paid|if we (?:both )?(?:lost|lose) our jobs?|if (?:we|nobody) (?:got|get) paid|if no (?:money|income) (?:came|comes) in))?";
const RUNWAY: readonly RegExp[] = [
	new RegExp(
		`^how (?:long|many weeks) (?:would|could|will|can|do|does) (?:we|our money|the money|our savings|it) (?:last|survive|make it|hold out|hold up)${RUNWAY_ENDING}$`,
	),
	new RegExp(`^how many weeks of runway do we have${RUNWAY_ENDING}$`),
	/^(?:what is|what's|whats|what are) (?:our|the) runway$/,
	/^how much runway (?:do we have|have we got)$/,
];

// All income stopping, said without a person: "our income stops", "all our paychecks stopped".
const INCOME_STOPS =
	// eslint-disable-next-line security/detect-unsafe-regex -- a fixed list of words, run on a question of at most a few hundred characters
	/^(?:all (?:of )?)?(?:our |the )?(?:income|pay|paychecks?) (?:stops|stopped|ends|ended|dries up|dried up|disappears|disappeared)$|^we (?:stop|stopped) (?:getting|being) paid$|^(?:all )?(?:our )?(?:income|paychecks?) (?:is|are|was|were) (?:gone|cut off)$/;

// "what can we cut", with what it is for and a change after "if": group 1 is the change's words.
const CUT_WORDS =
	"(?:what|where) (?:can|could|should|do|would) we (?:cut back on|cut back|cut out|cut|trim|cancel)(?: first)?";
const CUT_GOAL =
	"(?: (?:to|so we can|so we) (?:stay afloat|get by|make it|survive|stay above zero|stay in the black|make ends meet|keep going))?";
const CUT: RegExp = new RegExp(`^${CUT_WORDS}${CUT_GOAL}(?: if (.+))?$`);

const LOSS_VERB = "(?:lose|loses|lost)";
const OWN = "(?:her|his|their|my|our)";
const LOSS: readonly RegExp[] = [
	new RegExp(`^${LOSS_VERB} ${OWN} jobs?$`),
	/^(?:get|gets|got) (?:laid off|fired|let go)$/,
	/^(?:is|are|was|were) (?:laid off|fired|let go)$/,
	new RegExp(`^(?:quit|quits) ${OWN} jobs?$`),
];
const RAISE =
	/^(?:get|gets|got|receive|receives|received|were given|was given|are given|is given) (?:a|an) (.+?) (?:pay )?(?:raise|bump|increase)$/;
// eslint-disable-next-line security/detect-unsafe-regex -- digit runs of at most four and two, no nesting that backtracks
const PERCENT = /^(\d{1,4})(?:\.(\d{1,2}))? ?(?:%|percent)$/;
const DOLLARS =
	// eslint-disable-next-line security/detect-unsafe-regex -- digit runs and fixed words, anchored at both ends
	/^\$ ?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?$|^(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})? ?(?:dollars?|bucks)$/;

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The percent in hundredths, or nothing for a size that is not 0.01% to 1,000%. */
function percentOf(text: string): number | undefined {
	const match = PERCENT.exec(text);
	if (match === null) return undefined;
	const basisPoints = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
	return basisPoints >= 1 && basisPoints <= 100_000 ? basisPoints : undefined;
}

/** The dollars in cents, or nothing for a size that isn't a clean amount more than zero. */
function dollarsOf(text: string): number | undefined {
	const match = DOLLARS.exec(text);
	if (match === null) return undefined;
	const whole = match[1] ?? match[3] ?? "";
	const fraction = match[2] ?? match[4] ?? "";
	const parsed = parseAmountText(`${whole}${fraction}`);
	return "cents" in parsed && parsed.cents > 0 && parsed.cents <= WHAT_IF_MAX_CENTS
		? parsed.cents
		: undefined;
}

/**
 * The people a subject names: everyone (`"everyone"`), the asker, one name or two names joined by "and"; nothing when the subject is
 * not one of these (or the asker is not one of the people).
 */
function subjectOf(
	text: string,
	options: WhatIfQuestionOptions,
): { readonly who: readonly string[] | "everyone"; readonly rest: string } | undefined {
	for (const everyone of ["we both ", "both of us ", "we "]) {
		if (text.startsWith(everyone)) return { who: "everyone", rest: text.slice(everyone.length) };
	}
	if (text.startsWith("i ")) {
		return options.askerId !== undefined && options.people.some((p) => p.id === options.askerId)
			? { who: [options.askerId], rest: text.slice(2) }
			: undefined;
	}
	const names = options.people.map((p) => escape(p.name.toLowerCase())).filter((n) => n !== "");
	if (names.length === 0) return undefined;
	const name = `(${names.join("|")})`;
	// eslint-disable-next-line security/detect-non-literal-regexp -- the people's names, escaped, in a fixed shape
	const match = new RegExp(`^${name}(?: and ${name})? (.+)$`).exec(text);
	if (match === null) return undefined;
	const ids = [match[1], match[2]].flatMap((n) => {
		const person = options.people.find((p) => p.name.toLowerCase() === n);
		return person === undefined ? [] : [person.id];
	});
	const unique = [...new Set(ids)];
	return unique.length === 0 ? undefined : { who: unique, rest: match[3] ?? "" };
}

/** The question's words with the greeting and the closing punctuation taken off, in lower case. */
function plain(question: string): string {
	return stripClosing(collapseSpaces(question.normalize("NFKC")).toLowerCase()).replace(PREFIX, "");
}

/** The words joined by single spaces, with no leading or trailing space (a linear pass: no regex backtracking on long runs of white space). */
function collapseSpaces(text: string): string {
	return text
		.split(/\s/)
		.filter((word) => word !== "")
		.join(" ");
}

/** The text without the question marks, full stops, exclamation marks and spaces at its end (a linear scan from the end). */
function stripClosing(text: string): string {
	let end = text.length;
	while (end > 0 && "?!. \t\n\r\f\v".includes(text.charAt(end - 1))) end -= 1;
	return text.slice(0, end);
}

/**
 * The grammar of a change with nobody: a subject (we, I, or one or two names, any names) and then a job loss or a raise with a size
 * that reads, or all income stopping. Anything else is not a change Bob can read, so no data is read and no daily place is used for it.
 * A name that isn't one of the people is only found out once the household is read.
 */
function clauseFits(after: string): boolean {
	if (INCOME_STOPS.test(after)) return true;
	// eslint-disable-next-line security/detect-unsafe-regex -- one optional word pair, no repeated groups; input is length-capped
	const match = /^(?:we both |both of us |we |i |[^\s]+(?: and [^\s]+)? )(.+)$/.exec(after);
	const rest = match?.[1];
	if (rest === undefined) return false;
	if (LOSS.some((pattern) => pattern.test(rest))) return true;
	const raise = RAISE.exec(rest);
	const size = raise?.[1];
	return size !== undefined && (percentOf(size) !== undefined || dollarsOf(size) !== undefined);
}

/** A what-if with nobody: "what if" and a change that fits; or what to cut, with a change that fits when it has one. */
function fitsWhatIfGrammar(text: string): boolean {
	if (/[?!;]|\.(?=\s|$)/.test(text)) return false;
	const cut = CUT.exec(text);
	if (cut !== null) return cut[1] === undefined || clauseFits(cut[1]);
	const lead = WHAT_IF.exec(text);
	return lead !== null && clauseFits(text.slice(lead[0].length));
}

/** Whether the question reads as a what-if, a runway or a cuts question (no data needed): the cheap look before a snapshot is read. */
export function mayBeWhatIfQuestion(question: string): boolean {
	const text = plain(question);
	return fitsWhatIfGrammar(text) || RUNWAY.some((pattern) => pattern.test(text));
}

/** The change a clause names ("morticia loses her job", "we get a 5% raise", "our income stops"), or nothing when it isn't one. */
function clauseOf(text: string, options: WhatIfQuestionOptions): ParsedScenario | undefined {
	if (INCOME_STOPS.test(text)) return { kind: "income-stops" };
	const subject = subjectOf(text, options);
	if (subject === undefined) return undefined;
	const everyone = options.people.map((p) => p.id);
	if (LOSS.some((pattern) => pattern.test(subject.rest))) {
		const personIds = subject.who === "everyone" ? everyone : subject.who;
		if (personIds.length === 0) return undefined;
		return subject.who === "everyone"
			? { kind: "job-loss", personIds, everyone: true }
			: { kind: "job-loss", personIds };
	}
	const raise = RAISE.exec(subject.rest);
	if (raise === null) return undefined;
	const size = raise[1] ?? "";
	const basisPoints = percentOf(size);
	const cents = basisPoints === undefined ? dollarsOf(size) : undefined;
	const change: WhatIfRaise | undefined =
		basisPoints !== undefined
			? { kind: "percent", basisPoints }
			: cents !== undefined
				? { kind: "amount", cents }
				: undefined;
	if (change === undefined) return undefined;
	return subject.who === "everyone"
		? { kind: "raise", change }
		: { kind: "raise", personIds: subject.who, change };
}

/** What a what-if question means, or nothing when it isn't one of the plain ones (see the file's header). */
export function parseWhatIfQuestion(
	question: string,
	options: WhatIfQuestionOptions,
): ParsedWhatIf | undefined {
	const squashed = collapseSpaces(question.normalize("NFKC"));
	if (squashed === "" || squashed.length > BOB_QUESTION_MAX) return undefined;
	const text = plain(squashed);
	// One sentence: a break inside it means there is more than one thing being asked.
	if (/[?!;]|\.(?=\s|$)/.test(text)) return undefined;
	for (const pattern of RUNWAY) {
		const match = pattern.exec(text);
		if (match !== null) return { kind: "runway", withoutIncome: match[1] !== undefined };
	}
	const cut = CUT.exec(text);
	if (cut !== null) {
		if (cut[1] === undefined) return { kind: "cut" };
		const given = clauseOf(cut[1], options);
		return given === undefined ? undefined : { kind: "cut", given };
	}
	const lead = WHAT_IF.exec(text);
	if (lead === null) return undefined;
	return clauseOf(text.slice(lead[0].length), options);
}

function scenariosOfClause(parsed: ParsedScenario, today: IsoDate): WhatIfScenario[] {
	switch (parsed.kind) {
		case "income-stops":
			return [{ id: "bob-1", kind: "income-stops", from: today }];
		case "job-loss":
			// Everyone losing their jobs is all income stopping, paychecks nobody owns included.
			return parsed.everyone === true
				? [{ id: "bob-1", kind: "income-stops", from: today }]
				: parsed.personIds.map((personId, i) => ({
						id: `bob-${String(i + 1)}`,
						kind: "job-loss",
						personId,
						from: today,
					}));
		case "raise":
			return parsed.personIds === undefined
				? [{ id: "bob-1", kind: "raise", from: today, change: parsed.change }]
				: parsed.personIds.map((personId, i) => ({
						id: `bob-${String(i + 1)}`,
						kind: "raise",
						personId,
						from: today,
						change: parsed.change,
					}));
	}
}

/** The scenarios a parsed what-if stands for, from `today`: none for the plain runway and for cuts with no change named. */
export function whatIfScenariosOf(parsed: ParsedWhatIf, today: IsoDate): WhatIfScenario[] {
	switch (parsed.kind) {
		case "runway":
			return parsed.withoutIncome ? [{ id: "bob-1", kind: "income-stops", from: today }] : [];
		case "cut":
			return parsed.given === undefined ? [] : scenariosOfClause(parsed.given, today);
		default:
			return scenariosOfClause(parsed, today);
	}
}
