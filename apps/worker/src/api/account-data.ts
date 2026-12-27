/**
 * What the Account page reads: the signed-in person's own name, picture, masked phone and active cards (and only theirs),
 * plus what the checks need that the page never sees (the other people's names, every active card's last four). One loader
 * feeds the page's read and each write's re-check, so a save is checked against the rows as they are now.
 *
 * Privacy: the stored phone number is read here and goes no further than `phoneEndOf` (its last four digits). A card's
 * last four are listed only on its owner's own page and never with a name. They are not secret from everyone, though: the
 * "already on an account" answer tells a signed-in person that four digits are in use (a yes or no about 10,000
 * possibilities), and a member could register a last four before its real owner does. Both are accepted and written down in
 * docs/security/threat-model.md; the admin frees a card (docs/data-model.md).
 */

import {
	avatarColourOf,
	avatarOf,
	avatarPictureOf,
	phoneEndOf,
	type AccountProfile,
	type IsoDate,
} from "@home-budget/core";
import { asc, isNull } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";

/** The facts a check needs, and the person's own profile built from them. */
export interface AccountState {
	readonly profile: AccountProfile;
	/** The stored phone, exactly as saved: for comparing a new one with it, never sent anywhere. */
	readonly storedPhone: string | null;
	/** Every OTHER active person's name (a child's too). */
	readonly otherNames: readonly string[];
	/** The last four of every active card, anyone's, including a card that has ended: all of them are "on an account". */
	readonly takenLast4: readonly string[];
}

/** The person's own card rows that are still in use today (an ended card is history: the admin's Cards page keeps it). */
export const inUse = (toDate: string | null, today: IsoDate): boolean => toDate === null || toDate >= today;

/**
 * The signed-in person's Account page, for its read and for each write's re-check; undefined when they are not an
 * active person.
 */
export async function loadAccount(
	db: Db,
	personId: string,
	today: IsoDate,
): Promise<AccountState | undefined> {
	const [people, cards] = await Promise.all([
		db.select().from(t.people).where(isNull(t.people.archivedAt)),
		db.select().from(t.cards).where(isNull(t.cards.archivedAt)).orderBy(asc(t.cards.id)),
	]);
	const me = people.find((p) => p.id === personId);
	if (me === undefined) return undefined;
	return {
		profile: {
			name: me.name,
			avatar: avatarOf(me.avatar),
			colour: avatarColourOf(me.avatarColour),
			// A row that is no longer a good picture reads as none, so the page never draws what the check would refuse.
			picture: avatarPictureOf(me.avatarPicture),
			phoneEnd: phoneEndOf(me.phone),
			cards: cards
				.filter((c) => c.owner === personId && inUse(c.toDate, today))
				.map((c) => ({ id: c.id, last4: c.last4 })),
		},
		storedPhone: me.phone,
		otherNames: people.filter((p) => p.id !== personId).map((p) => p.name),
		takenLast4: cards.map((c) => c.last4),
	};
}
