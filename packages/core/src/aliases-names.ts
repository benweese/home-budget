/**
 * One alias per place (MR-200), the type-ahead that makes it easy (MR-201) and the offer to learn a new name from a rename
 * (MR-202). Pure: the page and the Worker call the same functions.
 *
 * The type-ahead suggests alias NAMES (the canonical merchant) so the same place always gets the same spelling. The offer is
 * for the admin on a line the bank made: when its name is changed, the name the bank gave becomes another spelling of the alias
 * that already has the new name (never a second alias), or the first spelling of one new alias.
 */

import {
	ALIAS_MAX_MATCH,
	aliasFormCheck,
	aliasNameClash,
	aliasNameKey,
	aliasRowsInUse,
	type AliasFormInput,
	type AliasRecord,
	type AliasSaveRequest,
	type AliasesSnapshot,
} from "./aliases-page.ts";
import { matchLine, matchWords, MATCH_SEPARATOR } from "./matching.ts";
import { nameProblem } from "./merchants.ts";
import { stripNoteTags } from "./tags.ts";

/** Most names the type-ahead offers at once. */
export const SUGGESTION_LIMIT = 8;

/**
 * What the type-ahead knows about one alias: its name, and (for the admin only) its Match, whose words may also be typed. A row
 * that is archived, or tied to an envelope the viewer may not see, is never offered.
 */
export interface AliasName {
	readonly name: string;
	readonly match?: string;
	readonly envelopeId?: string;
	readonly archived?: boolean;
}

/** Plain code-unit order: the same on every device, never the browser's locale. */
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Whether every typed word sits inside some word of `words` ("gro" is in "grocer"). */
const holdsAll = (typed: readonly string[], words: readonly string[]): boolean =>
	typed.every((t) => words.some((w) => w.includes(t)));

/**
 * The alias names to suggest for what is being typed in a "What is it?" field. In this order: names that start with the typed
 * words (case, spaces and punctuation ignored), then names with every typed word inside one of their words, then names whose
 * Match holds them (the bank's words). Within each, by name, so the order is the same whatever order the rows came in. Each
 * place once, never an archived alias or one tied to an envelope in `hiddenEnvelopeIds`, never the name already typed exactly,
 * and nothing once a `#tag` has begun (choosing a name would write over it). At most `limit`.
 */
export function aliasSuggestions(
	aliases: readonly AliasName[],
	typed: string,
	limit: number = SUGGESTION_LIMIT,
	hiddenEnvelopeIds: readonly string[] = [],
): string[] {
	const text = typed.trim();
	if (text.includes("#") || limit < 1) return [];
	const words = matchWords(text);
	if (words.length === 0) return [];
	const typedKey = words.join("");
	const seen = new Set<string>();
	const ranked: { readonly tier: number; readonly key: string; readonly name: string }[] = [];
	const live = aliases
		.filter(
			(a) =>
				a.archived !== true &&
				(a.envelopeId === undefined || !hiddenEnvelopeIds.includes(a.envelopeId)) &&
				a.name.trim() !== text,
		)
		.sort((a, b) => compareText(a.name, b.name));
	for (const alias of live) {
		const key = aliasNameKey(alias.name);
		if (key === "" || seen.has(key)) continue;
		seen.add(key);
		const nameWords = matchWords(alias.name);
		const tier = key.startsWith(typedKey)
			? 1
			: holdsAll(words, nameWords)
				? 2
				: (alias.match ?? "").split(MATCH_SEPARATOR).some((spelling) => holdsAll(words, matchWords(spelling)))
					? 3
					: 0;
		if (tier > 0) ranked.push({ tier, key, name: alias.name });
	}
	return ranked
		.sort((a, b) => a.tier - b.tier || compareText(a.key, b.key) || compareText(a.name, b.name))
		.slice(0, limit)
		.map((r) => r.name);
}

// ---------------------------------------------------------------------------------------------------------------
// The offer after a rename
// ---------------------------------------------------------------------------------------------------------------

/** What the Ledger's edit form offers the admin when a bank-made line is renamed. */
export type RenameOffer =
	| { readonly kind: "none" }
	/** The new name is an alias that exists: add the bank's name to it as another spelling of its Match. */
	| {
			readonly kind: "add-spelling";
			readonly aliasId: string;
			readonly merchant: string;
			/** The bank's name, as it will be added to the Match. */
			readonly spelling: string;
			readonly label: string;
			readonly hint: string;
			/** The alias as it will be saved: a copy of that row with only its Match changed. */
			readonly request: AliasSaveRequest;
	  }
	/** No alias has the new name: make one, with the bank's name as its Match. */
	| {
			readonly kind: "new-alias";
			readonly merchant: string;
			readonly spelling: string;
			readonly label: string;
			readonly hint: string;
			readonly request: AliasSaveRequest;
	  }
	/** The offer can't be made, and why, in words. */
	| { readonly kind: "blocked"; readonly message: string };

const NONE: RenameOffer = { kind: "none" };

/** The row as the form holds it, for `aliasFormCheck` (a check only: the add-spelling offer saves the row itself, see below). */
const inputOf = (row: AliasRecord, match: string): AliasFormInput => ({
	id: row.id,
	match,
	merchant: row.merchant,
	envelopeId: row.envelopeId ?? "",
	owner: row.owner ?? "",
	cardPayment: row.cardPayment === true,
	notes: row.notes,
});

/**
 * What to offer when the admin renames a line the bank made, from the name it has (`from`: the bank's words as reconcile kept
 * them, so the shortened note, never the raw statement line) to the name typed (`to`). Tags are ignored on both.
 *
 * - The new name is a live alias's name (however it is spelled): offer to add `from` to that alias's Match. Nothing else on the
 *   alias changes, and no second alias is made. Not offered when that alias already catches `from`.
 * - No alias has the name: offer one new alias, `from` as its Match. It goes through the same check as the Aliases page, so a
 *   name that is already taken never gets here.
 * - `blocked` when the Match can't take it (another alias already has those words, or the Match would be too long); the
 *   message is the Aliases page's own.
 * - Nothing when the name didn't really change, or either name is no use as a name or a Match (just "Card", one letter ...).
 */
export function aliasRenameOffer(
	snapshot: AliasesSnapshot,
	names: { readonly from: string; readonly to: string },
): RenameOffer {
	const from = stripNoteTags(names.from);
	const to = stripNoteTags(names.to);
	if (from === "" || to === "" || aliasNameKey(from) === aliasNameKey(to)) return NONE;
	// The bank's name must be usable as words to match, and short enough for one spelling.
	const problem = nameProblem(from, snapshot.words);
	if ((problem !== undefined && problem !== "digits only") || from.length > ALIAS_MAX_MATCH) return NONE;

	const target = aliasNameClash(snapshot.aliases, to);
	// The line's note is what reconcile made of the bank's text: when an alias or a money movement already reads it, the note is
	// that alias's merchant name, not bank words. Adding it to another alias (or making an alias of it) would take that
	// alias's lines, or lose to the movement, so say so instead of offering.
	const rows = aliasRowsInUse(snapshot);
	const moved = [-1, 1]
		.map((amount) => matchLine(from, amount, rows, snapshot.movements, snapshot.words))
		.find((read) => read.kind === "movement");
	if (moved?.kind === "movement") {
		return {
			kind: "blocked",
			message: `"${from}" is already read as a money movement ("${moved.row.match}"), and a money movement wins over an alias, so it can't be added to one.`,
		};
	}
	const read = matchLine(from, -1, rows, snapshot.movements, snapshot.words);
	if (read.kind === "merchant" && read.alias !== undefined) {
		const reads = snapshot.aliases.find(
			(a) => a.match === read.alias?.match && a.merchant === read.alias.merchant,
		);
		if (read.tied === undefined && target !== undefined && reads?.id === target.id) return NONE;
		const names = (read.tied ?? [read.alias]).map((row) => row.merchant);
		const unique = names.filter((name, i) => names.indexOf(name) === i);
		return {
			kind: "blocked",
			message: `"${from}" is already caught by ${unique.length === 1 ? "the alias" : "the aliases"} ${unique.join(" and ")}. Adding it to another alias would take ${unique.length === 1 ? "that alias's" : "their"} lines, so change that one instead.`,
		};
	}
	if (target !== undefined) {
		const checked = aliasFormCheck(snapshot, inputOf(target, `${target.match} ${MATCH_SEPARATOR} ${from}`));
		if (!checked.ok) {
			return { kind: "blocked", message: checked.errors.match ?? checked.errors.notes ?? "Can't add that." };
		}
		return {
			kind: "add-spelling",
			aliasId: target.id,
			merchant: target.merchant,
			spelling: from,
			label: `Also add the bank's name as another match for ${target.merchant}`,
			hint: `Adds "${from}" to its Match. Nothing else about it changes.`,
			// The row as it is with only its Match changed: every field it has is written back (a copy, not a list of the fields
			// this code knows), so one added to the table later round-trips instead of being reset by this save.
			request: { ...target, match: checked.request.match, cardPayment: target.cardPayment === true },
		};
	}

	const checked = aliasFormCheck(snapshot, {
		match: from,
		merchant: to,
		envelopeId: "",
		owner: "",
		cardPayment: false,
		notes: "",
	});
	if (!checked.ok) {
		if (checked.errors.match === undefined) return NONE;
		return { kind: "blocked", message: checked.errors.match };
	}
	return {
		kind: "new-alias",
		merchant: to,
		spelling: from,
		label: `Make "${to}" an alias`,
		hint: `Later bank lines that read "${from}" will be named ${to}.`,
		request: checked.request,
	};
}
