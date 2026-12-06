/**
 * What the Money movements page reads (MR-122), built from the household's rows: the active movement rows with their ids,
 * everyone an allowance may be for, the active aliases (only to warn about shared words), the household's bank words and the
 * recent lines to compare. One loader serves the page's read and the write's re-check, so a save is checked against exactly
 * the data the page was shown.
 *
 * The aliases, the bank words and the recent lines come from the Aliases page's loader (the same rules: a line that would show
 * another person's private envelope is left out, never masked), except that a line also carries its whole note when it has
 * `#tags`, because a money movement reads them as words (MR-134); the movement rows are read here, with their ids.
 */

import type { AliasChoice, MovementRecord, MovementsSnapshot } from "@home-budget/core";
import { asc, isNull } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { movementFromRow } from "../db/map.ts";
import * as t from "../db/schema.ts";
import { loadAliasesSnapshot } from "./aliases-data.ts";
import type { Clock, Viewer } from "./env.ts";

/** The active rows (a removed one is archived and never read), in id order. */
export async function loadMovementRecords(db: Db): Promise<MovementRecord[]> {
	const rows = await db
		.select()
		.from(t.moneyMovements)
		.where(isNull(t.moneyMovements.archivedAt))
		.orderBy(asc(t.moneyMovements.id));
	return rows.map((row) => ({ id: row.id, ...movementFromRow(row) }));
}

/** Everyone who is not archived: an allowance may be for a child, who has no login. */
async function loadPersonChoices(db: Db): Promise<AliasChoice[]> {
	const rows = await db
		.select({ id: t.people.id, name: t.people.name })
		.from(t.people)
		.where(isNull(t.people.archivedAt))
		.orderBy(asc(t.people.id));
	return rows.map((p) => ({ value: p.id, label: p.name }));
}

/** Reads everything the Money movements page needs, fresh. */
export async function loadMovementsSnapshot(
	db: Db,
	clock: Clock,
	viewer: Viewer,
): Promise<MovementsSnapshot> {
	const [base, movements, people] = await Promise.all([
		loadAliasesSnapshot(db, clock, viewer, true),
		loadMovementRecords(db),
		loadPersonChoices(db),
	]);
	return {
		movements,
		people,
		aliases: base.aliases.map((a) => ({ match: a.match, merchant: a.merchant })),
		words: base.words,
		lines: base.lines,
	};
}
