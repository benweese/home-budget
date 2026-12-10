/**
 * Matching a note or a bank line to a merchant or a money movement. Two tables, both edited by the admin:
 * **Aliases** (Match → canonical merchant, default envelope, default owner) and **Money movements** (Match → the
 * movement kind for money in and for money out). Bank lines are read with the household's bank-line words.
 * Every word comes from those tables and settings; code holds only how matching works and the fixed movement
 * kinds.
 */

import { daysBetween, isIsoDate, type IsoDate } from "./dates.ts";
import type { OwnerId } from "./owners.ts";

/** Money moving between the household's own pots or people. The list is fixed; only labels change. */
export type MovementKind =
	| "mortgage borrow"
	| "mortgage payback"
	| "savings in"
	| "savings out"
	| "hobby transfer"
	| "trust return"
	| "family loan in"
	| "family loan payback"
	| "allowance";

export const MOVEMENT_KINDS: readonly MovementKind[] = [
	"mortgage borrow",
	"mortgage payback",
	"savings in",
	"savings out",
	"hobby transfer",
	"trust return",
	"family loan in",
	"family loan payback",
	"allowance",
];

/** One Aliases row. */
export interface AliasRow {
	readonly match: string;
	readonly merchant: string;
	readonly envelopeId?: string;
	readonly owner?: OwnerId;
	/** A payment to a household credit card (owned by the household by the card rules). */
	readonly cardPayment?: boolean;
	/** The amount is different every time (a grocery chain): Reconcile expects it to vary and the app tracks it (MR-210). Absent = false. */
	readonly varies?: boolean;
}

/** One Money movements row: the kind for money in and for money out (either may be missing). */
export interface MovementRow {
	readonly match: string;
	readonly moneyIn?: MovementKind;
	readonly moneyOut?: MovementKind;
	/** For an allowance: the person it's for. */
	readonly personId?: string;
}

/** The household's bank-line words (settings), compared ignoring case. */
export interface BankLineWords {
	/** A virtual-card charge reads "<start> <merchant> <marker> …". */
	readonly virtualCard: { readonly start: string; readonly marker: string };
	/** Phrases that open a debit-card line, each followed by the purchase date MM/DD, then the merchant. */
	readonly debitLeads: readonly string[];
	/** The word before a card's last four digits at the end of a line ("<word> 1234"). */
	readonly cardWord: string;
	/** Place codes (such as state codes) that end a debit line's merchant part. */
	readonly placeCodes: readonly string[];
	/** Words that mark a transfer between the household's own accounts ("transfer"). */
	readonly transferWords: readonly string[];
}

/** The bank shortens merchant names; a last word this long may stand for the start of an alias word. */
const PREFIX_MIN = 3;

/**
 * Text as words for matching: lower case; apostrophes dropped; a hyphen inside a word joins it (`moon-mart` =
 * `moonmart`); `&` becomes `and`; any other punctuation separates words.
 */
export function matchWords(text: string): string[] {
	return text
		.toLowerCase()
		.replace(/['’]/g, "")
		.replace(/([a-z0-9])-(?=[a-z0-9])/g, "$1")
		.replace(/&/g, " and ")
		.split(/[^a-z0-9]+/)
		.filter((w) => w !== "");
}

const tokens = (text: string): string[] =>
	text
		.trim()
		.split(/\s+/)
		.filter((t) => t !== "");
const lettersOf = (token: string): string => token.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The merchant part of a virtual-card charge ("<start> <merchant> <marker> …"), or undefined. */
export function virtualCardMerchant(line: string, words: BankLineWords): string | undefined {
	const t = tokens(line);
	const first = t[0];
	if (first === undefined || lettersOf(first) !== lettersOf(words.virtualCard.start)) return undefined;
	const markerAt = t.findIndex(
		(token, i) => i > 1 && lettersOf(token) === lettersOf(words.virtualCard.marker),
	);
	return markerAt === -1 ? undefined : t.slice(1, markerAt).join(" ");
}

/**
 * The merchant part of a debit-card line ("<lead> MM/DD <merchant> <place / phone / web / ref> … <card word>
 * 1234"), or undefined when the line doesn't open with a debit lead. It ends at the first phone number, web
 * address, reference number, card word, or a place code right before a reference, the card word or the end. When
 * several lead phrases fit, the longest wins.
 */
export function debitMerchant(line: string, words: BankLineWords): string | undefined {
	const t = tokens(line);
	const lower = t.map((x) => x.toLowerCase());
	const lead = words.debitLeads
		.map((phrase) => tokens(phrase.toLowerCase()))
		.filter((phrase) => phrase.length > 0)
		.filter((phrase) => phrase.every((word, i) => lower.at(i) === word))
		.sort((x, y) => y.length - x.length)[0];
	if (!lead || !/^\d{1,2}\/\d{1,2}$/.test(t[lead.length] ?? "")) return undefined;
	const isRef = (x: string | undefined): boolean => x !== undefined && /^[A-Z]?\d{8,}$/.test(x);
	const isCardWord = (x: string | undefined): boolean => x?.toLowerCase() === words.cardWord.toLowerCase();
	const places = new Set(words.placeCodes.map((p) => p.toUpperCase()));
	const out: string[] = [];
	const rest = t.slice(lead.length + 1);
	for (const [i, x] of rest.entries()) {
		const next = rest.at(i + 1);
		const isPhone = /^\d{3}-\d{3}-\d{4}$/.test(x);
		const isWeb = x.includes("/") || /\.[a-z]{2,}$/i.test(x);
		const isPlace =
			i > 0 && places.has(x.toUpperCase()) && (next === undefined || isRef(next) || isCardWord(next));
		if (isPhone || isWeb || isRef(x) || isCardWord(x) || isPlace) break;
		out.push(x);
	}
	return out.length > 0 ? out.join(" ") : undefined;
}

/**
 * The month and day a debit-card line says the purchase happened ("<lead> MM/DD …"), or undefined when the line
 * doesn't open with a debit lead and a month/day. Not checked against a calendar.
 */
export function debitMonthDay(
	line: string,
	words: BankLineWords,
): { readonly month: number; readonly day: number } | undefined {
	const t = tokens(line);
	const lower = t.map((x) => x.toLowerCase());
	const lead = words.debitLeads
		.map((phrase) => tokens(phrase.toLowerCase()))
		.filter((phrase) => phrase.length > 0)
		.find((phrase) => phrase.every((word, i) => lower.at(i) === word));
	const m = lead ? /^(\d{1,2})\/(\d{1,2})$/.exec(t[lead.length] ?? "") : null;
	return m ? { month: Number(m[1]), day: Number(m[2]) } : undefined;
}

/**
 * The day a debit-card line says it was bought ("<lead> MM/DD …"): in the posted day's year, or the year before
 * when that would be after the posted day (bought Dec 31, posted Jan 4). Undefined when the line has no debit date
 * or the day doesn't exist in that year. Used to find an entry typed on the purchase day; it never decides where a
 * posted line is placed.
 */
export function purchaseDate(line: string, posted: IsoDate, words: BankLineWords): IsoDate | undefined {
	const md = debitMonthDay(line, words);
	if (!md) return undefined;
	const year = Number(posted.slice(0, 4));
	const pad = (n: number): string => String(n).padStart(2, "0");
	const on = (y: number): IsoDate | undefined => {
		const text = `${String(y)}-${pad(md.month)}-${pad(md.day)}`;
		return isIsoDate(text) ? text : undefined;
	};
	const sameYear = on(year);
	if (sameYear === undefined) return undefined;
	return daysBetween(sameYear, posted) >= 0 ? sameYear : on(year - 1);
}

/** The card's last four digits at the end of a line ("<card word> 1234"), or undefined. */
export function cardLast4(line: string, words: BankLineWords): string | undefined {
	const t = tokens(line);
	const last = t.at(-1);
	const before = t.at(-2);
	if (last === undefined || before === undefined || !/^\d{4}$/.test(last)) return undefined;
	return before.toLowerCase() === words.cardWord.toLowerCase() ? last : undefined;
}

/**
 * Whether `match` words occur in `text` words, whole and in order. When `truncated`, the text's last word may be the
 * start (3+ letters) of the alias's last word. Spaces don't matter: a run of whole words joined may equal the
 * match joined (`moon mart` = `moonmart`).
 */
export function wordsMatch(match: readonly string[], text: readonly string[], truncated: boolean): boolean {
	const n = match.length;
	if (n === 0) return false;
	for (let start = 0; start + n <= text.length; start++) {
		const fits = match.every((m, k) => {
			const w = text.at(start + k) ?? "";
			const lastOfText = start + k === text.length - 1;
			return w === m || (truncated && lastOfText && k === n - 1 && w.length >= PREFIX_MIN && m.startsWith(w));
		});
		if (fits) return true;
	}
	const compact = match.join("");
	for (let start = 0; start < text.length; start++) {
		let joined = "";
		for (let k = start; k < text.length && joined.length < compact.length; k++) {
			joined += text.at(k) ?? "";
			if (joined === compact) return true;
		}
	}
	return false;
}

/** Several spellings of one place sit in one alias Match, split by this mark ("Graveside | Graveside Grocer #12"). */
export const MATCH_SEPARATOR = "|";

/** An alias's Match as its spellings, each as words; a spelling with no words is dropped (MR-200). */
export function matchPhrases(match: string): string[][] {
	return match
		.split(MATCH_SEPARATOR)
		.map((spelling) => matchWords(spelling))
		.filter((words) => words.length > 0);
}

interface Spelling {
	readonly words: string[];
	readonly length: number;
}

/**
 * A row's spellings as words, worked out once per row: the same table is searched for every line of a pull. Rows are not
 * changed in place (an edit is a new row object), so the answer never goes stale. An alias row may hold several spellings
 * (split by {@link MATCH_SEPARATOR}); a money movement's Match is always one.
 */
const spellingsOf = new WeakMap<object, readonly Spelling[]>();
const oneSpellingOf = new WeakMap<object, readonly Spelling[]>();
function spellingsOfRow(row: { readonly match: string }, several: boolean): readonly Spelling[] {
	const cache = several ? spellingsOf : oneSpellingOf;
	const known = cache.get(row);
	if (known) return known;
	const all = several ? matchPhrases(row.match) : [matchWords(row.match)];
	const made = all.map((words) => ({ words, length: words.join(" ").length }));
	cache.set(row, made);
	return made;
}

/**
 * Every row whose Match occurs in the text and is as long as the longest one, in table order; none when no row fits. A row with
 * several spellings counts by the longest one that fits.
 */
function tiedLongest<T extends { readonly match: string }>(
	rows: readonly T[],
	text: string,
	truncated: boolean,
	several: boolean,
): T[] {
	const words = matchWords(text);
	let best = 0;
	let tied: T[] = [];
	for (const row of rows) {
		let length = 0;
		for (const spelling of spellingsOfRow(row, several)) {
			if (spelling.length > length && wordsMatch(spelling.words, words, truncated)) length = spelling.length;
		}
		if (length === 0) continue;
		if (length > best) {
			best = length;
			tied = [row];
		} else if (length === best) tied.push(row);
	}
	return tied;
}

/** The row whose Match occurs in the text, longest Match first (the earlier row on a tie); undefined when none does. */
function longest<T extends { readonly match: string }>(
	rows: readonly T[],
	text: string,
	truncated: boolean,
): T | undefined {
	return tiedLongest(rows, text, truncated, false).at(0);
}

/**
 * The money movement a text is for an entry of `amountCents`: the longest Money movements row whose Match occurs
 * in the text and that has a kind for the entry's direction; undefined when none does or the amount is 0. Words are
 * whole words, so a Match typed as a tag (`#cousin`) or as a word reads a note's `#cousin` (and the word `cousin`)
 * and never `#cousins`. No rows, no movements: nothing is built in.
 */
export function movementFor(
	text: string,
	amountCents: number,
	movements: readonly MovementRow[],
): { readonly movement: MovementKind; readonly row: MovementRow } | undefined {
	const kindFor = (row: MovementRow): MovementKind | undefined =>
		amountCents > 0 ? row.moneyIn : amountCents < 0 ? row.moneyOut : undefined;
	const row = longest(
		movements.filter((r) => kindFor(r) !== undefined),
		text,
		false,
	);
	const movement = row ? kindFor(row) : undefined;
	return row && movement ? { movement, row } : undefined;
}

/** A movement kind in words ("Family loan payback"): how a note or a screen names it. */
export function movementName(kind: MovementKind): string {
	return kind.charAt(0).toUpperCase() + kind.slice(1);
}

/**
 * What an entry is as a money movement: the kind saved on it, else what its note says (the whole note, `#tags`
 * included: a Match such as `#cousin` reads a note's tag as the word it is). Undefined when neither does.
 */
export function entryMovement(
	entry: { readonly note: string; readonly amountCents: number; readonly movementKind?: MovementKind },
	movements: readonly MovementRow[],
): MovementKind | undefined {
	return entry.movementKind ?? movementFor(entry.note, entry.amountCents, movements)?.movement;
}

/** What a note or bank line is. */
export type MatchResult =
	| { readonly kind: "movement"; readonly movement: MovementKind; readonly row: MovementRow }
	| {
			readonly kind: "merchant";
			/** The alias's canonical merchant, else the merchant part of the line. */
			readonly merchant: string;
			readonly alias?: AliasRow;
			/**
			 * Set only when rows for different canonical merchants tie for the longest Match: all of them, in table
			 * order. `alias` is then the first of them, a guess the caller shouldn't trust.
			 */
			readonly tied?: readonly AliasRow[];
			/** The part of the line that was matched (the merchant part for card lines). */
			readonly segment: string;
			readonly virtualCard: boolean;
			readonly last4?: string;
	  };

/**
 * Reads a note or bank line for an entry of `amountCents`. Money movements come first: the longest Money
 * movements row whose Match occurs in the whole text, with a kind for the entry's direction. Then aliases: a
 * virtual-card or debit line matches on its merchant part (the bank may cut its last word short), a debit line falls
 * back to the whole line, and anything else matches on the whole text. Rows with problems should be left out by
 * the caller ({@link aliasRowProblems}, {@link movementRowProblems}).
 */
export function matchLine(
	text: string,
	amountCents: number,
	aliases: readonly AliasRow[],
	movements: readonly MovementRow[],
	words: BankLineWords,
): MatchResult {
	const found = movementFor(text, amountCents, movements);
	if (found) return { kind: "movement", ...found };

	const virtual = virtualCardMerchant(text, words);
	const debit = virtual === undefined ? debitMerchant(text, words) : undefined;
	const segment = virtual ?? debit ?? text.trim();
	const carded = virtual !== undefined || debit !== undefined;
	let fits = tiedLongest(aliases, segment, carded, true);
	if (fits.length === 0 && debit !== undefined) fits = tiedLongest(aliases, text, false, true);
	const alias = fits.at(0);
	const merchants = new Set(fits.map((row) => matchWords(row.merchant).join("")));
	const last4 = cardLast4(text, words);
	return {
		kind: "merchant",
		merchant: alias ? alias.merchant : segment,
		...(alias ? { alias } : {}),
		...(merchants.size > 1 ? { tied: fits } : {}),
		segment,
		virtualCard: virtual !== undefined,
		...(last4 === undefined ? {} : { last4 }),
	};
}

/**
 * The usual owner of the merchant a name reads as (MR-186): the owner of the alias the name fits, or undefined when none fits,
 * the alias has no owner, or two aliases for different merchants tie (nothing is guessed). A money movement's name has none.
 */
export function aliasOwnerOf(
	name: string,
	amountCents: number,
	aliases: readonly AliasRow[],
	movements: readonly MovementRow[],
	words: BankLineWords,
): OwnerId | undefined {
	const read = matchLine(name, amountCents, aliases, movements, words);
	return read.kind === "merchant" && read.tied === undefined ? read.alias?.owner : undefined;
}

const matchKey = (match: string): string => matchWords(match).join(" ");

/** Every spelling of an alias's Match as a key (its words joined), without repeats. */
export const aliasSpellingKeys = (match: string): string[] => [
	...new Set(matchPhrases(match).map((words) => words.join(" "))),
];

function duplicates(
	rows: readonly { readonly match: string }[],
	keysOf: (match: string) => readonly string[],
): Map<number, number> {
	const first = new Map<string, number>();
	const dupOf = new Map<number, number>();
	rows.forEach((row, i) => {
		for (const key of keysOf(row.match)) {
			if (key === "") continue;
			const seen = first.get(key);
			if (seen === undefined) first.set(key, i);
			else if (seen !== i && !dupOf.has(i)) dupOf.set(i, seen);
		}
	});
	return dupOf;
}

/**
 * Problems in the Aliases table, by row index: no Match, no canonical merchant, an envelope or owner that doesn't
 * exist, or a spelling that an earlier row already has. (Two rows with the same canonical merchant are a different
 * problem, MR-200, and the page says so; they still match, so they are not left out here.)
 */
export function aliasRowProblems(
	rows: readonly AliasRow[],
	envelopeIds: readonly string[],
	ownerIds: readonly OwnerId[],
): Map<number, string[]> {
	const problems = new Map<number, string[]>();
	const add = (i: number, p: string): void => {
		problems.set(i, [...(problems.get(i) ?? []), p]);
	};
	const dupOf = duplicates(rows, aliasSpellingKeys);
	rows.forEach((row, i) => {
		if (aliasSpellingKeys(row.match).length === 0) add(i, "needs a Match");
		if (row.merchant.trim() === "") add(i, "needs a canonical merchant");
		if (row.envelopeId !== undefined && !envelopeIds.includes(row.envelopeId)) add(i, "no such envelope");
		if (row.owner !== undefined && !ownerIds.includes(row.owner)) add(i, "no such owner");
		const dup = dupOf.get(i);
		if (dup !== undefined) add(i, `same Match as row ${String(dup + 1)}`);
	});
	return problems;
}

/**
 * Problems in the Money movements table, by row index: no Match, no kind for either direction, an allowance
 * without a person (or a person on another kind), or the same Match as an earlier row.
 */
export function movementRowProblems(
	rows: readonly MovementRow[],
	personIds: readonly string[],
): Map<number, string[]> {
	const problems = new Map<number, string[]>();
	const add = (i: number, p: string): void => {
		problems.set(i, [...(problems.get(i) ?? []), p]);
	};
	const dupOf = duplicates(rows, (match) => [matchKey(match)]);
	rows.forEach((row, i) => {
		if (matchKey(row.match) === "") add(i, "needs a Match");
		if (row.moneyIn === undefined && row.moneyOut === undefined)
			add(i, "needs a kind for money in or money out");
		const allowance = row.moneyIn === "allowance" || row.moneyOut === "allowance";
		if (allowance && (row.personId === undefined || !personIds.includes(row.personId))) {
			add(i, "an allowance needs the person it's for");
		}
		if (!allowance && row.personId !== undefined) add(i, "only an allowance names a person");
		const dup = dupOf.get(i);
		if (dup !== undefined) add(i, `same Match as row ${String(dup + 1)}`);
	});
	return problems;
}

/** Money movements rows whose Match is also an alias's Match: the movement wins, and the editor warns. */
export function overlappingMatches(
	aliases: readonly AliasRow[],
	movements: readonly MovementRow[],
): string[] {
	const aliasKeys = new Set(aliases.flatMap((a) => aliasSpellingKeys(a.match)));
	return movements.map((m) => m.match).filter((match) => aliasKeys.has(matchKey(match)));
}
