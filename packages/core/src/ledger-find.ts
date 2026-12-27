/**
 * Search the Lynx Ledger with filters (MR-196 to MR-199): everyone (the admin and the member) searches the ledger lines they
 * may see, by words, tag, day, amount, direction, envelope, owner and status, and reads the matches by day, newest first, with a
 * count and what went out and came in. Pure: nothing here reads or writes anything. The Worker runs {@link searchLedger} over a
 * snapshot that holds the whole history (`ledgerSnapshotOf(input, { whole: true })`), and the demo runs it over the mock's
 * ledger, so a line is found by the same rules in both.
 *
 * This is not {@link ledgerSearch} (MR-180, `ledger-search.ts`): that is the admin's Find and fix, which lists lines to put
 * in an envelope, leaves another person's Private line out of its list and never shows a total. This one is for reading.
 *
 * What is here:
 * - {@link findFormCheck}: what was typed in the form, checked in words (real days in order, amounts in dollars and cents with the
 *   smallest not over the largest), and the filters it makes.
 * - {@link searchLedger}: the matches of one page, grouped by day, with the count and the totals of every match (not only the page).
 * - {@link findChoices}: the envelopes, owners and statuses the form's selects offer.
 *
 * Privacy (MR-197): the search matches only text the viewer can read. A line whose description is withheld from the viewer
 * (another person's Private line, or one the server marks `hidden`) is matched on the words "Private transaction" alone, never
 * on its note, its bank merchant or its tags, even if the snapshot it was given still holds them; its amount, day, status,
 * envelope and owner are what the Ledger already shows everyone, so they are searched and totalled like any other line.
 *
 * New filters: a filter is one field of {@link LedgerFilters}, one entry of {@link FILTERS} and (for the page) one field of
 * {@link FindFormText}. A kind filter and a list of defined tags fit the same way: add the field, the predicate and the input.
 */

import { compareDates, isIsoDate, type IsoDate } from "./dates.ts";
import type { AvatarKey } from "./avatars.ts";
import { envelopeNameFor } from "./envelopes.ts";
import type { EntryStatus } from "./entries.ts";
import { formatDay, parseAmountText, partsText, type MoneyPart } from "./format.ts";
import { STATUS_WORDS } from "./ledger-columns.ts";
import {
	defaultFacts,
	isWithheldFrom,
	PRIVATE_DESCRIPTION,
	type LedgerEntryFacts,
	type LedgerSnapshot,
} from "./ledger.ts";
import {
	hiddenEnvelopes,
	NO_ENVELOPE_FILTER,
	searchEnvelopeChoices,
	type SearchEnvelopeChoice,
} from "./ledger-search.ts";
import { textWithLineNote } from "./line-note.ts";
import { HOUSEHOLD } from "./owners.ts";
import { noteTags } from "./tags.ts";

// ---------------------------------------------------------------------------------------------------------------
// Limits and words

/** How many lines a page of matches holds when the request doesn't say. */
export const FIND_PAGE_DEFAULT = 50;
/** The most lines one page of matches holds. */
export const FIND_PAGE_MAX = 200;
/** The longest words or tag typed into the form. */
export const FIND_TEXT_MAX = 100;
/** The most dollars an amount filter takes ($10,000,000, like a request's); a bigger one is a typo. */
export const FIND_AMOUNT_MAX_CENTS = 1_000_000_000;

/** The search's fixed words, mostly for its selects. */
export const FIND_WORDS = {
	anyEnvelope: "Any envelope",
	noEnvelope: "No envelope",
	anyOwner: "Anyone",
	household: "The household",
	anyStatus: "Any status",
	someEnvelopes: "Several envelopes",
	privateEnvelope: "Private",
	earlierEnvelope: "An earlier envelope",
	noName: "(no name)",
} as const;

/** What a tag typed as only marks ("#", ",") is told. */
export const FIND_TAG_MARKS = "Type a word from a #tag, like bfund.";

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** "Tue, Dec 15, 2026": the year is spelled, because old lines are the point. */
export const findDayText = (date: IsoDate): string => `${formatDay(date)}, ${date.slice(0, 4)}`;

// ---------------------------------------------------------------------------------------------------------------
// The filters

/** The money-in or money-out filter. */
export type FindDirection = "any" | "out" | "in";
/** The status filter. */
export type FindStatus = "any" | EntryStatus;

/** The direction select's choices. */
export const FIND_DIRECTIONS: readonly { readonly value: FindDirection; readonly label: string }[] = [
	{ value: "any", label: "Money in or out" },
	{ value: "out", label: "Money out" },
	{ value: "in", label: "Money in" },
];

/** The statuses the form offers, "Any status" first. */
export const FIND_STATUSES: readonly { readonly value: FindStatus; readonly label: string }[] = [
	{ value: "any", label: FIND_WORDS.anyStatus },
	{ value: "planned", label: STATUS_WORDS.planned },
	{ value: "charged", label: STATUS_WORDS.charged },
	{ value: "pending", label: STATUS_WORDS.pending },
	{ value: "posted", label: STATUS_WORDS.posted },
];

/**
 * What a search asks for: every field that is left out (or empty, "any") lets everything through, and every field that is set has
 * to agree.
 */
export interface LedgerFilters {
	/** Words: every one has to be somewhere in the line's name, note or bank name (any case, part of a word is enough). */
	readonly text: string;
	/** A word from a `#tag` in the note: `bfund`, `#bfund` or `#eating-out` (any case; `_` and `-` don't count). Any one of several matches. */
	readonly tag: string;
	readonly from?: IsoDate;
	readonly to?: IsoDate;
	/** The smallest size, in whole cents, of the amount whichever way it goes. */
	readonly minCents?: number;
	/** The largest size, in whole cents. */
	readonly maxCents?: number;
	readonly direction: FindDirection;
	/** "" (any), {@link NO_ENVELOPE_FILTER} or an envelope's id (a fund too). */
	readonly envelope: string;
	/** "" (anyone), {@link HOUSEHOLD} or a person's id. */
	readonly owner: string;
	readonly status: FindStatus;
	/** Only a line that stands for an occurrence of a recurring item. */
	readonly recurring: boolean;
}

/** The filters with nothing set: every line the viewer may see. */
export const NO_FILTERS: LedgerFilters = {
	text: "",
	tag: "",
	direction: "any",
	envelope: "",
	owner: "",
	status: "any",
	recurring: false,
};

/** A search as the Worker runs it: the filters, how many lines a page holds and where the page starts. */
export interface LedgerFindQuery extends LedgerFilters {
	readonly limit: number;
	/** The cursor of the last line of the page before ({@link FoundPage.nextCursor}); none for the first page. */
	readonly cursor?: string;
}

/** What the filters read of one line, as the viewer may see it. */
interface Candidate {
	readonly id: string;
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly status: EntryStatus;
	readonly envelopeIds: readonly string[];
	readonly ownerId: string;
	readonly recurring: boolean;
	/** Lower case: the words a text search reads (the name, and the bank's name when the viewer may read it). */
	readonly hay: string;
	/** Tag names as compared: lower case, no `_` or `-`. */
	readonly tags: readonly string[];
}

/** The filters made ready once: the words and tags split, so no line splits them again. */
interface Prepared {
	readonly filters: LedgerFilters;
	readonly words: readonly string[];
	readonly tags: readonly string[];
	/** Another person's private envelopes, by the opaque id the snapshot carries them under (`private-1`): never a filter. */
	readonly hidden: ReadonlySet<string>;
}

/** A tag as it is compared: lower case, without `_` and `-` (so `#eating-out` = `#eatingout`), like the note reader. */
const normalizeTag = (name: string): string => name.toLowerCase().replace(/[_-]/g, "");

/** Everything before the first `:` (a plain slice, so a long run of colons costs nothing extra). */
const beforeColon = (word: string): string => {
	const at = word.indexOf(":");
	return at < 0 ? word : word.slice(0, at);
};

/** The tags typed in the form: `#bfund #xmas`, `bfund, xmas` or `#bfund:12.50`. Any of them matches. */
export function findTagsOf(text: string): readonly string[] {
	const names = text
		.split(/[\s,]+/)
		.map((word) => normalizeTag(beforeColon(word.replace(/^#+/, ""))))
		.filter((word) => word !== "");
	return [...new Set(names)];
}

const wordsOf = (text: string): readonly string[] =>
	text
		.toLowerCase()
		.split(/\s+/)
		.filter((word) => word !== "");

/** The size of an amount, whichever way it goes. */
const sizeOf = (cents: number): number => Math.abs(cents);

type Predicate = (line: Candidate, prepared: Prepared) => boolean;

/**
 * One check per filter, all of which a line has to pass. A filter that isn't set passes everything. To add a filter (a kind, a
 * defined tag), add its field to {@link LedgerFilters}, one line here, and an input to the form.
 */
const FILTERS: readonly Predicate[] = [
	// From and to are days, both ends included.
	(l, { filters: f }) => f.from === undefined || compareDates(l.date, f.from) >= 0,
	(l, { filters: f }) => f.to === undefined || compareDates(l.date, f.to) <= 0,
	// The smallest and largest size, both ends included.
	(l, { filters: f }) => f.minCents === undefined || sizeOf(l.amountCents) >= f.minCents,
	(l, { filters: f }) => f.maxCents === undefined || sizeOf(l.amountCents) <= f.maxCents,
	// Money out is below zero and money in above it: a line of exactly $0.00 is neither.
	(l, { filters: f }) =>
		f.direction === "any" || (f.direction === "out" ? l.amountCents < 0 : l.amountCents > 0),
	// A hidden envelope's opaque id is not a choice (the form never offers it): asked for anyway, it matches nothing, so no
	// request can group or total the lines of another person's private envelope.
	(l, { filters: f, hidden }) =>
		f.envelope === ""
			? true
			: f.envelope === NO_ENVELOPE_FILTER
				? l.envelopeIds.length === 0
				: !hidden.has(f.envelope) && l.envelopeIds.includes(f.envelope),
	(l, { filters: f }) => f.owner === "" || l.ownerId === f.owner,
	(l, { filters: f }) => f.status === "any" || l.status === f.status,
	(l, { filters: f }) => !f.recurring || l.recurring,
	(l, { words }) => words.every((word) => l.hay.includes(word)),
	// A tag typed but made only of marks ("#", ",") names nothing: it matches nothing, never everything.
	(l, { filters: f, tags }) => (f.tag.trim() === "" ? true : tags.some((tag) => l.tags.includes(tag))),
];

// ---------------------------------------------------------------------------------------------------------------
// The form

/** What is typed in the form: days as the date fields give them ("" or `YYYY-MM-DD`), amounts in dollars as typed. */
export interface FindFormText {
	readonly text: string;
	readonly tag: string;
	readonly from: string;
	readonly to: string;
	readonly min: string;
	readonly max: string;
	readonly direction: FindDirection;
	readonly envelope: string;
	readonly owner: string;
	readonly status: FindStatus;
	readonly recurring: boolean;
}

/** The form with nothing typed. */
export const EMPTY_FIND_FORM: FindFormText = {
	text: "",
	tag: "",
	from: "",
	to: "",
	min: "",
	max: "",
	direction: "any",
	envelope: "",
	owner: "",
	status: "any",
	recurring: false,
};

/** The form's fields that can be wrong, in the form's order. */
export type FindFormField = "text" | "from" | "to" | "min" | "max" | "tag";

/** A mistake on one search field. */
export interface FindFormProblem {
	readonly field: FindFormField;
	readonly message: string;
}

/** The filters typed, or what to fix. */
export type FindFormResult =
	| { readonly ok: true; readonly filters: LedgerFilters }
	| {
			readonly ok: false;
			readonly problems: readonly FindFormProblem[];
			readonly firstField: FindFormField;
			readonly summary: string;
	  };

const FORM_ORDER: readonly FindFormField[] = ["text", "from", "to", "min", "max", "tag"];

const collapse = (text: string): string => text.replace(/\s+/g, " ").trim();

/** A comma before the last two digits ("12,50"): the way some write cents, which the shared reader would take as $1,250. */
const COMMA_CENTS = /,\d{2}$/;

/**
 * An amount typed in dollars: empty is "not set", else whole cents or the words that say what is wrong. A comma before exactly
 * two digits at the end is refused here (only here: the shared reader is left as it is) rather than read as thousands.
 */
function amountOf(text: string): { readonly cents: number | undefined } | { readonly problem: string } {
	if (text.trim() === "") return { cents: undefined };
	if (COMMA_CENTS.test(text.trim())) return { problem: "Use a point for the cents, like 12.50." };
	const parsed = parseAmountText(text);
	if ("problem" in parsed) return { problem: parsed.problem };
	if (parsed.cents > FIND_AMOUNT_MAX_CENTS) return { problem: "That amount is too big." };
	return { cents: parsed.cents };
}

/**
 * Checks what was typed and makes the filters. Words and the tag are trimmed and at most {@link FIND_TEXT_MAX} long; a day is a
 * real `YYYY-MM-DD` or empty and the last day is not before the first; an amount is dollars and cents (never negative: the
 * Money in and Money out choice says which way) and the largest is not under the smallest. Every mistake is worded on its own
 * field, in the form's order, and the first one gets focus.
 */
export function findFormCheck(form: FindFormText): FindFormResult {
	const problems: FindFormProblem[] = [];
	const text = collapse(form.text);
	const tag = collapse(form.tag);
	if (text.length > FIND_TEXT_MAX) {
		problems.push({ field: "text", message: `Keep the words under ${String(FIND_TEXT_MAX)} characters.` });
	}
	if (tag.length > FIND_TEXT_MAX) {
		problems.push({ field: "tag", message: `Keep the tag under ${String(FIND_TEXT_MAX)} characters.` });
	} else if (tag !== "" && findTagsOf(tag).length === 0) {
		problems.push({ field: "tag", message: FIND_TAG_MARKS });
	}
	const from = form.from === "" ? undefined : isIsoDate(form.from) ? form.from : null;
	const to = form.to === "" ? undefined : isIsoDate(form.to) ? form.to : null;
	if (from === null) problems.push({ field: "from", message: "Use a real day, like 2026-11-30." });
	if (to === null) problems.push({ field: "to", message: "Use a real day, like 2026-11-30." });
	if (from !== undefined && from !== null && to !== undefined && to !== null && compareDates(from, to) > 0) {
		problems.push({ field: "to", message: "The last day can't be before the first day." });
	}
	const min = amountOf(form.min);
	const max = amountOf(form.max);
	if ("problem" in min) problems.push({ field: "min", message: min.problem });
	if ("problem" in max) problems.push({ field: "max", message: max.problem });
	if (
		"cents" in min &&
		"cents" in max &&
		min.cents !== undefined &&
		max.cents !== undefined &&
		min.cents > max.cents
	) {
		problems.push({ field: "max", message: "The largest amount can't be less than the smallest." });
	}
	const ordered = [...problems].sort((a, b) => FORM_ORDER.indexOf(a.field) - FORM_ORDER.indexOf(b.field));
	const first = ordered.at(0);
	if (first !== undefined) {
		const count = ordered.length;
		return {
			ok: false,
			problems: ordered,
			firstField: first.field,
			summary: `Nothing was searched. Fix the ${String(count)} marked ${count === 1 ? "field" : "fields"} and try again.`,
		};
	}
	return {
		ok: true,
		filters: {
			text,
			tag,
			...(from === undefined || from === null ? {} : { from }),
			...(to === undefined || to === null ? {} : { to }),
			...(!("cents" in min) || min.cents === undefined ? {} : { minCents: min.cents }),
			...(!("cents" in max) || max.cents === undefined ? {} : { maxCents: max.cents }),
			direction: form.direction,
			envelope: form.envelope,
			owner: form.owner,
			status: form.status,
			recurring: form.recurring,
		},
	};
}

/** Whether anything is typed or chosen in the form (Clear is offered then). */
export function findFormIsEmpty(form: FindFormText): boolean {
	return (
		form.text.trim() === "" &&
		form.tag.trim() === "" &&
		form.from === "" &&
		form.to === "" &&
		form.min.trim() === "" &&
		form.max.trim() === "" &&
		form.direction === "any" &&
		form.envelope === "" &&
		form.owner === "" &&
		form.status === "any" &&
		!form.recurring
	);
}

/** Whether the filters narrow anything: false for {@link NO_FILTERS} (the page says "every line" and offers no Clear). */
export function hasFilters(filters: LedgerFilters): boolean {
	return (
		filters.text !== "" ||
		filters.tag !== "" ||
		filters.from !== undefined ||
		filters.to !== undefined ||
		filters.minCents !== undefined ||
		filters.maxCents !== undefined ||
		filters.direction !== "any" ||
		filters.envelope !== "" ||
		filters.owner !== "" ||
		filters.status !== "any" ||
		filters.recurring
	);
}

// ---------------------------------------------------------------------------------------------------------------
// The choices

/** One option of a search select. */
export interface FindChoice {
	readonly value: string;
	readonly label: string;
}

/** The envelopes and owners the search can filter by. */
export interface FindChoices {
	/** "Any envelope", "No envelope", then every envelope the viewer may see (funds, closed and archived ones too). */
	readonly envelopes: readonly FindChoice[];
	/** "Anyone", "The household", then each person. */
	readonly owners: readonly FindChoice[];
}

/** The envelopes and owners the form's selects offer, as the viewer may see them (another person's private envelope is not one). */
export function findChoices(snapshot: LedgerSnapshot, now: Date): FindChoices {
	const envelopes: readonly SearchEnvelopeChoice[] = searchEnvelopeChoices(snapshot, now);
	return {
		envelopes: [
			{ value: "", label: FIND_WORDS.anyEnvelope },
			{ value: NO_ENVELOPE_FILTER, label: FIND_WORDS.noEnvelope },
			...envelopes,
		],
		owners: [
			{ value: "", label: FIND_WORDS.anyOwner },
			{ value: HOUSEHOLD, label: FIND_WORDS.household },
			...snapshot.people.map((p) => ({ value: p.id, label: p.name })),
		],
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The matches

/** What a snapshot doesn't carry about a line: the bank's name for it. The server marks a line the viewer may not read as `hidden`. */
export interface FindExtra {
	readonly id: string;
	readonly merchant?: string | undefined;
	/** The server says the viewer may not read what this line says: it is searched as "Private transaction", whatever it holds. */
	readonly hidden?: true;
}

/** One matching line, masked for the viewer (MR-197). */
export interface FoundLine {
	readonly id: string;
	readonly date: IsoDate;
	/** What it was, or "Private transaction" when the description is withheld from the viewer. */
	readonly name: string;
	readonly withheld: boolean;
	/** Signed cents as stored: money out is below zero. */
	readonly amountCents: number;
	readonly status: EntryStatus;
	readonly statusWord: string;
	/** The envelope(s) it draws on, in words: "Groceries", "Gifts + Shopping", "Private", or "No envelope". */
	readonly envelope: string;
	/** Who it belongs to; none for the household. */
	readonly owner?: { readonly id: string; readonly name: string; readonly avatar: AvatarKey | null };
	readonly recurring: boolean;
	/** A note a person wrote about the line (MR-270); none when there is none or the line's description is withheld. */
	readonly userNote?: string;
}

/** A day's matching lines. */
export interface FoundDay {
	readonly date: IsoDate;
	/** "Tue, Dec 15, 2026". */
	readonly dayText: string;
	readonly lines: readonly FoundLine[];
}

/** One page of matches with the count and totals of them all (MR-199). */
export interface LedgerFound {
	/** Every line that matched, not only this page. */
	readonly count: number;
	/** What the matches take out, as a size (zero or more): the sum of the money-out lines. */
	readonly outCents: number;
	/** What the matches bring in, as a size (zero or more): the sum of the money-in lines. */
	readonly inCents: number;
	/** The lines of this page, by day, newest day first; inside a day, in id order, last first. */
	readonly days: readonly FoundDay[];
	/** How many lines this page holds. */
	readonly shown: number;
	/** Where the next page starts, when there is one. */
	readonly nextCursor?: string;
	/** "12 matches, $40.00 out, $3,100.00 in" as parts (so the page draws the figures), and as words. */
	readonly countParts: readonly MoneyPart[];
	readonly countText: string;
}

/** The place after a line in the order a page keeps (newest day first, then id, last first): `2026-12-03|e7`. */
const cursorOf = (line: { readonly date: IsoDate; readonly id: string }): string => `${line.date}|${line.id}`;

/** The day and id a cursor names, or undefined when it isn't one (the first page is read then). */
function readCursor(cursor: string | undefined): { readonly date: IsoDate; readonly id: string } | undefined {
	if (cursor === undefined) return undefined;
	const at = cursor.indexOf("|");
	const date = cursor.slice(0, at);
	return at > 0 && isIsoDate(date) ? { date, id: cursor.slice(at + 1) } : undefined;
}

/** Newest day first, then the id, last first, so a page never shuffles. */
const newestFirst = (a: Candidate, b: Candidate): number =>
	compareDates(b.date, a.date) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** "12 matches, $40.00 out, $3,100.00 in" as parts: the totals are sizes, so they are drawn plain (the words say the way). */
function countPartsOf(count: number, outCents: number, inCents: number): readonly MoneyPart[] {
	if (count === 0) return ["No matches"];
	return [
		plural(count, "match", "matches"),
		", ",
		{ cents: outCents, plain: true },
		" out, ",
		{ cents: inCents, plain: true },
		" in",
	];
}

/**
 * The search: the lines that match every filter, as the viewer may read them. `now` is only for the envelopes' labels (which
 * are closed or archived). One page of them, newest day first, grouped by day, with the count and what went out and came in
 * over every match. A line the viewer may not read is searched as "Private transaction" (MR-197).
 */
export function searchLedger(
	snapshot: LedgerSnapshot,
	filters: LedgerFindQuery,
	now: Date,
	extras: readonly FindExtra[] = [],
): LedgerFound {
	const extra = new Map(extras.map((e) => [e.id, e]));
	const envelopes = new Map(snapshot.ledger.envelopes.map((e) => [e.id, e]));
	const people = new Map(snapshot.people.map((p) => [p.id, p]));
	const choices = new Map(searchEnvelopeChoices(snapshot, now).map((c) => [c.value, c.label]));
	const prepared: Prepared = {
		filters,
		words: wordsOf(filters.text),
		tags: findTagsOf(filters.tag),
		hidden: hiddenEnvelopes(snapshot),
	};
	// One pass over the facts: looking each line's up with a scan would cost lines times facts.
	const factsById = new Map<string, LedgerEntryFacts>();
	for (const fact of snapshot.entryFacts) if (!factsById.has(fact.entryId)) factsById.set(fact.entryId, fact);

	const lines = new Map<string, FoundLine>();
	const matched: Candidate[] = [];
	for (const entry of snapshot.ledger.entries) {
		const facts = factsById.get(entry.id) ?? defaultFacts(entry.id);
		const extraOf = extra.get(entry.id);
		const withheld = isWithheldFrom(facts, snapshot.viewerId);
		// What the viewer reads of this line: a withheld one says only that it is private, and the bank's name is theirs to read only
		// when nothing hides it.
		const note = withheld ? PRIVATE_DESCRIPTION : entry.note;
		const merchant = withheld || extraOf?.hidden === true ? "" : (extraOf?.merchant ?? "");
		const name = note.trim() !== "" ? note : merchant.trim() !== "" ? merchant : FIND_WORDS.noName;
		// A person's note is read like the line's own words, but only when nothing hides the line.
		const userNote = withheld || extraOf?.hidden === true ? "" : (facts.userNote ?? "");
		const readable = textWithLineNote(note, userNote);
		const candidate: Candidate = {
			id: entry.id,
			date: entry.date,
			amountCents: entry.amountCents,
			status: entry.status,
			envelopeIds: entry.parts.map((p) => p.envelopeId),
			ownerId: facts.ownerId ?? HOUSEHOLD,
			recurring: entry.recurring !== undefined,
			hay: `${readable} ${merchant}`.toLowerCase(),
			tags: noteTags(readable).map((tag) => normalizeTag(tag.name)),
		};
		if (!FILTERS.every((passes) => passes(candidate, prepared))) continue;
		matched.push(candidate);
		const owner = people.get(candidate.ownerId);
		const names = [
			...new Set(
				entry.parts.map((part) => {
					const envelope = envelopes.get(part.envelopeId);
					return envelope === undefined
						? (choices.get(part.envelopeId) ?? FIND_WORDS.earlierEnvelope)
						: (envelopeNameFor(envelope, snapshot.viewerId) ?? FIND_WORDS.privateEnvelope);
				}),
			),
		];
		lines.set(entry.id, {
			id: entry.id,
			date: entry.date,
			name,
			withheld,
			amountCents: entry.amountCents,
			status: entry.status,
			statusWord: STATUS_WORDS[entry.status],
			envelope: names.length === 0 ? FIND_WORDS.noEnvelope : names.join(" + "),
			...(owner === undefined ? {} : { owner: { id: owner.id, name: owner.name, avatar: owner.avatar } }),
			recurring: candidate.recurring,
			...(userNote === "" ? {} : { userNote }),
		});
	}

	matched.sort(newestFirst);
	let outCents = 0;
	let inCents = 0;
	for (const line of matched) {
		if (line.amountCents < 0) outCents -= line.amountCents;
		else inCents += line.amountCents;
	}

	const limit = clamp(Math.trunc(filters.limit), 1, FIND_PAGE_MAX);
	const after = readCursor(filters.cursor);
	const rest =
		after === undefined
			? matched
			: matched.filter(
					(l) => compareDates(l.date, after.date) < 0 || (l.date === after.date && l.id < after.id),
				);
	const page = rest.slice(0, limit);
	const days: { date: IsoDate; lines: FoundLine[] }[] = [];
	for (const candidate of page) {
		const line = lines.get(candidate.id);
		if (line === undefined) continue;
		const last = days.at(-1);
		if (last !== undefined && last.date === candidate.date) last.lines.push(line);
		else days.push({ date: candidate.date, lines: [line] });
	}
	const lastOfPage = page.at(-1);
	const countParts = countPartsOf(matched.length, outCents, inCents);
	return {
		count: matched.length,
		outCents,
		inCents,
		days: days.map((day) => ({ date: day.date, dayText: findDayText(day.date), lines: day.lines })),
		shown: page.length,
		...(page.length < rest.length && lastOfPage !== undefined ? { nextCursor: cursorOf(lastOfPage) } : {}),
		countParts,
		countText: partsText(countParts),
	};
}

/**
 * The days of the pages read so far followed by the days of the next page: a day the pages split is one day again, and a line
 * that is already there (a page re-read after a change) is not listed twice.
 */
export function mergeFoundDays(before: readonly FoundDay[], next: readonly FoundDay[]): readonly FoundDay[] {
	const seen = new Set(before.flatMap((day) => day.lines.map((line) => line.id)));
	const merged: FoundDay[] = [...before];
	for (const day of next) {
		const lines = day.lines.filter((line) => !seen.has(line.id));
		if (lines.length === 0) continue;
		const last = merged.at(-1);
		if (last !== undefined && last.date === day.date)
			merged[merged.length - 1] = { ...last, lines: [...last.lines, ...lines] };
		else merged.push({ ...day, lines });
	}
	return merged;
}
