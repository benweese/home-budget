/**
 * What the College page reads (MR-560 to MR-566): the kids not removed, the household's assumptions (the starting numbers while
 * none were saved) and today. The sums are core's (`collegePage`), run by the page; this file only reads rows. Nothing here goes
 * into another page's snapshot, Bob, Discord or a log.
 */

import {
	accountDeposits,
	COLLEGE_DEFAULTS,
	DEPOSIT_LINES_SHOWN,
	listedLines,
	parseIsoDate,
	type CollegeAssumptions,
	type CollegeKid,
} from "@home-budget/core";
import type { CollegeResponse } from "@home-budget/core/wire";
import { asc, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { loadDeposits } from "./deposits-data.ts";
import type { Clock, Viewer } from "./env.ts";

/** A `college_kids` row as stored. */
export type CollegeKidRecord = typeof t.collegeKids.$inferSelect;
/** The `college_assumptions` row as stored. */
export type CollegeAssumptionsRecord = typeof t.collegeAssumptions.$inferSelect;

/** The id of the one assumptions row. */
export const ASSUMPTIONS_ID = "household";
/** The assumptions' basis while no row was saved. */
export const NO_ASSUMPTIONS_BASIS = "none";

/** The kids not removed, oldest first. */
export const loadKidRows = (db: Db): Promise<CollegeKidRecord[]> =>
	db
		.select()
		.from(t.collegeKids)
		.where(isNull(t.collegeKids.archivedAt))
		.orderBy(asc(t.collegeKids.createdAt), asc(t.collegeKids.id));

/** The household's saved assumptions; undefined while none were saved. */
export const loadAssumptionsRow = (db: Db): Promise<CollegeAssumptionsRecord | undefined> =>
	db.select().from(t.collegeAssumptions).where(eq(t.collegeAssumptions.id, ASSUMPTIONS_ID)).get();

/** A stored row as the kid core's College sums read. */
export const kidOfRow = (row: CollegeKidRecord): CollegeKid => ({
	id: row.id,
	name: row.name,
	birthYear: row.birthYear,
	birthMonth: row.birthMonth,
	goal: row.goal,
	...(row.startYear === null ? {} : { startYear: row.startYear }),
	balanceCents: row.balanceCents,
	balanceAsOf: parseIsoDate(row.balanceAsOf),
	monthlyCents: row.monthlyCents,
	...(row.yearCostCents === null ? {} : { yearCostCents: row.yearCostCents }),
	...(row.yearCostPriceYear === null ? {} : { yearCostPriceYear: row.yearCostPriceYear }),
	...(row.balanceFromBank ? { balanceFromBank: true } : {}),
});

/** The assumptions core works with: the saved row, or core's defaults while there is none. */
export const assumptionsOfRow = (row: CollegeAssumptionsRecord | undefined): CollegeAssumptions =>
	row === undefined
		? COLLEGE_DEFAULTS
		: {
				growthBp: row.growthBp,
				costIncreaseBp: row.costIncreaseBp,
				fourYearCents: row.fourYearCents,
				twoYearCents: row.twoYearCents,
				fourYearPriceYear: row.fourYearPriceYear,
				twoYearPriceYear: row.twoYearPriceYear,
			};

/** Everything the page needs, fresh, for one viewer. */
export async function loadCollegeResponse(db: Db, clock: Clock, viewer: Viewer): Promise<CollegeResponse> {
	const [rows, assumptions] = await Promise.all([loadKidRows(db), loadAssumptionsRow(db)]);
	const fed = await loadDeposits(
		db,
		rows.map((row) => ({ holderId: row.id, bankAccountId: row.bankAccountId })),
	);
	const admin = viewer.role === "admin";
	/** What the linked 529's own lines say goes in (MR-594); the lines themselves are the admin's only. */
	const withDeposits = (kid: CollegeKid): CollegeKid => {
		const feed = fed.get(kid.id);
		if (feed === undefined) return kid;
		return {
			...kid,
			deposits: accountDeposits(feed.lines, feed.coverage, clock.today),
			...(admin && feed.lines.length > 0 ? { bankLines: listedLines(feed.lines, DEPOSIT_LINES_SHOWN) } : {}),
		};
	};
	return {
		snapshot: {
			today: clock.today,
			kids: rows.map((row) => withDeposits(kidOfRow(row))),
			assumptions: assumptionsOfRow(assumptions),
		},
		canEdit: viewer.role === "admin",
		// The last 4 is the admin's only (MR-567).
		meta: Object.fromEntries(
			rows.map((row) => [
				row.id,
				{
					basis: row.updatedAt,
					...(viewer.role === "admin" && row.last4 !== null ? { last4: row.last4 } : {}),
				},
			]),
		),
		assumptionsBasis: assumptions?.updatedAt ?? NO_ASSUMPTIONS_BASIS,
	};
}
