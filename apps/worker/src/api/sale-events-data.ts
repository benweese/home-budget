/**
 * What the Sale events section reads (MR-380 to MR-383), built from the household's rows: every event, and the lines that carry an
 * event's word, as the viewer may read them. A line the viewer may not read (a Private purchase, or one drawing on another person's
 * private envelope) is never counted, because its note says nothing to them. The admin also gets what the form checks against: every
 * event, the words that already mean something and the tag list.
 */

import {
	pickerTagOf,
	saleEventsView,
	textWithLineNote,
	type SaleEvent,
	type SaleEventContext,
	type SaleEventEntry,
} from "@home-budget/core";
import type { SaleEventsPage } from "@home-budget/core/wire";
import { asc } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { saleEventFromRow } from "../db/map.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { loadHousehold, type Household } from "./load.ts";
import { privacyFor } from "./privacy.ts";
import { loadTagRows, tagWordsOf } from "./tags-data.ts";

/** Every event, oldest id first. */
export async function loadSaleEventRows(db: Db): Promise<SaleEvent[]> {
	const rows = await db.select().from(t.saleEvents).orderBy(asc(t.saleEvents.id));
	return rows.map(saleEventFromRow);
}

/** The lines the events read, for a viewer: the note (a person's own too) as they may read it, and whether they may read the line at all. */
export function saleEventEntriesOf(household: Household, viewer: Viewer): SaleEventEntry[] {
	const privacy = privacyFor(household, viewer);
	return household.entries.map((e) => {
		const hidden = privacy.entryHidden(e.id) || e.parts.some((part) => privacy.hides(part.envelopeId));
		return {
			date: e.date,
			amountCents: e.amountCents,
			note: privacy.entryNote(e.id, textWithLineNote(e.note, hidden ? undefined : e.userNote)),
			hidden,
		};
	});
}

/** What a write checks against: every event, the words that mean something (another person's private envelope tag too, as a hidden word the page never sees), and the tag list. */
export async function loadSaleEventContext(db: Db, viewer: Viewer): Promise<SaleEventContext> {
	const [events, household, tags] = await Promise.all([
		loadSaleEventRows(db),
		loadHousehold(db),
		loadTagRows(db),
	]);
	return { events, words: tagWordsOf(household, viewer, true), defined: tags.map(pickerTagOf) };
}

/** The section's data for a viewer. */
export async function loadSaleEventsPage(db: Db, clock: Clock, viewer: Viewer): Promise<SaleEventsPage> {
	const [events, household, tags] = await Promise.all([
		loadSaleEventRows(db),
		loadHousehold(db),
		loadTagRows(db),
	]);
	const isAdmin = viewer.role === "admin";
	const view = saleEventsView({
		today: clock.today,
		isAdmin,
		events,
		entries: saleEventEntriesOf(household, viewer),
	});
	return {
		view,
		...(isAdmin
			? { form: { events, words: tagWordsOf(household, viewer, false), defined: tags.map(pickerTagOf) } }
			: {}),
	};
}
