/**
 * Reads what the pull kept from the debts' bank accounts (`pull/debt-lines.ts`) for the Debts page, the flags and the Discord
 * ping. A debt whose link was changed or taken off since shows nothing until the next pull.
 */

import {
	addDays,
	cardLineKind,
	parseIsoDate,
	type DebtBankLine,
	type DebtBankWatches,
	type IsoDate,
} from "@home-budget/core";
import { and, asc, eq, gte, ne } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";

/** How far back lines are read: the twelve months of pay days looked at, their early days, and this year's totals. */
export const DEBT_LINES_DAYS = 400;

/** What the payment check expects each month; a change to it restarts the check (`debt_bank_watch.terms`). */
export const debtTerms = (debt: {
	readonly agencyDay: number | null;
	readonly minimumCents: number;
}): string => `${String(debt.agencyDay ?? "")}:${String(debt.minimumCents)}`;

/** By debt id. */
export async function loadDebtBank(db: Db, today: IsoDate): Promise<DebtBankWatches> {
	const linked = and(
		eq(t.debts.id, t.debtBankWatch.debtId),
		eq(t.debts.bankAccountId, t.debtBankWatch.bankAccountId),
		ne(t.debts.bankAccountId, ""),
	);
	// Not a batch: a D1 batch names a row's fields by column, and the join has `plan_id` in both tables.
	const [watches, lines] = await Promise.all([
		db
			.select({
				debtId: t.debtBankWatch.debtId,
				since: t.debtBankWatch.since,
				paySince: t.debtBankWatch.paySince,
				planId: t.debtBankWatch.planId,
				terms: t.debtBankWatch.terms,
				through: t.debtBankWatch.through,
				debtPlanId: t.debts.planId,
				agencyDay: t.debts.agencyDay,
				minimumCents: t.debts.minimumCents,
			})
			.from(t.debtBankWatch)
			.innerJoin(t.debts, linked),
		db
			.select()
			.from(t.debtBankLines)
			.where(gte(t.debtBankLines.day, addDays(today, -DEBT_LINES_DAYS)))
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
		watches.map((watch) => {
			// Changed since the last pull: judged from today until that pull writes it down.
			const moved = watch.planId !== (watch.debtPlanId ?? "");
			const changed = moved || watch.terms !== debtTerms(watch);
			const held = byDebt.get(watch.debtId) ?? [];
			return [
				watch.debtId,
				{
					since: moved ? today : parseIsoDate(watch.since),
					paymentsSince: changed ? today : parseIsoDate(watch.paySince),
					through: parseIsoDate(watch.through),
					// Purchases are only shown for a debt in a plan, even ones kept from when it was in one.
					lines: watch.debtPlanId === null ? held.filter((line) => cardLineKind(line) !== "charge") : held,
				},
			];
		}),
	);
}
