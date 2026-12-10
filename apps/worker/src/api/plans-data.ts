/**
 * What the Savings plans page reads (MR-200 to MR-206): the plans, as each viewer may see them, and what the household can carry.
 *
 * A plan is a goal on an envelope (ADR 0029); this is the ONE place the goal columns are read. Every other reader of envelopes (the
 * ledger, the dashboard, Bob, the Discord brief) goes through `loadHousehold` and `privacyFor` and never sees a goal's target, date,
 * note or deposits: a private plan's envelope is a private envelope, so all of them already show it as "Private plan" with its
 * amounts. Here, privacy is decided once, in `visibleTo`: another person's private plan is not in the answer at all, only the amount
 * set aside, as a bare number.
 */

import {
	householdPlanning,
	noHeadroomPlanning,
	savedOf,
	type Plan,
	type PlanningFacts,
	type PlansSnapshot,
	type PlanDeposit,
	type IsoDate,
	parseIsoDate,
} from "@home-budget/core";
import { and, asc, isNull } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { householdSettings } from "../db/settings.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { loadHousehold, type Household } from "./load.ts";
import { forecastInput } from "./model.ts";

type EnvelopeRow = typeof t.envelopes.$inferSelect;
type DepositRow = typeof t.planDeposits.$inferSelect;

/** The plan an envelope row holds, or undefined for a plain envelope. */
export function planOfRow(row: EnvelopeRow, deposits: readonly DepositRow[]): Plan | undefined {
	if (
		row.goalTargetCents === null ||
		row.goalPlanCents === null ||
		row.goalPeriod === null ||
		row.goalOpeningCents === null ||
		row.customStart === null
	) {
		return undefined;
	}
	return {
		id: row.id,
		name: row.name,
		costCents: row.goalTargetCents,
		targetDate: row.goalTargetDate === null ? null : parseIsoDate(row.goalTargetDate),
		openingCents: row.goalOpeningCents,
		planCents: row.goalPlanCents,
		period: row.goalPeriod,
		note: row.goalNote ?? "",
		private: row.goalPrivate === true,
		holder: row.kind === "fund" ? "savings" : "checking",
		ownerId: row.createdBy,
		startedOn: parseIsoDate(row.customStart),
		closedOn: row.closedOn === null ? null : parseIsoDate(row.closedOn),
		deposits: deposits
			.filter((d) => d.envelopeId === row.id)
			.map((d): PlanDeposit => ({
				id: d.id,
				day: parseIsoDate(d.day),
				cents: d.cents,
				note: d.note,
				by: d.byPersonId,
			})),
	};
}

/** Every plan, whoever's it is: only the Worker's own checks (`plan-writes.ts`) and this file read it; never an answer. */
export async function loadAllPlans(db: Db): Promise<Plan[]> {
	const [rows, deposits] = await db.batch([
		db
			.select()
			.from(t.envelopes)
			.where(and(isNull(t.envelopes.archivedAt)))
			.orderBy(asc(t.envelopes.id)),
		db
			.select()
			.from(t.planDeposits)
			.where(isNull(t.planDeposits.archivedAt))
			.orderBy(asc(t.planDeposits.day), asc(t.planDeposits.id)),
	]);
	return rows.flatMap((row) => {
		const plan = planOfRow(row, deposits);
		return plan === undefined ? [] : [plan];
	});
}

/** A person's own plans and everyone's shared ones; another person's private plan is not theirs to see. */
export const visibleTo = (plans: readonly Plan[], viewerId: string): Plan[] =>
	plans.filter((p) => !p.private || p.ownerId === viewerId);

/** What the household can carry, from its forecast; the other people's private plans take their amounts without being named. */
export function planningOf(
	household: Household,
	clock: Clock,
	plans: readonly Plan[],
	viewerId: string,
): PlanningFacts {
	const settings = householdSettings(household.settingRows, clock.today);
	const open = plans.filter((p) => p.closedOn === null);
	const from = open.reduce<IsoDate>((first, p) => (p.startedOn < first ? p.startedOn : first), clock.today);
	const hiddenPlans = open.filter((p) => p.private && p.ownerId !== viewerId);
	const common = { cushionCents: settings.cushionCents, from, hiddenPlans };
	try {
		const input = forecastInput(household, clock.today, settings);
		return householdPlanning({ ...common, forecastInput: input, recurring: input.recurring });
	} catch (error) {
		// The bank hasn't reported checking yet: nothing can be called free, but the plans themselves still read.
		if (error instanceof ApiError && error.code === "balance_unknown") {
			const recurring = household.recurring.map((item) => ({
				id: item.id,
				name: item.name,
				amountCents: item.amountCents,
				schedule: item.schedule,
				...(item.paycheck === undefined ? {} : { paycheck: item.paycheck }),
			}));
			return noHeadroomPlanning({ ...common, today: clock.today, recurring });
		}
		throw error;
	}
}

/** The page's data for one viewer, from rows already read. */
export function plansSnapshotFrom(
	household: Household,
	plans: readonly Plan[],
	clock: Clock,
	viewer: Viewer,
): PlansSnapshot {
	return {
		today: clock.today,
		viewerId: viewer.id,
		people: household.people.flatMap((p) => (p.role === null ? [] : [{ id: p.id, name: p.name }])),
		plans: visibleTo(plans, viewer.id),
		// Another person's private plan reaches the page as the amount set aside and nothing else (a closed one holds nothing).
		hidden: plans
			.filter((p) => p.private && p.ownerId !== viewer.id && p.closedOn === null)
			.map((p) => ({ savedCents: savedOf(p) })),
		planning: planningOf(household, clock, plans, viewer.id),
	};
}

/** Reads everything the page needs, fresh. */
export async function loadPlansSnapshot(db: Db, clock: Clock, viewer: Viewer): Promise<PlansSnapshot> {
	const [household, plans] = await Promise.all([loadHousehold(db), loadAllPlans(db)]);
	return plansSnapshotFrom(household, plans, clock, viewer);
}
