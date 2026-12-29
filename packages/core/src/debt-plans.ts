/**
 * The debt management plan (MR-480 to MR-483, MR-508): you send a monthly payment to an agency, which splits it across the cards and loans
 * enrolled in the plan at lowered rates. Pure: nothing here reads or writes a database. A plan is a name (and, in the Worker, links to the
 * one or two bills that take the money out of checking); an enrolled debt carries `planId`, its lowered rate in `aprBp` and the amount the agency applies to it each month in
 * `minimumCents` (the admin types both, and the plan rate is not verified). The plan's payment is the sum of those amounts, never stored.
 *
 * How the plan's debts are paid inside the payoff plan is `simulatePayoff` (MR-481); this file words what that gave for the plan alone.
 */

import { compareDates, type IsoDate } from "./dates.ts";
import type { PayoffPlan, PlanRolloverOrder } from "./debts-payoff.ts";
import { DEBT_MAX_CENTS, type Debt } from "./debts.ts";
import { formatMoney } from "./format.ts";
import {
	recurringSaveCheck,
	scheduleWords,
	type RecurringFields,
	type RecurringSnapshot,
} from "./recurring-page.ts";
import type { Schedule } from "./schedule.ts";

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
	/** A bill on the Recurring items list pays the plan. Its name is not here: only the admin reads that list. */
	readonly billLinked: boolean;
	/** What each linked bill takes from checking (MR-508), read from the bill itself. */
	readonly pulls?: readonly PlanPull[] | undefined;
}

/** What one linked bill takes from checking: the amount (a positive number) and its rule in words. Never its name. */
export interface PlanPull {
	readonly cents: number;
	/** "On the 5th of every month". */
	readonly when: string;
	/** The first day of a rule that has not started yet. */
	readonly from?: IsoDate | undefined;
	/** The last day of a bill that is still running and has one. */
	readonly until?: IsoDate | undefined;
	/** The last day of a bill that is over. */
	readonly ended?: IsoDate | undefined;
}

/**
 * The plan's pulls (MR-508), from the bills it links, in the links' order. The amount and the day are the bill's own: the plan keeps
 * neither. A link to a bill that was removed from the list gives nothing.
 */
export function planPulls(
	recurringIds: readonly (string | null)[],
	items: readonly { readonly id: string; readonly amountCents: number; readonly schedule: Schedule }[],
	today: IsoDate,
): PlanPull[] {
	return recurringIds.flatMap((id) => {
		const item = items.find((i) => i.id === id);
		if (item === undefined) return [];
		const { start, end } = item.schedule;
		return [
			{
				cents: Math.abs(item.amountCents),
				when: scheduleWords(item.schedule),
				...(compareDates(start, today) > 0 ? { from: start } : {}),
				...(end === undefined ? {} : compareDates(end, today) < 0 ? { ended: end } : { until: end }),
			},
		];
	});
}

/** A pull the plan form adds itself: what the agency takes, and on which day of the month. */
export interface NewPlanPull {
	readonly amountCents: number;
	readonly day: number;
}

/** Where a new pull can be wrong, by slot. */
export type PlanPullField = "pullAmount1" | "pullDay1" | "pullAmount2" | "pullDay2";

/** The bill a new pull becomes: a fixed bill named after the plan, every month on its day from today, the Recurring form's default shift. */
export function planPullFields(name: string, pull: NewPlanPull, today: IsoDate): RecurringFields {
	return {
		name,
		amountCents: -pull.amountCents,
		kind: "fixed",
		schedule: { unit: "month", every: 1, day: pull.day, start: today, shift: "after" },
	};
}

/** The new bills to add (by slot, `undefined` for a slot that adds none), or what to fix. */
export type NewPlanPullsCheck =
	| { readonly ok: true; readonly fields: readonly (RecurringFields | undefined)[] }
	| {
			readonly ok: false;
			readonly errors: Readonly<Partial<Record<PlanPullField, string>>>;
			readonly first: PlanPullField;
	  };

/** One new pull checked against the list: the bill it becomes, or what is wrong with its amount or day. */
function newPullCheck(
	snapshot: RecurringSnapshot,
	name: string,
	pull: NewPlanPull | undefined,
): { readonly fields?: RecurringFields; readonly amount?: string; readonly day?: string } {
	if (pull === undefined) return {};
	const amountOk =
		Number.isSafeInteger(pull.amountCents) && pull.amountCents > 0 && pull.amountCents <= DEBT_MAX_CENTS;
	const dayOk = Number.isInteger(pull.day) && pull.day >= 1 && pull.day <= 31;
	if (!amountOk || !dayOk) {
		return {
			...(amountOk ? {} : { amount: `Enter an amount from $0.01 to ${formatMoney(DEBT_MAX_CENTS)}.` }),
			...(dayOk ? {} : { day: "Enter a day from 1 to 31." }),
		};
	}
	const fields = planPullFields(name, pull, snapshot.today);
	const checked = recurringSaveCheck(snapshot, fields);
	if (checked.ok) return { fields };
	return { day: checked.kind === "refused" ? Object.values(checked.errors).join(" ") : checked.message };
}

/**
 * Checks the pulls the plan form adds itself (MR-508): an amount of more than $0.00, a day from 1 to 31, and the Recurring page's own
 * check on the bill each becomes (`recurringSaveCheck`), the second against a list that already holds the first.
 */
export function newPlanPullsCheck(
	snapshot: RecurringSnapshot,
	name: string,
	pulls: readonly (NewPlanPull | undefined)[],
): NewPlanPullsCheck {
	const one = newPullCheck(snapshot, name, pulls.at(0));
	const withOne =
		one.fields === undefined
			? snapshot
			: { ...snapshot, items: [...snapshot.items, { ...one.fields, id: "new-pull-1", entriesAhead: 0 }] };
	const two = newPullCheck(withOne, name, pulls.at(1));
	const found: readonly (readonly [PlanPullField, string | undefined])[] = [
		["pullAmount1", one.amount],
		["pullDay1", one.day],
		["pullAmount2", two.amount],
		["pullDay2", two.day],
	];
	const wrong = found.flatMap(([field, message]) => (message === undefined ? [] : [{ field, message }]));
	const first = wrong.at(0)?.field;
	if (first === undefined) return { ok: true, fields: [one.fields, two.fields] };
	return { ok: false, errors: Object.fromEntries(wrong.map((w) => [w.field, w.message])), first };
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
