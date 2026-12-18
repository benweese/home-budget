/**
 * What the Addams household owes (MR-390 to MR-395), at the demo's Thursday Dec 3: a card, a car loan, a store deal that ends soon, a
 * payment plan, money owed to a relative and one debt already paid off. Every lender, name and amount here is made up. Each call
 * builds a fresh copy; the Worker's seed loads the same rows into the debts table so the demo and the local database show them.
 */

import { parseIsoDate, type Debt, type DebtsSnapshot } from "@home-budget/core";
import { demoToday } from "./addams.ts";

const d = parseIsoDate;

/** The debts, in the order the table holds them (oldest first). */
export function debtFixtures(): readonly Debt[] {
	return [
		{
			id: "debt-001",
			name: "Example Card",
			kind: "revolving",
			balanceCents: 245_000,
			aprBp: 2399,
			minimumCents: 7_500,
			deferredInterestCents: 0,
			status: "active",
		},
		{
			id: "debt-002",
			name: "Sample Auto Loan",
			kind: "installment",
			balanceCents: 1_460_000,
			aprBp: 649,
			minimumCents: 41_500,
			endDate: d("2029-08-15"),
			deferredInterestCents: 0,
			status: "active",
		},
		{
			id: "debt-003",
			name: "Sample Furniture Deal",
			kind: "promo_purchase",
			balanceCents: 96_000,
			aprBp: 2999,
			minimumCents: 8_000,
			promoDeadline: d("2027-01-31"),
			deferredInterestCents: 12_400,
			status: "active",
		},
		{
			id: "debt-004",
			name: "Sample Roof Plan",
			kind: "managed_plan",
			balanceCents: 310_000,
			aprBp: 0,
			minimumCents: 25_000,
			endDate: d("2027-12-01"),
			deferredInterestCents: 0,
			status: "active",
		},
		{
			id: "debt-005",
			name: "Uncle Fester",
			kind: "informal",
			balanceCents: 50_000,
			aprBp: 0,
			minimumCents: 0,
			deferredInterestCents: 0,
			status: "active",
		},
		{
			id: "debt-006",
			name: "Sample Appliance Plan",
			kind: "fixed_term",
			balanceCents: 0,
			aprBp: 0,
			minimumCents: 9_000,
			endDate: d("2026-10-15"),
			deferredInterestCents: 0,
			status: "paid_off",
			endedAt: d("2026-10-15"),
		},
	];
}

/** The page's maths input for the demo day: the debts, no extra money set aside, and the paychecks left before the store deal ends. */
export function debtsSnapshot(extraCents = 0): DebtsSnapshot {
	return {
		today: demoToday,
		debts: debtFixtures(),
		extraCents,
		// Gomez's paycheck every other Friday and Morticia's on the 15th: paydays on Dec 4, 15, 18 and 31 and Jan 15 and 29.
		paychecksLeft: { "debt-003": 6 },
	};
}
