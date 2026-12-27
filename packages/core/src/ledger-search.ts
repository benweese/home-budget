/**
 * Find and fix on the Lynx Ledger (MR-180): the admin searches every line the snapshot window doesn't carry (by words, `#tag`,
 * day, envelope and direction), picks many, and puts them in one envelope with one press. Pure: nothing here reads or writes
 * anything. The Worker runs these on a snapshot that holds the whole history (`whole`), so an old locked line is found and fixed
 * by the same rules as a recent one (`lockedEnvelopeFix`, `ledgerPrivateCheck`: MR-141).
 *
 * What is here:
 * - {@link searchFormCheck}: what was typed in the form, checked in words (a real day, the last day not before the first).
 * - {@link ledgerSearchFilter}: the filter and the paging, newest first, over plain lines (so it is testable without a snapshot).
 * - {@link ledgerSearch}: the rows the page lists, as the viewer may see them (another person's Private lines never appear).
 * - {@link bulkEnvelopeChoices}, {@link bulkFixPreview}: what the picker offers for the lines chosen, and the confirm step's
 *   question and its first five changes in words.
 * - {@link bulkFixCheck}, {@link bulkFixSummary}: the plan for one press, line by line (stale lines are skipped and counted),
 *   and what it says afterwards.
 *
 * Money shows with the sign carrying the direction: out is "−$6.40" (U+2212), in is "$6.40" ({@link searchAmount}).
 */

import { compareDates, dateInZone, isIsoDate, type IsoDate } from "./dates.ts";
import { isArchived } from "./envelopes.ts";
import { formatDay, formatMoney } from "./format.ts";
import {
	ledgerPrivateCheck,
	lockedEnvelopeFix,
	onlyAdminWords,
	NOT_THERE,
	type LedgerEntryWrite,
} from "./ledger-edit.ts";
import { STATUS_WORDS } from "./ledger-columns.ts";
import { factsOf, isWithheldFrom, type LedgerSnapshot } from "./ledger.ts";
import { ADMIN_FALLBACK_NAME } from "./partner.ts";
import { textWithLineNote } from "./line-note.ts";
import { noteTags } from "./tags.ts";
import type { EntryStatus } from "./entries.ts";

// ---------------------------------------------------------------------------------------------------------------
// Limits and words

/** How many lines a page of results holds when the request doesn't say. */
export const SEARCH_PAGE_DEFAULT = 50;
/** The most lines one page of results holds. */
export const SEARCH_PAGE_MAX = 200;
/**
 * The most lines one press of Fix them applies to. Each line is its own guarded write (about one D1 call to fix, four to undo), and
 * a Worker request may make only so many D1 calls, so a press and its Undo stay well inside that at 100.
 */
export const BULK_FIX_MAX = 100;
/** The longest words or tags typed into the form. */
export const SEARCH_TEXT_MAX = 100;
/** The envelope filter's value for "lines with no envelope" (an envelope's own id is never this). */
export const NO_ENVELOPE_FILTER = "none";

/** The minus money out wears (U+2212, not a hyphen): the sign carries the direction, colour is only a second cue. */
export const SEARCH_MINUS = "−";

/** Find and fix's fixed words. */
export const SEARCH_WORDS = {
	/** The envelope filter's first choice. */
	anyEnvelope: "Any envelope",
	noEnvelope: "No envelope",
	someEnvelopes: "Several envelopes",
	earlierEnvelope: "An earlier envelope",
	notThere: "It isn't there any more.",
	staleLine: "It changed meanwhile.",
	noneMatch: "No lines match. Try fewer words, a wider range of days, or a different envelope.",
	badEnvelope: "That envelope isn't available. Search again.",
	tooMany: `Pick at most ${String(BULK_FIX_MAX)} lines at a time.`,
	nothingPicked: "Pick at least one line first.",
} as const;

/** "−$6.40" for money out, "$6.40" for money in: the one rule, out carries the sign (zero is plain). */
export function searchAmount(cents: number): {
	readonly text: string;
	readonly direction: "out" | "in" | "zero";
} {
	const plain = formatMoney(Math.abs(cents));
	if (cents < 0) return { text: `${SEARCH_MINUS}${plain}`, direction: "out" };
	return { text: plain, direction: cents > 0 ? "in" : "zero" };
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** "Tue, Dec 15, 2026": the year is spelled, because old lines are the point. */
export const searchDayText = (date: IsoDate): string => `${formatDay(date)}, ${date.slice(0, 4)}`;

// ---------------------------------------------------------------------------------------------------------------
// The form

/** The money-in or money-out filter. */
export type SearchDirection = "any" | "out" | "in";

/** The direction select's choices. */
export const SEARCH_DIRECTIONS: readonly { readonly value: SearchDirection; readonly label: string }[] = [
	{ value: "any", label: "Money in or out" },
	{ value: "out", label: "Money out" },
	{ value: "in", label: "Money in" },
];

/** A search as the Worker runs it. `envelope` is "" (any), {@link NO_ENVELOPE_FILTER} or an envelope's id. */
export interface LedgerSearchQuery {
	readonly q: string;
	readonly tag: string;
	readonly from?: IsoDate;
	readonly to?: IsoDate;
	readonly envelope: string;
	readonly direction: SearchDirection;
	readonly offset: number;
	readonly limit: number;
}

/** What is typed in the form: days as the date fields give them ("" or `YYYY-MM-DD`). */
export interface SearchFormText {
	readonly q: string;
	readonly tag: string;
	readonly from: string;
	readonly to: string;
	readonly envelope: string;
	readonly direction: SearchDirection;
}

/** A field of the search form that can be wrong. */
export type SearchFormField = "q" | "tag" | "from" | "to";

/** A mistake on one search field. */
export interface SearchFormProblem {
	readonly field: SearchFormField;
	readonly message: string;
}

/** The query typed, or what to fix. */
export type SearchFormResult =
	| { readonly ok: true; readonly query: LedgerSearchQuery }
	| {
			readonly ok: false;
			readonly problems: readonly SearchFormProblem[];
			readonly firstField: SearchFormField;
			readonly summary: string;
	  };

/** The form with nothing typed: every line, newest first. */
export const EMPTY_SEARCH_FORM: SearchFormText = {
	q: "",
	tag: "",
	from: "",
	to: "",
	envelope: "",
	direction: "any",
};

/**
 * Checks what was typed and makes the query of the first page. Words and tags are trimmed and at most {@link SEARCH_TEXT_MAX}
 * long; a day is a real `YYYY-MM-DD` or empty; the last day can't be before the first. Every mistake is worded on its own field,
 * in the form's order, and the first one gets focus.
 */
export function searchFormCheck(form: SearchFormText): SearchFormResult {
	const problems: SearchFormProblem[] = [];
	const q = form.q.replace(/\s+/g, " ").trim();
	const tag = form.tag.replace(/\s+/g, " ").trim();
	if (q.length > SEARCH_TEXT_MAX) {
		problems.push({ field: "q", message: `Keep the words under ${String(SEARCH_TEXT_MAX)} characters.` });
	}
	if (tag.length > SEARCH_TEXT_MAX) {
		problems.push({ field: "tag", message: `Keep the tags under ${String(SEARCH_TEXT_MAX)} characters.` });
	}
	const from = form.from === "" ? undefined : isIsoDate(form.from) ? form.from : null;
	const to = form.to === "" ? undefined : isIsoDate(form.to) ? form.to : null;
	if (from === null) problems.push({ field: "from", message: "Use a real day, like 2026-11-30." });
	if (to === null) problems.push({ field: "to", message: "Use a real day, like 2026-11-30." });
	if (from !== undefined && from !== null && to !== undefined && to !== null && compareDates(from, to) > 0) {
		problems.push({ field: "to", message: "The last day can't be before the first day." });
	}
	const first = problems.at(0);
	if (first !== undefined) {
		const count = new Set(problems.map((p) => p.field)).size;
		return {
			ok: false,
			problems,
			firstField: first.field,
			summary: `Nothing was searched. Fix the ${String(count)} marked ${count === 1 ? "field" : "fields"} and try again.`,
		};
	}
	return {
		ok: true,
		query: {
			q,
			tag,
			...(from === undefined || from === null ? {} : { from }),
			...(to === undefined || to === null ? {} : { to }),
			envelope: form.envelope,
			direction: form.direction,
			offset: 0,
			limit: SEARCH_PAGE_DEFAULT,
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The filter

/** What the filter reads of a line. */
export interface SearchableLine {
	readonly id: string;
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly note: string;
	/** A note a person wrote about the line (MR-270): searched like the note, and its tags count too. */
	readonly userNote?: string | undefined;
	/** The bank's own words for the merchant, when it has some. */
	readonly merchant?: string | undefined;
	/** The envelopes the line draws on (none = no envelope). */
	readonly envelopeIds: readonly string[];
}

/** A tag as it is compared: no `#`, no `:amount`, lower case, without `_` and `-` (so `#eating-out` = `#eatingout`). */
const normalizeTag = (name: string): string => name.toLowerCase().replace(/[_-]/g, "");

/** Everything before the first `:` (a plain slice, not a regular expression, so a long run of colons costs nothing extra). */
const beforeColon = (word: string): string => {
	const at = word.indexOf(":");
	return at < 0 ? word : word.slice(0, at);
};

/** The tags typed in the form: `#bfund #xmas`, `bfund, xmas` or `#bfund:12.50`. Any of them matches. */
export function searchTagsOf(text: string): readonly string[] {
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

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** Whether one line is a match: every word is in its note or merchant, any tag is in its note, and the rest agree. */
function matches(
	line: SearchableLine,
	query: LedgerSearchQuery,
	words: readonly string[],
	tags: readonly string[],
): boolean {
	if (query.from !== undefined && compareDates(line.date, query.from) < 0) return false;
	if (query.to !== undefined && compareDates(line.date, query.to) > 0) return false;
	if (query.direction === "out" && line.amountCents >= 0) return false;
	if (query.direction === "in" && line.amountCents <= 0) return false;
	if (query.envelope === NO_ENVELOPE_FILTER) {
		if (line.envelopeIds.length > 0) return false;
	} else if (query.envelope !== "" && !line.envelopeIds.includes(query.envelope)) return false;
	if (words.length > 0) {
		const hay = `${textWithLineNote(line.note, line.userNote)} ${line.merchant ?? ""}`.toLowerCase();
		if (!words.every((word) => hay.includes(word))) return false;
	}
	if (tags.length > 0) {
		const has = noteTags(textWithLineNote(line.note, line.userNote)).map((tag) => normalizeTag(tag.name));
		if (!tags.some((tag) => has.includes(tag))) return false;
	}
	return true;
}

/** One page of a search: the lines, how many matched in all, and where the next page starts (none on the last). */
export interface SearchPage<L> {
	readonly lines: readonly L[];
	readonly total: number;
	readonly offset: number;
	readonly limit: number;
	readonly nextOffset?: number;
}

/**
 * The lines that match, newest first (the day, then the id, so a page never shuffles), one page of them: `limit` is kept
 * between 1 and {@link SEARCH_PAGE_MAX}, `offset` at 0 or more.
 */
export function ledgerSearchFilter<L extends SearchableLine>(
	lines: readonly L[],
	query: LedgerSearchQuery,
): SearchPage<L> {
	const words = wordsOf(query.q);
	const tags = searchTagsOf(query.tag);
	const found = lines
		.filter((line) => matches(line, query, words, tags))
		.sort((a, b) => compareDates(b.date, a.date) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
	const limit = clamp(Math.trunc(query.limit), 1, SEARCH_PAGE_MAX);
	const offset = Math.max(0, Math.trunc(query.offset));
	const end = offset + limit;
	return {
		lines: found.slice(offset, end),
		total: found.length,
		offset,
		limit,
		...(end < found.length ? { nextOffset: end } : {}),
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The rows

/** An envelope as the filter and the picker list it. */
export interface SearchEnvelopeChoice {
	readonly value: string;
	readonly label: string;
}

/** What the page lists for one line. */
export interface LedgerSearchRow {
	readonly id: string;
	readonly date: IsoDate;
	/** "Tue, Dec 15, 2026". */
	readonly dayText: string;
	/** The note (or the bank's merchant when there is no note). */
	readonly name: string;
	readonly amountCents: number;
	/** "Charged", "Posted, locked", "Unlocked", ... */
	readonly stateText: string;
	/** The envelope's id; "" = none or split. */
	readonly envelopeId: string;
	/** "Groceries", "No envelope" or "Several envelopes". */
	readonly envelopeLabel: string;
	/** Set (true) only on a Private line, so a rule is never offered from it (alias names are household-visible). */
	readonly private?: boolean;
	/** The line's version: a fix is skipped when the line changed since this was read. */
	readonly updatedAt: string;
	/** Whether the line can be put in another envelope here, and the envelopes that covered its day (`""` = none). */
	readonly fix:
		| { readonly ok: true; readonly envelopeIds: readonly string[] }
		| { readonly ok: false; readonly reason: string };
}

/** One page of rows for the admin (MR-180). */
export interface LedgerSearchAnswer {
	readonly rows: readonly LedgerSearchRow[];
	readonly total: number;
	readonly offset: number;
	readonly limit: number;
	readonly nextOffset?: number;
	/** The envelope filter's and the picker's choices: every envelope the viewer may see ("closed" and "archived" in the label). */
	readonly envelopes: readonly SearchEnvelopeChoice[];
}

/** What a snapshot doesn't carry about a line: the bank's merchant, and its version. */
export interface SearchExtra {
	readonly id: string;
	readonly merchant?: string | undefined;
	readonly updatedAt: string;
	/**
	 * The server says the viewer may not see what this line says (its note names someone else's private envelope's tag, say):
	 * it is left out as if it were not there.
	 */
	readonly hidden?: true;
}

interface Candidate extends SearchableLine {
	readonly status: EntryStatus;
}

/**
 * The envelopes the viewer may see, as choices: the ones of the snapshot (another person's private envelope is masked there and
 * left out here), with "(closed)" or "(archived)" on the label so an old line can be told from a live one.
 */
export function searchEnvelopeChoices(snapshot: LedgerSnapshot, now: Date): readonly SearchEnvelopeChoice[] {
	const today = dateInZone(now, snapshot.timeZone);
	return snapshot.ledger.envelopes
		.filter((e) => !(e.private && e.createdBy !== snapshot.viewerId))
		.map((e) => ({
			value: e.id,
			label: isArchived(e, today)
				? `${e.name} (archived)`
				: e.closedOn === undefined
					? e.name
					: `${e.name} (closed)`,
		}));
}

/** The ids of the envelopes that are someone else's private ones: masked in the snapshot, but still there. */
export const hiddenEnvelopes = (snapshot: LedgerSnapshot): ReadonlySet<string> =>
	new Set(
		snapshot.ledger.envelopes.filter((e) => e.private && e.createdBy !== snapshot.viewerId).map((e) => e.id),
	);

/**
 * The search: the rows of one page, as the viewer may see them. A line of someone else's Private is never listed (not masked: left
 * out, so nothing about it leaves), nor one in someone else's private envelope. Each row says whether the admin can put it in
 * another envelope here, and the envelopes that covered its day.
 */
export function ledgerSearch(
	snapshot: LedgerSnapshot,
	extras: readonly SearchExtra[],
	query: LedgerSearchQuery,
	now: Date,
): LedgerSearchAnswer {
	const extra = new Map(extras.map((e) => [e.id, e]));
	const choices = searchEnvelopeChoices(snapshot, now);
	// Another person's private envelope is masked in the snapshot but still there, so it is known and not visible; an id the
	// snapshot has never heard of (an envelope taken out of the lists for good) is only "an earlier envelope".
	const hidden = hiddenEnvelopes(snapshot);
	const candidates: Candidate[] = snapshot.ledger.entries.flatMap((entry) => {
		const facts = factsOf(snapshot, entry.id);
		if (isWithheldFrom(facts, snapshot.viewerId) || extra.get(entry.id)?.hidden === true) return [];
		const ids = entry.parts.map((p) => p.envelopeId);
		if (ids.some((id) => hidden.has(id))) return [];
		return [
			{
				id: entry.id,
				date: entry.date,
				amountCents: entry.amountCents,
				note: entry.note,
				userNote: facts.userNote,
				merchant: extra.get(entry.id)?.merchant,
				envelopeIds: ids,
				status: entry.status,
			},
		];
	});
	const page = ledgerSearchFilter(candidates, query);
	const label = new Map(choices.map((c) => [c.value, c.label]));
	const rows = page.lines.map((line): LedgerSearchRow => {
		const facts = factsOf(snapshot, line.id);
		const locked = line.status === "posted" && facts.confirmed;
		const unlocked = line.status === "posted" && !facts.confirmed && facts.unlocked === true;
		const only = line.envelopeIds.length === 1 ? (line.envelopeIds.at(0) ?? "") : "";
		return {
			id: line.id,
			date: line.date,
			dayText: searchDayText(line.date),
			name: line.note.trim() !== "" ? line.note : (line.merchant ?? "(no name)"),
			amountCents: line.amountCents,
			stateText: locked ? "Posted, locked" : unlocked ? "Unlocked" : STATUS_WORDS[line.status],
			envelopeId: only,
			envelopeLabel:
				line.envelopeIds.length === 0
					? SEARCH_WORDS.noEnvelope
					: line.envelopeIds.length > 1
						? SEARCH_WORDS.someEnvelopes
						: (label.get(only) ?? SEARCH_WORDS.earlierEnvelope),
			updatedAt: extra.get(line.id)?.updatedAt ?? "",
			fix: lockedEnvelopeFix(snapshot, line.id, now),
			...(facts.privateBy === undefined ? {} : { private: true }),
		};
	});
	return {
		rows,
		total: page.total,
		offset: page.offset,
		limit: page.limit,
		...(page.nextOffset === undefined ? {} : { nextOffset: page.nextOffset }),
		envelopes: choices,
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The picker and the question

/** The lines a person ticked, as the picker and the question read them (the rows of the last search). */
export type PickedRow = Pick<
	LedgerSearchRow,
	"id" | "dayText" | "name" | "amountCents" | "envelopeId" | "envelopeLabel" | "fix" | "private"
>;

/** An envelope only some picked lines can take. */
export interface BulkEnvelopeChoice extends SearchEnvelopeChoice {
	/** How many of the picked lines can take it. */
	readonly takes: number;
}

/** What the picker offers for the lines picked. */
export interface BulkEnvelopeChoices {
	/** What every picked line can take, "No envelope" first. */
	readonly all: readonly SearchEnvelopeChoice[];
	/** What only some can take, with how many. Picking one skips the rest, and the question says so. */
	readonly some: readonly (BulkEnvelopeChoice & { readonly of: number })[];
}

/**
 * The envelopes for the lines picked: the ones that covered the day of every one of them, and the ones that covered only some
 * (the question names how many would be skipped). Lines that can't be fixed here are left out of the count. "No envelope" is
 * always offered first.
 */
export function bulkEnvelopeChoices(
	picked: readonly PickedRow[],
	choices: readonly SearchEnvelopeChoice[],
): BulkEnvelopeChoices {
	const fixable = picked.flatMap((row) => (row.fix.ok ? [row.fix.envelopeIds] : []));
	const none: SearchEnvelopeChoice = { value: "", label: SEARCH_WORDS.noEnvelope };
	if (fixable.length === 0) return { all: [none], some: [] };
	const takes = (id: string): number => fixable.filter((ids) => ids.includes(id)).length;
	const known = choices.map((c) => ({ ...c, takes: takes(c.value) }));
	return {
		all: [none, ...known.filter((c) => c.takes === fixable.length)],
		some: known
			.filter((c) => c.takes > 0 && c.takes < fixable.length)
			.map((c) => ({ ...c, of: fixable.length })),
	};
}

/** One change in the question, in words and in parts (so the amount can be drawn with its colour). */
export interface BulkChange {
	readonly id: string;
	readonly dayText: string;
	readonly name: string;
	readonly amountCents: number;
	readonly from: string;
	readonly to: string;
	/** "Tue, Dec 15, 2026: Gloom Coffee, −$6.40, from No envelope to Groceries." */
	readonly text: string;
}

/** The confirm step before a bulk fix. */
export interface BulkFixPreview {
	/** "Put 18 lines in Groceries?" */
	readonly question: string;
	/** The lines that will change. */
	readonly count: number;
	/** The first five of them. */
	readonly first: readonly BulkChange[];
	/** Plain-words lines under the question: how many are already there, how many can't take it, what an Undo does. */
	readonly notes: readonly string[];
	readonly yesLabel: string;
	readonly noLabel: string;
}

/** Confirms the bulk fix. */
export const BULK_YES = "Yes, fix them";
/** Backs out of the bulk fix. */
export const BULK_NO = "Keep them as they are";
/** How many of the changes the question lists. */
export const BULK_PREVIEW_ROWS = 5;

/** "Groceries" or "no envelope": an envelope's name inside a sentence. */
const inSentence = (label: string): string => (label === SEARCH_WORDS.noEnvelope ? "no envelope" : label);

/**
 * The confirm step for the lines picked and the envelope chosen (`""` = none): how many change, the first five in words, how
 * many are already there and how many can't take it (and so are skipped). The envelope's label comes from the picker.
 */
export function bulkFixPreview(
	picked: readonly PickedRow[],
	envelopeId: string,
	envelopeLabel: string,
): BulkFixPreview {
	const changes: BulkChange[] = [];
	let already = 0;
	let cannot = 0;
	for (const row of picked) {
		if (!row.fix.ok || !row.fix.envelopeIds.includes(envelopeId)) {
			cannot += 1;
		} else if (row.envelopeId === envelopeId && row.envelopeLabel !== SEARCH_WORDS.someEnvelopes) {
			already += 1;
		} else {
			const amount = searchAmount(row.amountCents).text;
			changes.push({
				id: row.id,
				dayText: row.dayText,
				name: row.name,
				amountCents: row.amountCents,
				from: row.envelopeLabel,
				to: envelopeLabel,
				text: `${row.dayText}: ${row.name}, ${amount}, from ${inSentence(row.envelopeLabel)} to ${inSentence(envelopeLabel)}.`,
			});
		}
	}
	const target = inSentence(envelopeLabel);
	const notes: string[] = [];
	if (already > 0)
		notes.push(
			`${plural(already, "line is", "lines are")} already in ${target} and ${already === 1 ? "stays" : "stay"} as ${already === 1 ? "it is" : "they are"}.`,
		);
	if (cannot > 0) {
		notes.push(
			`${plural(cannot, "line", "lines")} can't go in ${target} and ${cannot === 1 ? "is" : "are"} skipped: the envelope didn't cover ${cannot === 1 ? "its day" : "their days"}, or the line can't be fixed here.`,
		);
	}
	notes.push("Only the envelope changes: no amount, day or lock. You can undo the whole batch right after.");
	return {
		question: `Put ${plural(changes.length, "line", "lines")} in ${target}?`,
		count: changes.length,
		first: changes.slice(0, BULK_PREVIEW_ROWS),
		notes,
		yesLabel: BULK_YES,
		noLabel: BULK_NO,
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The check

/** A picked line, with its version so a changed one is skipped. */
export interface BulkLineRequest {
	readonly id: string;
	/** The line's version as it was listed. */
	readonly updatedAt: string;
}

/** One press: the envelope and the lines to put in it. */
export interface BulkFixRequest {
	/** "" = no envelope. */
	readonly envelopeId: string;
	readonly lines: readonly BulkLineRequest[];
}

/** What one line of a press comes to. */
export type BulkLineOutcome =
	| { readonly kind: "fix"; readonly id: string; readonly write: LedgerEntryWrite; readonly undone: string }
	| { readonly kind: "same"; readonly id: string }
	| {
			readonly kind: "skip";
			readonly id: string;
			readonly why: "stale" | "gone" | "refused";
			readonly message: string;
	  };

/** What the press does, line by line. */
export interface BulkFixPlan {
	readonly envelopeId: string;
	/** "Groceries", or "No envelope". */
	readonly envelopeLabel: string;
	readonly outcomes: readonly BulkLineOutcome[];
}

/** A plan, or why the whole press is refused. */
export type BulkFixResult =
	{ readonly ok: true; readonly plan: BulkFixPlan } | { readonly ok: false; readonly message: string };

/**
 * Checks one press of Fix them and plans it, line by line, on the admin's own snapshot (the whole history). Each line goes
 * through the single-line fix (`ledgerPrivateCheck` with an envelope: MR-141), so the same rules apply: a locked, money-out,
 * unsplit line, an envelope that covered its day, a `#tag` that agrees. A line that changed since it was listed (`stamps` holds
 * the current versions) is skipped as stale, one that is gone as gone, and one the rules refuse as refused, with the rule's
 * own words. A line already in the envelope is left alone. Nothing is all-or-nothing: the lines that pass are fixed.
 */
export function bulkFixCheck(
	snapshot: LedgerSnapshot,
	request: BulkFixRequest,
	stamps: ReadonlyMap<string, string>,
	now: Date,
): BulkFixResult {
	const admin = snapshot.people.find((p) => p.id === snapshot.viewerId)?.role === "admin";
	if (!admin) {
		const name = snapshot.people.find((p) => p.role === "admin")?.name.trim();
		return {
			ok: false,
			message: onlyAdminWords(name === undefined || name === "" ? ADMIN_FALLBACK_NAME : name),
		};
	}
	if (request.lines.length === 0) return { ok: false, message: SEARCH_WORDS.nothingPicked };
	if (request.lines.length > BULK_FIX_MAX) return { ok: false, message: SEARCH_WORDS.tooMany };
	const choices = searchEnvelopeChoices(snapshot, now);
	const target = request.envelopeId === "" ? undefined : choices.find((c) => c.value === request.envelopeId);
	if (request.envelopeId !== "" && target === undefined)
		return { ok: false, message: SEARCH_WORDS.badEnvelope };
	const envelopeLabel = target?.label ?? SEARCH_WORDS.noEnvelope;
	const hidden = hiddenEnvelopes(snapshot);
	const seen = new Set<string>();
	const outcomes = request.lines.flatMap((line): BulkLineOutcome[] => {
		// A line named twice is fixed once.
		if (seen.has(line.id)) return [];
		seen.add(line.id);
		const entry = snapshot.ledger.entries.find((e) => e.id === line.id);
		const current = stamps.get(line.id);
		if (entry === undefined || current === undefined) {
			return [{ kind: "skip", id: line.id, why: "gone", message: SEARCH_WORDS.notThere }];
		}
		if (current !== line.updatedAt) {
			return [{ kind: "skip", id: line.id, why: "stale", message: SEARCH_WORDS.staleLine }];
		}
		const facts = factsOf(snapshot, line.id);
		// Someone else's Private line, or one in her private envelope, reads as not there.
		if (isWithheldFrom(facts, snapshot.viewerId) || entry.parts.some((p) => hidden.has(p.envelopeId))) {
			return [{ kind: "skip", id: line.id, why: "gone", message: SEARCH_WORDS.notThere }];
		}
		const fix = lockedEnvelopeFix(snapshot, line.id, now);
		if (!fix.ok) return [{ kind: "skip", id: line.id, why: "refused", message: fix.reason }];
		const now0 = entry.parts.length === 1 ? (entry.parts.at(0)?.envelopeId ?? "") : "";
		if (now0 === request.envelopeId) return [{ kind: "same", id: line.id }];
		if (!fix.envelopeIds.includes(request.envelopeId)) {
			return [
				{
					kind: "skip",
					id: line.id,
					why: "refused",
					message: `${envelopeLabel} didn't cover ${searchDayText(entry.date)}.`,
				},
			];
		}
		const checked = ledgerPrivateCheck(
			snapshot,
			{ entryId: line.id, private: facts.privateBy !== undefined, envelopeId: request.envelopeId },
			now,
		);
		if (checked.ok)
			return [{ kind: "fix", id: line.id, write: checked.plan.write, undone: checked.plan.undone }];
		const message =
			checked.kind === "fields" ? (checked.problems.at(0)?.message ?? NOT_THERE) : checked.message;
		return [{ kind: "skip", id: line.id, why: "refused", message }];
	});
	return { ok: true, plan: { envelopeId: request.envelopeId, envelopeLabel, outcomes } };
}

// ---------------------------------------------------------------------------------------------------------------
// The answer

/** What one line of a press came to once it was written (a fix can lose a race at the last moment: it is then stale). */
export type BulkLineResult = "fixed" | "same" | "stale" | "gone" | "refused";

/** How many lines ended each way. */
export interface BulkTally {
	readonly fixed: number;
	readonly same: number;
	readonly stale: number;
	readonly gone: number;
	readonly refused: number;
}

/** Counts line results for the summary. */
export const tallyBulk = (results: readonly BulkLineResult[]): BulkTally => {
	const count = (what: BulkLineResult): number => results.filter((r) => r === what).length;
	return {
		fixed: count("fixed"),
		same: count("same"),
		stale: count("stale"),
		gone: count("gone"),
		refused: count("refused"),
	};
};

/**
 * What a press says afterwards, in plain words: "18 fixed, 2 changed meanwhile and were skipped." Only what happened is named;
 * with nothing fixed it says so first ("Nothing was fixed: ...").
 */
export function bulkFixSummary(tally: BulkTally, envelopeLabel: string): string {
	const target = inSentence(envelopeLabel);
	const rest = [
		...(tally.same > 0 ? [`${String(tally.same)} already in ${target}`] : []),
		...(tally.stale > 0
			? [`${String(tally.stale)} changed meanwhile and ${tally.stale === 1 ? "was" : "were"} skipped`]
			: []),
		...(tally.gone > 0
			? [
					`${String(tally.gone)} ${tally.gone === 1 ? "is" : "are"} gone and ${tally.gone === 1 ? "was" : "were"} skipped`,
				]
			: []),
		...(tally.refused > 0
			? [
					`${String(tally.refused)} can't be fixed this way and ${tally.refused === 1 ? "was" : "were"} skipped`,
				]
			: []),
	];
	if (tally.fixed > 0) return `${[`${String(tally.fixed)} fixed`, ...rest].join(", ")}.`;
	return rest.length === 0 ? "Nothing was changed." : `Nothing was fixed: ${rest.join(", ")}.`;
}

/** What undoing the whole batch says: how many were put back, and how many couldn't be (changed since, or too late). */
export function bulkUndoSummary(undone: number, refused: number): string {
	const back = `${plural(undone, "line is", "lines are")} back as ${undone === 1 ? "it was" : "they were"}`;
	if (undone === 0 && refused === 0) return "There was nothing to undo.";
	if (refused === 0) return `Undone. ${back}.`;
	if (undone === 0) {
		return `Nothing could be undone. ${plural(refused, "line", "lines")} changed after the fix, or it is too late.`;
	}
	return `Undone. ${back}. ${plural(refused, "line", "lines")} couldn't be put back because ${refused === 1 ? "it" : "they"} changed after the fix, or it is too late.`;
}

/** Words for the count of lines picked: "3 lines picked". */
export const pickedWords = (count: number): string => `${plural(count, "line", "lines")} picked`;

/** A line the fix left alone, and why. */
export interface BulkSkippedLine {
	readonly id: string;
	/** What it was called, for the admin's own list. */
	readonly name: string;
	readonly why: "stale" | "gone" | "refused";
	readonly message: string;
}

/** What a finished bulk fix reports, with the id that undoes it. */
export interface BulkFixDone {
	readonly ok: true;
	/** The id to undo the whole batch with (the press's request id). */
	readonly batchId: string;
	readonly envelopeLabel: string;
	readonly fixed: number;
	readonly same: number;
	readonly stale: number;
	readonly gone: number;
	readonly refused: number;
	/** "18 fixed, 2 changed meanwhile and were skipped." */
	readonly summary: string;
	readonly skipped: readonly BulkSkippedLine[];
}

/** The answer to a press of Fix them. */
export type BulkFixAnswer = BulkFixDone | { readonly ok: false; readonly message: string };

/** The answer to undoing a batch. */
export type BulkUndoAnswer =
	| { readonly kind: "undone"; readonly undone: number; readonly refused: number; readonly message: string }
	| { readonly kind: "refused"; readonly message: string };

/**
 * What a press answers once its lines are written: the counts, the words and the list of what was skipped and why. Shared by the
 * Worker and the mock so the two can't say different things. `nameOf` is what a line is called in the admin's own list.
 */
export function bulkFixAnswer(args: {
	readonly batchId: string;
	readonly plan: BulkFixPlan;
	readonly results: ReadonlyMap<string, BulkLineResult>;
	readonly nameOf: (id: string) => string;
}): BulkFixDone {
	const { batchId, plan, results, nameOf } = args;
	const tally = tallyBulk([...results.values()]);
	const skipped = plan.outcomes.flatMap((o): BulkSkippedLine[] => {
		const result = results.get(o.id);
		if (result === undefined || result === "fixed" || result === "same") return [];
		return [
			{
				id: o.id,
				name: result === "gone" ? "(a line that is gone)" : nameOf(o.id),
				why: result,
				message:
					o.kind === "skip" ? o.message : result === "stale" ? SEARCH_WORDS.staleLine : SEARCH_WORDS.notThere,
			},
		];
	});
	return {
		ok: true,
		batchId,
		envelopeLabel: plan.envelopeLabel,
		...tally,
		summary: bulkFixSummary(tally, plan.envelopeLabel),
		skipped,
	};
}
