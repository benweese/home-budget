/**
 * The snapshot of the Savings plans page for ONE viewer (MR-225), made from every plan in the household. The Worker and the demo's
 * mock both build it here, so the privacy rule is written once: a person gets their own plans and everyone's shared ones in
 * full; another person's private plan is the amount set aside and nothing else, and its planned amounts come off what is free
 * without a name.
 */

import type { IsoDate } from "../dates.ts";
import { savedOf, type Plan, type PlanningFacts, type PlansSnapshot } from "./types.ts";

/** Every plan in the household and who is looking. */
export interface PlansSnapshotInput {
	readonly today: IsoDate;
	readonly viewerId: string;
	readonly people: PlansSnapshot["people"];
	/** Every plan in the household, closed ones too. */
	readonly plans: readonly Plan[];
	/** What the household can carry: told the other people's open private plans (amounts only) and the day the schedule is read from. */
	readonly planningFor: (hiddenPlans: readonly Plan[], from: IsoDate) => PlanningFacts;
}

/** A person's own plans and everyone's shared ones; another person's private plan is not theirs to see. */
export const plansVisibleTo = (plans: readonly Plan[], viewerId: string): Plan[] =>
	plans.filter((p) => !p.private || p.ownerId === viewerId);

/** Cuts the household's plans down to what one viewer may see (MR-225). */
export function plansSnapshotFor(input: PlansSnapshotInput): PlansSnapshot {
	const { today, viewerId, plans } = input;
	const open = plans.filter((p) => p.closedOn === null);
	const from = open.reduce<IsoDate>((first, p) => (p.startedOn < first ? p.startedOn : first), today);
	const hiddenPlans = open.filter((p) => p.private && p.ownerId !== viewerId);
	return {
		today,
		viewerId,
		people: input.people,
		plans: plansVisibleTo(plans, viewerId),
		// Another person's private plan reaches the page as the amount set aside and nothing else (a closed one holds nothing).
		hidden: hiddenPlans.map((p) => ({ savedCents: savedOf(p) })),
		planning: input.planningFor(hiddenPlans, from),
	};
}
