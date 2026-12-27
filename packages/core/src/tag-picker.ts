/**
 * The tag picker (MR-194): choosing from the defined tag list while typing a note. The note stays the one place a tag is kept
 * (`#name`), so the picker never holds a second copy: what is ticked is read from the note every time, picking writes `#name` into the
 * note and unpicking takes it out, and a `#tag` typed by hand shows ticked the same way. Pure: notes in, notes out.
 */

import { resolveNoteTags, type PickerTag, type TagWord } from "./defined-tags.ts";
import { removeNoteTags } from "./tags.ts";

/** One choice in the picker: a tag on the list, and whether the note carries it. */
export interface TagChoice {
	readonly tag: PickerTag;
	readonly picked: boolean;
}

/**
 * The choices for `note`, in the list's order. A tag is picked when any `#word` of the note reads as it (its name, or its label ignoring
 * case, `_` and `-`), unless the word already means an envelope, a fund, a person or `#none`, whose meaning wins.
 */
export function tagChoices(
	note: string,
	tags: readonly PickerTag[],
	words: readonly TagWord[] = [],
): TagChoice[] {
	const carried = new Set<string>();
	for (const read of resolveNoteTags(note, tags, words)) {
		if (read.kind === "defined" && read.tag !== undefined) carried.add(read.tag.id);
	}
	return tags.map((tag) => ({ tag, picked: carried.has(tag.id) }));
}

/** The note after picking a tag, or why it didn't fit. */
export type TagPick =
	{ readonly ok: true; readonly note: string } | { readonly ok: false; readonly message: string };

/** What picking `tag` does to `note`: `#name` goes on the end, after one space (a note that is blank becomes just the tag). Already there: nothing changes. */
export function pickTag(
	note: string,
	tag: PickerTag,
	tags: readonly PickerTag[],
	maxLength: number,
	words: readonly TagWord[] = [],
): TagPick {
	if (tagChoices(note, tags, words).some((c) => c.picked && c.tag.id === tag.id)) return { ok: true, note };
	const base = note.trimEnd();
	const next = base === "" ? `#${tag.name}` : `${base} #${tag.name}`;
	if (next.length > maxLength) {
		return {
			ok: false,
			message: `There isn't room for #${tag.name}: a note holds ${String(maxLength)} characters.`,
		};
	}
	return { ok: true, note: next };
}

/** What unpicking `tag` does to `note`: every `#word` that reads as it goes (with its space), the rest of the note stays as typed. */
export function unpickTag(
	note: string,
	tag: PickerTag,
	tags: readonly PickerTag[],
	words: readonly TagWord[] = [],
): string {
	return removeNoteTags(note, (name) => {
		const read = resolveNoteTags(`#${name}`, tags, words).at(0);
		return read?.kind === "defined" && read.tag?.id === tag.id;
	});
}
