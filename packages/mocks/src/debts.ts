/**
 * What the Addams household owes (MR-420 to MR-425), at the demo's Thursday Dec 3: a card, a car loan, a store deal that ends soon, a
 * payment plan, money owed to a relative and one debt already paid off. Every lender, name and amount here is made up. Each call
 * builds a fresh copy; the Worker's seed loads the same rows into the debts table so the demo and the local database show them.
 */

import {
	addDays,
	parseIsoDate,
	type Debt,
	type DebtBankWatches,
	type DebtPlan,
	type DebtsSnapshot,
} from "@home-budget/core";
import { demoToday, settings } from "./addams.ts";

const d = parseIsoDate;

/** The debts, in the order the table holds them (oldest first). */
export function debtFixtures(): readonly Debt[] {
	return [
		{
			id: "debt-001",
			name: "Example Card",
			kind: "revolving",
			balanceCents: 245_000,
			balanceAsOf: d("2026-12-01"),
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
			balanceAsOf: d("2026-11-20"),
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
			balanceAsOf: d("2026-12-03"),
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
			balanceAsOf: d("2026-10-28"),
			aprBp: 0,
			minimumCents: 25_000,
			endDate: d("2027-12-01"),
			deferredInterestCents: 0,
			status: "active",
		},
		{
			id: "debt-005",
			name: settings.familyLenderName,
			kind: "informal",
			balanceCents: settings.familyLoanOwedCents,
			balanceAsOf: d("2026-12-01"),
			aprBp: 0,
			minimumCents: 0,
			deferredInterestCents: 0,
			status: "active",
			tracksFamilyLoan: true,
		},
		{
			id: "debt-006",
			name: "Sample Appliance Plan",
			kind: "fixed_term",
			balanceCents: 0,
			balanceAsOf: d("2026-10-15"),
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

/** Which household the demo's Debts page starts with (`?debts=...`): the usual list, none, deals near and past their deadline, a debt that never pays off, or one of every kind. */
export type DebtsScenario = "list" | "empty" | "promo" | "never" | "kinds" | "plan";

/** The demo's debt management plan (MR-480): a made-up agency, and the id the enrolled debts of the `plan` scenario carry. */
export const DEMO_PLAN_ID = "debt-plan-001";

/** The plan record of the `plan` scenario: active, with no bill linked yet (the admin may link one). */
export const demoDebtPlan = (): DebtPlan => ({
	id: DEMO_PLAN_ID,
	name: "Example Credit Counseling",
	status: "active",
	billLinked: false,
});

/**
 * The plan's bank lines (MR-620 to MR-622): the store card is paid and has interest and a purchase it shouldn't have, the medical
 * card's payment has not shown up, and the loan's next payment is still to come.
 */
function demoDebtBank(): DebtBankWatches {
	const watch = (...lines: [string, number, string][]) => ({
		since: d("2026-11-01"),
		through: demoToday,
		lines: lines.map(([day, amountCents, description]) => ({
			id: `demo-${day}-${String(amountCents)}`,
			day: d(day),
			amountCents,
			description,
		})),
	});
	return {
		"debt-007": watch(
			["2026-11-01", 12_000, "PAYMENT RECEIVED"],
			["2026-11-27", -2_397, "INTEREST CHARGE"],
			["2026-11-30", -1_299, "DEMO STREAMING CLUB"],
			["2026-12-01", 12_000, "PAYMENT RECEIVED"],
		),
		"debt-008": watch(["2026-11-02", -3_500, "LATE FEE"]),
		"debt-009": watch(["2026-11-10", 18_000, "PAYMENT RECEIVED"]),
	};
}

/** The debts and the paychecks left before each store deal's deadline, for one scenario. Each call builds a fresh copy. */
export function debtsScenario(scenario: DebtsScenario = "list"): {
	readonly debts: readonly Debt[];
	readonly paychecksLeft: Readonly<Record<string, number>>;
	/** The household's debt management plan, in the `plan` scenario only. */
	readonly plan?: DebtPlan;
	/** What the bank pull read from the plan's accounts, in the `plan` scenario only. */
	readonly bank?: DebtBankWatches;
} {
	const base = debtFixtures();
	switch (scenario) {
		case "list":
			return { debts: base, paychecksLeft: { "debt-003": 6 } };
		case "empty":
			return { debts: [], paychecksLeft: {} };
		case "promo": {
			// The furniture deal ends in 21 days (the 30-day reminder, three paydays left), a store card's deal ended 13 days ago.
			const debts = base.map((debt) =>
				debt.id === "debt-003" ? { ...debt, promoDeadline: addDays(demoToday, 21) } : debt,
			);
			debts.push({
				id: "debt-007",
				name: "Sample Garden Deal",
				kind: "promo_purchase",
				balanceCents: 30_000,
				balanceAsOf: addDays(demoToday, -20),
				aprBp: 2799,
				minimumCents: 5_000,
				promoDeadline: addDays(demoToday, -13),
				deferredInterestCents: 6_200,
				status: "active",
			});
			return { debts, paychecksLeft: { "debt-003": 3 } };
		}
		case "never": {
			// One card whose month's interest (about $225) is more than its $150 payment, and no other payment to hand on, so it is never paid off.
			const debts = base
				.filter((debt) => debt.id === "debt-001" || debt.id === "debt-005" || debt.id === "debt-006")
				.map((debt) =>
					debt.id === "debt-001"
						? { ...debt, balanceCents: 900_000, aprBp: 2999, minimumCents: 15_000 }
						: debt,
				);
			return { debts, paychecksLeft: {} };
		}
		case "plan": {
			// Two cards and a loan are enrolled in the plan at their lowered rates and the amounts the agency applies, each with a tag (MR-484), so one
			// payment noted `#storecard:120 #medicalcard:65 #personalloan` is split across them (MR-486); the demo's card,
			// the auto loan, the family loan and the paid-off plan sit beside them, outside it.
			const outside = base.filter((debt) =>
				["debt-001", "debt-002", "debt-005", "debt-006"].includes(debt.id),
			);
			const enrolled: Debt[] = [
				{
					id: "debt-007",
					name: "Sample Store Card",
					kind: "revolving",
					balanceCents: 320_000,
					balanceAsOf: d("2026-12-01"),
					aprBp: 899,
					minimumCents: 12_000,
					deferredInterestCents: 0,
					status: "active",
					planId: DEMO_PLAN_ID,
					tag: "storecard",
					agencyDay: 1,
					agencyPayoffDate: d("2029-05-01"),
				},
				{
					id: "debt-008",
					name: "Sample Medical Card",
					kind: "revolving",
					balanceCents: 150_000,
					balanceAsOf: d("2026-12-01"),
					aprBp: 0,
					minimumCents: 6_500,
					deferredInterestCents: 0,
					status: "active",
					planId: DEMO_PLAN_ID,
					tag: "medicalcard",
					agencyDay: 20,
					agencyPayoffDate: d("2029-01-01"),
				},
				{
					id: "debt-009",
					name: "Sample Personal Loan",
					kind: "installment",
					balanceCents: 540_000,
					balanceAsOf: d("2026-11-28"),
					aprBp: 799,
					minimumCents: 18_000,
					endDate: d("2028-05-01"),
					deferredInterestCents: 0,
					status: "active",
					planId: DEMO_PLAN_ID,
					tag: "personalloan",
					agencyDay: 10,
					agencyPayoffDate: d("2028-11-01"),
				},
			];
			return {
				debts: [...outside, ...enrolled],
				paychecksLeft: {},
				plan: demoDebtPlan(),
				bank: demoDebtBank(),
			};
		}
		case "kinds": {
			// The appliance plan is still running, so all six kinds are active.
			const debts = base.map((debt) =>
				debt.id === "debt-006"
					? {
							id: debt.id,
							name: debt.name,
							kind: debt.kind,
							balanceCents: 54_000,
							balanceAsOf: d("2026-11-25"),
							aprBp: 0,
							minimumCents: debt.minimumCents,
							endDate: parseIsoDate("2027-06-15"),
							deferredInterestCents: 0,
							status: "active" as const,
						}
					: debt,
			);
			return { debts, paychecksLeft: { "debt-003": 6 } };
		}
	}
}
