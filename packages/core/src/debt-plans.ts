/**
 * The debt management plan (MR-480 to MR-483): you send one monthly payment to an agency, which splits it across the cards and loans
 * enrolled in the plan at lowered rates. Pure: nothing here reads or writes a database. A plan is a name (and, in the Worker, a link to the
 * one bill that pays it); an enrolled debt carries `planId`, its lowered rate in `aprBp` and the amount the agency applies to it each month in
 * `minimumCents` (the admin types both, and the plan rate is not verified). The plan's payment is the sum of those amounts, never stored.
 *
 * How the plan's debts are paid inside the payoff plan is `simulatePayoff` (MR-481); this file words what that gave for the plan alone.
 */

import type { IsoDate } from "./dates.ts";
import type { PayoffPlan, PlanRolloverOrder } from "./debts-payoff.ts";
import type { Debt } from "./debts.ts";

/** The longest a plan's name may be. */
export const DEBT_PLAN_NAME_MAX = 60;

/** A plan as saved (the Worker keeps the link to its bill beside it). A plan is never deleted: ending it sets `status`. */
export interface DebtPlan {
	readonly id: string;
	readonly name: string;
	readonly status: "active" | "ended";
	/** The day an ended plan was ended. */
	readonly endedAt?: IsoDate | undefined;
	/** Who gets the money a debt in the plan frees when it is paid off (MR-488). The agency decides, so the admin picks the one that matches. Left out = smallest balance first. */
	readonly rolloverOrder?: PlanRolloverOrder | undefined;
	/** One bill on the Recurring items list pays the plan. Its name is not here: only the admin reads that list. */
	readonly billLinked: boolean;
}

/** A trimmed plan name that may be saved, or why not. */
export type DebtPlanNameCheck =
	{ readonly ok: true; readonly name: string } | { readonly ok: false; readonly error: string };

/** The check on a plan's name: 1 to {@link DEBT_PLAN_NAME_MAX} characters once trimmed. */
export function debtPlanCheck(input: { readonly name: string }): DebtPlanNameCheck {
	const name = input.name.trim();
	if (name === "") return { ok: false, error: "Type a name for this plan." };
	if (name.length > DEBT_PLAN_NAME_MAX)
		return { ok: false, error: `Keep the name to ${String(DEBT_PLAN_NAME_MAX)} characters or fewer.` };
	return { ok: true, name };
}

/** The rollover orders in words, for the form and the plan's card. */
export const PLAN_ROLLOVER_WORDS: Readonly<Record<PlanRolloverOrder, { label: string; text: string }>> = {
	smallest_balance: {
		label: "Smallest balance first",
		text: "When a debt in the plan is paid off, its payment goes to the debt in the plan with the smallest balance.",
	},
	highest_rate: {
		label: "Highest rate first",
		text: "When a debt in the plan is paid off, its payment goes to the debt in the plan with the highest rate.",
	},
};

/** Said when a debt in the plan also carries a bill of its own: the plan's bill is the payment. */
export const PLAN_OWN_BILL_WORDS =
	"A debt in the plan is paid through the plan's bill. Take off its own payment link.";

/** The words for a debt that is in the plan and also has its own bill, or `undefined` when there is no clash. */
export function planBillWords(inPlan: boolean, hasOwnBill: boolean): string | undefined {
	return inPlan && hasOwnBill ? PLAN_OWN_BILL_WORDS : undefined;
}

/** One enrolled debt in the plan's payoff (MR-483). */
export interface PlanDebtLine {
	readonly debtId: string;
	readonly name: string;
	/** The rate in the plan, in basis points. */
	readonly aprBp: number;
	/** The monthly amount the agency applies to it. */
	readonly monthlyCents: number;
	readonly status: "paid_off" | "never";
	/** The month and day its last payment falls (only when `paid_off`). */
	readonly month?: number;
	readonly date?: IsoDate;
}

/** The debt management plan worked out as one monthly payment (MR-480 to MR-483). */
export interface DebtPlanSummary {
	/** "paid_off": every enrolled debt clears. "never": one or more does not. "none": no enrolled debt owes anything. */
	readonly status: "paid_off" | "never" | "none";
	/** What the one monthly payment adds up to: the amounts of the enrolled active debts that still owe something. */
	readonly monthlyPaymentCents: number;
	/** Months until the plan's last debt is $0 (the payoff plan's cap when it never is; 0 for none). */
	readonly months: number;
	/** The day the plan's last debt is $0 (none when it never is). */
	readonly debtFreeDate?: IsoDate;
	/** The interest added to the enrolled debts, at the rates typed. */
	readonly totalInterestCents: number;
	/** All the plan paid over those months. */
	readonly totalPaidCents: number;
	/** The enrolled debts in the order they clear, then the higher plan rate, then the name; the ones that never clear last. */
	readonly debts: readonly PlanDebtLine[];
}

/**
 * What the plan alone does, read from the main payoff plan's steps (`plan` of `simulatePayoff`, run on all the debts): the enrolled
 * active debts of `planId` that owe something. Outside debts and the extra money never reach them, so the answer does not move with
 * either (MR-481). The plan is "never" when any one enrolled debt never clears.
 */
export function planSummary(input: {
	readonly planId: string;
	readonly debts: readonly Debt[];
	readonly plan: PayoffPlan;
}): DebtPlanSummary {
	const mine = input.debts.filter((d) => d.planId === input.planId && d.status === "active");
	const owing = mine.filter((d) => d.balanceCents > 0 && d.minimumCents > 0);
	// Only an open debt that still owes counts: the run drops a $0.00 debt and stops rolling its amount, so the sum matches it.
	const monthlyPaymentCents = owing.reduce((sum, d) => sum + d.minimumCents, 0);
	if (owing.length === 0) {
		return {
			status: "none",
			monthlyPaymentCents,
			months: 0,
			totalInterestCents: 0,
			totalPaidCents: 0,
			debts: [],
		};
	}
	const ids = new Set(owing.map((d) => d.id));
	let interest = 0;
	let paid = 0;
	for (const step of input.plan.steps) {
		for (const line of step.payments) {
			if (!ids.has(line.debtId)) continue;
			interest += line.interestCents;
			paid += line.paidCents;
		}
	}
	const lines: PlanDebtLine[] = owing.map((d) => {
		const cleared = input.plan.order.find((c) => c.debtId === d.id);
		return cleared === undefined
			? { debtId: d.id, name: d.name, aprBp: d.aprBp, monthlyCents: d.minimumCents, status: "never" }
			: {
					debtId: d.id,
					name: d.name,
					aprBp: d.aprBp,
					monthlyCents: d.minimumCents,
					status: "paid_off",
					month: cleared.month,
					date: cleared.date,
				};
	});
	lines.sort(
		(a, b) =>
			(a.month ?? Number.MAX_SAFE_INTEGER) - (b.month ?? Number.MAX_SAFE_INTEGER) ||
			b.aprBp - a.aprBp ||
			a.name.localeCompare(b.name) ||
			a.debtId.localeCompare(b.debtId),
	);
	const stuck = lines.some((l) => l.status === "never");
	const last = lines.filter((l) => l.month !== undefined).at(-1);
	return {
		status: stuck ? "never" : "paid_off",
		monthlyPaymentCents,
		months: stuck ? input.plan.months : (last?.month ?? 0),
		...(stuck || last?.date === undefined ? {} : { debtFreeDate: last.date }),
		totalInterestCents: interest,
		totalPaidCents: paid,
		debts: lines,
	};
}
