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

/**
 * The 1st of the month core counts from: `DEPOSIT_MONTHS` before the last day watched. It follows the feed, not today, so a feed that
 * stopped a while ago still has all of its months.
 */
const firstNeededDay = (through: IsoDate): string => {
	const index = Number(through.slice(0, 4)) * 12 + Number(through.slice(5, 7)) - 1 - DEPOSIT_MONTHS;
	return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}-01`;
};

/** The feeds and lines of the holders that have a bank account; a holder never read has no entry. */
export async function loadDeposits(
	db: Db,
	holders: readonly DepositHolder[],
): Promise<Map<string, HeldDeposits>> {
	const linked = holders.filter((holder) => holder.bankAccountId !== "");
	const found = new Map<string, HeldDeposits>();
	for (const { holderId, bankAccountId } of linked) {
		const feed = await db
			.select()
			.from(t.depositFeeds)
			.where(and(eq(t.depositFeeds.holderId, holderId), eq(t.depositFeeds.bankAccountId, bankAccountId)))
			.get();
		if (feed === undefined) continue;
		const coverage = { since: parseIsoDate(feed.sinceDay), through: parseIsoDate(feed.throughDay) };
		const lines = await db
			.select()
			.from(t.depositLines)
			.where(
				and(
					eq(t.depositLines.holderId, holderId),
					eq(t.depositLines.bankAccountId, bankAccountId),
					gte(t.depositLines.postedOn, firstNeededDay(coverage.through)),
				),
			)
			.orderBy(desc(t.depositLines.postedOn), desc(t.depositLines.bankLineId));
		found.set(holderId, {
			coverage,
			lines: lines.map((line) => ({
				day: parseIsoDate(line.postedOn),
				cents: line.cents,
				text: line.description,
			})),
		});
	}
	return found;
}
