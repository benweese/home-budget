/**
 * What an avatar badge needs to know about a person, as pure functions (no drawing): the initials, and which of the
 * six badge colours a person gets. The drawings live in `components/Avatar.tsx`.
 */

import { AVATAR_KEYS, type AvatarKey } from "@home-budget/core";

/** A person as the avatar sees them: a name to write, a built-in avatar key (or none), and a stable id. */
export interface AvatarPerson {
	/** Picks the colour of the initials badge, so the same person always gets the same one. */
	readonly id: string;
	readonly name: string;
	/** null = show the person's initials. */
	readonly avatar: AvatarKey | null;
}

/** How many badge colours there are: one per built-in avatar (the CSS has `--hb-color-avatar1` to `avatar6`; a test checks the count). */
export const TONE_COUNT = AVATAR_KEYS.length;

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** The first whole character the reader sees (a flag, a family emoji or a letter with its accent is one). */
function firstGrapheme(text: string): string {
	for (const part of segmenter.segment(text)) return part.segment;
	return "";
}

/**
 * One word's initial: its first letter or number (so "(Bob)" is "B"), upper-cased and then cut to one whole character
 * ("ß" upper-cases to "SS", which is one initial: "S"). A word with no letter or number (an emoji) gives its first
 * whole character.
 */
function initialOfWord(word: string): string {
	const at = word.search(/[\p{L}\p{N}]/u);
	if (at < 0) return firstGrapheme(word);
	return firstGrapheme(word.slice(at).toLocaleUpperCase("en-US"));
}

/** The initial of each of the first two words of a name: "Wednesday Addams" → "WA", "gomez" → "G". "?" for no name. */
export function initialsOf(name: string): string {
	const words = name.split(/\s+/).filter((word) => word !== "");
	const letters = words.slice(0, 2).map(initialOfWord).join("");
	return letters === "" ? "?" : letters;
}

/** The badge colour (0 to 5) of a person with no avatar key: a stable pick from their id. */
export function toneOfPerson(id: string): number {
	let sum = 0;
	for (const char of id) sum += char.codePointAt(0) ?? 0;
	return sum % TONE_COUNT;
}

/** The badge colour (0 to 5) of a built-in avatar: each one keeps its own. */
export function toneOfAvatar(key: AvatarKey): number {
	return AVATAR_KEYS.indexOf(key);
}

/** The badge colour (0 to 5) a person's badge is drawn in. */
export function toneOf(person: AvatarPerson): number {
	return person.avatar === null ? toneOfPerson(person.id) : toneOfAvatar(person.avatar);
}
