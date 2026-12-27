/**
 * "Can I borrow $150?" without a model (MR-285, docs/bob.md). `parseBorrowQuestion` reads the ordinary ways a person asks it and
 * returns the amount (and the day, when one is said); the answer is core's `planBorrow`, worded by `borrowAnswerText`. Like the
 * spend question it is strict: the whole question must fit (a lead, one amount, at most one day, nothing that makes it another
 * question). Read-only: nothing here, or in the answer, ever saves a borrow; that is the admin's button on the Money movements page.
 */

import { parseIsoDate, type IsoDate } from "../dates.ts";
import { BOB_QUESTION_MAX } from "./types.ts";
import { NOT_PLAIN, amountOf, dayOf } from "./spend-question.ts";

/** The amount (cents) and day read from a "Can I borrow?" question. */
export interface ParsedBorrowQuestion {
	readonly cents: number;
	/** The day it names, an ISO date, or "today" / "tomorrow"; none = today. */
	readonly date?: string;
}

const PREFIX =
	"(?:(?:hey|hi|hello|yo|ok|okay|so|um|uh|well|please|bob|budget bob|quick question|question)\\b[,:]?\\s+)*";
const GOOD = "(?:ok|okay|fine|alright|all right|good|safe|allowed)";

const LEADS: readonly RegExp[] = [
	// can I borrow ..., could we borrow ...
	new RegExp(
		`^${PREFIX}(?:can|could|may|should|would) (?:i|we) (?:(?:possibly|really|just|maybe) )?borrow\\b`,
		"i",
	),
	// is it ok to borrow ..., would it be fine if we borrow ...
	new RegExp(
		`^${PREFIX}(?:is|are|would) (?:it|that|this)(?: be)? ${GOOD}(?: for (?:me|us))? (?:to|if (?:i|we)) borrow\\b`,
		"i",
	),
	// am I ok to borrow ..., are we allowed to borrow ...
	new RegExp(`^${PREFIX}(?:am i|are we) (?:${GOOD}|able) to borrow\\b`, "i"),
];

/** Where the money comes from: said, it is the same as not said. */
const FROM_POT =
	/\b(?:from|out of|against|using) (?:the )?(?:mortgage )?(?:pot|trust|mortgage(?: pot| trust)?)\b/gi;

/**
 * Reads a "Can I borrow $X?" question without a model (MR-285); undefined unless the whole question fits, so it goes on
 * to the usual path.
 */
export function parseBorrowQuestion(
	question: string,
	options: { readonly today?: IsoDate } = {},
): ParsedBorrowQuestion | undefined {
	const squashed = question.normalize("NFKC").replace(/\s+/g, " ").trim();
	if (squashed === "" || squashed.length > BOB_QUESTION_MAX) return undefined;
	const text = squashed.replace(/[?!.\s]+$/, "").replace(/\.{2,}/g, " ");
	if (/[?!;]|\.(?=\s|$)/.test(text)) return undefined;
	if (!LEADS.some((lead) => lead.test(text))) return undefined;
	const when = dayOf(text.replace(FROM_POT, " "), options.today);
	if (when === undefined) return undefined;
	if (NOT_PLAIN.test(when.rest)) return undefined;
	const cents = amountOf(when.rest);
	if (cents === undefined) return undefined;
	return { cents, ...(when.date === "unset" ? {} : { date: when.date }) };
}

/** Whether a question reads as a plain borrow question, whatever day it names (no data needed). */
export function isPlainBorrowQuestion(question: string): boolean {
	return parseBorrowQuestion(question, { today: ANY_DAY }) !== undefined;
}

const ANY_DAY: IsoDate = parseIsoDate("2024-01-01");
