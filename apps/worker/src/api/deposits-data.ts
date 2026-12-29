/**
 * The stored bank lines of the accounts that read deposits (MR-590, MR-591), by holder. Only the lines of the bank account a holder is
 * linked to now are read, so a changed last 4 starts clean. Core works out which are deposits.
 */

import {
	DEPOSIT_MONTHS,
	parseIsoDate,
	type DepositCoverage,
	type DepositLine,
	type IsoDate,
} from "@home-budget/core";
import { and, desc, eq, gte } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { DepositHolder } from "../pull/deposits.ts";

/** What is held for one holder: its lines, newest first, and the days watched. */
export interface HeldDeposits {
	readonly coverage: DepositCoverage;
	readonly lines: readonly DepositLine[];
}

/** The first day of the month `months` before today's: nothing older is ever counted or listed. */
const firstNeededDay = (today: IsoDate, months: number): string => {
	const index = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - 1 - months;
	return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}-01`;
};

/** The feeds and lines of the holders that have a bank account; a holder never read has no entry. */
export async function loadDeposits(
	db: Db,
	holders: readonly DepositHolder[],
	today: IsoDate,
): Promise<Map<string, HeldDeposits>> {
	const linked = holders.filter((holder) => holder.bankAccountId !== "");
	const found = new Map<string, HeldDeposits>();
	// One month more than core counts: a feed last read at the end of last month still has its three.
	const from = firstNeededDay(today, DEPOSIT_MONTHS + 1);
	for (const { holderId, bankAccountId } of linked) {
		const [feeds, lines] = await db.batch([
			db
				.select()
				.from(t.depositFeeds)
				.where(and(eq(t.depositFeeds.holderId, holderId), eq(t.depositFeeds.bankAccountId, bankAccountId))),
			db
				.select()
				.from(t.depositLines)
				.where(
					and(
						eq(t.depositLines.holderId, holderId),
						eq(t.depositLines.bankAccountId, bankAccountId),
						gte(t.depositLines.postedOn, from),
					),
				)
				.orderBy(desc(t.depositLines.postedOn), desc(t.depositLines.bankLineId)),
		]);
		const feed = feeds.at(0);
		if (feed === undefined) continue;
		found.set(holderId, {
			coverage: { since: parseIsoDate(feed.sinceDay), through: parseIsoDate(feed.throughDay) },
			lines: lines.map((line) => ({
				day: parseIsoDate(line.postedOn),
				cents: line.cents,
				text: line.description,
			})),
		});
	}
	return found;
}
