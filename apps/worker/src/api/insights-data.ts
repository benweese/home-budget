/**
 * What the Insights widgets read (MR-230), built from the household's rows. The Worker reads only the last few months of entries
 * from D1 (plus the day of the very first entry, so "no history yet" is told from "nothing spent"), hides what the viewer may
 * not see (another person's private envelope: an opaque id and no name; a Private purchase: no description), and hands the
 * rest to core's `buildInsights`. No money rule lives here, and nothing is written.
 */

import {
	christmasTagsUsed,
	addMonths,
	buildInsights,
	insightsMonthCount,
	monthOf,
	monthStart,
	parseIsoDate,
	pickerTagOf,
	type Envelope,
	type InsightsInput,
	type InsightsView,
	type LedgerEntryFacts,
} from "@home-budget/core";
import { isNull, min } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import type { HouseholdSettings } from "../db/settings.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { loadHousehold, type Household } from "./load.ts";
import { forecastEntryOf } from "./model.ts";
import { PRIVATE_NAME, privacyFor, type Privacy } from "./privacy.ts";
import { loadTagRows, tagWordsOf } from "./tags-data.ts";
import { settingsOn } from "./views.ts";

/** Another person's private envelope as the viewer may know it: an opaque id and the name `Private`. */
const masked = (envelope: Envelope, privacy: Privacy): Envelope =>
	privacy.hides(envelope.id)
		? { ...envelope, id: privacy.id(envelope.id), name: PRIVATE_NAME, tag: privacy.id(envelope.id) }
		: envelope;

const hasUserNote = (entry: { readonly userNote?: string | undefined }): boolean =>
	entry.userNote !== undefined && entry.userNote !== "";
/**
 * What Insights (and the year in review, which reads the same entries) is given for one viewer: the entries and envelopes with
 * another person's private things hidden, the facts that mark a Private tick or a money movement, and the day the history began.
 */
export function insightsInputOf(
	household: Household,
	settings: HouseholdSettings,
	privacy: Privacy,
	viewer: Viewer,
	firstDay: string | null | undefined,
	tags?: InsightsInput["tags"],
): InsightsInput {
	const entryFacts = household.entries.flatMap((entry): LedgerEntryFacts[] =>
		entry.movementKind === undefined && entry.privateBy === undefined && !hasUserNote(entry)
			? []
			: [
					{
						entryId: entry.id,
						source: entry.source,
						confirmed: entry.confirmed,
						...(entry.movementKind === undefined ? {} : { movement: true }),
						...(entry.movementKind === "savings in" ? { savingsIn: true } : {}),
						...(entry.privateBy === undefined ? {} : { privateBy: entry.privateBy }),
						// A person's note is read for tag counts only (MR-270); a line the viewer may not read carries none.
						...(!hasUserNote(entry) || privacy.entryHidden(entry.id)
							? {}
							: { userNote: privacy.note(entry.userNote ?? "") }),
					},
				],
	);
	return {
		viewerId: viewer.id,
		timeZone: settings.timeZone,
		// Every envelope, archived ones too: an old purchase keeps its envelope's name.
		envelopes: household.everyEnvelope.map((e) => masked(e, privacy)),
		entries: household.entries.map((entry) => {
			const read = forecastEntryOf(entry, household.movementRows, settings.mortgageWords);
			return {
				...read,
				note: privacy.entryNote(entry.id, read.note),
				parts: read.parts.map((p) => ({ ...p, envelopeId: privacy.id(p.envelopeId) })),
			};
		}),
		entryFacts,
		// An alias made for another person's private envelope points at its opaque id, so core keeps its name back.
		aliases: household.aliases.map((a) =>
			a.envelopeId === undefined ? a : { ...a, envelopeId: privacy.id(a.envelopeId) },
		),
		movements: household.movementRows,
		words: settings.bankLineWords,
		...(tags === undefined ? {} : { tags }),
		...(firstDay == null ? {} : { historyStart: parseIsoDate(firstDay) }),
	};
}

/** Reads the last `months` calendar months (this one included) and builds the page's view for `viewer`. */
export async function loadInsights(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	months?: number,
): Promise<InsightsView> {
	const asked = insightsMonthCount(months);
	const from = monthStart(addMonths(monthOf(clock.today), -(asked - 1)));
	const [household, first, tagRows] = await Promise.all([
		loadHousehold(db, { entriesFrom: from }),
		db
			.select({ day: min(t.entries.date) })
			.from(t.entries)
			.where(isNull(t.entries.archivedAt))
			.get(),
		loadTagRows(db),
	]);
	const settings = settingsOn(household, clock);
	const privacy = privacyFor(household, viewer);
	return buildInsights(
		insightsInputOf(household, settings, privacy, viewer, first?.day, {
			// The tag totals card (MR-276): a line the viewer may not read (a Private purchase, or one drawing on another person's
			// private envelope) is counted as Private, never sorted by tag.
			defined: tagRows.map(pickerTagOf),
			words: tagWordsOf(household, viewer, false),
			quiet: christmasTagsUsed(household.settingRows),
			hiddenEntryIds: household.entries
				.filter(
					(entry) =>
						privacy.entryHidden(entry.id) || entry.parts.some((part) => privacy.hides(part.envelopeId)),
				)
				.map((entry) => entry.id),
		}),
		{ now: clock.now, months: asked },
	);
}
