/**
 * Checking a plan against what was set aside (MR-224): on track, ahead or behind, by how much, and the plan worked out again to
 * finish. A set-aside is DUE on each of its days from the plan's start up to the day before today (today's is not due until
 * tomorrow, so a payday is never "behind" on the morning it lands). What the plan expects by now is what it had at the start plus
 * one planned amount per due set-aside, never more than the cost. A plan is behind when it holds more than half a planned amount
 * less than that, ahead when it holds more than half a planned amount more, and on track between.
 */

import { compareDates, type IsoDate } from "../dates.ts";
import { formatMoney } from "../format.ts";
import { ceilDiv, fitOf, fitWords, longDay, availableFor, committedBy, type PlanFit } from "./plan.ts";
import { setAsideDays } from "./slots.ts";
import { PLAN_MAX_DAYS, savedOf, type Plan, type PlanningFacts } from "./types.ts";
import { addDays } from "../dates.ts";

/** Where a plan stands against its schedule (MR-224). */
export type PlanStatus = "waiting" | "on-track" | "ahead" | "behind" | "done" | "closed";

/** The plan worked out again from what is saved. */
export interface PlanRecalc {
	readonly remainingCents: number;
	/** Keep the finish day: set aside this much each period from now (0 when it is all saved). */
	readonly keepFinish: {
		readonly amountCents: number;
		readonly count: number;
		readonly fit: PlanFit;
		readonly fitWords: string;
	} | null;
	/** Keep the planned amount: the day it is then paid for (null when that is past what the next two years hold). */
	readonly keepAmount: { readonly finishOn: IsoDate; readonly count: number } | null;
}

/** A plan checked against what was set aside. */
export interface PlanReview {
	readonly status: PlanStatus;
	readonly savedCents: number;
	readonly expectedCents: number;
	/** Saved less expected: below 0 is behind. */
	readonly differenceCents: number;
	/** How many set-asides were due. */
	readonly dueCount: number;
	/** The day the plan finishes as planned: the target date, or when the planned amounts add up to the cost. */
	readonly plannedFinishOn: IsoDate | null;
	/** The next set-aside on or after today. */
	readonly nextOn: IsoDate | null;
	readonly words: string;
	readonly recalc: PlanRecalc | null;
}

const unitOf = (plan: Pick<Plan, "period">): string => (plan.period === "week" ? "week" : "paycheck");

/** The day the planned amounts add up to the cost, from the plan's start; null when that is past the two years. */
export function plannedFinishOn(plan: Plan, planning: PlanningFacts): IsoDate | null {
	const need = plan.costCents - plan.openingCents;
	if (need <= 0) return plan.startedOn;
	const slots = setAsideDays(plan.period, planning, plan.startedOn, addDays(plan.startedOn, PLAN_MAX_DAYS));
	return slots.at(ceilDiv(need, plan.planCents) - 1) ?? null;
}

/** Where a plan stands today (MR-224), with the plan worked out again when it is behind or ahead. */
export function reviewPlan(
	plan: Plan,
	today: IsoDate,
	planning: PlanningFacts,
	others: readonly Plan[] = [],
): PlanReview {
	const saved = savedOf(plan);
	const finish = plan.targetDate ?? plannedFinishOn(plan, planning);
	const upcoming = setAsideDays(plan.period, planning, today, addDays(today, PLAN_MAX_DAYS));
	const nextOn = plan.closedOn === null && saved < plan.costCents ? (upcoming.at(0) ?? null) : null;
	const base = { savedCents: saved, plannedFinishOn: finish, nextOn };
	if (plan.closedOn !== null) {
		return {
			...base,
			status: "closed",
			expectedCents: saved,
			differenceCents: 0,
			dueCount: 0,
			words: `Closed on ${longDay(plan.closedOn)} with ${formatMoney(saved)} set aside.`,
			recalc: null,
		};
	}
	if (saved >= plan.costCents) {
		return {
			...base,
			status: "done",
			expectedCents: plan.costCents,
			differenceCents: saved - plan.costCents,
			dueCount: 0,
			words: "All saved. Nothing more to set aside.",
			recalc: null,
		};
	}
	const due = setAsideDays(plan.period, planning, plan.startedOn, addDays(today, -1)).length;
	const expected = Math.min(plan.costCents, plan.openingCents + due * plan.planCents);
	const diff = saved - expected;
	const slack = Math.floor(plan.planCents / 2);
	const status: PlanStatus =
		due === 0 && diff >= 0 ? "waiting" : diff < -slack ? "behind" : diff > slack ? "ahead" : "on-track";
	const unit = unitOf(plan);
	const remaining = plan.costCents - saved;
	const committed = committedBy(others, planning, plan.id);
	const available = availableFor(planning, committed, plan.period);
	const toGo = finish === null ? [] : upcoming.filter((d) => compareDates(d, finish) <= 0);
	let keepFinish: PlanRecalc["keepFinish"] = null;
	if (finish !== null) {
		const amount = ceilDiv(remaining, Math.max(1, toGo.length));
		const fit = fitOf(amount, available);
		keepFinish = {
			amountCents: amount,
			count: Math.max(1, toGo.length),
			fit,
			fitWords: fitWords(fit, amount, available, plan.period),
		};
	}
	const keepSlot = upcoming.at(ceilDiv(remaining, plan.planCents) - 1);
	const keepAmount =
		keepSlot === undefined ? null : { finishOn: keepSlot, count: ceilDiv(remaining, plan.planCents) };
	const recalc: PlanRecalc = { remainingCents: remaining, keepFinish, keepAmount };
	let words: string;
	if (status === "waiting") {
		words = `The first set-aside is ${nextOn === null ? "coming" : `on ${longDay(nextOn)}`}. ${formatMoney(plan.planCents)} each ${unit}.`;
	} else if (status === "on-track") {
		words = `On track. ${formatMoney(saved)} is set aside and the plan expected ${formatMoney(expected)} by now.`;
	} else {
		const how = status === "behind" ? "behind" : "ahead";
		const lead = `${formatMoney(Math.abs(diff))} ${how}: ${formatMoney(saved)} is set aside and the plan expected ${formatMoney(expected)} by now.`;
		const parts: string[] = [];
		if (keepFinish !== null && finish !== null) {
			parts.push(
				`To be paid for by ${longDay(finish)}, set aside ${formatMoney(keepFinish.amountCents)} each ${unit} from now (it was ${formatMoney(plan.planCents)}).`,
			);
		}
		if (keepAmount !== null) {
			parts.push(
				`Or keep ${formatMoney(plan.planCents)} each ${unit} and it is paid for by ${longDay(keepAmount.finishOn)}.`,
			);
		}
		words = [lead, ...parts].join(" ");
	}
	return { ...base, status, expectedCents: expected, differenceCents: diff, dueCount: due, words, recalc };
}
