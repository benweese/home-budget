/**
 * What the Debts page reads (MR-420 to MR-425, ADR 0038): the debts as saved, the paychecks left before each store deal's deadline, and
 * the page for the caller's role. The money maths is core's (`debtsPage`, `simulatePayoff`, `promoReminders`); this file only reads rows
 * and counts paydays with core's own schedule code (`paydaysBetween`), the same one the savings plans use.
 *
 * Both people see every debt (the list is the household's); only the admin writes (`debt-writes.ts`).
 */

import {
	compareDates,
	debtLiveCents,
	debtsPage,
	familyLoanDebtOwed,
	paydaysBetween,
	planPulls,
	type Debt,
	type DebtBankWatches,
	type DebtPlan,
	type DebtsSnapshot,
	type IsoDate,
	parseIsoDate,
} from "@home-budget/core";
import type { DebtMeta, DebtPlanMeta, DebtsResponse } from "@home-budget/core/wire";
import { asc, eq } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { loadDebtBank } from "./debt-bank-data.ts";
import { debtOfRow, loadHousehold, type Household } from "./load.ts";
import { debtTagMovesOf, familyLoanMovesOf } from "./model.ts";
import { earlierRows } from "./recurring-writes.ts";

type DebtRow = typeof t.debts.$inferSelect;

/** Every debt row, oldest first (a paid-off debt stays: nothing is deleted). */
export const loadDebtRows = (db: Db): Promise<DebtRow[]> =>
	db.select().from(t.debts).orderBy(asc(t.debts.createdAt), asc(t.debts.id));

type PlanRow = typeof t.debtPlans.$inferSelect;

/** The active debt management plan's row, or undefined (at most one plan is active; ended plans stay in the table). */
export const loadActivePlanRow = (db: Db): Promise<PlanRow | undefined> =>
	db.select().from(t.debtPlans).where(eq(t.debtPlans.status, "active")).get();

/**
 * The bills the plan page lists: each linked one, after any row it replaced that is still running (a new rule that has not started).
 */
async function pullIdsOf(db: Db, row: PlanRow, items: Household["recurring"], today: IsoDate) {
	const ids: (string | null)[] = [];
	for (const linked of [row.recurringId, row.secondRecurringId]) {
		const start = items.find((i) => i.id === linked)?.schedule.start;
		if (linked !== null && start !== undefined && compareDates(start, today) > 0) {
			for (const id of await earlierRows(db, linked)) {
				const end = items.find((i) => i.id === id)?.schedule.end;
				if (end !== undefined && compareDates(end, today) >= 0) ids.push(id);
			}
		}
		ids.push(linked);
	}
	return ids;
}

/** The plan as core reads it, with what each linked bill takes (MR-508). A bill's name is never here: only the admin reads that list. */
export const planOfRow = (
	row: PlanRow,
	items: Household["recurring"],
	today: IsoDate,
	pullIds: readonly (string | null)[] = [row.recurringId, row.secondRecurringId],
): DebtPlan => ({
	id: row.id,
	name: row.name,
	status: row.status,
	billLinked: row.recurringId !== null || row.secondRecurringId !== null,
	pulls: planPulls(pullIds, items, today),
	rolloverOrder: row.rolloverOrder,
	...(row.endedAt === null ? {} : { endedAt: parseIsoDate(row.endedAt) }),
});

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
	plan?: PlanRow,
	/** The bills the plan lists as its pulls (`pullIdsOf`); the linked ones when left out. */
	pullIds?: readonly (string | null)[],
	bank?: DebtBankWatches,
): DebtsSnapshot {
	const moves = familyLoanMovesOf(household);
	const tagMoves = debtTagMovesOf(household);
	const debts = rows.map((row) => {
		const debt = debtOfRow(row);
		// The family loan is live: what was typed, plus its moves since (MR-137), by its tag or the Money movements words. A debt is never below
		// $0.00 (the dashboard card says when more was paid back than was owed). Tagged, `balanceAsOf` stays the typed day, as for any tagged debt.
		const owed = familyLoanDebtOwed(debt, moves, clock.today);
		if (owed !== undefined) {
			const balanceCents = Math.max(0, owed);
			return debt.tag === undefined
				? { ...debt, balanceCents, balanceAsOf: clock.today }
				: { ...debt, balanceCents };
		}
		// A tagged debt is live too (MR-485): what was typed, plus the Ledger lines with its tag since that day.
		const live = debtLiveCents(debt, tagMoves, clock.today);
		return live === undefined ? debt : { ...debt, balanceCents: live };
	});
	return {
		today: clock.today,
		debts,
		extraCents,
		paychecksLeft: paychecksLeftBefore(household, debts, clock.today),
		...(plan === undefined ? {} : { plan: planOfRow(plan, household.recurring, clock.today, pullIds) }),
		...(bank === undefined ? {} : { bank }),
	};
}

/** What the page needs to write a debt back. The last 4 is the admin's only (MR-551). */
export const metaOf = (row: DebtRow, admin: boolean): DebtMeta => ({
	basis: row.updatedAt,
	recurringId: row.recurringId,
	...(admin && row.last4 !== null ? { last4: row.last4 } : {}),
});

/** What the page needs to change or end the plan. */
export const planMetaOf = (row: PlanRow): DebtPlanMeta => ({
	basis: row.updatedAt,
	recurringId: row.recurringId,
	secondRecurringId: row.secondRecurringId,
});

/** Reads everything the page needs, fresh, for one viewer. */
export async function loadDebtsResponse(
	db: Db,
	clock: Clock,
	viewer: Viewer,
	extraCents: number,
): Promise<DebtsResponse> {
	const [household, rows, plan] = await Promise.all([
		loadHousehold(db),
		loadDebtRows(db),
		loadActivePlanRow(db),
	]);
	const pullIds =
		plan === undefined ? undefined : await pullIdsOf(db, plan, household.recurring, clock.today);
	const snapshot = debtsSnapshotFrom(
		household,
		rows,
		clock,
		extraCents,
		plan,
		pullIds,
		await loadDebtBank(db, clock.today),
	);
	return {
		snapshot,
		page: debtsPage(snapshot, viewer.role === "admin" ? "admin" : "member"),
		meta: Object.fromEntries(rows.map((row) => [row.id, metaOf(row, viewer.role === "admin")])),
		planMeta: plan === undefined ? null : planMetaOf(plan),
	};
}
