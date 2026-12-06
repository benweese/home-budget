/**
 * What the Aliases page reads (MR-118), built from the household's rows: the active aliases, the choices an alias may
 * point at, the money movements, the household's bank words and the recent lines to compare. One loader serves the
 * page's read and the write's re-check, so a save is checked against exactly the data the page was shown.
 *
 * The Worker never stores the bank's raw text, so the "recent lines" are the notes of the entries that came from the
 * bank in the last {@link RECENT_LINE_DAYS} days (tags stripped), newest first. A line that would show another
 * person's private envelope is left out, never masked.
 */

import {
	addDays,
	stripNoteTags,
	type AliasChoice,
	type AliasRecord,
	type AliasesSnapshot,
	type MovementLine,
} from "@home-budget/core";
import { asc, isNull } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { aliasFromRow } from "../db/map.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { loadHousehold, type Household } from "./load.ts";
import { privacyFor, type Privacy } from "./privacy.ts";
import { settingsOn } from "./views.ts";

/** How far back the recent lines reach, in days before today. */
export const RECENT_LINE_DAYS = 90;
/** Most recent lines the page is sent. */
export const RECENT_LINE_LIMIT = 200;

/** The active aliases (a removed one is archived and never read), in id order. */
export async function loadAliasRecords(db: Db): Promise<AliasRecord[]> {
	const rows = await db
		.select()
		.from(t.aliases)
		.where(isNull(t.aliases.archivedAt))
		.orderBy(asc(t.aliases.id));
	return rows.map((row) => ({ id: row.id, ...aliasFromRow(row), notes: row.notes }));
}

/** Envelopes an alias may point at: open, shared (never a private one, so no private name leaves) and for spending. */
const envelopeChoices = (household: Household): AliasChoice[] =>
	household.envelopes
		.filter((e) => !e.private && e.closedOn === undefined && e.kind === "budget")
		.map((e) => ({ value: e.id, label: e.name }));

/** People who may own an entry: those with a login (a child has none). */
const ownerChoices = (household: Household): AliasChoice[] =>
	household.people.flatMap((p) => (p.role === null ? [] : [{ value: p.id, label: p.name }]));

/**
 * Recent bank lines as the page compares them. The household's entries come oldest first, so the newest is last. `withNotes`
 * (the Money movements page) also carries the whole note when it has `#tags`: a money movement reads them as words.
 */
function recentLines(
	household: Household,
	privacy: Privacy,
	today: Clock["today"],
	withNotes: boolean,
): MovementLine[] {
	const from = addDays(today, -RECENT_LINE_DAYS);
	const lines = household.entries.flatMap((entry): MovementLine[] => {
		if (entry.source !== "bank" || entry.date < from) return [];
		// Another person's private envelope, or a note that names one: the line is not sent at all.
		if (entry.parts.some((p) => privacy.hides(p.envelopeId)) || privacy.note(entry.note) !== entry.note) {
			return [];
		}
		const text = stripNoteTags(entry.note);
		if (text === "") return [];
		return [
			{
				text,
				...(withNotes && entry.note !== text ? { note: entry.note } : {}),
				amountCents: entry.amountCents,
			},
		];
	});
	return lines.reverse().slice(0, RECENT_LINE_LIMIT);
}

/** The page's data, from rows already read. */
export function aliasesSnapshotOf(
	household: Household,
	aliases: readonly AliasRecord[],
	clock: Clock,
	viewer: Viewer,
	withNotes = false,
): AliasesSnapshot & { readonly lines: readonly MovementLine[] } {
	return {
		aliases,
		envelopes: envelopeChoices(household),
		people: ownerChoices(household),
		movements: household.movementRows,
		words: settingsOn(household, clock).bankLineWords,
		lines: recentLines(household, privacyFor(household, viewer), clock.today, withNotes),
	};
}

/** Reads everything the Aliases page needs, fresh. */
export async function loadAliasesSnapshot(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	withNotes = false,
): Promise<AliasesSnapshot & { readonly lines: readonly MovementLine[] }> {
	const [household, aliases] = await Promise.all([loadHousehold(db), loadAliasRecords(db)]);
	return aliasesSnapshotOf(household, aliases, clock, viewer, withNotes);
}
