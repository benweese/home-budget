/**
 * What the Tags page reads (MR-190 to MR-193), built from the household's rows: the defined tag list (every row, archived ones
 * too), the words that already mean something in notes, and the unknown words the notes use. One loader serves the page's read and
 * the write's re-check, so a save is checked against exactly the data the page was shown, except for one thing: the page is shown
 * only the words the viewer may see, while a write is also checked against another person's private envelope tags (as `hidden`
 * words, which refuse without saying what they are).
 *
 * The same list, without the admin's extras, is what the pickers read (`GET /api/tags`: any signed-in person).
 */

import {
	christmasTagsUsed,
	textWithLineNote,
	tagKey,
	HOUSEHOLD,
	unlistedNoteTags,
	withTagAliases,
	type DefinedTag,
	type TagVocabulary,
	type TagWord,
	type TagsSnapshot,
} from "@home-budget/core";
import { asc } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { tagFromRow } from "../db/map.ts";
import { everyTagAlias } from "../db/settings.ts";
import * as t from "../db/schema.ts";
import type { Viewer } from "./env.ts";
import { loadHousehold, type Household } from "./load.ts";
import { PRIVATE_TAG, privacyFor } from "./privacy.ts";

/** The most unknown words the page offers (the most used first). */
export const UNLISTED_MAX = 50;

/** Every row of the list (archived too), in id order. */
export async function loadTagRows(db: Db): Promise<DefinedTag[]> {
	const rows = await db.select().from(t.tags).orderBy(asc(t.tags.id));
	return rows.map(tagFromRow);
}

/** The words that already mean something: each envelope's tag with its other spellings, each person's tag and the household's. */
export function tagWordsOf(household: Household, viewer: Viewer, withHidden: boolean): TagWord[] {
	const privacy = privacyFor(household, viewer);
	const kindOf = new Map(household.everyEnvelope.map((e) => [e.id, e.kind]));
	const own: TagVocabulary = {
		envelopes: household.everyEnvelope.map((e) => ({ tag: e.tag, envelopeId: e.id })),
		owners: [
			...household.people.map((p) => ({ tag: p.tag, ownerId: p.id })),
			{ tag: HOUSEHOLD, ownerId: HOUSEHOLD },
		],
	};
	// The spellings go on the whole vocabulary first, as the notes' own reader gets them, so a hidden envelope's spelling is hidden too.
	const all = withTagAliases(own, everyTagAlias(household.settingRows)).vocabulary;
	const envelopes = all.envelopes.flatMap((e): TagWord[] => {
		if (privacy.hides(e.envelopeId)) return withHidden ? [{ tag: e.tag, kind: "hidden" }] : [];
		return [{ tag: e.tag, kind: kindOf.get(e.envelopeId) === "fund" ? "fund" : "envelope" }];
	});
	return [
		...envelopes,
		...all.owners.map((o): TagWord => ({ tag: o.tag, kind: "owner" })),
		// A debt's tag (MR-484): the Debts page is the household's, so every viewer may know the word.
		...household.debtTags.map((d): TagWord => ({ tag: d.tag, kind: "debt" })),
		// What a note says in place of a hidden envelope's tag.
		{ tag: PRIVATE_TAG.slice(1), kind: "hidden" },
	];
}

/**
 * The page's data for a viewer: the whole list, the words the viewer may see, and the unknown words in the notes they may read (a
 * private transaction's note is never read, and another person's private envelope tag reads `#private`).
 */
export function tagsSnapshotOf(
	household: Household,
	tags: readonly DefinedTag[],
	viewer: Viewer,
): TagsSnapshot {
	const privacy = privacyFor(household, viewer);
	const words = tagWordsOf(household, viewer, false);
	const notes = household.entries.map((e) =>
		privacy.entryNote(e.id, textWithLineNote(e.note, privacy.entryHidden(e.id) ? undefined : e.userNote)),
	);
	// A Christmas buyer's tag is used on purpose, so it is no typo to offer the list.
	const buyers = new Set(christmasTagsUsed(household.settingRows).map(tagKey));
	const unlisted = unlistedNoteTags(notes, tags, words).filter((u) => !buyers.has(tagKey(u.name)));
	return { tags, words, unlisted: unlisted.slice(0, UNLISTED_MAX) };
}

/** Reads everything the Tags page needs, fresh. */
export async function loadTagsSnapshot(db: Db, viewer: Viewer): Promise<TagsSnapshot> {
	const [household, tags] = await Promise.all([loadHousehold(db), loadTagRows(db)]);
	return tagsSnapshotOf(household, tags, viewer);
}

/**
 * What a write is checked against: the whole list and every word that already means something, a private envelope's tag included
 * (as a `hidden` word, so a refusal can't tell a Member or an Admin what it is).
 */
export async function loadTagsForCheck(db: Db, viewer: Viewer): Promise<TagsSnapshot> {
	const [household, tags] = await Promise.all([loadHousehold(db), loadTagRows(db)]);
	return { tags, words: tagWordsOf(household, viewer, true), unlisted: [] };
}
