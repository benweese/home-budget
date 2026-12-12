/**
 * What the merchant cleanup wizard reads (MR-228): the household's bank-sourced entries of the last {@link WIZARD_DAYS} days as
 * lines, handed to core's `cleanupWizardSnapshot`. The Worker never stores the bank's raw text, so a line is the entry's note
 * (tags stripped), like the Aliases page's recent lines. Which line may be seen is decided HERE, as for every other view: a line that
 * touches another person's private envelope (by part or by a note's tag), or a charge another person ticked Private, is marked
 * hidden and core leaves it out whole, so it is no step, no count and no example (the Admin included). An entry a person has
 * changed is not read: its note may be what they typed, not the bank's words. Read only; nothing is written.
 */

import {
	addDays,
	cleanupWizardSnapshot,
	stripNoteTags,
	type CleanupWizardSnapshot,
	type WizardLine,
} from "@home-budget/core";
import type { Db } from "../db/index.ts";
import { accountFromRow } from "../db/map.ts";
import * as t from "../db/schema.ts";
import { aliasesSnapshotOf, loadAliasRecords, loadPersonEditedIds } from "./aliases-data.ts";
import type { Clock, Viewer } from "./env.ts";
import { loadHousehold, type Household } from "./load.ts";
import { privacyFor, type Privacy } from "./privacy.ts";
import { settingsOn } from "./views.ts";

/** How far back the wizard reads, in days before today. */
export const WIZARD_DAYS = 365;
/** Most lines it reads (the newest). */
export const WIZARD_LINE_LIMIT = 3_000;

/** The household's lines as the viewer may read them: hidden ones are kept only so core can drop them, never shown. */
export function wizardLines(
	household: Household,
	privacy: Privacy,
	today: Clock["today"],
	edited: ReadonlySet<string>,
): WizardLine[] {
	const from = addDays(today, -WIZARD_DAYS);
	const lines = household.entries.flatMap((entry): WizardLine[] => {
		if (entry.source !== "bank" || entry.date < from || entry.date > today || edited.has(entry.id)) return [];
		const text = stripNoteTags(entry.note);
		if (text === "") return [];
		const hidden =
			entry.parts.some((p) => privacy.hides(p.envelopeId)) ||
			privacy.note(entry.note) !== entry.note ||
			privacy.entryHidden(entry.id);
		// A hidden line carries no words at all, so nothing downstream can leak them.
		return [
			{
				id: entry.id,
				date: entry.date,
				text: hidden ? "" : text,
				amountCents: entry.amountCents,
				hidden,
			},
		];
	});
	return lines.slice(-WIZARD_LINE_LIMIT);
}

/** Reads the wizard's steps, fresh. */
export async function loadCleanupWizard(
	db: Db,
	clock: Clock,
	viewer: Viewer,
): Promise<CleanupWizardSnapshot> {
	const [household, aliases, edited, accountRows] = await Promise.all([
		loadHousehold(db),
		loadAliasRecords(db),
		loadPersonEditedIds(db),
		db.select().from(t.accounts),
	]);
	const privacy = privacyFor(household, viewer);
	// The aliases table; the wizard reads its own lines, not the page's sample ones.
	const table = aliasesSnapshotOf(household, aliases, clock, viewer);
	return cleanupWizardSnapshot({
		snapshot: table,
		lines: wizardLines(household, privacy, clock.today, edited),
		hiddenEnvelopeIds: new Set(household.everyEnvelope.filter((e) => privacy.hides(e.id)).map((e) => e.id)),
		accounts: accountRows.map(accountFromRow),
		mortgageWords: settingsOn(household, clock).mortgageWords,
	});
}
