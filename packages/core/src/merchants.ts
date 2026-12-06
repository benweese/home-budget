/**
 * Canonical merchants: every bank line and every entry note resolves to ONE canonical name wherever an alias or a
 * money movement says what it is, so reconcile compares names, not words. What resolves to nothing, or to a
 * suspect name (a lone "and", boilerplate such as just "Card", an empty or one-letter name), goes on a cleanup list,
 * grouped by name so a later wizard can map each distinct name once. The word matching stays as it is; this only
 * decides when it may be skipped (both sides resolved) and when it must not run (a degenerate note).
 * Pure: tables and bank-line words come in as arguments.
 */

import { mortgageNoteKind, readTransferLine, type AccountRow } from "./accounts.ts";
import {
	matchLine,
	matchWords,
	MOVEMENT_KINDS,
	movementFor,
	type AliasRow,
	type BankLineWords,
	type MovementKind,
	type MovementRow,
} from "./matching.ts";
import { stripNoteTags } from "./tags.ts";

/** What a resolved name came from: an Aliases row, or a money movement (a transfer line counts as one). */
export type MerchantSource = "alias" | "movement";

/** Why a name is on the cleanup list. */
export type CleanupReason =
	/** No alias and no money movement fits; the name looks like a real one. */
	| "no-match"
	/** The name (or the canonical merchant it resolved to) is empty, one letter, only joining words or only digits. */
	| "suspect-name"
	/** The name is only the bank's own words (the card word, a debit lead, a transfer word, …). */
	| "boilerplate"
	/** Aliases for different merchants tie for the longest Match, so nothing is guessed. */
	| "ambiguous-alias";

/** What is wrong with a name, in the words a cleanup screen can show. */
export type NameProblem = "empty" | "digits only" | "joining words only" | "boilerplate only" | "one letter";

/** What a bank line or note resolved to. */
export type Resolution =
	| {
			readonly resolved: true;
			/** The canonical merchant (an alias's merchant), or the movement kind's name (`set-aside` for a mortgage set-aside). */
			readonly canonical: string;
			readonly source: MerchantSource;
			/** The name text that was read: a card line's merchant part, else the whole text. */
			readonly name: string;
			readonly alias?: AliasRow;
			readonly movement?: MovementKind;
	  }
	| {
			readonly resolved: false;
			readonly reason: CleanupReason;
			readonly name: string;
			/** For `suspect-name` and `boilerplate`: what is wrong with the name. */
			readonly problem?: NameProblem;
			/** For a canonical merchant that is itself suspect: the merchant an alias gave. */
			readonly resolvedTo?: string;
			/** For `ambiguous-alias`: the tied merchants, in table order. */
			readonly candidates?: readonly string[];
	  };

/** What the resolver needs besides the text. */
export interface ResolveContext {
	/** The entry's or bank line's amount; its sign picks the money movement. */
	readonly amountCents: number;
	readonly words: BankLineWords;
	/** With these, a trust or savings transfer line resolves by its account, as reconcile reads it. */
	readonly accounts?: readonly AccountRow[];
	readonly mortgageWords?: readonly string[];
	/**
	 * The whole note with its `#tags`, when the text is a note without them. Only the Money movements read it: a
	 * Match such as `#cousin` makes a Venmo charge tagged that way a movement, while the merchant still comes from
	 * the text. Leave it out where notes are paired (reconcile compares notes without their tags).
	 */
	readonly note?: string;
}

/** Words that only join a name together. They never make a name. */
const JOINING_WORDS: ReadonlySet<string> = new Set(["and", "the", "of"]);

/** The bank's own words from the settings: they say what kind of line it is, never who was paid. */
function boilerplateWords(words: BankLineWords): ReadonlySet<string> {
	const phrases = [
		words.cardWord,
		words.virtualCard.start,
		words.virtualCard.marker,
		...words.transferWords,
		...words.debitLeads,
	];
	return new Set(phrases.flatMap((phrase) => matchWords(phrase)));
}

/** The words that can name a merchant: with a letter, not a joining word, not the bank's own. */
function realWords(ws: readonly string[], words: BankLineWords): string[] {
	const bank = boilerplateWords(words);
	return ws.filter((w) => /[a-z]/.test(w) && !JOINING_WORDS.has(w) && !bank.has(w));
}

/**
 * What makes a name useless as a merchant name, or undefined when it can name one. Useless: no words, no letters,
 * only joining words ("&" reads as "and"), only the bank's own words from the settings ("Card"), or fewer than two
 * letters in all once those are left out. "H&M" is fine: its words are `h`, `and`, `m`.
 */
export function nameProblem(name: string, words: BankLineWords): NameProblem | undefined {
	const ws = matchWords(name);
	if (ws.length === 0) return "empty";
	const lettered = ws.filter((w) => /[a-z]/.test(w));
	if (lettered.length === 0) return "digits only";
	const named = lettered.filter((w) => !JOINING_WORDS.has(w));
	if (named.length === 0) return "joining words only";
	const real = realWords(ws, words);
	if (real.length === 0) return "boilerplate only";
	return real.join("").length < 2 ? "one letter" : undefined;
}

/**
 * A note's words for the word-by-word fallback: those of 2+ characters, or, when those hold no real word (the
 * note "H&M" is `h`, `and`, `m`: only `and` is 2+ characters), all of them, so the run `h and m` has to appear and
 * "and" alone can't pair it with every "&" line. Undefined when the note's name is useless ({@link nameProblem}):
 * it must not pair by words at all.
 */
export function fallbackNoteWords(note: string, words: BankLineWords): string[] | undefined {
	if (nameProblem(note, words) !== undefined) return undefined;
	const all = matchWords(note);
	const long = all.filter((w) => w.length >= 2);
	return realWords(long, words).length > 0 ? long : all;
}

/** A canonical name as a key to compare: its words, case, punctuation and spaces ignored. */
export function canonicalKey(name: string): string {
	return matchWords(name).join("");
}

/**
 * Whether two canonical names are the same merchant: true or false when both are present, undefined when either is
 * missing or blank, so the caller falls back to something else.
 */
export function sameCanonical(a: string | undefined, b: string | undefined): boolean | undefined {
	if (a === undefined || b === undefined) return undefined;
	const x = canonicalKey(a);
	const y = canonicalKey(b);
	return x === "" || y === "" ? undefined : x === y;
}

const unresolved = (
	name: string,
	words: BankLineWords,
	extra: Partial<Extract<Resolution, { resolved: false }>> = {},
): Resolution => {
	const problem = nameProblem(name, words);
	const reason: CleanupReason =
		problem === undefined ? "no-match" : problem === "boilerplate only" ? "boilerplate" : "suspect-name";
	return { resolved: false, reason, name, ...(problem === undefined ? {} : { problem }), ...extra };
};

/**
 * Resolves a bank line or a note (tags already stripped) to one canonical merchant. In order: a text that is a
 * money movement's name; a trust or savings transfer line (when accounts are given); a money movement row; an alias
 * (a card line by its merchant part, as {@link matchLine} reads it); a mortgage set-aside note. Anything else is
 * unresolved with a reason. An alias whose canonical merchant is itself suspect, or a tie between aliases for
 * different merchants, doesn't resolve either: nothing is guessed.
 *
 * @param text The bank line's description or the note without its tags.
 * @param aliases The Aliases table, problem rows already left out.
 * @param movements The Money movements table.
 * @param ctx The amount and the household's bank-line words (and accounts, to read transfer lines).
 */
export function resolveMerchant(
	text: string,
	aliases: readonly AliasRow[],
	movements: readonly MovementRow[],
	ctx: ResolveContext,
): Resolution {
	const name = text.trim();
	const kind = MOVEMENT_KINDS.find((k) => k === matchWords(text).join(" "));
	if (kind) return { resolved: true, canonical: kind, source: "movement", name, movement: kind };

	if (ctx.accounts && ctx.mortgageWords) {
		const transfer = readTransferLine(text, ctx.amountCents, ctx.accounts, ctx.words, ctx.mortgageWords);
		if (transfer?.kind === "set-aside")
			return { resolved: true, canonical: "set-aside", source: "movement", name };
		if (transfer?.kind === "movement") {
			return {
				resolved: true,
				canonical: transfer.movement,
				source: "movement",
				name,
				movement: transfer.movement,
			};
		}
	}

	const tagged = ctx.note === undefined ? undefined : movementFor(ctx.note, ctx.amountCents, movements);
	if (tagged) {
		return {
			resolved: true,
			canonical: tagged.movement,
			source: "movement",
			name,
			movement: tagged.movement,
		};
	}
	const read = matchLine(text, ctx.amountCents, aliases, movements, ctx.words);
	if (read.kind === "movement") {
		return { resolved: true, canonical: read.movement, source: "movement", name, movement: read.movement };
	}
	const segment = read.segment;
	if (read.tied) {
		const candidates: string[] = [];
		for (const row of read.tied) {
			if (!candidates.some((c) => canonicalKey(c) === canonicalKey(row.merchant)))
				candidates.push(row.merchant);
		}
		return { resolved: false, reason: "ambiguous-alias", name: segment, candidates };
	}
	if (read.alias) {
		const problem = nameProblem(read.alias.merchant, ctx.words);
		if (problem !== undefined) {
			const reason: CleanupReason = problem === "boilerplate only" ? "boilerplate" : "suspect-name";
			return { resolved: false, reason, name: segment, problem, resolvedTo: read.alias.merchant };
		}
		return {
			resolved: true,
			canonical: read.alias.merchant,
			source: "alias",
			name: segment,
			alias: read.alias,
		};
	}
	if (
		ctx.mortgageWords &&
		mortgageNoteKind(text, ctx.amountCents, movements, ctx.mortgageWords) === "set-aside"
	) {
		return { resolved: true, canonical: "set-aside", source: "movement", name };
	}
	return unresolved(segment, ctx.words);
}

/** The canonical name of a resolution, or undefined when it didn't resolve. */
export const canonicalOf = (r: Resolution): string | undefined => (r.resolved ? r.canonical : undefined);

/** A bank line to resolve (a reconcile bank item fits). */
export interface NamedBankLine {
	readonly id: string;
	readonly amountCents: number;
	readonly description: string;
}

/** An entry to resolve (a reconcile record entry fits). */
export interface NamedEntry {
	readonly id: string;
	readonly amountCents: number;
	readonly note: string;
}

/** One item's resolution. */
export interface ItemResolution {
	readonly id: string;
	readonly resolution: Resolution;
}

/** One distinct name on the cleanup list, with everything that carries it. */
export interface CleanupGroup {
	/** The grouping key: a note's name words; a bank line's first three words without digits (like a split's source). */
	readonly key: string;
	/** The name as first seen, for showing. */
	readonly name: string;
	readonly reason: CleanupReason;
	readonly problem?: NameProblem;
	readonly resolvedTo?: string;
	readonly candidates?: readonly string[];
	readonly bankLineIds: readonly string[];
	readonly entryIds: readonly string[];
	/** Bank lines plus entries. */
	readonly count: number;
}

/** The result of resolving everything. */
export interface Canonicalized {
	readonly bank: readonly ItemResolution[];
	readonly entries: readonly ItemResolution[];
	/** Distinct names that resolved to nothing or to a suspect name; most-used first, then first seen. */
	readonly cleanupList: readonly CleanupGroup[];
}

/** What {@link canonicalizeAll} needs besides the tables. */
export interface CanonicalizeContext {
	readonly words: BankLineWords;
	readonly accounts?: readonly AccountRow[];
	readonly mortgageWords?: readonly string[];
}

/**
 * Resolves every bank line and every entry note ({@link resolveMerchant}), and lists what resolved to nothing or to a
 * suspect name, one group per distinct name (a note and a bank line with the same name words are one group), for a
 * cleanup wizard to map once. Nothing is written.
 */
export function canonicalizeAll(
	bankLines: readonly NamedBankLine[],
	entries: readonly NamedEntry[],
	aliases: readonly AliasRow[],
	movements: readonly MovementRow[],
	ctx: CanonicalizeContext,
): Canonicalized {
	const groups = new Map<
		string,
		{
			first: Extract<Resolution, { resolved: false }>;
			key: string;
			bank: string[];
			entries: string[];
		}
	>();
	const note = (side: "bank" | "entries", id: string, r: Resolution): void => {
		if (r.resolved) return;
		const ws = matchWords(r.name);
		// Nothing for a wizard to map: a blank line or a note that was only tags.
		if (ws.length === 0) return;
		const key = (side === "entries" ? ws : ws.filter((w) => !/\d/.test(w)).slice(0, 3)).join(" ");
		const groupKey = `${r.reason}|${key}`;
		const group = groups.get(groupKey) ?? { first: r, key, bank: [], entries: [] };
		(side === "bank" ? group.bank : group.entries).push(id);
		groups.set(groupKey, group);
	};

	const bank = bankLines.map((line): ItemResolution => {
		const resolution = resolveMerchant(line.description, aliases, movements, {
			...ctx,
			amountCents: line.amountCents,
		});
		note("bank", line.id, resolution);
		return { id: line.id, resolution };
	});
	const resolvedEntries = entries.map((entry): ItemResolution => {
		const resolution = resolveMerchant(stripNoteTags(entry.note), aliases, movements, {
			...ctx,
			amountCents: entry.amountCents,
		});
		note("entries", entry.id, resolution);
		return { id: entry.id, resolution };
	});

	const cleanupList = [...groups.values()]
		.map((g): CleanupGroup => {
			const { first } = g;
			return {
				key: g.key,
				name: first.name,
				reason: first.reason,
				...(first.problem === undefined ? {} : { problem: first.problem }),
				...(first.resolvedTo === undefined ? {} : { resolvedTo: first.resolvedTo }),
				...(first.candidates === undefined ? {} : { candidates: first.candidates }),
				bankLineIds: g.bank,
				entryIds: g.entries,
				count: g.bank.length + g.entries.length,
			};
		})
		// Array.prototype.sort is stable: equal counts stay in the order first seen.
		.sort((x, y) => y.count - x.count);
	return { bank, entries: resolvedEntries, cleanupList };
}

/**
 * Items with their canonical names set, for reconcile ({@link reconcileMatch} reads `canonical`): a resolved item
 * gets its canonical name; one that didn't resolve (or has no resolution) gets none, and loses any it had. Items
 * keep everything else they had.
 */
export function withCanonical<T extends { readonly id: string; readonly canonical?: string }>(
	items: readonly T[],
	resolutions: readonly ItemResolution[],
): (Omit<T, "canonical"> & { readonly canonical?: string })[] {
	const byId = new Map(resolutions.map((r) => [r.id, canonicalOf(r.resolution)]));
	return items.map((item) => {
		const { canonical: had, ...rest } = item;
		const canonical = byId.get(item.id);
		if (canonical !== undefined) return { ...rest, canonical };
		return had === undefined ? item : rest;
	});
}
