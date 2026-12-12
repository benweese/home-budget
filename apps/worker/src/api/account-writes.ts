/**
 * The writes behind the Account page: a person's own name, picture and phone, and adding or removing one of their own cards.
 * Core decides (`accountNameCheck` and the others, on the Worker's own rows); this file persists exactly that, with one
 * audit line that says only what happened (`ACCOUNT_AUDIT_NOTES`), never the value. Nothing is deleted: a removed card is
 * archived. The person written is always the session's: no function here takes an id from a request body.
 *
 * Changing a name, picture or phone is "set it to this", so repeating a press is harmless; one that changes nothing writes
 * nothing, not even an audit line. A new card's id is made from the press's request id, so two copies of one press can only
 * insert once.
 */

import { ACCOUNT_AUDIT_NOTES, ACCOUNT_CARDS_MAX, type AvatarColour, type AvatarKey } from "@home-budget/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { auditWhen } from "./item-writes.ts";

/** The id a new card gets from the press that made it (its own prefix, so it never meets a seeded or imported id). */
export const cardIdFor = (requestId: string): string => `card-req-${requestId}`;

const line = (at: string, viewer: Viewer, action: string, table: string, recordId: string, what: string) => ({
	at,
	actorKind: "person" as const,
	actorId: viewer.id,
	action,
	tableName: table,
	recordId,
	before: null,
	after: JSON.stringify({ what }),
});

/** The columns of the avatar that change together: the icon, and the colour and picture when they are being set (`null` clears the picture). */
export interface AvatarColumns {
	readonly avatar: AvatarKey | null;
	readonly avatarColour?: AvatarColour;
	readonly avatarPicture?: string | null;
}

type PersonChange = { readonly name: string } | AvatarColumns | { readonly phone: string | null };

const notesFor = (change: PersonChange): string => {
	if ("name" in change) return ACCOUNT_AUDIT_NOTES.name;
	if ("avatar" in change) return ACCOUNT_AUDIT_NOTES.avatar;
	return change.phone === null ? ACCOUNT_AUDIT_NOTES.phoneRemoved : ACCOUNT_AUDIT_NOTES.phone;
};

/** Changes one detail of the signed-in person's own row, and says so in the audit log (one batch). */
export async function persistPersonChange(
	db: Db,
	viewer: Viewer,
	clock: Clock,
	change: PersonChange,
): Promise<void> {
	await db.batch([
		db
			.update(t.people)
			.set(change)
			.where(and(eq(t.people.id, viewer.id), isNull(t.people.archivedAt))),
		db
			.insert(t.auditLog)
			.values(line(clock.now.toISOString(), viewer, "update", "people", viewer.id, notesFor(change))),
	]);
}

/**
 * Adds an active card owned by the signed-in person (no dates: the card is theirs from always, like the registry's default),
 * if it still may be added: the insert itself says "no" when the last four is already on an active card of anyone, when the
 * person already has the most cards the app keeps (those still in use today), or when this request id already made a card.
 * The checks and the insert are one statement in one batch, so two presses at once cannot both pass. The audit line is
 * written only when the card is there. Returns whether a card was added; false changes nothing.
 */
export async function persistNewCard(
	db: Db,
	viewer: Viewer,
	clock: Clock,
	requestId: string,
	last4: string,
): Promise<boolean> {
	const id = cardIdFor(requestId);
	const at = clock.now.toISOString();
	const [added] = await db.batch([
		db
			.insert(t.cards)
			.select(
				sql`SELECT ${id}, ${last4}, ${viewer.id}, NULL, NULL, '', ${at}, NULL
					WHERE NOT EXISTS (SELECT 1 FROM cards WHERE id = ${id})
					AND NOT EXISTS (SELECT 1 FROM cards WHERE last4 = ${last4} AND archived_at IS NULL)
					AND (SELECT count(*) FROM cards WHERE owner = ${viewer.id} AND archived_at IS NULL
						AND (to_date IS NULL OR to_date >= ${clock.today})) < ${ACCOUNT_CARDS_MAX}`,
			)
			.returning({ id: t.cards.id }),
		// The audit line only when this request's card is there, and never twice for one card.
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "create",
				table: "cards",
				recordId: id,
				before: null,
				after: { what: ACCOUNT_AUDIT_NOTES.cardAdded },
			},
			sql`EXISTS (SELECT 1 FROM cards WHERE id = ${id} AND owner = ${viewer.id} AND created_at = ${at})
				AND NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'cards' AND record_id = ${id} AND action = 'create')`,
		),
	]);
	return added.length > 0;
}

/** Archives one of the signed-in person's own active cards. Returns false when it isn't theirs, or isn't active any more. */
export async function persistCardRemove(db: Db, viewer: Viewer, clock: Clock, id: string): Promise<boolean> {
	const at = clock.now.toISOString();
	const [archived] = await db.batch([
		db
			.update(t.cards)
			.set({ archivedAt: at })
			.where(and(eq(t.cards.id, id), eq(t.cards.owner, viewer.id), isNull(t.cards.archivedAt)))
			.returning({ id: t.cards.id }),
		// The audit line only when the update just above archived this card (its stamp is this request's moment), and never twice for one card.
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "archive",
				table: "cards",
				recordId: id,
				before: { archivedAt: null },
				after: { what: ACCOUNT_AUDIT_NOTES.cardRemoved },
			},
			sql`EXISTS (SELECT 1 FROM cards WHERE id = ${id} AND owner = ${viewer.id} AND archived_at = ${at})
				AND NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'cards' AND record_id = ${id} AND action = 'archive')`,
		),
	]);
	return archived.length > 0;
}
