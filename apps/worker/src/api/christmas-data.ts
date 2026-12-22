/**
 * What the Christmas page reads (MR-488 to MR-492): one season's gifts, budgets and whether it is closed, with the fund envelopes the
 * viewer may pick. The money maths is core's (`christmasPage`); this file only reads rows. A fund envelope another person made private is
 * read through `privacyFor`, like every other view that carries an envelope: its id is opaque and its name is "Private".
 */

import {
	envelopeNameFor,
	parseIsoDate,
	upcomingChristmasYear,
	type ChristmasBudget,
	type ChristmasData,
	type ChristmasGift,
	type ChristmasSeasonRows,
	type Envelope,
} from "@home-budget/core";
import { asc, eq } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { loadHousehold } from "./load.ts";
import { PRIVATE_NAME, privacyFor, type Privacy } from "./privacy.ts";

type GiftRow = typeof t.christmasGifts.$inferSelect;

/** A gift as core reads it, with a fund shown the way this viewer may see it (`privacy`, and the names of every fund by id). */
export function giftFromRow(
	row: GiftRow,
	privacy: Privacy,
	fundNames: ReadonlyMap<string, string>,
): ChristmasGift {
	return {
		id: row.id,
		year: row.year,
		recipient: row.recipient,
		item: row.item,
		plannedCents: row.plannedCents,
		...(row.actualCents === null ? {} : { actualCents: row.actualCents }),
		buyer: row.buyer,
		...(row.purchasedOn === null ? {} : { purchasedOn: parseIsoDate(row.purchasedOn) }),
		...(row.note === null ? {} : { note: row.note }),
		...(row.fundId === null
			? {}
			: {
					fundId: privacy.id(row.fundId),
					fundName: privacy.hides(row.fundId) ? PRIVATE_NAME : (fundNames.get(row.fundId) ?? "A fund"),
				}),
		archived: row.archivedAt !== null,
	};
}

/** The season as a check reads it: the gifts as stored (a fund's real id), and whether the year is closed. */
export async function seasonRowsOf(db: Db, year: number): Promise<ChristmasSeasonRows> {
	const [rows, closed] = await Promise.all([
		db
			.select()
			.from(t.christmasGifts)
			.where(eq(t.christmasGifts.year, year))
			.orderBy(asc(t.christmasGifts.id)),
		db
			.select({ year: t.christmasSeasons.year })
			.from(t.christmasSeasons)
			.where(eq(t.christmasSeasons.year, year))
			.get(),
	]);
	// A check compares fields, so it reads the real fund id (no privacy here).
	const none: Privacy = {
		hides: () => false,
		id: (id) => id,
		note: (n) => n,
		entryNote: (_id, n) => n,
		entryHidden: () => false,
	};
	return { year, closed: closed !== undefined, gifts: rows.map((row) => giftFromRow(row, none, new Map())) };
}

/** A stored gift (`seasonRowsOf`) as this viewer was sent it: a fund they may not see has its opaque id. */
export const giftAsSeen =
	(privacy: Privacy) =>
	(gift: ChristmasGift): ChristmasGift =>
		gift.fundId === undefined ? gift : { ...gift, fundId: privacy.id(gift.fundId) };

/** The fund envelopes a viewer may pick, by name (another person's private one is not offered). */
export const fundsFor = (envelopes: readonly Envelope[], viewer: Viewer): { id: string; name: string }[] =>
	envelopes.flatMap((e) => {
		const name = e.kind === "fund" ? envelopeNameFor(e, viewer.id) : undefined;
		return name === undefined ? [] : [{ id: e.id, name }];
	});

/** Everything the page reads for `year` (the next Christmas when none is asked for). */
export async function loadChristmas(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	requested: number | undefined,
): Promise<ChristmasData> {
	const year = requested ?? upcomingChristmasYear(clock.today);
	const [gifts, budgets, seasons, allYears, household] = await Promise.all([
		db
			.select()
			.from(t.christmasGifts)
			.where(eq(t.christmasGifts.year, year))
			.orderBy(asc(t.christmasGifts.id)),
		db.select().from(t.christmasBudgets).where(eq(t.christmasBudgets.year, year)),
		db.select().from(t.christmasSeasons),
		db.selectDistinct({ year: t.christmasGifts.year }).from(t.christmasGifts),
		loadHousehold(db, { entriesFrom: clock.today }),
	]);
	const privacy = privacyFor(household, viewer);
	const fundNames = new Map(household.everyEnvelope.map((e) => [e.id, e.name]));
	const closedOn = seasons.find((s) => s.year === year)?.closedOn;
	const years = [
		...new Set([
			upcomingChristmasYear(clock.today),
			year,
			...allYears.map((r) => r.year),
			...seasons.map((s) => s.year),
		]),
	].toSorted((a, b) => b - a);
	const budgetRows: ChristmasBudget[] = budgets.map((b) => ({ buyer: b.buyer, cents: b.cents }));
	return {
		today: clock.today,
		year,
		years,
		...(closedOn === undefined ? {} : { closedOn: parseIsoDate(closedOn) }),
		gifts: gifts.map((row) => giftFromRow(row, privacy, fundNames)),
		budgets: budgetRows,
		funds: fundsFor(household.envelopes, viewer),
		viewerRole: viewer.role,
	};
}
