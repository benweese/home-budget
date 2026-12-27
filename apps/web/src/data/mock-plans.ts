/**
 * The mock of the Savings plans page's data (dev, the demo and tests only: nothing here is real, and nothing is stored anywhere but
 * memory). It answers what the Worker answers, and it uses the SAME core code: a proposal is checked by `planProposalCheck` on the
 * plans as they stand and applied with `applyPlanWrites`, and the snapshot a person reads is built by `plansSnapshotFor`, so the
 * privacy rule (the other person's private plan is an amount and nothing else, and asking for it by id is `gone`, in the same words
 * as an id that was never there) is the Worker's. A plan is written the way the Worker writes it: its id comes from the request id,
 * the same request id answers the same and writes once, and the same id for something else rejects with a 409.
 * Both people read and write. The starting plans come from `?plans=list|empty|lean`.
 */

import {
	dateInZone,
	planProposalCheck,
	applyPlanWrites,
	type Plan,
	type PlanProposal,
	type PlansSnapshot,
} from "@home-budget/core";
import type { PlanWriteResult } from "@home-budget/core/wire";
import {
	planFixtures,
	plansSnapshotOf,
	settings,
	shiftPlan,
	shiftDay,
	type PlansScenario,
} from "@home-budget/mocks";
import { DataSourceError } from "./data-source.ts";

/** The Savings plans calls of the mock data source. */
export interface MockPlans {
	plansSnapshot(): Promise<PlansSnapshot>;
	writePlan(requestId: string, proposal: PlanProposal): Promise<PlanWriteResult>;
	/** What the Worker would write in the audit log, in order: fixed words, never a name or an amount. */
	planAudit(): readonly string[];
}

const USED = "That request id was already used for something else. Make a new request.";
/** What a repeat of a press says: the audit log keeps no names, so the Worker answers a repeat in plain words. */
const SAVED = "Saved.";

/** Builds the mock savings-plan store for one person, seeded by the `?plans=` switch. */
export function createMockPlans(options: {
	readonly personId: string;
	readonly start: PlansScenario | undefined;
	readonly clock: Date;
	/** Whole days the public demo follows today by (0 for a scenario). */
	readonly days: number;
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	readonly fail: () => Promise<never> | undefined;
}): MockPlans {
	const { personId, fail, days } = options;
	const scenario = options.start ?? "list";
	const today = dateInZone(options.clock, settings.timeZone);
	let plans: readonly Plan[] = planFixtures(scenario).map((p) => shiftPlan(p, (day) => shiftDay(day, days)));
	const audit: string[] = [];
	const seen = new Map<string, { readonly request: string; readonly result: PlanWriteResult }>();

	return {
		plansSnapshot: () => fail() ?? Promise.resolve(plansSnapshotOf(personId, plans, today, scenario, days)),

		writePlan: (requestId, proposal) => {
			const failed = fail();
			if (failed !== undefined) return failed;
			const request = JSON.stringify(proposal);
			const first = seen.get(requestId);
			if (first !== undefined) {
				return first.request === request
					? Promise.resolve(first.result)
					: Promise.reject(new DataSourceError(USED, { status: 409 }));
			}
			const checked = planProposalCheck(plans, proposal, {
				today,
				viewerId: personId,
				newId: `plan-${requestId}`,
				newDepositId: `dep-${requestId}`,
			});
			if (!checked.ok) {
				return Promise.resolve(
					checked.result === "gone"
						? { result: "gone", message: checked.message }
						: {
								result: "refused",
								message: checked.message,
								errors: checked.errors ?? {},
								first: checked.first ?? null,
							},
				);
			}
			plans = applyPlanWrites(plans, checked.writes);
			audit.push(`${proposal.kind} ${checked.planId}`);
			const isPrivate = checked.next.find((p) => p.id === checked.planId)?.private === true;
			const result: PlanWriteResult = {
				result: "saved",
				planId: checked.planId,
				message: isPrivate ? SAVED : checked.message,
			};
			seen.set(requestId, { request, result: { ...result, message: SAVED } });
			return Promise.resolve(result);
		},

		planAudit: () => audit,
	};
}
