/**
 * What the Debts page reads (MR-420 to MR-425, ADR 0038): the debts as saved, the paychecks left before each store deal's deadline, and
 * the page for the caller's role. The money maths is core's (`debtsPage`, `simulatePayoff`, `promoReminders`); this file only reads rows
 * and counts paydays with core's own schedule code (`paydaysBetween`), the same one the savings plans use.
 *
 * Both people see every debt (the list is the household's); only the admin writes (`debt-writes.ts`).
 */

import {
	debtsPage,
	paydaysBetween,
	parseIsoDate,
	type Debt,
	type DebtsSnapshot,
	type IsoDate,
} from "@home-budget/core";
import type { DebtMeta, DebtsResponse } from "@home-budget/core/wire";
import { asc } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { loadHousehold, type Household } from "./load.ts";

type DebtRow = typeof t.debts.$inferSelect;

/** The debt a row holds. */
export function debtOfRow(row: DebtRow): Debt {
	return {
		id: row.id,
		name: row.name,
		kind: row.kind,
		balanceCents: row.balanceCents,
		balanceAsOf: parseIsoDate(row.balanceAsOf),
		aprBp: row.aprBp,
		minimumCents: row.minimumCents,
		deferredInterestCents: row.deferredInterestCents,
		status: row.status,
		...(row.endDate === null ? {} : { endDate: parseIsoDate(row.endDate) }),
		...(row.promoDeadline === null ? {} : { promoDeadline: parseIsoDate(row.promoDeadline) }),
		...(row.endedAt === null ? {} : { endedAt: parseIsoDate(row.endedAt) }),
	};
}

/** Every debt row, oldest first (a paid-off debt stays: nothing is deleted). */
export const loadDebtRows = (db: Db): Promise<DebtRow[]> =>
	db.select().from(t.debts).orderBy(asc(t.debts.createdAt), asc(t.debts.id));

/**
 * How many paydays fall from today through each store deal's deadline, by debt id (only active deals not yet past due). The paydays
 * are the recurring items marked as paychecks, on the day each really lands.
 */
export function paychecksLeftBefore(
	household: Household,
	debts: readonly Debt[],
	today: IsoDate,
): Record<string, number> {
	const recurring = household.recurring.map((item) => ({
		id: item.id,
		name: item.name,
		amountCents: item.amountCents,
		schedule: item.schedule,
		...(item.paycheck === undefined ? {} : { paycheck: item.paycheck }),
	}));
	const left: Record<string, number> = {};
	for (const debt of debts) {
		if (debt.status !== "active" || debt.kind !== "promo_purchase" || debt.promoDeadline === undefined)
			continue;
		if (debt.promoDeadline < today) continue;
		left[debt.id] = paydaysBetween(recurring, today, debt.promoDeadline).length;
	}
	return left;
}

/** The snapshot the page's maths runs on. */
export function debtsSnapshotFrom(
	household: Household,
	rows: readonly DebtRow[],
	clock: Clock,
	extraCents: number,
): DebtsSnapshot {
	const debts = rows.map(debtOfRow);
	return {
		today: clock.today,
		debts,
		extraCents,
		paychecksLeft: paychecksLeftBefore(household, debts, clock.today),
	};
}

/** What the page needs to write a debt back. */
export const metaOf = (row: DebtRow): DebtMeta => ({ basis: row.updatedAt, recurringId: row.recurringId });

/** Reads everything the page needs, fresh, for one viewer. */
export async function loadDebtsResponse(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	extraCents: number,
): Promise<DebtsResponse> {
	const [household, rows] = await Promise.all([loadHousehold(db), loadDebtRows(db)]);
	const snapshot = debtsSnapshotFrom(household, rows, clock, extraCents);
	return {
		snapshot,
		page: debtsPage(snapshot, viewer.role === "admin" ? "admin" : "member"),
		meta: Object.fromEntries(rows.map((row) => [row.id, metaOf(row)])),
	};
}
