/**
 * The defined tag list (MR-190 to MR-193): a short list of tags the household chose on purpose (`bill`, `subscription`,
 * `gift`, ...) that sits on top of the note's `#tag` text. The stored form stays the note: a tag is `#name` in an entry's
 * note, so the Sheet import, splits, the Discord bot and reconcile read notes the way they always did. The list only gives
 * a `#word` a meaning and a label, and tells the app which words are on purpose and which are typos.
 *
 * Everything here is pure: no database, no clock. `resolveNoteTags` sorts each `#word` of a note into what it is,
 * `unlistedNoteTags` lists the unknown words the notes use (what the admin is offered to add), and `tagUsage` counts and
 * totals entries by defined tag for the Insights widgets.
 */

import { compareDates, type IsoDate } from "./dates.ts";
import { NO_ENVELOPE_TAG, noteTags, tagKey } from "./tags.ts";

// ---------------------------------------------------------------------------------------------------------------
// The list's rows and limits
// ---------------------------------------------------------------------------------------------------------------

/** The longest name, label and note the list takes (the Worker enforces the same). */
export const TAG_NAME_MAX = 30;
/** The longest label a defined tag takes (MR-190). */
export const TAG_LABEL_MAX = 40;
/** The longest admin note on a defined tag (MR-190). */
export const TAG_NOTE_MAX = 200;

/** One row of the defined tag list. `name` is the lowercase slug a note writes after `#`; it never changes once saved. */
export interface DefinedTag {
	readonly id: string;
	readonly name: string;
	/** The words people read ("Subscription"); also matches a note's `#word` (ignoring case and `-`). */
	readonly label: string;
	/** Optional, for the admin (what the tag is for). Empty = none. */
	readonly note: string;
	/** Archived tags are hidden from every picker; they still read as defined, so old notes keep their meaning. */
	readonly archived: boolean;
}

/**
 * A tag as a picker or a note reader needs it: the word and the words people read, and nothing the admin keeps for themself. The
 * row's `note` is the admin's (what the tag is for), so the pickers are never sent it; every reader below takes this smaller shape.
 */
export type PickerTag = Omit<DefinedTag, "note">;

/** The row a picker is sent: a defined tag without its admin-only note. */
export const pickerTagOf = ({ id, name, label, archived }: DefinedTag): PickerTag => ({
	id,
	name,
	label,
	archived,
});

/**
 * What a tag word already means in the app, whatever the list says: an envelope's tag, a fund's, a person's, or a debt's (MR-484). `hidden` is a private
 * envelope's tag that the viewer may not see (or the `#private` that stands for it): it still wins in notes, and a refusal never says
 * more than that the word can't be used.
 */
export interface TagWord {
	readonly tag: string;
	readonly kind: "envelope" | "fund" | "owner" | "debt" | "hidden";
}

/** "an envelope's tag", "a fund's tag", "a person's tag": who a word already belongs to, in words. */
export const wordOwnerText = (kind: TagWord["kind"]): string =>
	kind === "fund"
		? "a fund's tag"
		: kind === "owner"
			? "a person's tag"
			: kind === "debt"
				? "a debt's tag"
				: "an envelope's tag";

/**
 * A name as the list stores it: lower case letters and single hyphens, starting and ending with a letter. No digits: the note reader
 * has always ended a word at a digit (`#groceries-2` is `#groceries`, `#A123` is plain text), so a name with one could never be read.
 */
const WORD_SHAPE = /^[a-z]+$/;
const nameShapeOk = (name: string): boolean => name.split("-").every((word) => WORD_SHAPE.test(word));

/** What was typed as a tag name, tidied: spaces trimmed, one leading `#` dropped, lower case. */
export const tidyTagName = (text: string): string => text.trim().replace(/^#/, "").toLowerCase();

/** What was typed as a label, tidied: spaces trimmed and runs of spaces made one. */
export const tidyTagLabel = (text: string): string => text.trim().replace(/\s+/g, " ");

/** A label compared with a note's word: lower case, letters and digits only ("Eating out" = `#eating-out`). */
export const labelKey = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Why a name can't be a tag, in words, or undefined when it is fine. Expects a {@link tidyTagName}d name. */
export function tagNameProblem(name: string): string | undefined {
	if (name === "") return "Enter a name for the tag.";
	if (name.length > TAG_NAME_MAX) return `Use at most ${String(TAG_NAME_MAX)} characters.`;
	if (!nameShapeOk(name)) {
		return "Use lowercase letters and hyphens only, starting and ending with a letter, like bill or eating-out.";
	}
	return undefined;
}

/** A word that already has a meaning in notes, in plain words, or undefined when `word` is free. Compared like the note reader does. */
export function takenWordProblem(word: string, words: readonly TagWord[]): string | undefined {
	const key = tagKey(word);
	if (key === NO_ENVELOPE_TAG)
		return `#${NO_ENVELOPE_TAG} takes a charge out of the envelopes, so it can't be a tag on the list.`;
	const same = words.find((w) => tagKey(w.tag) === key);
	if (same === undefined) return undefined;
	if (same.kind === "hidden") return `#${word} can't be used as a tag. Pick another word.`;
	return `#${word} is already ${wordOwnerText(same.kind)}, and that meaning stays. Pick another word.`;
}

// ---------------------------------------------------------------------------------------------------------------
// Reading a note
// ---------------------------------------------------------------------------------------------------------------

/**
 * What a `#word` in a note is. The words that already meant something win, in the order the note reader tries them: a person's
 * tag, `#none`, an envelope's or a fund's tag. Then a defined tag, by its name or its label (ignoring case, `_` and `-`). Anything
 * else is `unknown`: still plain text, and the admin is offered "Add to the tag list".
 */
export type NoteTagKind = "owner" | "none" | "envelope" | "fund" | "debt" | "defined" | "unknown";

/** One `#word` of a note and what it means (MR-191). */
export interface ResolvedNoteTag {
	/** The tag as typed, with its `#` and any `:amount` ("#groceries:62"). */
	readonly text: string;
	/** The word as typed, without the `#` ("Groceries"). */
	readonly name: string;
	/** What the word is. */
	readonly kind: NoteTagKind;
	/** The list's row, when `kind` is `defined`. */
	readonly tag?: PickerTag;
}

/**
 * Sorts every `#word` of a note, in order, each word once (a repeat of the same word is dropped; a split's `:amount` stays on
 * the first). A tag that is on the list and archived still resolves as `defined`, so old notes keep their meaning.
 */
export function resolveNoteTags(
	note: string,
	defined: readonly PickerTag[],
	words: readonly TagWord[],
): ResolvedNoteTag[] {
	const out: ResolvedNoteTag[] = [];
	const seen = new Set<string>();
	for (const found of noteTags(note)) {
		const key = tagKey(found.name);
		if (seen.has(key)) continue;
		seen.add(key);
		const lower = found.name.toLowerCase();
		const base = { text: found.text, name: found.name };
		if (words.some((w) => w.kind === "owner" && w.tag.toLowerCase() === lower)) {
			out.push({ ...base, kind: "owner" });
			continue;
		}
		if (key === NO_ENVELOPE_TAG) {
			out.push({ ...base, kind: "none" });
			continue;
		}
		const word = words.find((w) => w.kind !== "owner" && tagKey(w.tag) === key);
		if (word !== undefined) {
			out.push({ ...base, kind: word.kind === "fund" ? "fund" : word.kind === "debt" ? "debt" : "envelope" });
			continue;
		}
		const listed =
			defined.find((d) => tagKey(d.name) === key) ??
			defined.find((d) => labelKey(d.label) === labelKey(found.name));
		out.push(listed === undefined ? { ...base, kind: "unknown" } : { ...base, kind: "defined", tag: listed });
	}
	return out;
}

/** An unknown tag the notes use: the name the list would take it under, and in how many notes it appears. */
export interface UnlistedTag {
	readonly name: string;
	readonly count: number;
}

/**
 * The unknown `#words` the notes use, most used first (then by name): what the admin is offered "Add to the tag list" for. Each note
 * counts a word once. Spellings of one word (`#Eating_Out`, `#eating-out`) are one row, named the way the list would store it; a
 * word that couldn't be a list name (it ends in a hyphen, or is too long) is left out.
 */
export function unlistedNoteTags(
	notes: readonly string[],
	defined: readonly PickerTag[],
	words: readonly TagWord[],
): UnlistedTag[] {
	const counts = new Map<string, number>();
	for (const note of notes) {
		for (const tag of resolveNoteTags(note, defined, words)) {
			if (tag.kind !== "unknown") continue;
			const name = tidyTagName(tag.name).replace(/_/g, "-");
			if (tagNameProblem(name) !== undefined) continue;
			counts.set(name, (counts.get(name) ?? 0) + 1);
		}
	}
	return [...counts]
		.map(([name, count]) => ({ name, count }))
		.sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// ---------------------------------------------------------------------------------------------------------------
// Usage, for the Insights widgets
// ---------------------------------------------------------------------------------------------------------------

/** What `tagUsage` reads of an entry: its day, its signed amount (money out is negative) and its note. */
export interface TagUsageEntry {
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly note: string;
}

/** One tag's use: how many entries carry it, and what went out and came in (both positive whole cents). */
export interface TagUsageRow {
	readonly tagId: string;
	readonly name: string;
	readonly label: string;
	readonly archived: boolean;
	readonly count: number;
	readonly outCents: number;
	readonly inCents: number;
}

/** How much the defined and unlisted tags were used over a range. */
export interface TagUsage {
	/** The defined tags that were used in the range, most entries first (then by name). A tag nothing carries is left out. */
	readonly rows: readonly TagUsageRow[];
	/** The unknown words that were used in the range, with the same figures; most entries first (then by name). */
	readonly unlisted: readonly (UnlistedTag & { readonly outCents: number; readonly inCents: number })[];
	/** How many entries in the range carry no defined tag at all (an entry with only an envelope tag counts here). */
	readonly untaggedCount: number;
}

/**
 * Counts and totals the entries of a range (both days inclusive) by defined tag. An entry that carries two tags counts in full under
 * each, so the rows add up to more than the entries when tags overlap: sum a row, never the rows. Money out and money in are
 * kept apart (a refund is not negative spending); a zero entry counts but adds nothing. A word that is an envelope, a fund, a
 * person or `#none` never counts here: its older meaning wins. Pass `words` to say which words those are.
 */
export function tagUsage(
	entries: readonly TagUsageEntry[],
	defined: readonly PickerTag[],
	range: { readonly from: IsoDate; readonly to: IsoDate },
	words: readonly TagWord[] = [],
): TagUsage {
	const byId = new Map<string, { tag: PickerTag; count: number; out: number; in: number }>();
	const other = new Map<string, { count: number; out: number; in: number }>();
	let untaggedCount = 0;
	for (const entry of entries) {
		if (compareDates(entry.date, range.from) < 0 || compareDates(entry.date, range.to) > 0) continue;
		const out = entry.amountCents < 0 ? -entry.amountCents : 0;
		const into = entry.amountCents > 0 ? entry.amountCents : 0;
		let tagged = false;
		// An entry counts once under a tag however many spellings its note uses (`#sub` and `#subscription`, the name and the label).
		const seenIds = new Set<string>();
		for (const tag of resolveNoteTags(entry.note, defined, words)) {
			if (tag.kind === "defined" && tag.tag !== undefined) {
				tagged = true;
				if (seenIds.has(tag.tag.id)) continue;
				seenIds.add(tag.tag.id);
				const row = byId.get(tag.tag.id) ?? { tag: tag.tag, count: 0, out: 0, in: 0 };
				row.count += 1;
				row.out += out;
				row.in += into;
				byId.set(tag.tag.id, row);
			} else if (tag.kind === "unknown") {
				const name = tidyTagName(tag.name).replace(/_/g, "-");
				if (tagNameProblem(name) !== undefined) continue;
				const row = other.get(name) ?? { count: 0, out: 0, in: 0 };
				row.count += 1;
				row.out += out;
				row.in += into;
				other.set(name, row);
			}
		}
		if (!tagged) untaggedCount += 1;
	}
	const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
	return {
		rows: [...byId.values()]
			.map((r): TagUsageRow => ({
				tagId: r.tag.id,
				name: r.tag.name,
				label: r.tag.label,
				archived: r.tag.archived,
				count: r.count,
				outCents: r.out,
				inCents: r.in,
			}))
			.sort((a, b) => b.count - a.count || byName(a.name, b.name)),
		unlisted: [...other]
			.map(([name, r]) => ({ name, count: r.count, outCents: r.out, inCents: r.in }))
			.sort((a, b) => b.count - a.count || byName(a.name, b.name)),
		untaggedCount,
	};
}
