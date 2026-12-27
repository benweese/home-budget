/**
 * The Money movements page (MR-122): the admin's list of "bank words -> movement kind for money in, movement kind for money
 * out". Pure: a plain-JSON {@link MovementsSnapshot} comes in, the page's words and checks go out, and a good form comes back
 * as the request to send. Nothing here reads or writes a database; the Worker runs the same checks again on its own rows
 * before it writes.
 *
 * The kinds are fixed in code (`MOVEMENT_KINDS`); only the words that mean them are edited. The matching itself is not here:
 * it is `matchLine` / `movementFor`, the same code reconcile uses, so what the page says a line is, is what the rules say.
 * The page only asks them, with the table as it is and as it would be after a save.
 */

import {
	aliasSpellingKeys,
	matchLine,
	matchWords,
	movementFor,
	wordsMatch,
	MOVEMENT_KINDS,
} from "./matching.ts";
import type { AliasRow, BankLineWords, MatchResult, MovementKind, MovementRow } from "./matching.ts";
import { canonicalKey, nameProblem } from "./merchants.ts";
import { signedMoney } from "./format.ts";
import type { AliasChoice, SampleLine } from "./aliases-page.ts";
import { stripNoteTags } from "./tags.ts";

/** Longest Match the page takes (the Worker enforces the same). */
export const MOVEMENT_MAX_MATCH = 80;

/** Most lines the "what it catches" list shows; the count says how many there were. */
export const MOVEMENT_CATCH_LIST_LIMIT = 25;

/** The one kind that is for money going out only, and names a person. */
export const ALLOWANCE: MovementKind = "allowance";

/** A kind's name on screen: its words with a capital first ("Mortgage borrow"). */
export function movementLabel(kind: MovementKind): string {
	return kind.charAt(0).toUpperCase() + kind.slice(1);
}

/** One saved Money movements row: core's {@link MovementRow} plus the row's own id. */
export interface MovementRecord extends MovementRow {
	readonly id: string;
}

/** An alias as far as this page needs it: its words and the merchant it gives. */
export interface MovementAliasWords {
	readonly match: string;
	readonly merchant: string;
}

/**
 * A recent line as this page reads it: `text` is the note without its `#tags` (how reconcile pairs a note and reads an alias),
 * `note` the whole note with them, when it has any. A money movement reads the whole note, so a Match typed as `#cousin` (or
 * `cousin`) catches a note tagged `#cousin`, and never `#cousins` (MR-134).
 */
export interface MovementLine extends SampleLine {
	readonly note?: string;
}

/**
 * Everything the page reads. `movements` is the active table (a removed, archived row is not in it and never matches),
 * `people` everyone an allowance may be for, `aliases` the active aliases (only to warn about shared words and to say which
 * lines an alias names today), `lines` the recent bank lines to compare.
 */
export interface MovementsSnapshot {
	readonly movements: readonly MovementRecord[];
	readonly people: readonly AliasChoice[];
	readonly aliases: readonly MovementAliasWords[];
	readonly words: BankLineWords;
	readonly lines: readonly MovementLine[];
}

/** "Not used for money in": a movement row may leave a direction empty. */
export const NO_MONEY_IN_LABEL = "Not used for money in";
/** The choice for a row that only reads money coming in. */
export const NO_MONEY_OUT_LABEL = "Not used for money out";
/** The empty choice of the person select. */
export const NO_PERSON_LABEL = "Pick a person";

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** Plain code-unit order: the same on every device, never the browser's locale. */
function compareText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

const matchKey = (match: string): string => matchWords(match).join(" ");

/** The kinds as dropdown choices. Money in can't be an allowance (it only goes out). */
function kindChoices(none: string, withAllowance: boolean): AliasChoice[] {
	return [
		{ value: "", label: none },
		...MOVEMENT_KINDS.filter((kind) => withAllowance || kind !== ALLOWANCE).map((kind) => ({
			value: kind,
			label: movementLabel(kind),
		})),
	];
}

// ---------------------------------------------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------------------------------------------

/** One row of the list, in words. */
export interface MovementRowView {
	readonly id: string;
	readonly match: string;
	/** "Mortgage borrow", or "Not used" when the row has no kind for money in. */
	readonly moneyInLabel: string;
	readonly moneyOutLabel: string;
	/** The person an allowance is for, or an empty string. */
	readonly personLabel: string;
	/** True when the row is an allowance (the person is part of it). */
	readonly allowance: boolean;
	/** Plain-words problems and warnings (a duplicate Match, an allowance with no person, an alias with the same words). Empty = fine. */
	readonly problems: readonly string[];
	/** How many of the recent lines this row decides, in words. */
	readonly catchesText: string;
}

/** The admin's Money movements page in words (MR-122). */
export interface MovementsPage {
	readonly rows: readonly MovementRowView[];
	/** "7 money movements." / "1 money movement." / "No money movements yet." and, with a filter, "Showing 2 of 7." */
	readonly countText: string;
	/** "2 need fixing." or an empty string. */
	readonly problemText: string;
	/** True when the table has no rows at all (the empty state), whatever the filter. */
	readonly empty: boolean;
	/** True when a filter hides every row (a different empty state). */
	readonly noneShown: boolean;
	readonly moneyInChoices: readonly AliasChoice[];
	readonly moneyOutChoices: readonly AliasChoice[];
	readonly personChoices: readonly AliasChoice[];
}

/** What is wrong with each row, by index: no Match, no kind, an allowance with no person (or a person on another kind), a repeated Match. */
function problemsByRow(snapshot: MovementsSnapshot): Map<number, string[]> {
	const problems = new Map<number, string[]>();
	const add = (i: number, text: string): void => {
		problems.set(i, [...(problems.get(i) ?? []), text]);
	};
	const personIds = snapshot.people.map((p) => p.value);
	const first = new Map<string, number>();
	snapshot.movements.forEach((row, i) => {
		const key = matchKey(row.match);
		if (key === "") add(i, "needs a Match");
		if (row.moneyIn === undefined && row.moneyOut === undefined)
			add(i, "needs a kind for money in or money out");
		if (row.moneyIn === ALLOWANCE) add(i, "an allowance is for money going out only");
		const allowance = row.moneyOut === ALLOWANCE || row.moneyIn === ALLOWANCE;
		if (allowance && (row.personId === undefined || !personIds.includes(row.personId))) {
			add(i, "an allowance needs the person it's for");
		}
		if (!allowance && row.personId !== undefined) add(i, "only an allowance names a person");
		if (key !== "") {
			const seen = first.get(key);
			if (seen === undefined) first.set(key, i);
			else add(i, `same words as "${snapshot.movements.at(seen)?.match ?? ""}"`);
		}
	});
	return problems;
}

/** What the table needs to be read as the matching code reads it: rows only, problem rows left out. */
function workingRows(snapshot: MovementsSnapshot): MovementRecord[] {
	const problems = problemsByRow(snapshot);
	return snapshot.movements.filter((_, i) => !problems.has(i));
}

/**
 * The aliases with one spelling that is these words, so a line that fits both is a movement and the alias never gets it. An
 * alias's Match may hold several spellings split by "|" (MR-200): the words match when they equal one spelling, never when they
 * equal all of them run together.
 */
function sameWordsAliases(snapshot: MovementsSnapshot, match: string): MovementAliasWords[] {
	const key = matchKey(match);
	return key === "" ? [] : snapshot.aliases.filter((a) => aliasSpellingKeys(a.match).includes(key));
}

/** How many recent lines each row decides (by id): the row `movementFor` picks for the line's direction. */
function winCounts(snapshot: MovementsSnapshot): Map<string, number> {
	const rows = workingRows(snapshot);
	const wins = new Map<string, number>();
	for (const line of snapshot.lines) {
		const found = movementFor(line.text, line.amountCents, rows);
		if (found === undefined) continue;
		const id = rows.find((r) => r === found.row)?.id;
		if (id !== undefined) wins.set(id, (wins.get(id) ?? 0) + 1);
	}
	return wins;
}

const NOT_USED = "Not used";

/**
 * The page's list. `filter` narrows it to rows whose Match, kinds or person contain the typed words (ignoring case and
 * punctuation); the counts and the "need fixing" line always cover the whole table, so a filter never hides a problem.
 */
export function movementsPage(snapshot: MovementsSnapshot, filter = ""): MovementsPage {
	const problems = problemsByRow(snapshot);
	const wins = winCounts(snapshot);
	const total = snapshot.lines.length;
	const views: MovementRowView[] = snapshot.movements.map((m, i) => {
		const own = (problems.get(i) ?? []).map((p) => p);
		for (const alias of sameWordsAliases(snapshot, m.match)) {
			own.push(
				`An alias ("${alias.match}", ${alias.merchant}) uses the same words, so this money movement wins for every line that fits both`,
			);
		}
		const n = wins.get(m.id) ?? 0;
		const personName =
			m.personId === undefined
				? ""
				: (snapshot.people.find((p) => p.value === m.personId)?.label ?? "Someone who isn't listed");
		return {
			id: m.id,
			match: m.match,
			moneyInLabel: m.moneyIn === undefined ? NOT_USED : movementLabel(m.moneyIn),
			moneyOutLabel: m.moneyOut === undefined ? NOT_USED : movementLabel(m.moneyOut),
			personLabel: personName,
			allowance: m.moneyOut === ALLOWANCE || m.moneyIn === ALLOWANCE,
			problems: own,
			catchesText:
				total === 0
					? "No recent lines to compare."
					: n === 0
						? "Decides none of the recent lines."
						: `Decides ${String(n)} of ${plural(total, "recent line", "recent lines")}.`,
		};
	});
	views.sort((x, y) => compareText(canonicalKey(x.match), canonicalKey(y.match)) || compareText(x.id, y.id));
	const words = matchWords(filter);
	const shown =
		words.length === 0
			? views
			: views.filter((v) => {
					const hay = matchWords(`${v.match} ${v.moneyInLabel} ${v.moneyOutLabel} ${v.personLabel}`);
					return words.every((w) => hay.some((h) => h.includes(w)));
				});
	const fixing = views.filter((v) => v.problems.length > 0).length;
	const countText =
		views.length === 0
			? "No money movements yet."
			: words.length === 0
				? `${plural(views.length, "money movement", "money movements")}.`
				: `Showing ${String(shown.length)} of ${String(views.length)}.`;
	return {
		rows: shown,
		countText,
		problemText: fixing === 0 ? "" : `${String(fixing)} ${fixing === 1 ? "needs" : "need"} fixing.`,
		empty: views.length === 0,
		noneShown: views.length > 0 && shown.length === 0,
		moneyInChoices: kindChoices(NO_MONEY_IN_LABEL, false),
		moneyOutChoices: kindChoices(NO_MONEY_OUT_LABEL, true),
		personChoices: [{ value: "", label: NO_PERSON_LABEL }, ...snapshot.people],
	};
}

// ---------------------------------------------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------------------------------------------

/** A field of the movement form. */
export type MovementFormField = "match" | "moneyIn" | "moneyOut" | "person";

/** What the person picked and typed. "" in a dropdown is "none". `id` is set when editing a row. */
export interface MovementFormInput {
	readonly id?: string;
	readonly match: string;
	readonly moneyIn: string;
	readonly moneyOut: string;
	readonly personId: string;
}

/** The write: the row's fields, trimmed, with nothing for "none". `id` names the row to change (none = a new row). */
export interface MovementSaveRequest {
	readonly id?: string;
	readonly match: string;
	readonly moneyIn?: MovementKind;
	readonly moneyOut?: MovementKind;
	readonly personId?: string;
}

/** A row ready to save (with warnings that don't block), or what to fix. */
export type MovementFormCheck =
	| { readonly ok: true; readonly request: MovementSaveRequest; readonly warnings: readonly string[] }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<MovementFormField, string>>>;
			/** The first field to fix, in the order the form shows them. */
			readonly first: MovementFormField;
	  };

/** The fields in the order the form shows them. */
export const MOVEMENT_FORM_FIELDS = [
	"match",
	"moneyIn",
	"moneyOut",
	"person",
] as const satisfies readonly MovementFormField[];

function firstField(
	errors: Readonly<Partial<Record<MovementFormField, string>>>,
): MovementFormField | undefined {
	if (errors.match !== undefined) return "match";
	if (errors.moneyIn !== undefined) return "moneyIn";
	if (errors.moneyOut !== undefined) return "moneyOut";
	return errors.person === undefined ? undefined : "person";
}

const kindOf = (value: string): MovementKind | undefined => MOVEMENT_KINDS.find((kind) => kind === value);

/** What is wrong with a Match, in words, or undefined when it is fine: it must hold words a bank line can have. */
function matchProblemWords(match: string, words: BankLineWords): string | undefined {
	switch (nameProblem(match, words)) {
		case undefined:
		case "digits only":
			return undefined;
		case "empty":
			return "Enter the words the bank or the note shows for this movement.";
		case "joining words only":
			return "Those words are in too many lines. Add the words that say what it is.";
		case "boilerplate only":
			return "Those are the bank's own words, and every line has them. Add the words that say what it is.";
		case "one letter":
			return "One letter would catch almost every line. Enter more words.";
	}
}

/** The draft as a record: the id it has (a new row has none until it is saved). */
const DRAFT_ID = "draft";

function draftRecord(input: MovementFormInput): MovementRecord {
	const moneyIn = kindOf(input.moneyIn);
	const moneyOut = kindOf(input.moneyOut);
	const person = input.personId.trim();
	return {
		id: input.id ?? DRAFT_ID,
		match: input.match.trim(),
		...(moneyIn === undefined ? {} : { moneyIn }),
		...(moneyOut === undefined ? {} : { moneyOut }),
		...(person === "" ? {} : { personId: person }),
	};
}

/** The table as it would be after saving `row` (replacing the one with the same id, else added at the end). */
function withRow(rows: readonly MovementRecord[], row: MovementRecord): MovementRecord[] {
	return [...rows.filter((r) => r.id !== row.id), row];
}

/** A line's direction for a movement: the kind this row has for it, if any. A line of 0 has no direction: the caller sets it aside before using the answer. */
function kindForLine(row: MovementRow, amountCents: number): MovementKind | undefined {
	return amountCents > 0 ? row.moneyIn : row.moneyOut;
}

/** How a row's kinds read in a sentence: "money in: Savings in; money out: Savings out". */
function kindsText(row: MovementRow): string {
	const parts = [
		...(row.moneyIn === undefined ? [] : [`money in: ${movementLabel(row.moneyIn)}`]),
		...(row.moneyOut === undefined ? [] : [`money out: ${movementLabel(row.moneyOut)}`]),
	];
	return parts.join("; ");
}

/**
 * Checks the form against the table before anything is sent: each mistake on its own field (no useful Match, the same words
 * as another row, no kind at all, an allowance for money in, an allowance without a person from the list, a person on another
 * kind, a Match that is too long). A good form comes back as the request to send, with warnings that don't block: an alias
 * already uses the same words, or recent lines an alias names today would become money movements.
 */
export function movementFormCheck(snapshot: MovementsSnapshot, input: MovementFormInput): MovementFormCheck {
	const errors: Partial<Record<MovementFormField, string>> = {};
	const row = draftRecord(input);

	const matchWordsProblem = matchProblemWords(row.match, snapshot.words);
	if (matchWordsProblem !== undefined) {
		errors.match = matchWordsProblem;
	} else if (row.match.length > MOVEMENT_MAX_MATCH) {
		errors.match = `Keep the Match to ${String(MOVEMENT_MAX_MATCH)} characters or fewer.`;
	} else {
		const key = matchKey(row.match);
		const clash = snapshot.movements.find((m) => m.id !== input.id && matchKey(m.match) === key);
		if (clash !== undefined) {
			const kinds = kindsText(clash);
			errors.match = `"${clash.match}" already has these words${kinds === "" ? "" : ` (${kinds})`}. Change that one instead.`;
		}
	}

	if (input.moneyIn !== "" && kindOf(input.moneyIn) === undefined) {
		errors.moneyIn = "Pick one of the kinds in the list.";
	} else if (row.moneyIn === ALLOWANCE) {
		errors.moneyIn = "An allowance is for money going out only. Pick it for money out.";
	}
	if (input.moneyOut !== "" && kindOf(input.moneyOut) === undefined) {
		errors.moneyOut = "Pick one of the kinds in the list.";
	}
	if (
		errors.moneyIn === undefined &&
		errors.moneyOut === undefined &&
		row.moneyIn === undefined &&
		row.moneyOut === undefined
	) {
		errors.moneyIn = "Pick a kind for money in, for money out, or for both.";
	}

	if (row.moneyOut === ALLOWANCE) {
		if (row.personId === undefined) errors.person = "Pick the person this allowance is for.";
		else if (!snapshot.people.some((p) => p.value === row.personId)) {
			errors.person = "Pick one of the people in the list.";
		}
	} else if (row.personId !== undefined) {
		errors.person = "Only an allowance is for a person. Clear this, or pick Allowance for money out.";
	}

	const first = firstField(errors);
	if (first !== undefined) return { ok: false, errors, first };

	const warnings: string[] = [];
	for (const alias of sameWordsAliases(snapshot, row.match)) {
		warnings.push(
			`An alias ("${alias.match}") already uses these words and gives ${alias.merchant}. A money movement wins for every line that fits both, so the alias stops getting those lines.`,
		);
	}
	const named = movementCatches(snapshot, input).named;
	if (named > 0) {
		warnings.push(
			`${plural(named, "recent line is", "recent lines are")} named by an alias today. Saving makes ${named === 1 ? "it a money movement" : "them money movements"}.`,
		);
	}
	const request: MovementSaveRequest = {
		...(input.id === undefined ? {} : { id: input.id }),
		match: row.match,
		...(row.moneyIn === undefined ? {} : { moneyIn: row.moneyIn }),
		...(row.moneyOut === undefined ? {} : { moneyOut: row.moneyOut }),
		...(row.personId === undefined ? {} : { personId: row.personId }),
	};
	return { ok: true, request, warnings };
}

// ---------------------------------------------------------------------------------------------------------------
// What a Match catches
// ---------------------------------------------------------------------------------------------------------------

/** What happens to a line that the draft's words fit, once the draft is saved. */
export type MovementCatchOutcome =
	/** The draft decides it. */
	| "wins"
	/** Another movement has longer words and keeps it. */
	| "other"
	/** The words fit, but the draft has no kind for the way this line's money goes. */
	| "wrongWay"
	/** The line has no amount, so it has no direction. */
	| "noDirection";

/** A bank line the typed words fit, and what saving would do to it. */
export interface MovementCatchLine {
	readonly text: string;
	readonly amountText: string;
	/** The line's signed cents: the page draws the amount red or green from it (MR-160). */
	readonly amountCents: number;
	readonly outcome: MovementCatchOutcome;
	/** The outcome in words: "Becomes Savings in." / "Another money movement wins: ..." */
	readonly outcomeText: string;
	/** True when saving changes what this line is read as. */
	readonly changes: boolean;
	/** What the line is read as today, before the save: a movement, an alias's merchant, or the line's own merchant part. */
	readonly todayText: string;
}

/** What the draft words would catch, shown before saving. */
export interface MovementCatchReport {
	/** The first MOVEMENT_CATCH_LIST_LIMIT lines the words fit, in the order the lines came. */
	readonly lines: readonly MovementCatchLine[];
	/** How many lines the words fit in all (may be more than `lines`). */
	readonly caught: number;
	/** How many lines the draft decides (`wins`). */
	readonly wins: number;
	/** How many of those are read as something else today. */
	readonly changed: number;
	/** How many of those an alias names today (they become money movements: the warning). */
	readonly named: number;
	/** The whole answer in one sentence, for a status box. */
	readonly summary: string;
}

const NOTHING_TYPED = "Type the words to see which recent lines they catch.";

/**
 * Reads a line the way reconcile reads a note: a money movement reads the whole note (its `#tags` count as words), an alias
 * reads the text without them. Both come from core's `movementFor` / `matchLine`; nothing here decides a match.
 */
function readNote(
	text: string,
	note: string,
	amountCents: number,
	aliases: readonly AliasRow[],
	rows: readonly MovementRow[],
	words: BankLineWords,
): MatchResult {
	const tagged = movementFor(note, amountCents, rows);
	return tagged ? { kind: "movement", ...tagged } : matchLine(text, amountCents, aliases, rows, words);
}

/** What a line is read as with this table: the movement, the alias's merchant, or the line's own merchant part. */
function readAs(
	snapshot: MovementsSnapshot,
	rows: readonly MovementRecord[],
	line: MovementLine,
): { readonly text: string; readonly key: string; readonly alias: boolean } {
	const aliases: AliasRow[] = snapshot.aliases.map((a) => ({ match: a.match, merchant: a.merchant }));
	const read = readNote(line.text, line.note ?? line.text, line.amountCents, aliases, rows, snapshot.words);
	if (read.kind === "movement") {
		return {
			text: `money movement: ${movementLabel(read.movement)}`,
			key: `m:${read.movement}`,
			alias: false,
		};
	}
	if (read.tied !== undefined) return { text: "no answer (two aliases tie)", key: "tie", alias: false };
	return { text: read.merchant, key: `a:${canonicalKey(read.merchant)}`, alias: read.alias !== undefined };
}

/**
 * Which of the recent lines a Match would catch, and what each would become once it is saved: the draft goes into the table
 * (replacing the row being edited) and every line is read by `matchLine` twice, with the table as saved and as it would be.
 * A line the draft's words don't fit is left out. The form need not be valid, so a person can look while typing.
 */
export function movementCatches(snapshot: MovementsSnapshot, input: MovementFormInput): MovementCatchReport {
	const draft = draftRecord(input);
	const draftWords = matchWords(draft.match);
	if (draftWords.length === 0) {
		return { lines: [], caught: 0, wins: 0, changed: 0, named: 0, summary: NOTHING_TYPED };
	}
	const today = workingRows(snapshot);
	const after = withRow(today, draft);
	const out: MovementCatchLine[] = [];
	let caught = 0;
	let wins = 0;
	let changed = 0;
	let named = 0;
	for (const line of snapshot.lines) {
		const note = line.note ?? line.text;
		if (!wordsMatch(draftWords, matchWords(note), false)) continue;
		const mine = kindForLine(draft, line.amountCents);
		let outcome: MovementCatchOutcome;
		let outcomeText: string;
		const found = mine === undefined ? undefined : movementFor(note, line.amountCents, after);
		if (line.amountCents === 0) {
			outcome = "noDirection";
			outcomeText = "A line with no amount has no direction, so no money movement reads it.";
		} else if (mine === undefined) {
			outcome = "wrongWay";
			outcomeText = `These words fit, but this row has no kind for money ${line.amountCents > 0 ? "coming in" : "going out"}.`;
		} else if (found !== undefined && found.row === draft) {
			outcome = "wins";
			outcomeText = `Becomes ${movementLabel(mine)}.`;
		} else {
			outcome = "other";
			outcomeText =
				found === undefined
					? "No money movement reads it."
					: `Another money movement wins: ${movementLabel(found.movement)} (from "${found.row.match}").`;
		}
		const before = readAs(snapshot, today, line);
		const result = readAs(snapshot, after, line);
		const isChange = before.key !== result.key;
		caught += 1;
		if (outcome === "wins") {
			wins += 1;
			if (isChange) changed += 1;
			if (before.alias) named += 1;
		}
		if (out.length < MOVEMENT_CATCH_LIST_LIMIT) {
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
				: `These words fit ${String(caught)} of ${plural(total, "recent line", "recent lines")}; ${String(wins)} would become ${wins === 1 ? "a money movement" : "money movements"}${named > 0 ? ` (${String(named)} named by an alias today)` : ""}.`;
	return { lines: out, caught, wins, changed, named, summary };
}

// ---------------------------------------------------------------------------------------------------------------
// Try a bank line
// ---------------------------------------------------------------------------------------------------------------

/** A bank line typed in to see how it is read. */
export interface MovementTryInput {
	readonly text: string;
	/** True when the line is money coming in. A money movement reads the way the money goes. */
	readonly moneyIn: boolean;
}

/** What the rules make of a typed line: a movement, an alias, or neither. */
export type MovementTryResult =
	| { readonly kind: "empty"; readonly text: string }
	| {
			readonly kind: "movement";
			readonly text: string;
			readonly movement: MovementKind;
			/** The row that decided it. */
			readonly rowId: string;
			/** The alias that fits the same line (the movement wins), or undefined. */
			readonly alias?: string;
	  }
	| {
			readonly kind: "alias";
			readonly text: string;
			readonly merchant: string;
	  }
	| { readonly kind: "none"; readonly text: string };

/** Pasted into "Try a bank line": what the table would do with it, the way reconcile reads a line. */
export function movementTryLine(snapshot: MovementsSnapshot, input: MovementTryInput): MovementTryResult {
	const text = input.text.trim();
	if (matchWords(text).length === 0) {
		return { kind: "empty", text: "Paste a bank line to see what the money movements make of it." };
	}
	const rows = workingRows(snapshot);
	// Only the sign matters to a money movement.
	const cents = input.moneyIn ? 1 : -1;
	const aliases: AliasRow[] = snapshot.aliases.map((a) => ({ match: a.match, merchant: a.merchant }));
	// A pasted note may carry `#tags`: a money movement reads them as words, an alias reads the note without them.
	const plain = stripNoteTags(text);
	const read = readNote(plain, text, cents, aliases, rows, snapshot.words);
	if (read.kind === "movement") {
		const rowId = rows.find((r) => r === read.row)?.id ?? "";
		const alsoRead = matchLine(plain, cents, aliases, [], snapshot.words);
		const alias =
			alsoRead.kind === "merchant" && alsoRead.alias !== undefined ? alsoRead.alias.merchant : undefined;
		return {
			kind: "movement",
			text: `${movementLabel(read.movement)}, from the words "${read.row.match}".${alias === undefined ? "" : ` An alias (${alias}) fits too, and the money movement wins.`}`,
			movement: read.movement,
			rowId,
			...(alias === undefined ? {} : { alias }),
		};
	}
	if (read.alias !== undefined) {
		return {
			kind: "alias",
			text: `No money movement fits, so an alias names it: ${read.alias.merchant}.`,
			merchant: read.alias.merchant,
		};
	}
	return {
		kind: "none",
		text: `No money movement fits${input.moneyIn ? " money coming in" : " money going out"}. It is an ordinary line.`,
	};
}
