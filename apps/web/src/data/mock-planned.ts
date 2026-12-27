/**
 * The mock of the Planned costs page's data (dev, the demo and tests only: nothing here is real, and nothing is stored anywhere but
 * memory). It answers what the Worker answers, with the SAME core code: a save is checked by `plannedSaveCheck` and a remove by
 * `plannedRemoveCheck` on the mock's own rows (a form that isn't good comes back `refused` with core's words, a row that changed since
 * it was read `stale`, one that isn't there `gone`, one that is someone else's `not yours`), and Remove keeps nothing the lists show. The
 * same request id answers the same and writes once; the same id for something else rejects with a 409. The page's snapshot is the mock
 * household's own (so `?mock=stale` makes every want ask the admin), with the needs that have a day in its forecast. The list starts as
 * `?planned=list|empty` says (`empty` when nothing is said, so every other page reads the ordinary household).
 */

import {
	dateInZone,
	plannedNeedsOf,
	plannedRemoveCheck,
	plannedSaveCheck,
	type ForecastPlannedCost,
	type PartnerSnapshot,
	type PlannedCost,
	type PlannedCostsData,
	type PlannedFields,
} from "@home-budget/core";
import type {
	PlannedRemoveBody,
	PlannedRemoveResult,
	PlannedSaveBody,
	PlannedSaveResult,
} from "@home-budget/core/wire";
import { plannedCostFixtures, settings, type PlannedScenario } from "@home-budget/mocks";
import { DataSourceError, type Role } from "./data-source.ts";

/** The Planned costs calls of the mock data source. */
export interface MockPlanned {
	plannedCosts(): Promise<PlannedCostsData>;
	savePlannedCost(body: PlannedSaveBody): Promise<PlannedSaveResult>;
	removePlannedCost(id: string, body: PlannedRemoveBody): Promise<PlannedRemoveResult>;
	/** The needs that have a day, as the forecast reads them: the other pages' snapshots carry these. */
	plannedNeeds(): readonly ForecastPlannedCost[];
	/** Every planned cost that isn't removed, for tests to look at. */
	allPlanned(): readonly PlannedCost[];
}

const USED = "That request id was already used for something else. Make a new request.";

/** Builds the mock planned-cost store, seeded by the `?planned=` switch. */
export function createMockPlanned(options: {
	readonly personId: string;
	readonly role: Role;
	readonly start: PlannedScenario | undefined;
	readonly clock: Date;
	/** Whole days the public demo follows today by (0 for a scenario). */
	readonly days: number;
	/** The household's own snapshot (it holds the needs): what the page's forecast is read from. */
	readonly snapshot: () => PartnerSnapshot;
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	readonly fail: () => Promise<never> | undefined;
}): MockPlanned {
	const { personId, role, fail } = options;
	const today = dateInZone(options.clock, settings.timeZone);
	const viewer = { id: personId, role: role === "admin" ? ("admin" as const) : ("member" as const) };
	let costs: readonly PlannedCost[] = plannedCostFixtures(options.start ?? "empty", options.days);
	const seen = new Map<
		string,
		{ readonly request: string; readonly result: PlannedSaveResult | PlannedRemoveResult }
	>();
	let made = 0;

	const remember = <T extends PlannedSaveResult | PlannedRemoveResult>(
		requestId: string,
		request: string,
		result: T,
	): Promise<T> => {
		seen.set(requestId, { request, result });
		return Promise.resolve(result);
	};
	const replay = (
		requestId: string,
		request: string,
	): PlannedSaveResult | PlannedRemoveResult | undefined => {
		const first = seen.get(requestId);
		if (first === undefined) return undefined;
		if (first.request !== request) throw new DataSourceError(USED, { status: 409 });
		return first.result;
	};
	const fieldsToCost = (id: string, fields: PlannedFields, addedBy: string): PlannedCost => ({
		id,
		name: fields.name,
		amountCents: fields.amountCents,
		kind: fields.kind,
		...(fields.date === null ? {} : { date: fields.date }),
		...(fields.event === null ? {} : { event: fields.event }),
		addedBy,
	});

	return {
		plannedCosts: async () => {
			const failed = fail();
			if (failed !== undefined) return failed;
			return { snapshot: options.snapshot(), costs };
		},

		savePlannedCost: async (body) => {
			const failed = fail();
			if (failed !== undefined) return failed;
			const { requestId, ...request } = body;
			const key = JSON.stringify(request);
			const first = replay(requestId, key);
			if (first !== undefined && first.kind !== "removed") return Promise.resolve(first);
			const checked = plannedSaveCheck(costs, viewer, request, today);
			if (!checked.ok) {
				return Promise.resolve(
					checked.kind === "refused"
						? { kind: "refused", errors: checked.errors, first: checked.first }
						: { kind: checked.kind, message: checked.message },
				);
			}
			const { plan } = checked;
			if (plan.kind === "same") return Promise.resolve({ kind: "saved", id: plan.id, change: "same" });
			if (plan.kind === "create") {
				made += 1;
				const id = `planned-new-${String(made)}`;
				costs = [...costs, fieldsToCost(id, plan.fields, personId)];
				return remember(requestId, key, { kind: "saved", id, change: "created" });
			}
			const before = costs.find((c) => c.id === plan.id);
			costs = costs.map((c) => (c.id === plan.id ? fieldsToCost(c.id, plan.fields, c.addedBy) : c));
			return remember(requestId, key, {
				kind: "saved",
				id: before?.id ?? plan.id,
				change: "edited",
			});
		},

		removePlannedCost: async (id, body) => {
			const failed = fail();
			if (failed !== undefined) return failed;
			const key = JSON.stringify(["remove", id, body.basis]);
			const first = replay(body.requestId, key);
			if (first !== undefined && first.kind === "removed") return Promise.resolve(first);
			const checked = plannedRemoveCheck(costs, viewer, { id, basis: body.basis });
			if (!checked.ok) return Promise.resolve({ kind: checked.kind, message: checked.message });
			costs = costs.filter((c) => c.id !== id);
			return remember(body.requestId, key, { kind: "removed", same: false });
		},

		plannedNeeds: () => plannedNeedsOf(costs),
		allPlanned: () => costs,
	};
}
