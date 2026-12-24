/**
 * What the Christmas page reads (MR-491 to MR-495): one season's gifts, budgets and whether it is closed, with the fund envelopes the
 * viewer may pick. The money maths is core's (`christmasPage`); this file only reads rows. A fund envelope another person made private is
 * read through `privacyFor`, like every other view that carries an envelope: its id is opaque and its name is "Private".
 */

import {
	activeBuyerIds,
	christmasTaggedCents,
	envelopeNameFor,
	parseIsoDate,
	upcomingChristmasYear,
	type ChristmasBudget,
	type ChristmasBuyerInfo,
	type ChristmasCard,
	type ChristmasData,
	type ChristmasEntryRows,
	type ChristmasGift,
	type ChristmasPerson,
	type ChristmasPlanItem,
	type ChristmasSeasonRows,
	type Envelope,
	christmasBuyersFor,
} from "@home-budget/core";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { loadHousehold } from "./load.ts";
import { PRIVATE_NAME, privacyFor, type Privacy } from "./privacy.ts";

type GiftRow = typeof t.christmasGifts.$inferSelect;

/** The stored JSON array of links; anything that isn't an array of words reads as none. */
function linksFrom(json: string): string[] {
	const parsed: unknown = JSON.parse(json);
	return Array.isArray(parsed) ? parsed.filter((link): link is string => typeof link === "string") : [];
}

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
		links: linksFrom(row.links),
		...(row.plannedCents === null ? {} : { plannedCents: row.plannedCents }),
		...(row.actualCents === null ? {} : { actualCents: row.actualCents }),
		...(row.buyer === null ? {} : { buyer: row.buyer }),
		...(row.store === null ? {} : { store: row.store }),
		wrapped: row.wrapped,
		sent: row.sent,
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

/** The buyer list in its own order, removed buyers included, with their tags (MR-560). */
export async function buyersOf(db: Db): Promise<ChristmasBuyerInfo[]> {
	const rows = await db
		.select()
		.from(t.christmasBuyers)
		.orderBy(asc(t.christmasBuyers.sortOrder), asc(t.christmasBuyers.id));
	return rows.map((row) => ({
		id: row.id,
		name: row.name,
		...(row.tag === null ? {} : { tag: row.tag }),
		archived: row.archivedAt !== null,
	}));
}

/** The people listed by name for `year` (removed ones left out). */
async function peopleOf(db: Db, year: number): Promise<ChristmasPerson[]> {
	const rows = await db
		.select()
		.from(t.christmasPeople)
		.where(and(eq(t.christmasPeople.year, year), isNull(t.christmasPeople.archivedAt)))
		.orderBy(asc(t.christmasPeople.name), asc(t.christmasPeople.id));
	return rows.map((row) => ({ id: row.id, year: row.year, name: row.name }));
}

/** The standing card list (removed ones left out). */
async function cardsOf(db: Db): Promise<ChristmasCard[]> {
	const rows = await db
		.select()
		.from(t.christmasCards)
		.where(isNull(t.christmasCards.archivedAt))
		.orderBy(asc(t.christmasCards.name), asc(t.christmasCards.id));
	return rows.map((row) => ({
		id: row.id,
		name: row.name,
		delivery: row.delivery,
		...(row.address === null ? {} : { address: row.address }),
		...(row.fromBuyer === null ? {} : { fromBuyer: row.fromBuyer }),
		...(row.note === null ? {} : { note: row.note }),
		...(row.sentYear === null ? {} : { sentYear: row.sentYear }),
	}));
}

async function plansOf(db: Db, year: number): Promise<ChristmasPlanItem[]> {
	const rows = await db
		.select()
		.from(t.christmasPlans)
		.where(and(eq(t.christmasPlans.year, year), isNull(t.christmasPlans.archivedAt)))
		.orderBy(asc(t.christmasPlans.day), asc(t.christmasPlans.id));
	return rows.map((row) => ({
		id: row.id,
		year: row.year,
		day: row.day,
		...(row.time === null ? {} : { time: row.time }),
		what: row.what,
		done: row.done,
	}));
}

/** The years that have a live person or plan, so a season with no gifts can still be picked. */
async function listYearsOf(db: Db): Promise<number[]> {
	const rows = await Promise.all(
		[t.christmasPeople, t.christmasPlans].map((table) =>
			db.selectDistinct({ year: table.year }).from(table).where(isNull(table.archivedAt)),
		),
	);
	return rows.flat().map((row) => row.year);
}

/** What a check on the other lists reads: the season, today and the live rows. */
export async function entryRowsOf(db: Db, clock: Clock, year: number): Promise<ChristmasEntryRows> {
	const [season, people, cards, plans, buyers] = await Promise.all([
		seasonRowsOf(db, year),
		peopleOf(db, year),
		cardsOf(db),
		plansOf(db, year),
		buyersOf(db),
	]);
	return { ...season, today: clock.today, people, cards, plans, buyerIds: activeBuyerIds(buyers) };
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
	const [gifts, budgets, seasons, allYears, household, people, cards, plans, listYears, buyers] =
		await Promise.all([
			db
				.select()
				.from(t.christmasGifts)
				.where(eq(t.christmasGifts.year, year))
				.orderBy(asc(t.christmasGifts.id)),
			db.select().from(t.christmasBudgets).where(eq(t.christmasBudgets.year, year)),
			db.select().from(t.christmasSeasons),
			db.selectDistinct({ year: t.christmasGifts.year }).from(t.christmasGifts),
			// Every line since the season's year began: the tagged ones are added up (MR-532).
			loadHousehold(db, { entriesFrom: parseIsoDate(`${String(year)}-01-01`) }),
			peopleOf(db, year),
			cardsOf(db),
			plansOf(db, year),
			listYearsOf(db),
			buyersOf(db),
		]);
	const privacy = privacyFor(household, viewer);
	const tags = Object.fromEntries(buyers.flatMap((b) => (b.tag === undefined ? [] : [[b.id, b.tag]])));
	// Read as this viewer reads the Ledger (MR-113): another person's Private line says nothing, and a private envelope's tag reads
	// `#private`, so a total never tells them what their Ledger doesn't.
	const tagged = christmasTaggedCents(
		household.entries
			.filter((e) => !privacy.entryHidden(e.id))
			.map(({ date, amountCents, status, note, userNote }) => ({
				date,
				amountCents,
				status,
				note: privacy.note(note),
				...(userNote === undefined ? {} : { userNote: privacy.note(userNote) }),
			})),
		tags,
		year,
	);
	const fundNames = new Map(household.everyEnvelope.map((e) => [e.id, e.name]));
	const closedOn = seasons.find((s) => s.year === year)?.closedOn;
	const years = [
		...new Set([
			upcomingChristmasYear(clock.today),
			year,
			...allYears.map((r) => r.year),
			...listYears,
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
		people,
		cards,
		plans,
		budgets: budgetRows,
		funds: fundsFor(household.envelopes, viewer),
		buyers: christmasBuyersFor(viewer.role, buyers),
		...(Object.keys(tags).length === 0 ? {} : { tagged }),
		viewerRole: viewer.role,
	};
}
