/**
 * The payoff plan (MR-421): month by month, what each debt is paid, what interest it adds and when it reaches $0, with a snowball
 * plan beside the main one. Pure and exact (integer cents, rates in basis points).
 *
 * One month, in order, for every debt that still owes something:
 * 1. A promo purchase whose deadline is before this month's day and that still owes something has its deferred interest added to
 *    the balance, and a warning is raised (MR-422).
 * 2. Interest: `round-half-up(balance * aprBp / 120000)` is added (none on a promo purchase still inside its deal).
 * 3. Each debt is paid its minimum (never more than it owes).
 * 4. The pool is the extra money plus the minimums of every debt outside a debt management plan, less the minimums just paid. So a debt that reaches
 *    $0 hands its whole payment to the others from then on, and a last payment smaller than the minimum hands over the rest at once.
 * 5. The pool goes to the targets (revolving, installment and promo purchases; a fixed term, a payment plan and money owed to a
 *    person get their minimum only). The main plan, avalanche, first tops up a promo purchase that must clear by its deadline
 *    (the one needing the most a month first), then goes to the highest rate (a smaller balance first on a tie). The snowball plan
 *    goes to the smallest balance first and ignores deadlines, so its warnings show what that costs.
 *
 * 6. A debt in a debt management plan (`planId`, MR-481) is never a target and has its own pool: the plan's payments less what was
 *    just paid, which goes to the other open plan debts, in the plan's rollover order (`planRollover`, MR-488): smallest balance first
 *    (the higher plan rate on a tie, then the id; the default) or highest rate first (the smaller balance on a tie, then the id), in
 *    avalanche and snowball alike. That order is a model, not the agency's verified rule. It never reaches a debt outside the plan,
 *    and extra money never reaches one inside it.
 *
 * Month `m` falls on the same day of the month as `today`, `m` months on (the last day when a month is shorter). A promo purchase is
 * on time when the month it reaches $0 falls on or before its deadline. The month the deferred interest is charged, that month's
 * interest (step 2) runs on the balance plus the deferred interest. A promo purchase with no deadline is not in a deal. A debt's
 * `endDate` is only shown: the plan never reads it.
 */

import { addMonthsClamped, isPayoffTarget, monthlyInterestCents, type Debt } from "./debts.ts";
import { compareDates, type IsoDate } from "./dates.ts";
import { formatMoney } from "./format.ts";

/** The most months a plan runs; a plan not finished by then "never pays off". */
export const PAYOFF_MAX_MONTHS = 600;

/** How the pool above the minimums picks its target (MR-421): highest rate or smallest balance first. */
export type PayoffStrategy = "avalanche" | "snowball";

/** What one payoff plan is worked from. */
export interface PayoffInput {
	/** The day the balances are as of; month 1 is a month later. */
	readonly today: IsoDate;
	/** The debts to plan; only active ones that owe something are used. */
	readonly debts: readonly Debt[];
	/** Money set aside each month on top of the minimums (0 or more, whole cents). */
	readonly extraCents: number;
	/** The cap in months (default {@link PAYOFF_MAX_MONTHS}). */
	readonly maxMonths?: number;
	/** Which plan debt gets the money a plan debt frees (MR-488): the smallest balance (the default) or the highest rate. */
	readonly planRollover?: PlanRolloverOrder;
}

/** The order the debt management plan hands freed money on: "smallest_balance" (a smaller balance first) or "highest_rate" (a higher rate first). */
export type PlanRolloverOrder = "smallest_balance" | "highest_rate";

/** Every rollover order, in the order the form lists them. */
export const PLAN_ROLLOVER_ORDERS: readonly PlanRolloverOrder[] = ["smallest_balance", "highest_rate"];

/** One debt's line in one month of a plan. */
export interface PayoffPayment {
	readonly debtId: string;
	/** Interest added this month. */
	readonly interestCents: number;
	/** What was paid this month. */
	readonly paidCents: number;
	/** What is owed after it. */
	readonly balanceCents: number;
}

/** One month of a plan, with each debt's line and the totals. */
export interface PayoffStep {
	/** 1 for the first month. */
	readonly month: number;
	readonly date: IsoDate;
	/** One line for each debt that owed something at the start of the month. */
	readonly payments: readonly PayoffPayment[];
	readonly paidCents: number;
	readonly interestCents: number;
	/** What is owed on all debts after the month. */
	readonly balanceCents: number;
}

/** The month a debt reaches $0. */
export interface PayoffClear {
	readonly debtId: string;
	readonly name: string;
	readonly month: number;
	readonly date: IsoDate;
}

/** Something the plan can't do, in words: a missed promo deadline (MR-422), debts that never reach $0, or a debt nothing is paid to. */
export type PayoffWarning =
	| {
			readonly kind: "deferred_interest";
			readonly debtId: string;
			readonly name: string;
			readonly deadline: IsoDate;
			/** The deferred interest added to the balance. */
			readonly addedCents: number;
			readonly text: string;
	  }
	| { readonly kind: "never_pays_off"; readonly debtIds: readonly string[]; readonly text: string }
	| { readonly kind: "no_payment"; readonly debtId: string; readonly text: string };

/** A whole month-by-month payoff under one strategy (MR-421). */
export interface PayoffPlan {
	readonly strategy: PayoffStrategy;
	/** "paid_off": every debt reaches $0 inside the cap. "never": one or more does not (see the warnings). "none": nothing to plan. */
	readonly status: "paid_off" | "never" | "none";
	/** Months until the last debt is $0 (the cap when it never is; 0 when there is nothing to plan). */
	readonly months: number;
	/** The day the last debt is $0 (none when it never is). */
	readonly debtFreeDate?: IsoDate;
	/** All interest added over those months, deferred interest included. */
	readonly totalInterestCents: number;
	/** The part of that interest that was deferred interest charged for a missed deadline. */
	readonly deferredChargedCents: number;
	/** All paid over those months. */
	readonly totalPaidCents: number;
	/** Debts in the order they reach $0. */
	readonly order: readonly PayoffClear[];
	readonly steps: readonly PayoffStep[];
	readonly warnings: readonly PayoffWarning[];
}

/** The main (avalanche) plan with the snowball plan beside it, so the two can be compared. */
export interface PayoffResult {
	readonly plan: PayoffPlan;
	readonly snowball: PayoffPlan;
	/**
	 * The interest the main plan saves against the snowball (negative when it costs more). Only given when both plans pay every
	 * debt off: a plan that never finishes has no total to compare.
	 */
	readonly savedInterestCents?: number;
}

interface Live {
	readonly debt: Debt;
	balance: number;
	/** Deferred interest built up so far (promo purchase inside its deal). */
	deferred: number;
	/** Whether a promo purchase is past its deal (or is not one). */
	dealOver: boolean;
}

/** Whole months from `today` to the last month whose day is on or before `deadline` (0 when the deadline is before month 1). */
function dealMonths(today: IsoDate, deadline: IsoDate): number {
	let m = 0;
	while (compareDates(addMonthsClamped(today, m + 1), deadline) <= 0) m += 1;
	return m;
}

const monthsWord = (n: number): string => `${String(n)} ${n === 1 ? "month" : "months"}`;

function runPlan(input: PayoffInput, strategy: PayoffStrategy): PayoffPlan {
	const cap = input.maxMonths ?? PAYOFF_MAX_MONTHS;
	const warnings: PayoffWarning[] = [];
	const live: Live[] = [];
	const unscheduled = new Set<string>();
	for (const debt of input.debts) {
		if (debt.status !== "active" || debt.balanceCents <= 0) continue;
		if (debt.minimumCents <= 0) {
			unscheduled.add(debt.id);
			warnings.push({
				kind: "no_payment",
				debtId: debt.id,
				text: `${debt.name} has no monthly payment set, so it is left out of the payoff date.`,
			});
			continue;
		}
		// A store deal with no deadline is not in a deal: its rate runs from the start and nothing is held back.
		const inDeal = debt.kind === "promo_purchase" && debt.promoDeadline !== undefined;
		live.push({
			debt,
			balance: debt.balanceCents,
			deferred: inDeal ? debt.deferredInterestCents : 0,
			dealOver: !inDeal,
		});
	}
	if (live.length === 0) {
		return {
			strategy,
			status: "none",
			months: 0,
			totalInterestCents: 0,
			deferredChargedCents: 0,
			totalPaidCents: 0,
			order: [],
			steps: [],
			warnings,
		};
	}

	const lastDealMonth = new Map<string, number>();
	for (const item of live) {
		if (item.debt.promoDeadline !== undefined)
			lastDealMonth.set(item.debt.id, dealMonths(input.today, item.debt.promoDeadline));
	}
	// A debt in the plan is paid the plan's fixed monthly amount and nothing from the extra money (MR-481): its pool is its own.
	const inPlan = (item: Live): boolean => item.debt.planId !== undefined;
	const outsideMinimums = live.filter((i) => !inPlan(i)).reduce((sum, i) => sum + i.debt.minimumCents, 0);
	const planMinimums = live.filter(inPlan).reduce((sum, i) => sum + i.debt.minimumCents, 0);

	const steps: PayoffStep[] = [];
	const order: PayoffClear[] = [];
	let totalInterest = 0;
	let deferredCharged = 0;
	let totalPaid = 0;
	let months = 0;

	for (let month = 1; month <= cap; month += 1) {
		const open = live.filter((item) => item.balance > 0);
		if (open.length === 0) break;
		months = month;
		const date = addMonthsClamped(input.today, month);
		const paid = new Map<string, number>();
		const interest = new Map<string, number>();

		for (const item of open) {
			const { debt } = item;
			// 1. A deal that ended before today's month with a balance left charges what it held back.
			if (!item.dealOver && month > (lastDealMonth.get(debt.id) ?? 0)) {
				item.dealOver = true;
				item.balance += item.deferred;
				deferredCharged += item.deferred;
				totalInterest += item.deferred;
				interest.set(debt.id, item.deferred);
				if (debt.promoDeadline !== undefined) {
					warnings.push({
						kind: "deferred_interest",
						debtId: debt.id,
						name: debt.name,
						deadline: debt.promoDeadline,
						addedCents: item.deferred,
						text: `${debt.name} is not paid off by its deadline, so ${formatMoney(item.deferred)} of deferred interest is added to what you owe.`,
					});
				}
			}
			// 2. Interest (none while a deal is on; it is only counted up in case the deadline is missed).
			if (item.dealOver) {
				const added = monthlyInterestCents(item.balance, debt.aprBp);
				item.balance += added;
				totalInterest += added;
				interest.set(debt.id, (interest.get(debt.id) ?? 0) + added);
			} else {
				item.deferred += monthlyInterestCents(item.balance, debt.aprBp);
			}
		}

		// 3. Minimums.
		let minimumsPaid = 0;
		let planMinimumsPaid = 0;
		for (const item of open) {
			const pay = Math.min(item.debt.minimumCents, item.balance);
			item.balance -= pay;
			if (inPlan(item)) planMinimumsPaid += pay;
			else minimumsPaid += pay;
			paid.set(item.debt.id, pay);
		}

		// 4 and 5. The pool.
		let pool = input.extraCents + outsideMinimums - minimumsPaid;
		const give = (item: Live, cents: number): void => {
			const pay = Math.min(cents, item.balance, pool);
			if (pay <= 0) return;
			item.balance -= pay;
			pool -= pay;
			paid.set(item.debt.id, (paid.get(item.debt.id) ?? 0) + pay);
		};
		const targets = open.filter(
			(item) => item.balance > 0 && !inPlan(item) && isPayoffTarget(item.debt.kind),
		);
		if (strategy === "avalanche") {
			const needs = targets
				.filter((item) => !item.dealOver)
				.map((item) => {
					const left = (lastDealMonth.get(item.debt.id) ?? 0) - month + 1;
					const need = Math.ceil((item.balance + (paid.get(item.debt.id) ?? 0)) / left);
					return { item, need, topUp: need - (paid.get(item.debt.id) ?? 0) };
				})
				.filter((entry) => entry.topUp > 0)
				.sort(
					(a, b) =>
						b.need - a.need ||
						(lastDealMonth.get(a.item.debt.id) ?? 0) - (lastDealMonth.get(b.item.debt.id) ?? 0) ||
						a.item.debt.id.localeCompare(b.item.debt.id),
				);
			for (const entry of needs) give(entry.item, entry.topUp);
			const byRate = [...targets].sort(
				(a, b) =>
					effectiveApr(b) - effectiveApr(a) || a.balance - b.balance || a.debt.id.localeCompare(b.debt.id),
			);
			for (const item of byRate) give(item, pool);
		} else {
			const bySize = [...targets].sort((a, b) => a.balance - b.balance || a.debt.id.localeCompare(b.debt.id));
			for (const item of bySize) give(item, pool);
		}

		// 6. What the plan's debts left unused (a payment that cleared a debt, a last payment smaller than the amount) stays in the plan:
		// it goes to the other plan debts still open, in the plan's rollover order (smallest balance first, the higher plan rate on a tie, then the id; or highest rate first, the smaller balance on a tie, then the id). The same in
		// avalanche and snowball: the agency decides, not the household (and this order is unverified: a model). With none open it is not paid to anyone.
		let planPool = planMinimums - planMinimumsPaid;
		const bySmallest = (a: Live, b: Live): number =>
			a.balance - b.balance || effectiveApr(b) - effectiveApr(a) || a.debt.id.localeCompare(b.debt.id);
		const byRate = (a: Live, b: Live): number =>
			effectiveApr(b) - effectiveApr(a) || a.balance - b.balance || a.debt.id.localeCompare(b.debt.id);
		const planOpen = open
			.filter((item) => inPlan(item) && item.balance > 0)
			.sort(input.planRollover === "highest_rate" ? byRate : bySmallest);
		for (const item of planOpen) {
			const pay = Math.min(planPool, item.balance);
			item.balance -= pay;
			planPool -= pay;
			paid.set(item.debt.id, (paid.get(item.debt.id) ?? 0) + pay);
		}

		let monthPaid = 0;
		let monthInterest = 0;
		const payments: PayoffPayment[] = [];
		for (const item of open) {
			const paidNow = paid.get(item.debt.id) ?? 0;
			const added = interest.get(item.debt.id) ?? 0;
			monthPaid += paidNow;
			monthInterest += added;
			payments.push({
				debtId: item.debt.id,
				interestCents: added,
				paidCents: paidNow,
				balanceCents: item.balance,
			});
			if (item.balance === 0) {
				order.push({ debtId: item.debt.id, name: item.debt.name, month, date });
			}
		}
		totalPaid += monthPaid;
		steps.push({
			month,
			date,
			payments,
			paidCents: monthPaid,
			interestCents: monthInterest,
			balanceCents: live.reduce((sum, item) => sum + item.balance, 0),
		});
	}

	const stuck = live.filter((item) => item.balance > 0);
	if (stuck.length > 0) {
		warnings.push({
			kind: "never_pays_off",
			debtIds: stuck.map((item) => item.debt.id),
			text: `At these payments ${stuck.map((item) => item.debt.name).join(", ")} would not be paid off in ${String(Math.floor(cap / 12))} years: the payments barely cover the interest. Raise a payment or add extra.`,
		});
	}
	return {
		strategy,
		status: stuck.length > 0 ? "never" : "paid_off",
		months,
		...(stuck.length > 0 ? {} : { debtFreeDate: addMonthsClamped(input.today, months) }),
		totalInterestCents: totalInterest,
		deferredChargedCents: deferredCharged,
		totalPaidCents: totalPaid,
		order,
		steps,
		warnings,
	};
}

/** The rate a debt costs right now: a promo purchase inside its deal costs nothing until the deadline is missed. */
const effectiveApr = (item: Live): number => (item.dealOver ? item.debt.aprBp : 0);

/**
 * The payoff plan for the active debts with `extraCents` a month on top of the minimums, and the snowball plan beside it.
 * Throws a RangeError for extra money or a cap that is not a whole number of at least 0 (1 for the cap).
 */
export function simulatePayoff(input: PayoffInput): PayoffResult {
	if (!Number.isSafeInteger(input.extraCents) || input.extraCents < 0) {
		throw new RangeError(`extra must be a whole number of cents, 0 or more: ${String(input.extraCents)}`);
	}
	if (input.maxMonths !== undefined && (!Number.isSafeInteger(input.maxMonths) || input.maxMonths < 1)) {
		throw new RangeError(`maxMonths must be a whole number, 1 or more: ${String(input.maxMonths)}`);
	}
	const plan = runPlan(input, "avalanche");
	const snowball = runPlan(input, "snowball");
	return {
		plan,
		snowball,
		...(plan.status === "paid_off" && snowball.status === "paid_off"
			? { savedInterestCents: snowball.totalInterestCents - plan.totalInterestCents }
			: {}),
	};
}

/** "14 months" / "1 month" / "2 years" / "2 years, 3 months". */
export function monthsText(months: number): string {
	const years = Math.floor(months / 12);
	const rest = months % 12;
	if (years === 0) return monthsWord(rest);
	const y = `${String(years)} ${years === 1 ? "year" : "years"}`;
	return rest === 0 ? y : `${y}, ${monthsWord(rest)}`;
}
