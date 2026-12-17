/**
 * What an avatar badge needs to know about a person, as pure functions (no drawing): the initials, and which of the
 * eight badge colours a person gets. The drawings live in `components/Avatar.tsx`.
 */

import {
	AVATAR_COLOURS,
	autoAvatarColour,
	avatarColourFor,
	type AvatarColour,
	type AvatarKey,
} from "@home-budget/core";

/**
 * A person as the avatar sees them: a name to write, an icon key (or none), and a stable id. The colour and the picture are
 * the person's own choices: a field set here (even to `null`) is what is drawn, and one left out is looked up by `id` in the
 * household's looks (`AvatarLooks`), so a list of owners never has to carry them.
 */
export interface AvatarPerson {
	/** Picks the automatic colour of the badge, so the same person always gets the same one, and finds their look. */
	readonly id: string;
	readonly name: string;
	/** null = show the person's initials. */
	readonly avatar: AvatarKey | null;
	/** The colour picked (null = the automatic one). Left out = the household's look for this id. */
	readonly colour?: AvatarColour | null;
	/** The uploaded picture's data address (null = none). Left out = the household's look for this id. */
	readonly picture?: string | null;
}

/** How many badge colours there are (the CSS has `--hb-color-avatar1` to `avatar8`; a test checks the count). */
export const TONE_COUNT = AVATAR_COLOURS.length;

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

/** The automatic badge colour (0 to 5) of a person with no colour picked: a stable pick from their id. */
export function toneOfPerson(id: string): number {
	return AVATAR_COLOURS.indexOf(autoAvatarColour(id, null));
}

/** The badge colour (0 to 7) a person's badge is drawn in: the one picked, else the automatic one (an original badge keeps its own). */
export function toneOf(person: AvatarPerson, colour: AvatarColour | null = person.colour ?? null): number {
	return AVATAR_COLOURS.indexOf(avatarColourFor(person, colour));
}
