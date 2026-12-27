/**
 * The Savings plans page as words (MR-226): the viewer's plans with where each stands, what is free for a new one, and, for the
 * other person's private plans, only the amount set aside (a line called "Private plan"). Pure: the snapshot comes in, the page's
 * rows go out; a person's own plans and the shared ones are the only plans a snapshot holds in full.
 */

import { compareDates } from "../dates.ts";
import { formatDay, formatMoney } from "../format.ts";
import { availableFor, committedBy, longDay } from "./plan.ts";
import { reviewPlan, type PlanRecalc, type PlanStatus } from "./review.ts";
import { savedOf, type Plan, type PlansSnapshot } from "./types.ts";

/** What the other person's private plan reads as. */
export const PRIVATE_PLAN_NAME = "Private plan";

/** Money recorded as set aside for a plan. */
export interface PlanDepositView {
	readonly id: string;
	readonly dayText: string;
	readonly cents: number;
	readonly by: string;
	readonly note: string;
}

/** One plan the viewer may read, with what they may do to it. */
export interface PlanRowView {
	readonly id: string;
	readonly name: string;
	readonly note: string;
	/** "Private", "Shared", "In savings" or "In checking". */
	readonly chips: readonly string[];
	readonly status: PlanStatus;
	/** "On track", "Ahead", "Behind", "All saved", "Closed" or "Starting". */
	readonly statusWords: string;
	readonly savedCents: number;
	readonly costCents: number;
	readonly leftCents: number;
	/** Whole percent saved, rounded down, 0 to 100: the bar's width and its words. */
	readonly percent: number;
	/** "42% saved". */
	readonly percentText: string;
	/** "Next set-aside: $25.00 on Tue, Dec 15." Empty when there is none. */
	readonly nextText: string;
	readonly nextCents: number | null;
	/** "Paid for by Tue, Dec 15, 2026." Empty when it can't be said. */
	readonly finishText: string;
	readonly reviewWords: string;
	readonly recalc: PlanRecalc | null;
	readonly period: Plan["period"];
	readonly planCents: number;
	readonly madeBy: string;
	readonly mine: boolean;
	readonly deposits: readonly PlanDepositView[];
	readonly canEdit: boolean;
	readonly canClose: boolean;
	readonly canReopen: boolean;
	readonly canDeposit: boolean;
}

/** The Savings plans page in words (MR-226). */
export interface PlansPage {
	readonly open: readonly PlanRowView[];
	readonly closed: readonly PlanRowView[];
	/** Another person's private plans: the amount and nothing else. */
	readonly hidden: readonly { readonly name: string; readonly savedCents: number }[];
	/** Everything set aside across the plans in the list, the hidden ones included. */
	readonly setAsideCents: number;
	/** What is free each paycheck / each week for a new plan, after what the plans already take. */
	readonly freePaycheckCents: number;
	readonly freeWeekCents: number;
	readonly countText: string;
	readonly empty: boolean;
	/** What a plan is, for the empty page. */
	readonly explainer: string;
}

const STATUS_WORDS: Readonly<Record<PlanStatus, string>> = {
	waiting: "Starting",
	"on-track": "On track",
	ahead: "Ahead",
	behind: "Behind",
	done: "All saved",
	closed: "Closed",
};

/** Tells a first-time viewer what a plan is. */
export const PLANS_EXPLAINER =
	"A savings plan is for something you want to buy. Say what it costs and, if you like, when you want it, and Bob's app works out how much to set aside each paycheck so it fits your budget. You can keep it to yourself or share it.";

const percentOf = (saved: number, cost: number): number =>
	cost <= 0 ? 0 : Math.min(100, Math.floor((saved * 100) / cost));

function rowOf(plan: Plan, snapshot: PlansSnapshot): PlanRowView {
	const { today, viewerId, planning } = snapshot;
	const saved = savedOf(plan);
	const review = reviewPlan(plan, today, planning, snapshot.plans);
	const percent = percentOf(saved, plan.costCents);
	const open = plan.closedOn === null;
	const finish = plan.targetDate ?? review.plannedFinishOn;
	const owner = snapshot.people.find((p) => p.id === plan.ownerId)?.name ?? "";
	const chips = [
		plan.private ? "Private" : "Shared",
		plan.holder === "savings" ? "In savings" : "In checking",
	];
	const left = Math.max(0, plan.costCents - saved);
	return {
		id: plan.id,
		name: plan.name,
		note: plan.note,
		chips,
		status: review.status,
		statusWords: STATUS_WORDS[review.status],
		savedCents: saved,
		costCents: plan.costCents,
		leftCents: left,
		percent,
		percentText: `${String(percent)}% saved`,
		nextText:
			review.nextOn === null
				? ""
				: `Next set-aside: ${formatMoney(Math.min(plan.planCents, left))} on ${formatDay(review.nextOn)}.`,
		nextCents: review.nextOn === null ? null : Math.min(plan.planCents, left),
		finishText:
			!open || finish === null || saved >= plan.costCents
				? ""
				: `${plan.targetDate === null ? "Paid for by" : "You want it by"} ${longDay(finish)}.`,
		reviewWords: review.words,
		recalc: review.recalc,
		period: plan.period,
		planCents: plan.planCents,
		madeBy: owner,
		mine: plan.ownerId === viewerId,
		deposits: plan.deposits
			.toSorted((a, b) => compareDates(b.day, a.day) || (a.id < b.id ? 1 : -1))
			.map((d) => ({
				id: d.id,
				dayText: formatDay(d.day),
				cents: d.cents,
				by: snapshot.people.find((p) => p.id === d.by)?.name ?? "",
				note: d.note,
			})),
		canEdit: open,
		canClose: open,
		canReopen: !open,
		canDeposit: open && saved < plan.costCents,
	};
}

/** The page's list for the viewer in the snapshot. */
export function plansPage(snapshot: PlansSnapshot): PlansPage {
	const open = snapshot.plans.filter((p) => p.closedOn === null);
	const closed = snapshot.plans.filter((p) => p.closedOn !== null);
	const byStart = (a: Plan, b: Plan): number =>
		compareDates(a.startedOn, b.startedOn) || (a.id < b.id ? -1 : 1);
	const byClosed = (a: Plan, b: Plan): number =>
		compareDates(b.closedOn ?? b.startedOn, a.closedOn ?? a.startedOn) || (a.id < b.id ? -1 : 1);
	const committed = committedBy(snapshot.plans, snapshot.planning);
	const hidden = snapshot.hidden.map((h) => ({ name: PRIVATE_PLAN_NAME, savedCents: h.savedCents }));
	const total = snapshot.plans.reduce((s, p) => (p.closedOn === null ? s + savedOf(p) : s), 0);
	const hiddenTotal = snapshot.hidden.reduce((s, h) => s + h.savedCents, 0);
	const count = open.length + hidden.length;
	return {
		open: open.toSorted(byStart).map((p) => rowOf(p, snapshot)),
		closed: closed.toSorted(byClosed).map((p) => rowOf(p, snapshot)),
		hidden,
		setAsideCents: total + hiddenTotal,
		freePaycheckCents: availableFor(snapshot.planning, committed, "paycheck"),
		freeWeekCents: availableFor(snapshot.planning, committed, "week"),
		countText:
			count === 0
				? "No plans yet."
				: `${String(count)} ${count === 1 ? "plan" : "plans"}${closed.length === 0 ? "" : `, ${String(closed.length)} closed`}.`,
		empty: snapshot.plans.length === 0 && snapshot.hidden.length === 0,
		explainer: PLANS_EXPLAINER,
	};
}
