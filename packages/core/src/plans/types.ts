/**
 * Savings plans (MR-220 to MR-226): the shapes. A plan is a GOAL on an envelope (ADR 0029): the envelope holds what is set aside,
 * and the goal says what it is for, how much it takes and how it is being saved. Nothing here reads a database or a clock; a
 * viewer's {@link PlansSnapshot} comes in and words and checks go out.
 */

import type { IsoDate } from "../dates.ts";

/** What a plan is set aside by: each paycheck (the household's paydays) or each envelope week (Tue to Mon). */
export type PlanPeriod = "paycheck" | "week";

/** Where the saved money is kept: in checking, held back like an envelope, or in savings, as a fund. Only checking can be private. */
export type PlanHolder = "checking" | "savings";

/** The longest plan name and note, and the biggest cost or deposit the app takes, in cents. */
export const PLAN_MAX_NAME = 60;
/** The longest note on a plan or a set-aside. */
export const PLAN_MAX_NOTE = 200;
/** The largest amount a plan takes, in cents. */
export const PLAN_MAX_CENTS = 100_000_000;
/** The longest a plan may run from today, in days (two years): a longer wait is not a plan. */
export const PLAN_MAX_DAYS = 730;

/** One amount set aside for a plan, on a day. */
export interface PlanDeposit {
	readonly id: string;
	readonly day: IsoDate;
	readonly cents: number;
	readonly note: string;
	/** The person who recorded it. */
	readonly by: string;
}

/** A plan as its owner sees it. */
export interface Plan {
	readonly id: string;
	readonly name: string;
	/** What the item costs: the target, in cents. */
	readonly costCents: number;
	readonly targetDate: IsoDate | null;
	/** What was already saved when the plan was made. */
	readonly openingCents: number;
	/** The amount planned for each period. */
	readonly planCents: number;
	readonly period: PlanPeriod;
	readonly note: string;
	/** Hidden from the other person entirely (the admin sees only the amount set aside). Checking only. */
	readonly private: boolean;
	readonly holder: PlanHolder;
	/** The person who made it: only they edit it. */
	readonly ownerId: string;
	readonly startedOn: IsoDate;
	/** The day it was closed; null = open. */
	readonly closedOn: IsoDate | null;
	readonly deposits: readonly PlanDeposit[];
}

/** What is set aside so far: what was there at the start, plus every deposit. */
export const savedOf = (plan: Pick<Plan, "openingCents" | "deposits">): number =>
	plan.deposits.reduce((sum, d) => sum + d.cents, plan.openingCents);

/**
 * What the household can carry, worked out by the server from the forecast and handed over as plain facts so the page, the
 * Worker and Bob all plan from the same numbers.
 */
export interface PlanningFacts {
	readonly cushionCents: number;
	/** Every payday from `from` through two years on (the schedule's own dates, weekend shifts applied). */
	readonly paydays: readonly IsoDate[];
	/** The first day `paydays` covers: the earliest start of an open plan, or today. */
	readonly from: IsoDate;
	/**
	 * The most that can be set aside each period before any plan's planned amounts, with the cushion kept (MR-221). `0` when
	 * nothing is free or no paycheck is coming.
	 */
	readonly headroom: { readonly paycheckCents: number; readonly weekCents: number };
	/**
	 * What other people's private plans plan to set aside (amounts only: the plan itself is never said). It comes off the
	 * headroom like any other plan's planned amount.
	 */
	readonly hiddenCommitted: { readonly paycheckCents: number; readonly weekCents: number };
}

/** The snapshot of the Savings plans page, for one viewer. */
export interface PlansSnapshot {
	readonly today: IsoDate;
	readonly viewerId: string;
	readonly people: readonly { readonly id: string; readonly name: string }[];
	/** Every plan the viewer may see in full: their own and everyone's shared ones. */
	readonly plans: readonly Plan[];
	/**
	 * Another person's private plans, as the amount set aside and nothing else, so the budget math reads right. No id, no name,
	 * no target, no note.
	 */
	readonly hidden: readonly { readonly savedCents: number }[];
	readonly planning: PlanningFacts;
}
