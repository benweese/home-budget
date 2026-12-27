/**
 * Avatars for people. A person's avatar is one of two things: a colour with an icon (or their initials) on it, or a small
 * picture they uploaded (`avatar-picture.ts`). The colour and the icon are short keys that name what the app draws itself;
 * no key (or one that isn't in the list) means "show initials" on the person's automatic colour. The app owns the drawings;
 * this file owns which keys exist, so the database, the wire and the page agree. The icon and the initials are always drawn
 * on the colour, so a person is never told apart by colour alone.
 */

/**
 * The built-in icons, in the order a picker will list them. The first six are the original badges and keep their keys (a
 * saved key is never renamed); the animals and shapes after them were added with the colour choice.
 */
export const AVATAR_KEYS = [
	"badge-1",
	"badge-2",
	"badge-3",
	"badge-4",
	"badge-5",
	"badge-6",
	"bobcat",
	"owl",
	"fish",
	"bird",
	"paw",
	"heart",
	"star",
] as const;

/** The stored name of one built-in avatar icon. */
export type AvatarKey = (typeof AVATAR_KEYS)[number];

/** Whether a value is one of the built-in avatar keys. */
export function isAvatarKey(value: unknown): value is AvatarKey {
	return AVATAR_KEYS.some((key) => key === value);
}

/** A stored value as page data: the key when it is a built-in one, else null (show initials). */
export function avatarOf(stored: unknown): AvatarKey | null {
	return isAvatarKey(stored) ? stored : null;
}

/** What each built-in avatar is called in words, for the picker (the badge itself is decoration). */
export const AVATAR_NAMES: Readonly<Record<AvatarKey, string>> = {
	"badge-1": "Diamond",
	"badge-2": "Crescent moon",
	"badge-3": "Leaf",
	"badge-4": "Waves",
	"badge-5": "Sparkle",
	"badge-6": "Hills",
	bobcat: "Bobcat",
	owl: "Owl",
	fish: "Fish",
	bird: "Bird",
	paw: "Paw print",
	heart: "Heart",
	star: "Star",
};

/** The picker's value for "no picture, show my initials". */
export const AVATAR_INITIALS = "initials";

/**
 * The colours a person can pick for their avatar, in the order of the design tokens `avatar1` to `avatar8` (so the position is
 * the token). Every one clears 4.5:1 with the dark glyph or initials drawn on it and 3:1 against both surfaces: `ui-tokens`
 * checks each pair, and the high-contrast and forced-colours looks drop the colour for system colours (the icon stays).
 */
export const AVATAR_COLOURS = [
	"violet",
	"teal",
	"pink",
	"blue",
	"sand",
	"orange",
	"green",
	"silver",
] as const;

/** The stored name of one avatar colour. */
export type AvatarColour = (typeof AVATAR_COLOURS)[number];

/** What each colour is called in words, for the picker (a colour is never the only way to tell a choice apart). */
export const AVATAR_COLOUR_NAMES: Readonly<Record<AvatarColour, string>> = {
	violet: "Violet",
	teal: "Teal",
	pink: "Pink",
	blue: "Blue",
	sand: "Sand",
	orange: "Orange",
	green: "Green",
	silver: "Silver",
};

/** Whether a value is one of the palette's colour keys. */
export function isAvatarColour(value: unknown): value is AvatarColour {
	return AVATAR_COLOURS.some((colour) => colour === value);
}

/** A stored value as page data: the colour key when it is one of the palette's, else null (the automatic colour). */
export function avatarColourOf(stored: unknown): AvatarColour | null {
	return isAvatarColour(stored) ? stored : null;
}

/**
 * How many colours the automatic pick chooses from: the first six, which is all there were before the picker, so nobody's
 * badge changes colour when the palette grows.
 */
export const AUTO_COLOUR_COUNT = 6;

/** The automatic colour of a person with no colour picked: one of the original six (the same for the same id, every time). */
export function autoAvatarColour(personId: string, avatar: AvatarKey | null): AvatarColour {
	const legacy = avatar === null ? -1 : AVATAR_KEYS.indexOf(avatar);
	if (legacy >= 0 && legacy < AUTO_COLOUR_COUNT) return colourAt(legacy);
	let sum = 0;
	for (const char of personId) sum += char.codePointAt(0) ?? 0;
	return colourAt(sum % AUTO_COLOUR_COUNT);
}

/** The colour a badge is drawn in: the one picked, or the automatic one. */
export function avatarColourFor(
	person: { readonly id: string; readonly avatar: AvatarKey | null },
	colour: AvatarColour | null,
): AvatarColour {
	return colour ?? autoAvatarColour(person.id, person.avatar);
}

const colourAt = (index: number): AvatarColour => AVATAR_COLOURS.at(index) ?? "violet";
