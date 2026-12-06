/**
 * What the Cards page reads (MR-126), built from the household's rows: the active card rows, the people a card may belong to, and
 * what reconcile reads a bank line with (the aliases, the money movements, the bank words and the virtual-card owner) so the
 * page's look-up reads a pasted line the way reconcile will. One loader serves the page's read and the write's re-check, so a save
 * is checked against exactly the data the page was shown. A pasted bank line never reaches the Worker.
 */

import {
	parseIsoDate,
	type AliasRow,
	type CardChoice,
	type CardRecord,
	type CardsSnapshot,
} from "@home-budget/core";
import { asc, isNull } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { aliasFromRow } from "../db/map.ts";
import * as t from "../db/schema.ts";
import type { Clock } from "./env.ts";
import { loadHousehold, type Household } from "./load.ts";
import { settingsOn } from "./views.ts";

/** The active rows (a removed one is archived and never read), in id order. */
export async function loadCardRecords(db: Db): Promise<CardRecord[]> {
	const rows = await db.select().from(t.cards).where(isNull(t.cards.archivedAt)).orderBy(asc(t.cards.id));
	return rows.map((r) => ({
		id: r.id,
		last4: r.last4,
		owner: r.owner,
		...(r.fromDate === null ? {} : { from: parseIsoDate(r.fromDate) }),
		...(r.toDate === null ? {} : { to: parseIsoDate(r.toDate) }),
		notes: r.notes,
	}));
}

/** People a card may belong to: those with a login (a child has none). */
const ownerChoices = (household: Household): CardChoice[] =>
	household.people.flatMap((p) => (p.role === null ? [] : [{ value: p.id, label: p.name }]));

/** The page's data, from rows already read. */
export function cardsSnapshotOf(
	household: Household,
	cards: readonly CardRecord[],
	aliases: readonly AliasRow[],
	clock: Clock,
): CardsSnapshot {
	const settings = settingsOn(household, clock);
	return {
		today: clock.today,
		cards,
		people: ownerChoices(household),
		// The usual envelope plays no part in whose a line is: it is left out.
		aliases: aliases.map((a) => ({
			match: a.match,
			merchant: a.merchant,
			...(a.owner === undefined ? {} : { owner: a.owner }),
			...(a.cardPayment === true ? { cardPayment: true } : {}),
		})),
		movements: household.movementRows,
		words: settings.bankLineWords,
		virtualCardOwner: settings.virtualCardOwner,
	};
}

/** Reads everything the Cards page needs, fresh. */
export async function loadCardsSnapshot(db: Db, clock: Clock): Promise<CardsSnapshot> {
	const [household, cards, aliasRows] = await Promise.all([
		loadHousehold(db),
		loadCardRecords(db),
		db.select().from(t.aliases).where(isNull(t.aliases.archivedAt)).orderBy(asc(t.aliases.id)),
	]);
	return cardsSnapshotOf(household, cards, aliasRows.map(aliasFromRow), clock);
}
