/**
 * The Account page's own settings on the wire: the profile the page reads (never a whole phone number: only its last four
 * digits), the writes (change the name, the picture or the phone; add or remove a card) and what they answer. A refusal
 * carries the same words as the checks in `account-form.ts`, because the Worker runs them again on its own rows; a refusal
 * is an answer, not an error. The person is never in a request: the Worker takes them from the session.
 */

import { z } from "zod";
import { AVATAR_COLOURS, AVATAR_KEYS } from "./avatars.ts";
import { AVATAR_PICTURE_MAX_CHARS } from "./avatar-picture.ts";
import type { AccountCard, AccountField, AccountProfile } from "./account-form.ts";

// See simplefin-wire.ts: set before any schema is built (the CSP forbids `eval`).
z.config({ jitless: true });

const cardSchema: z.ZodType<AccountCard> = z.object({
	id: z.string().min(1).max(100),
	last4: z.string().regex(/^[0-9]{4}$/),
});

/** Checks the profile the Worker sends; a phone can only arrive as its last four digits. */
export const accountProfileSchema: z.ZodType<AccountProfile> = z.object({
	name: z.string().max(200),
	avatar: z.enum(AVATAR_KEYS).nullable(),
	colour: z.enum(AVATAR_COLOURS).nullable(),
	// Only the shape here; the Worker stored it only after `checkAvatarPicture`.
	picture: z.string().startsWith("data:image/").max(AVATAR_PICTURE_MAX_CHARS).nullable(),
	phoneEnd: z
		.string()
		.regex(/^[0-9]{4}$/)
		.nullable(),
	cards: z.array(cardSchema).max(100),
});

/**
 * One change to the person's own details. A name is as typed (the check trims it); an avatar is the picker's icon (a key or
 * `initials`) with, each only when it is being set, the colour's key and the picture (a data address, or `null` to remove it); a phone is as typed, or `null` to remove it. What is typed travels once, in the request, and is never answered back.
 */
export type AccountChangeBody =
	| { readonly field: "name"; readonly name: string }
	| {
			readonly field: "avatar";
			readonly avatar: string;
			readonly colour?: string;
			readonly picture?: string | null;
	  }
	| { readonly field: "phone"; readonly phone: string | null };

/** Checks a change request's shape and size only; the `account-form.ts` checks judge the value. */
export const accountChangeBodySchema: z.ZodType<AccountChangeBody> = z.union([
	z.object({ field: z.literal("name"), name: z.string().max(400) }).strict(),
	z
		.object({
			field: z.literal("avatar"),
			avatar: z.string().max(100),
			colour: z.exactOptional(z.string().max(100)),
			picture: z.exactOptional(z.string().max(AVATAR_PICTURE_MAX_CHARS).nullable()),
		})
		.strict(),
	z.object({ field: z.literal("phone"), phone: z.string().max(100).nullable() }).strict(),
]);

/** Add a card by its last four digits, with the press's id so a retry writes once. The owner is the session's person. */
export interface AccountCardBody {
	readonly last4: string;
	readonly requestId: string;
}

/** Checks an add-a-card request; `requestId` is what the new card's id is made from. */
export const accountCardBodySchema: z.ZodType<AccountCardBody> = z
	.object({
		// A card's id is made from this one (the Worker adds a prefix), and an id is at most 64 characters long.
		requestId: z.string().min(1).max(54),
		last4: z.string().max(40),
	})
	.strict();

/** Remove one of your own cards, named by its id. Removing it archives it; the row is kept. */
export interface AccountRemoveBody {
	readonly id: string;
}

/** Checks a remove-a-card request. */
export const accountRemoveBodySchema: z.ZodType<AccountRemoveBody> = z
	.object({ id: z.string().min(1).max(64) })
	.strict();

const FIELDS = ["name", "avatar", "phone", "card"] as const satisfies readonly AccountField[];

/** What an Account write answers. A refusal or a missing card is an answer, not an HTTP error. */
export type AccountResult =
	/** It is saved (or already was): the profile as it is now. */
	| { readonly kind: "saved"; readonly profile: AccountProfile }
	/** The value isn't good: one sentence on its field, nothing written. */
	| { readonly kind: "refused"; readonly field: AccountField; readonly error: string }
	/** The card named isn't there to remove (not this person's, or never was): the profile as it is now. */
	| { readonly kind: "gone"; readonly message: string; readonly profile: AccountProfile };

/** Checks the answer to an Account write before the page uses it. */
export const accountResultSchema: z.ZodType<AccountResult> = z.union([
	z.object({ kind: z.literal("saved"), profile: accountProfileSchema }),
	z.object({ kind: z.literal("refused"), field: z.enum(FIELDS), error: z.string() }),
	z.object({ kind: z.literal("gone"), message: z.string(), profile: accountProfileSchema }),
]);

/** The words for a card that isn't there (shared by the Worker and the mock). */
export const ACCOUNT_CARD_GONE_WORDS = "That card is already gone. Your cards have been read again.";
