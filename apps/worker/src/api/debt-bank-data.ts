/**
 * Reads what the pull kept from the debts' bank accounts (`pull/debt-lines.ts`) for the Debts page, the flags and the Discord
 * ping. A debt whose link was changed or taken off since shows nothing until the next pull.
 */

import {
	addDays,
	parseIsoDate,
	type DebtBankLine,
	type DebtBankWatches,
	type IsoDate,
} from "@home-budget/core";
import { and, asc, eq, gte, ne } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";

/** The lines read reach back to Jan 1 (this year's totals), and at least this many days (the missed pay days). */
export const DEBT_LINES_MIN_DAYS = 120;

/** By debt id. */
export async function loadDebtBank(db: Db, today: IsoDate): Promise<DebtBankWatches> {
	const yearStart = parseIsoDate(`${today.slice(0, 4)}-01-01`);
	const recent = addDays(today, -DEBT_LINES_MIN_DAYS);
	const linked = and(
		eq(t.debts.id, t.debtBankWatch.debtId),
		eq(t.debts.bankAccountId, t.debtBankWatch.bankAccountId),
		ne(t.debts.bankAccountId, ""),
	);
	const [watches, lines] = await db.batch([
		db
			.select({
				debtId: t.debtBankWatch.debtId,
				since: t.debtBankWatch.since,
				through: t.debtBankWatch.through,
			})
			.from(t.debtBankWatch)
			.innerJoin(t.debts, linked),
		db
			.select()
			.from(t.debtBankLines)
			.where(gte(t.debtBankLines.day, yearStart < recent ? yearStart : recent))
			.orderBy(asc(t.debtBankLines.day), asc(t.debtBankLines.bankLineId)),
	]);
	const byDebt = new Map<string, DebtBankLine[]>();
	for (const row of lines) {
		const list = byDebt.get(row.debtId) ?? [];
		list.push({
			id: row.bankLineId,
			day: parseIsoDate(row.day),
			amountCents: row.amountCents,
			description: row.description,
		});
		byDebt.set(row.debtId, list);
	}
	return Object.fromEntries(
		watches.map((watch) => [
			watch.debtId,
			{
				since: parseIsoDate(watch.since),
				through: parseIsoDate(watch.through),
				lines: byDebt.get(watch.debtId) ?? [],
			},
		]),
	);
}
