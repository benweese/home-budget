/**
 * Avatars for people: a short key that names one of the built-in badges the app draws itself. The data never holds
 * an image. No key (or a key that isn't in the list) means "show initials". The app owns the drawings; this file owns
 * which keys exist, so the database, the wire and the page agree.
 */

/** The built-in avatars, in the order a picker will list them. */
export const AVATAR_KEYS = ["badge-1", "badge-2", "badge-3", "badge-4", "badge-5", "badge-6"] as const;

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
};

/** The picker's value for "no picture, show my initials". */
export const AVATAR_INITIALS = "initials";
