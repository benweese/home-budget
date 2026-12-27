/**
 * The Aliases page (MR-118): the admin's list of "bank words -> canonical merchant, usual envelope, usual owner".
 * Pure: a plain-JSON {@link AliasesSnapshot} comes in, the page's words and checks go out, and a good form comes back
 * as the request to send. Nothing here reads or writes a database; the Worker runs the same checks again on its own
 * rows before it writes.
 *
 * The matching itself is not here: it is `matchLine` / `resolveMerchant`, the same code reconcile uses, so what the
 * page says a line is, is what reconcile will say. The page only asks them, with the table as it is and as it would
 * be after a save.
 */

import { HOUSEHOLD } from "./owners.ts";
import {
	aliasRowProblems,
	aliasSpellingKeys,
	MATCH_SEPARATOR,
	matchLine,
	matchWords,
	type AliasRow,
	type BankLineWords,
	type MovementRow,
} from "./matching.ts";
import { canonicalKey, nameProblem, type NameProblem } from "./merchants.ts";
import { signedMoney } from "./format.ts";
import { varyingTableView, type VaryingStore, type VaryingTableView } from "./varying-spend.ts";

/**
 * Longest spelling in a Match, longest whole Match, canonical merchant and notes the page takes (the Worker enforces the same).
 * One alias may hold several spellings of its place's bank words, split by a bar (MR-200).
 */
export const ALIAS_MAX_MATCH = 80;
/** Longest whole Match, with every spelling and separator, the page and the Worker accept (MR-200). */
export const ALIAS_MAX_MATCH_ALL = 400;
/** Longest canonical merchant name the page and the Worker accept. */
export const ALIAS_MAX_MERCHANT = 80;
/** Longest alias notes the page and the Worker accept. */
export const ALIAS_MAX_NOTES = 200;

/** Most lines the "what it catches" list shows; the count says how many there were. */
export const CATCH_LIST_LIMIT = 25;

/** One saved alias. `id` is the row's own; the rest is a core {@link AliasRow} plus the notes. */
export interface AliasRecord extends AliasRow {
	readonly id: string;
	readonly notes: string;
}

/** A choice in a dropdown: the stored value and the name shown. */
export interface AliasChoice {
	readonly value: string;
	readonly label: string;
}

/** A recent line to test against: its words and its amount (negative = money out). */
export interface SampleLine {
	readonly text: string;
	readonly amountCents: number;
}

/**
 * Everything the page reads. `envelopes` is only what an alias may point at (open, not another person's private
 * one), `people` the people an alias may name as owner (the household is always offered). `aliases` is the active
 * table; a removed (archived) alias is not in it and never matches.
 */
export interface AliasesSnapshot {
	readonly aliases: readonly AliasRecord[];
	readonly envelopes: readonly AliasChoice[];
	readonly people: readonly AliasChoice[];
	readonly movements: readonly MovementRow[];
	readonly words: BankLineWords;
	readonly lines: readonly SampleLine[];
	/** What each store's amounts did over the last months (MR-211), worked out by the server for the stores that have posted spending; none = none sent. */
	readonly varying?: readonly VaryingStore[];
}

/** The household as an owner, with the name every screen uses for it. */
export const HOUSEHOLD_CHOICE: AliasChoice = { value: HOUSEHOLD, label: "Household" };

/** "No envelope" is a real choice (fuel, medical ...): the charge draws from none. */
export const NO_ENVELOPE_LABEL = "No envelope";
/** An alias with no owner leaves the owner to the other rules (MR-040). */
export const NO_OWNER_LABEL = "Not set";

// ---------------------------------------------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------------------------------------------

/** One row of the list, in words. */
export interface AliasRowView {
	readonly id: string;
	readonly match: string;
	readonly merchant: string;
	readonly envelopeLabel: string;
	readonly ownerLabel: string;
	readonly cardPayment: boolean;
	readonly notes: string;
	/** What this store's amounts did over time, in words, when the store has posted spending and the server sent its numbers (MR-211). */
	readonly varying?: VaryingTableView;
	/** Plain-words problems with the row (a duplicate Match, an envelope that is gone ...). Empty = fine. */
	readonly problems: readonly string[];
	/** How many of the recent lines this row wins, in words ("Wins 3 of 12 recent lines." / "Catches no recent lines."). */
	readonly catchesText: string;
	/**
	 * When other live aliases have this row's name (MR-200): every row that does, this one included, in the table's order, so the
	 * page can offer to merge them. Empty when the name is the row's alone.
	 */
	readonly sameNameIds: readonly string[];
}

/** Everything the Aliases page draws for one snapshot and filter (MR-118). */
export interface AliasesPage {
	readonly rows: readonly AliasRowView[];
	/** "31 aliases." / "1 alias." / "No aliases yet." and, with a filter, "Showing 2 of 31." */
	readonly countText: string;
	/** "2 need fixing." or an empty string. */
	readonly problemText: string;
	/** True when the table has no rows at all (the empty state), whatever the filter. */
	readonly empty: boolean;
	/** True when a filter hides every row (a different empty state). */
	readonly noneShown: boolean;
	readonly envelopeChoices: readonly AliasChoice[];
	readonly ownerChoices: readonly AliasChoice[];
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

const choiceLabel = (
	choices: readonly AliasChoice[],
	value: string | undefined,
	none: string,
	gone: string,
): string => {
	if (value === undefined) return none;
	return choices.find((c) => c.value === value)?.label ?? gone;
};

/** What the table needs to be read as the matching code reads it: rows only, problem rows left out. */
export function aliasRowsInUse(snapshot: AliasesSnapshot): AliasRecord[] {
	const problems = problemsByRow(snapshot);
	return snapshot.aliases.filter((_, i) => !problems.has(i));
}

function problemsByRow(snapshot: AliasesSnapshot): Map<number, string[]> {
	const envelopeIds = snapshot.envelopes.map((e) => e.value);
	const ownerIds = [HOUSEHOLD_CHOICE.value, ...snapshot.people.map((p) => p.value)];
	return aliasRowProblems(snapshot.aliases, envelopeIds, ownerIds);
}

/** How many recent lines each alias wins (by id). A line goes to the row `matchLine` picks; a tie or a movement goes to none. */
function winCounts(snapshot: AliasesSnapshot): Map<string, number> {
	const rows = aliasRowsInUse(snapshot);
	const wins = new Map<string, number>();
	for (const line of snapshot.lines) {
		const read = matchLine(line.text, line.amountCents, rows, snapshot.movements, snapshot.words);
		if (read.kind !== "merchant" || read.alias === undefined || read.tied !== undefined) continue;
		const id = rows.find((r) => r.match === read.alias?.match && r.merchant === read.alias.merchant)?.id;
		if (id !== undefined) wins.set(id, (wins.get(id) ?? 0) + 1);
	}
	return wins;
}

/** The words for one alias's store, or none (the store has no posted spending, or the server sent none). */
function varyingOf(snapshot: AliasesSnapshot, alias: AliasRecord): VaryingTableView | undefined {
	const store = snapshot.varying?.find((v) => v.aliasId === alias.id);
	return store === undefined ? undefined : varyingTableView(store);
}

/** The movement words that are also one of an alias's spellings: the movement wins, so the alias never gets those lines. */
function movementOverlap(snapshot: AliasesSnapshot, match: string): boolean {
	const keys = aliasSpellingKeys(match);
	return snapshot.movements.some((m) => keys.includes(matchWords(m.match).join(" ")));
}

// ---------------------------------------------------------------------------------------------------------------
// One alias per place (MR-200)
// ---------------------------------------------------------------------------------------------------------------

/** A name as a place is compared: case, spacing, punctuation ignored, "&" read as "and" ("Hemlock & Co." = "hemlock and co"). */
export const aliasNameKey = (name: string): string => canonicalKey(name);

/**
 * The live alias that already has this place's name (the first in the table's order), other than the row `exceptId` being edited;
 * none when the name is blank or free.
 */
export function aliasNameClash<T extends { readonly id: string; readonly merchant: string }>(
	aliases: readonly T[],
	merchant: string,
	exceptId?: string,
): T | undefined {
	const key = aliasNameKey(merchant);
	if (key === "") return undefined;
	return aliases.find((a) => a.id !== exceptId && aliasNameKey(a.merchant) === key);
}

/** What a second alias for the same place is told: use the one that is there, or merge them. */
export const aliasNameClashWords = (existing: { readonly merchant: string }): string =>
	`There's already an alias called "${existing.merchant}": use it, or merge them.`;

/** The rows that share a name with another row, by id: each id maps to its whole group (the table's order). */
function sharedNames(aliases: readonly AliasRecord[]): Map<string, string[]> {
	const groups = new Map<string, string[]>();
	for (const a of aliases) {
		const key = aliasNameKey(a.merchant);
		if (key !== "") groups.set(key, [...(groups.get(key) ?? []), a.id]);
	}
	const out = new Map<string, string[]>();
	for (const ids of groups.values()) if (ids.length > 1) for (const id of ids) out.set(id, ids);
	return out;
}

/**
 * The page's list. `filter` narrows it to rows whose Match, merchant or notes contain the typed words (ignoring case and
 * punctuation); the counts and the "need fixing" line always cover the whole table, so a filter never hides a problem.
 */
export function aliasesPage(snapshot: AliasesSnapshot, filter = ""): AliasesPage {
	const problems = problemsByRow(snapshot);
	const wins = winCounts(snapshot);
	const total = snapshot.lines.length;
	const shared = sharedNames(snapshot.aliases);
	const views: AliasRowView[] = snapshot.aliases.map((a, i) => {
		// The shared check says "same Match as row 3" by table order; the list is in Match order, so name the other row's words.
		const own = (problems.get(i) ?? []).map((p) => {
			const row = /^same Match as row (\d+)$/.exec(p)?.at(1);
			const other = row === undefined ? undefined : snapshot.aliases.at(Number(row) - 1);
			return other === undefined ? p : `same words as "${other.match}"`;
		});
		if (movementOverlap(snapshot, a.match)) {
			own.push("A money movement uses the same words, so it wins for every line that fits both");
		}
		const sameName = shared.get(a.id) ?? [];
		if (sameName.length > 1) {
			own.push(
				`${String(sameName.length - 1)} other ${sameName.length === 2 ? "alias is" : "aliases are"} also called "${a.merchant}": merge them into one`,
			);
		}
		const n = wins.get(a.id) ?? 0;
		const varying = varyingOf(snapshot, a);
		return {
			id: a.id,
			match: a.match,
			merchant: a.merchant,
			envelopeLabel: choiceLabel(
				snapshot.envelopes,
				a.envelopeId,
				NO_ENVELOPE_LABEL,
				"An envelope that isn't offered here",
			),
			ownerLabel: choiceLabel(
				[HOUSEHOLD_CHOICE, ...snapshot.people],
				a.owner,
				NO_OWNER_LABEL,
				"Someone who isn't listed",
			),
			cardPayment: a.cardPayment === true,
			...(varying === undefined ? {} : { varying }),
			notes: a.notes,
			problems: own,
			sameNameIds: sameName,
			catchesText:
				total === 0
					? "No recent lines to compare."
					: n === 0
						? "Catches none of the recent lines."
						: `Wins ${String(n)} of ${plural(total, "recent line", "recent lines")}.`,
		};
	});
	views.sort((x, y) => compareText(canonicalKey(x.match), canonicalKey(y.match)) || compareText(x.id, y.id));
	const words = matchWords(filter);
	const shown =
		words.length === 0
			? views
			: views.filter((v) => {
					const hay = matchWords(`${v.match} ${v.merchant} ${v.notes}`);
					return words.every((w) => hay.some((h) => h.includes(w)));
				});
	const fixing = views.filter((v) => v.problems.length > 0).length;
	const countText =
		views.length === 0
			? "No aliases yet."
			: words.length === 0
				? `${plural(views.length, "alias", "aliases")}.`
				: `Showing ${String(shown.length)} of ${String(views.length)}.`;
	return {
		rows: shown,
		countText,
		problemText: fixing === 0 ? "" : `${String(fixing)} ${fixing === 1 ? "needs" : "need"} fixing.`,
		empty: views.length === 0,
		noneShown: views.length > 0 && shown.length === 0,
		envelopeChoices: [{ value: "", label: NO_ENVELOPE_LABEL }, ...snapshot.envelopes],
		ownerChoices: [{ value: "", label: NO_OWNER_LABEL }, HOUSEHOLD_CHOICE, ...snapshot.people],
	};
}

/** Plain code-unit order: the same on every device, never the browser's locale. */
function compareText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

// ---------------------------------------------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------------------------------------------

/** The alias form's fields that can carry an error. */
export type AliasFormField = "match" | "merchant" | "envelope" | "owner" | "notes";

/** What the person picked and typed. "" in the two dropdowns is "none" / "not set". `id` is set when editing a row. */
export interface AliasFormInput {
	readonly id?: string;
	readonly match: string;
	readonly merchant: string;
	readonly envelopeId: string;
	readonly owner: string;
	readonly cardPayment: boolean;
	readonly notes: string;
}

/** The write: the row's fields, trimmed, with nothing for "none" / "not set". `id` names the row to change (none = a new row). */
export interface AliasSaveRequest {
	readonly id?: string;
	readonly match: string;
	readonly merchant: string;
	readonly envelopeId?: string;
	readonly owner?: string;
	readonly cardPayment: boolean;
	readonly notes: string;
}

/**
 * The save request that changes an existing alias's Match (and, when asked, its name) and nothing else: the row as it is with
 * those written over it. Every field the row has is written back (a copy, not a list of the fields this code knows), so one
 * added to the table later round-trips instead of being reset by the save. `match` and `merchant` are the checked ones from
 * {@link aliasFormCheck}'s request.
 */
export function aliasRowWrite(
	row: AliasRecord,
	changed: { readonly match: string; readonly merchant?: string },
): AliasSaveRequest {
	return {
		...row,
		match: changed.match,
		merchant: changed.merchant ?? row.merchant,
		cardPayment: row.cardPayment === true,
	};
}

/** A checked alias form: the save request with any warnings, or the errors by field. */
export type AliasFormCheck =
	| { readonly ok: true; readonly request: AliasSaveRequest; readonly warnings: readonly string[] }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<AliasFormField, string>>>;
			/** The first field to fix, in the order the form shows them. */
			readonly first: AliasFormField;
	  };

/** The first field with a problem, in the order the form shows them. */
function firstField(errors: Readonly<Partial<Record<AliasFormField, string>>>): AliasFormField | undefined {
	if (errors.match !== undefined) return "match";
	if (errors.merchant !== undefined) return "merchant";
	if (errors.envelope !== undefined) return "envelope";
	if (errors.owner !== undefined) return "owner";
	return errors.notes === undefined ? undefined : "notes";
}

/** What is wrong with a canonical merchant name, in words. */
function merchantProblemWords(problem: NameProblem): string {
	switch (problem) {
		case "empty":
			return "Enter the name to use for this merchant.";
		case "digits only":
			return "A merchant name needs some letters.";
		case "joining words only":
			return 'A merchant name needs more than "and" or "the".';
		case "boilerplate only":
			return "That is only the bank's own words. Enter the merchant's name.";
		case "one letter":
			return "A merchant name needs at least two letters.";
	}
}

/**
 * What is wrong with a Match, in words, or undefined when it is fine. The Match is checked more gently than a name: a
 * store number is fine, but nothing that every line has.
 */
function matchProblemWords(problem: NameProblem): string | undefined {
	switch (problem) {
		case "empty":
			return "Enter the words the bank shows for this merchant.";
		case "joining words only":
			return "Those words are in too many lines. Add the merchant's name.";
		case "boilerplate only":
			return "Those are the bank's own words, and every line has them. Add the merchant's name.";
		case "one letter":
			return "One letter would catch almost every line. Enter more of the name.";
		case "digits only":
			return undefined;
	}
}

/** What is wrong with a canonical merchant name (already trimmed), in words, or undefined when it is fine. Shared by the form and the merge. */
export function aliasMerchantProblem(snapshot: AliasesSnapshot, merchant: string): string | undefined {
	const problem = nameProblem(merchant, snapshot.words);
	if (problem !== undefined) return merchantProblemWords(problem);
	return merchant.length > ALIAS_MAX_MERCHANT
		? `Keep the name to ${String(ALIAS_MAX_MERCHANT)} characters or fewer.`
		: undefined;
}

/** "" is "no envelope"; anything else must be one the list offers. */
export function aliasEnvelopeProblem(snapshot: AliasesSnapshot, envelopeId: string): string | undefined {
	return envelopeId !== "" && !snapshot.envelopes.some((e) => e.value === envelopeId)
		? "Pick one of the envelopes in the list."
		: undefined;
}

/** "" is "not set"; anything else must be the household or one of the people the list offers. */
export function aliasOwnerProblem(snapshot: AliasesSnapshot, owner: string): string | undefined {
	return owner !== "" && owner !== HOUSEHOLD && !snapshot.people.some((p) => p.value === owner)
		? "Pick one of the people in the list."
		: undefined;
}

/** The table as it would be after saving `row` (replacing the one with the same id, else added at the end). */
export function aliasTableWith(snapshot: AliasesSnapshot, row: AliasRecord): AliasRecord[] {
	const rest = snapshot.aliases.filter((a) => a.id !== row.id);
	return [...rest, row];
}

/** The ids a new row may take: one the page never sends (the Worker makes the real id). */
const DRAFT_ID = "draft";

/** The form as a row would hold it (trimmed, blank choices left out), to check or try it before it is saved. */
export function draftRecord(input: AliasFormInput): AliasRecord {
	return {
		id: input.id ?? DRAFT_ID,
		match: input.match.trim(),
		merchant: input.merchant.trim(),
		...(input.envelopeId === "" ? {} : { envelopeId: input.envelopeId }),
		...(input.owner === "" ? {} : { owner: input.owner }),
		cardPayment: input.cardPayment,
		notes: input.notes.trim(),
	};
}

/**
 * Checks the form against the table before anything is sent: each mistake on its own field (a missing or useless
 * Match, the same words as another row, a missing or useless merchant name, an envelope or owner that isn't offered,
 * text that is too long). A good form comes back as the request to send, with warnings that don't block (a money
 * movement already uses the same words).
 */
export function aliasFormCheck(snapshot: AliasesSnapshot, input: AliasFormInput): AliasFormCheck {
	const errors: Partial<Record<AliasFormField, string>> = {};
	const row = draftRecord(input);

	// One of each: a spelling that reads the same as an earlier one (case, spacing and punctuation ignored) is dropped, so the
	// saved Match never says "A | B | B".
	const seenSpellings = new Set<string>();
	const spellings = row.match
		.split(MATCH_SEPARATOR)
		.map((spelling) => spelling.trim())
		.filter((spelling) => spelling !== "")
		.filter((spelling) => {
			const key = matchWords(spelling).join(" ");
			if (key === "") return true;
			if (seenSpellings.has(key)) return false;
			seenSpellings.add(key);
			return true;
		});
	// Each spelling must be a real name by the same rule a single Match always was.
	const spellingProblems: (NameProblem | undefined)[] =
		spellings.length === 0 ? ["empty"] : spellings.map((spelling) => nameProblem(spelling, snapshot.words));
	const matchWordsText = spellingProblems
		.map((problem) => (problem === undefined ? undefined : matchProblemWords(problem)))
		.find((words) => words !== undefined);
	if (matchWordsText !== undefined) {
		errors.match = matchWordsText;
	} else if (spellings.some((spelling) => spelling.length > ALIAS_MAX_MATCH)) {
		errors.match =
			spellings.length === 1
				? `Keep the Match to ${String(ALIAS_MAX_MATCH)} characters or fewer.`
				: `Keep each spelling in the Match to ${String(ALIAS_MAX_MATCH)} characters or fewer.`;
	} else if (row.match.length > ALIAS_MAX_MATCH_ALL) {
		errors.match = `Keep the Match to ${String(ALIAS_MAX_MATCH_ALL)} characters in all.`;
	} else {
		const keys = aliasSpellingKeys(row.match);
		const clash = snapshot.aliases.find(
			(a) => a.id !== input.id && aliasSpellingKeys(a.match).some((key) => keys.includes(key)),
		);
		if (clash !== undefined) {
			errors.match = `"${clash.match}" already has these words, and it gives ${clash.merchant}. Change that one instead.`;
		}
	}

	const merchantWords = aliasMerchantProblem(snapshot, row.merchant);
	// A row keeps the name it has (an old duplicate can still be edited, and is merged to fix); only a new name must be free.
	const current = input.id === undefined ? undefined : snapshot.aliases.find((a) => a.id === input.id);
	const renamed = current === undefined || aliasNameKey(current.merchant) !== aliasNameKey(row.merchant);
	const sameName =
		merchantWords === undefined && renamed
			? aliasNameClash(snapshot.aliases, row.merchant, input.id)
			: undefined;
	if (merchantWords !== undefined) errors.merchant = merchantWords;
	else if (sameName !== undefined) errors.merchant = aliasNameClashWords(sameName);
	const envelopeWords = aliasEnvelopeProblem(snapshot, input.envelopeId);
	if (envelopeWords !== undefined) errors.envelope = envelopeWords;
	const ownerWords = aliasOwnerProblem(snapshot, input.owner);
	if (ownerWords !== undefined) errors.owner = ownerWords;
	if (row.notes.length > ALIAS_MAX_NOTES) {
		errors.notes = `Keep the notes to ${String(ALIAS_MAX_NOTES)} characters or fewer.`;
	}

	const first = firstField(errors);
	if (first !== undefined) return { ok: false, errors, first };

	const warnings: string[] = [];
	if (movementOverlap(snapshot, row.match)) {
		warnings.push("A money movement uses these same words, so it wins for every line that fits both.");
	}
	const request: AliasSaveRequest = {
		...(input.id === undefined ? {} : { id: input.id }),
		// The spellings, tidied: one space round each bar, no empty one.
		match: spellings.join(` ${MATCH_SEPARATOR} `),
		merchant: row.merchant,
		...(row.envelopeId === undefined ? {} : { envelopeId: row.envelopeId }),
		...(row.owner === undefined ? {} : { owner: row.owner }),
		cardPayment: row.cardPayment === true,
		notes: row.notes,
	};
	return { ok: true, request, warnings };
}

// ---------------------------------------------------------------------------------------------------------------
// What a Match catches
// ---------------------------------------------------------------------------------------------------------------

/** What happens to a line that the draft's words fit, once the draft is saved. */
export type CatchOutcome =
	/** The draft decides it. */
	| "wins"
	/** Another alias has longer words and keeps it. */
	| "other"
	/** Aliases for different merchants tie, so reconcile guesses nothing. */
	| "tie"
	/** A money movement uses words that fit and wins. */
	| "movement";

/** One recent bank line the drafted words fit, with what it becomes now and after the save. */
export interface CatchLine {
	readonly text: string;
	readonly amountText: string;
	/** The line's signed cents: the page draws the amount red or green from it (MR-160). */
	readonly amountCents: number;
	readonly outcome: CatchOutcome;
	/** The outcome in words: "Becomes <merchant>." / "Another alias wins: <merchant>." ... */
	readonly outcomeText: string;
	/** True when saving changes what this line becomes (it is read as something else today). */
	readonly changes: boolean;
	/** What the line becomes today, before the save: an alias's merchant, a movement, or the line's own merchant part. */
	readonly todayText: string;
}

/** The "what it catches" preview for a drafted alias, so the admin sees its effect before saving. */
export interface CatchReport {
	/** The first CATCH_LIST_LIMIT lines the words fit, in the order the lines came. */
	readonly lines: readonly CatchLine[];
	/** How many lines the words fit in all (may be more than `lines`). */
	readonly caught: number;
	/** How many lines the draft decides (`wins`). */
	readonly wins: number;
	/** How many of those are read as something else today. */
	readonly changed: number;
	/** The whole answer in one sentence, for a status box. */
	readonly summary: string;
}

const NOTHING_TYPED = "Type the words to see which recent lines they catch.";

/** What a line is read as with this table: the movement, the alias's merchant, or the line's own merchant part. */
function readAs(
	snapshot: AliasesSnapshot,
	rows: readonly AliasRow[],
	line: SampleLine,
): { readonly text: string; readonly key: string } {
	const read = matchLine(line.text, line.amountCents, rows, snapshot.movements, snapshot.words);
	if (read.kind === "movement")
		return { text: `money movement: ${read.movement}`, key: `m:${read.movement}` };
	if (read.tied !== undefined) return { text: "no answer (two aliases tie)", key: "tie" };
	return { text: read.merchant, key: `a:${canonicalKey(read.merchant)}` };
}

/**
 * Which of the recent lines a Match would catch, and what each would become once it is saved: the draft goes into
 * the table (replacing the row being edited) and every line is read by `matchLine` twice, with the table as saved and
 * as it would be. A line the draft's words don't fit is left out. Only the form's Match, merchant and envelope
 * matter here; the form need not be valid, so a person can look while typing.
 */
export function aliasCatches(snapshot: AliasesSnapshot, input: AliasFormInput): CatchReport {
	const row = draftRecord(input);
	if (matchWords(row.match).length === 0) {
		return { lines: [], caught: 0, wins: 0, changed: 0, summary: NOTHING_TYPED };
	}
	const today = aliasRowsInUse(snapshot);
	const after = aliasTableWith({ ...snapshot, aliases: today }, row);
	const draft = after.find((a) => a.id === row.id) ?? row;
	const out: CatchLine[] = [];
	let caught = 0;
	let wins = 0;
	let changed = 0;
	for (const line of snapshot.lines) {
		// Does the draft's own Match fit this line at all? Ask with the draft alone.
		const alone = matchLine(line.text, line.amountCents, [draft], [], snapshot.words);
		if (alone.kind !== "merchant" || alone.alias === undefined) continue;
		const now = matchLine(line.text, line.amountCents, after, snapshot.movements, snapshot.words);
		let outcome: CatchOutcome;
		let outcomeText: string;
		if (now.kind === "movement") {
			outcome = "movement";
			outcomeText = `A money movement wins: ${now.movement}.`;
		} else if (now.tied !== undefined) {
			outcome = "tie";
			outcomeText = "Tied with another alias for a different merchant, so nothing is guessed.";
		} else if (canonicalKey(now.merchant) === canonicalKey(draft.merchant) && now.alias !== undefined) {
			outcome = "wins";
			outcomeText = `Becomes ${draft.merchant}.`;
		} else {
			outcome = "other";
			outcomeText = `Another alias wins: ${now.merchant}.`;
		}
		const before = readAs(snapshot, today, line);
		const result = readAs(snapshot, after, line);
		const isChange = before.key !== result.key;
		caught += 1;
		if (outcome === "wins") {
			wins += 1;
			if (isChange) changed += 1;
		}
		if (out.length < CATCH_LIST_LIMIT) {
			out.push({
				text: line.text,
				amountText: signedMoney(line.amountCents).text,
				amountCents: line.amountCents,
				outcome,
				outcomeText,
				changes: isChange,
				todayText: before.text,
			});
		}
	}
	const total = snapshot.lines.length;
	const summary =
		total === 0
			? "There are no recent lines to compare."
			: caught === 0
				? `These words catch none of the ${plural(total, "recent line", "recent lines")}.`
				: `These words fit ${String(caught)} of ${plural(total, "recent line", "recent lines")}; ${String(wins)} would become ${draft.merchant}${changed > 0 ? ` (${String(changed)} read differently today)` : ""}.`;
	return { lines: out, caught, wins, changed, summary };
}

// ---------------------------------------------------------------------------------------------------------------
// Try a bank line
// ---------------------------------------------------------------------------------------------------------------

/** A bank line typed into the "try a line" box. */
export interface TryLineInput {
	readonly text: string;
	/** True when the line is money coming in (a refund, a deposit): only a money movement cares which way it goes. */
	readonly moneyIn: boolean;
}

/** What a typed line would be read as today: an alias, a money movement, a tie, or nothing. */
export type TryLineResult =
	| { readonly kind: "empty"; readonly text: string }
	| {
			readonly kind: "alias";
			readonly text: string;
			readonly merchant: string;
			readonly envelopeLabel: string;
			readonly ownerLabel: string;
			readonly cardPayment: boolean;
			/** The alias row that decided it. */
			readonly aliasId: string;
	  }
	| { readonly kind: "movement"; readonly text: string; readonly movement: string }
	| { readonly kind: "tie"; readonly text: string; readonly candidates: readonly string[] }
	| { readonly kind: "none"; readonly text: string; readonly name: string };

/** Pasted into "Try a bank line": what the table would do with it, the way reconcile reads a line. */
export function tryLine(snapshot: AliasesSnapshot, input: TryLineInput): TryLineResult {
	const text = input.text.trim();
	if (matchWords(text).length === 0) {
		return { kind: "empty", text: "Paste a bank line to see what the aliases make of it." };
	}
	const rows = aliasRowsInUse(snapshot);
	// Only the sign matters, and only to the money movements.
	const cents = input.moneyIn ? 1 : -1;
	const read = matchLine(text, cents, rows, snapshot.movements, snapshot.words);
	if (read.kind === "movement") {
		return { kind: "movement", text: `A money movement: ${read.movement}.`, movement: read.movement };
	}
	if (read.tied !== undefined) {
		const candidates = [...new Set(read.tied.map((r) => r.merchant))];
		return {
			kind: "tie",
			text: `Two aliases tie for different merchants (${candidates.join(", ")}), so nothing is guessed. Make one Match longer.`,
			candidates,
		};
	}
	const alias = read.alias === undefined ? undefined : rows.find((r) => r === read.alias);
	if (alias === undefined) {
		return {
			kind: "none",
			text: `No alias fits. Reconcile would name it "${read.merchant}".`,
			name: read.merchant,
		};
	}
	const views = aliasesPage(snapshot).rows.find((r) => r.id === alias.id);
	return {
		kind: "alias",
		text: `${alias.merchant}, from the alias "${alias.match}".`,
		merchant: alias.merchant,
		envelopeLabel: views?.envelopeLabel ?? NO_ENVELOPE_LABEL,
		ownerLabel: views?.ownerLabel ?? NO_OWNER_LABEL,
		cardPayment: alias.cardPayment === true,
		aliasId: alias.id,
	};
}
