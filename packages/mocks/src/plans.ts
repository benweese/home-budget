/**
 * What the Savings plans page reads for the Addams household (MR-220 to MR-226): a few plans, the facts about what the household
 * can carry, and the snapshot each person may see. Morticia keeps one plan private (the Admin sees only the amount set aside),
 * Gomez has one in savings that is behind its plan, and the two of them share the greenhouse. Every name and amount is made up.
 * Each call builds a fresh copy; nothing here is stored.
 */

import {
	householdPlanning,
	plansSnapshotFor,
	type IsoDate,
	type Plan,
	type PlanningFacts,
	type PlansSnapshot,
	parseIsoDate,
} from "@home-budget/core";
import { demoToday, people } from "./addams.ts";
import { shiftDay, shiftPartnerSnapshot } from "./follow-today.ts";
import { partnerSnapshot } from "./partner.ts";

const d = parseIsoDate;

/** The states the page shows: the usual plans, none yet, and a household with no plans yet and little free each paycheck (so the options are tight). */
export type PlansScenario = "list" | "empty" | "lean";

/** Everyone who has a login, as the page names them. */
export const plansPeople = people.flatMap((p) => (p.role === "kid" ? [] : [{ id: p.id, name: p.name }]));

/** Plans the Addams household has made: the greenhouse (shared, on track), Gomez's telescope (shared, behind) and Morticia's private gift. */
export function planFixtures(scenario: PlansScenario = "list"): readonly Plan[] {
	if (scenario === "empty" || scenario === "lean") return [];
	return [
		{
			id: "plan-greenhouse",
			name: "Greenhouse for the roses",
			costCents: 480_000,
			targetDate: d("2027-03-31"),
			openingCents: 60_000,
			planCents: 70_000,
			period: "paycheck",
			note: "Glass roof, near the crypt door.",
			private: false,
			holder: "checking",
			ownerId: "morticia",
			startedOn: d("2026-11-04"),
			closedOn: null,
			deposits: [
				{ id: "dep-greenhouse-1", day: d("2026-11-06"), cents: 70_000, note: "", by: "morticia" },
				{ id: "dep-greenhouse-2", day: d("2026-11-13"), cents: 70_000, note: "", by: "gomez" },
				{ id: "dep-greenhouse-3", day: d("2026-11-20"), cents: 70_000, note: "", by: "morticia" },
			],
		},
		{
			id: "plan-telescope",
			name: "Telescope for the tower",
			costCents: 400_000,
			targetDate: null,
			openingCents: 0,
			planCents: 20_000,
			period: "week",
			note: "",
			private: false,
			holder: "savings",
			ownerId: "gomez",
			startedOn: d("2026-10-20"),
			closedOn: null,
			deposits: [
				{ id: "dep-telescope-1", day: d("2026-10-27"), cents: 20_000, note: "First week", by: "gomez" },
				{ id: "dep-telescope-2", day: d("2026-11-03"), cents: 20_000, note: "", by: "gomez" },
				{ id: "dep-telescope-3", day: d("2026-11-17"), cents: 20_000, note: "", by: "morticia" },
			],
		},
		{
			id: "plan-gift",
			name: "Anniversary surprise",
			costCents: 240_000,
			targetDate: d("2027-02-14"),
			openingCents: 12_000,
			planCents: 25_000,
			period: "paycheck",
			note: "A pocket watch with a green dial.",
			private: true,
			holder: "checking",
			ownerId: "morticia",
			startedOn: d("2026-11-04"),
			closedOn: null,
			deposits: [
				{ id: "dep-gift-1", day: d("2026-11-06"), cents: 25_000, note: "", by: "morticia" },
				{ id: "dep-gift-2", day: d("2026-11-13"), cents: 25_000, note: "", by: "morticia" },
				{ id: "dep-gift-3", day: d("2026-11-20"), cents: 25_000, note: "", by: "morticia" },
				{ id: "dep-gift-4", day: d("2026-12-01"), cents: 25_000, note: "An extra one", by: "morticia" },
			],
		},
		{
			id: "plan-gnome",
			name: "Garden gnome",
			costCents: 12_000,
			targetDate: null,
			openingCents: 12_000,
			planCents: 4_000,
			period: "paycheck",
			note: "",
			private: false,
			holder: "checking",
			ownerId: "gomez",
			startedOn: d("2026-10-01"),
			closedOn: d("2026-11-15"),
			deposits: [],
		},
	];
}

/** Moves a plan by whole days (the public demo follows today). */
export function shiftPlan(plan: Plan, shift: (day: IsoDate) => IsoDate): Plan {
	return {
		...plan,
		startedOn: shift(plan.startedOn),
		...(plan.targetDate === null ? {} : { targetDate: shift(plan.targetDate) }),
		closedOn: plan.closedOn === null ? null : shift(plan.closedOn),
		deposits: plan.deposits.map((dep) => ({ ...dep, day: shift(dep.day) })),
	};
}

/**
 * What the household can carry on the demo's Thursday (MR-221), from the same forecast Partner's page reads (moved by `days`, the
 * public demo's follow-today shift). `lean` keeps the paydays and the cushion but leaves only a little free, so a new plan's
 * options read tight or don't fit.
 */
export function plansPlanning(
	scenario: PlansScenario,
	hiddenPlans: readonly Plan[],
	from: IsoDate,
	days = 0,
): PlanningFacts {
	const { ledger, cushionCents } = shiftPartnerSnapshot(partnerSnapshot("morticia"), days);
	const today = shiftDay(demoToday, days);
	const facts = householdPlanning({
		forecastInput: { ...ledger, today },
		cushionCents,
		recurring: ledger.recurring,
		from,
		hiddenPlans,
	});
	return scenario === "lean" ? { ...facts, headroom: { paycheckCents: 30_000, weekCents: 14_000 } } : facts;
}

/** The snapshot a person reads, from the plans as they stand (`days` moves the household, as `shiftPlan` moves a plan). */
export function plansSnapshotOf(
	viewerId: string,
	plans: readonly Plan[],
	today: IsoDate,
	scenario: PlansScenario = "list",
	days = 0,
): PlansSnapshot {
	return plansSnapshotFor({
		today,
		viewerId,
		people: plansPeople,
		plans,
		planningFor: (hidden, from) => plansPlanning(scenario, hidden, from, days),
	});
}
