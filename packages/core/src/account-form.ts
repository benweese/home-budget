/**
 * The person's own settings on the Account page: their name, avatar ("account image"), phone and cards. Pure: what is typed
 * comes in, a good value or one plain sentence comes out. The Worker runs the same checks again on its own rows before it
 * writes, so the words are the mock's and the Worker's alike. Not a money rule, so no MR id.
 *
 * Privacy: the full phone number is stored but never sent back; the page only ever gets its last four digits
 * ({@link phoneEndOf}). No sentence here repeats what was typed.
 */

import { AVATAR_INITIALS, AVATAR_KEYS, AVATAR_NAMES, isAvatarKey, type AvatarKey } from "./avatars.ts";

/** Longest name, in characters (after trimming). */
export const ACCOUNT_NAME_MAX = 40;
/** A phone number has 10 to 15 digits (an optional + at the start is not a digit). */
export const PHONE_DIGITS_MIN = 10;
export const PHONE_DIGITS_MAX = 15;
/** The most active cards one person keeps here. */
export const ACCOUNT_CARDS_MAX = 8;

/** One of the person's active cards: its own id and its last four digits. */
export interface AccountCard {
	readonly id: string;
	readonly last4: string;
}

/**
 * What the Account page reads about the signed-in person, and only them. The phone is `phoneEnd` (its last four digits) or
 * none: the whole number never leaves the Worker.
 */
export interface AccountProfile {
	readonly name: string;
	readonly avatar: AvatarKey | null;
	readonly phoneEnd: string | null;
	readonly cards: readonly AccountCard[];
}

/** The four fields a person can get wrong on the page. */
export type AccountField = "name" | "avatar" | "phone" | "card";

export type AccountCheck<T> =
	{ readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

const good = <T>(value: T): AccountCheck<T> => ({ ok: true, value });
const bad = (error: string): AccountCheck<never> => ({ ok: false, error });

/** Control, format (zero-width, direction overrides), private-use and unassigned code points, and the line and paragraph separators. */
const NOT_PLAIN_TEXT = /[\p{C}\p{Zl}\p{Zp}]/u;

/** How two names are compared: look-alike (compatibility) forms folded, spaces runs as one, capitals ignored. */
const nameKey = (name: string): string =>
	name.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase("en-US");

export const NAME_WORDS = {
	blank: "Enter your name.",
	tooLong: `Use ${String(ACCOUNT_NAME_MAX)} characters or fewer.`,
	control: "Use plain text, with no line breaks.",
	taken: "Someone else in the household already has that name. Pick another.",
} as const;

/**
 * Your name: trimmed, any run of spaces inside it made one space, 1 to 40 characters, plain text only (no control, invisible
 * or direction-changing characters, no line or paragraph separators), and not a name another active person has (capitals,
 * spacing and look-alike forms such as full-width letters don't count). `others` is every OTHER active person's name: never
 * include your own.
 */
export function accountNameCheck(typed: string, others: readonly string[]): AccountCheck<string> {
	const trimmed = typed.trim();
	if (NOT_PLAIN_TEXT.test(trimmed)) return bad(NAME_WORDS.control);
	const name = trimmed.replace(/\s+/gu, " ");
	if (name === "") return bad(NAME_WORDS.blank);
	if (Array.from(name).length > ACCOUNT_NAME_MAX) return bad(NAME_WORDS.tooLong);
	const key = nameKey(name);
	if (others.some((other) => nameKey(other) === key)) return bad(NAME_WORDS.taken);
	return good(name);
}

export const PHONE_WORDS = {
	blank: "Type a new phone number.",
	letters: "A phone number has digits only. Leave out letters and words like ext.",
	shape: `That isn't a phone number: use ${String(PHONE_DIGITS_MIN)} to ${String(PHONE_DIGITS_MAX)} digits, with an optional + at the start.`,
} as const;

/** Your phone number as typed: spaces, dashes, dots and brackets are dropped; what is kept is digits with an optional leading +. */
export function accountPhoneCheck(typed: string): AccountCheck<string> {
	if (typed.trim() === "") return bad(PHONE_WORDS.blank);
	if (/[a-z]/i.test(typed)) return bad(PHONE_WORDS.letters);
	const kept = typed.replace(/[^\d+]/g, "");
	const digits = kept.replace(/^\+/, "");
	if (!/^\d+$/.test(digits) || digits.length < PHONE_DIGITS_MIN || digits.length > PHONE_DIGITS_MAX) {
		return bad(PHONE_WORDS.shape);
	}
	return good(kept);
}

/** The last four digits of a stored number, or none when it has fewer than four. The only part of a phone the page sees. */
export function phoneEndOf(stored: string | null): string | null {
	if (stored === null) return null;
	const digits = stored.replace(/\D/g, "");
	return digits.length < 4 ? null : digits.slice(-4);
}

export const CARD_WORDS = {
	shape: "Type the last four digits of the card: four digits, nothing else.",
	taken: "That card is already on an account.",
	tooMany: `You have the most cards the app keeps (${String(ACCOUNT_CARDS_MAX)}). Remove one first.`,
} as const;

/**
 * A card to add: exactly four digits, and not a last four already on an active card of anyone (`taken` is every active
 * card's last four, yours and other people's: the words never say whose). `count` is how many active cards the person has.
 */
export function accountCardCheck(
	typed: string,
	taken: readonly string[],
	count: number,
): AccountCheck<string> {
	const last4 = typed.trim();
	if (!/^[0-9]{4}$/.test(last4)) return bad(CARD_WORDS.shape);
	if (taken.includes(last4)) return bad(CARD_WORDS.taken);
	if (count >= ACCOUNT_CARDS_MAX) return bad(CARD_WORDS.tooMany);
	return good(last4);
}

/** One picture in the picker: its stored `key` (none = initials), the value the radio holds and its written name. */
export interface AvatarChoice {
	readonly value: string;
	readonly label: string;
	readonly key: AvatarKey | null;
}

/** Every built-in avatar by its written name, then Initials. */
export function avatarChoices(): readonly AvatarChoice[] {
	return [
		...AVATAR_KEYS.map(
			// eslint-disable-next-line security/detect-object-injection -- the key is one of AVATAR_KEYS
			(key): AvatarChoice => ({ value: key, label: AVATAR_NAMES[key], key }),
		),
		{ value: AVATAR_INITIALS, label: "Initials", key: null },
	];
}

export const AVATAR_WORDS = { unknown: "Pick one of the pictures, or Initials." } as const;

/** A picked picture: a built-in key, or Initials (stored as none). Anything else, an image address included, is refused. */
export function accountAvatarCheck(choice: string): AccountCheck<AvatarKey | null> {
	if (choice === AVATAR_INITIALS) return good(null);
	if (isAvatarKey(choice)) return good(choice);
	return bad(AVATAR_WORDS.unknown);
}

/** What the name field and the picker start with: what is saved. */
export function accountDraft(profile: AccountProfile): { readonly name: string; readonly avatar: string } {
	return { name: profile.name, avatar: profile.avatar ?? AVATAR_INITIALS };
}

/**
 * What the audit line says about a change to a person's own details: fixed words, never the value (no name, number or card).
 * The Worker writes them and the mock keeps the same ones, so a test can hold both to the rule.
 */
export const ACCOUNT_AUDIT_NOTES = {
	name: "changed name",
	avatar: "changed picture",
	phone: "changed phone",
	phoneRemoved: "removed phone",
	cardAdded: "added a card",
	cardRemoved: "removed a card",
} as const;
