/**
 * Tag chips on a Ledger line (MR-275): the tags the household chose on purpose, drawn under a line as links to the Search page.
 * Only a DEFINED tag (a row of the tag list) becomes a chip. An envelope's tag, a fund's, a person's, `#none` and a word that is
 * not on the list stay plain text in the note, as they always were. Pure: the note, the list and the words go in, the chips come out.
 */

import { resolveNoteTags, type PickerTag, type TagWord } from "./defined-tags.ts";

/** One chip: the words people read, and the word the Search page is asked for. */
export interface LineTagChip {
	/** The tag list's row. */
	readonly tagId: string;
	/** The words people read ("Subscription"). */
	readonly label: string;
	/** The word as the note spells it, without the `#`: Search finds the lines that spell it that way too. */
	readonly query: string;
}

/** The address of the Search page filtered to one tag word (the page reads `tag` from the address). */
export const tagSearchPath = (searchPath: string, word: string, existing = ""): string => {
	const params = new URLSearchParams(existing);
	params.set("tag", word);
	return `${searchPath}?${params.toString()}`;
};

/**
 * The chips for one note, in the order the tags are written, each tag once (`#sub #subscription` is one chip). A note nobody may
 * read (a Private purchase's) has no chips: pass an empty note.
 */
export function lineTagChips(
	note: string,
	defined: readonly PickerTag[],
	words: readonly TagWord[],
): LineTagChip[] {
	const seen = new Set<string>();
	const chips: LineTagChip[] = [];
	for (const read of resolveNoteTags(note, defined, words)) {
		if (read.kind !== "defined" || read.tag === undefined) continue;
		if (seen.has(read.tag.id)) continue;
		seen.add(read.tag.id);
		chips.push({ tagId: read.tag.id, label: read.tag.label, query: read.name });
	}
	return chips;
}
