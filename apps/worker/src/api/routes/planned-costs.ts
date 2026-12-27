/**
 * The Planned costs page's routes (MR-430 to MR-435): its snapshot, a save and a remove, for anyone signed in. Core decides every write
 * (`plannedSaveCheck`, `plannedRemoveCheck`) on the Worker's own rows, so the words and the limits are the page's; `planned-writes.ts`
 * persists only what passed. A check that doesn't pass is 200 data (`refused`, `stale`, `gone`, `not yours`, `full`) and writes nothing.
 * Every write is idempotent on its `requestId` and writes an audit line (who did it). Who may change a row (its adder or the admin) is
 * core's `canChangePlanned`, applied here on the stored row, never on anything the body says.
 */

import {
	plannedRemoveCheck,
	plannedSaveCheck,
	PLANNED_FULL_WORDS,
	PLANNED_STALE_WORDS,
} from "@home-budget/core";
import {
	plannedCostsDataSchema,
	plannedRemoveBodySchema,
	plannedRemoveResultSchema,
	plannedSaveBodySchema,
	plannedSaveResultSchema,
	type PlannedRemoveResult,
	type PlannedSaveResult,
} from "@home-budget/core/wire";
import { Hono } from "hono";
import type { AppEnv } from "../env.ts";
import { emptyQuery, idParam, validate } from "../schemas.ts";
import { plannedCostsOf } from "../planned-data.ts";
import {
	persistNewPlanned,
	persistPlannedEdit,
	persistPlannedRemove,
	plannedIdFor,
	replayPlanned,
} from "../planned-writes.ts";
import { partnerSnapshotOf } from "../snapshots.ts";
import { readInput, smallBody } from "./pages.ts";

/**
 * The Planned costs page; anyone signed in, but changing or removing a row is its adder's or the Admin's (MR-430
 * to MR-435).
 */
export const plannedCostRoutes = new Hono<AppEnv>()
	// The page's data: Partner's snapshot (its forecast already holds the needs) and the list. Checked on the way out against the wire schema.
	.get("/planned-costs", validate("query", emptyQuery), async (c) => {
		const input = await readInput(c.get("db"), c.get("clock"), c.get("viewer"), { withAdded: true });
		return c.json(
			plannedCostsDataSchema.parse({
				snapshot: partnerSnapshotOf(input),
				costs: input.household.plannedCosts,
			}),
		);
	})

	// Save a row (no `id` = a new one). A refusal is a 200 answer with core's words and writes nothing; a row that isn't there is `gone`,
	// one that changed since the page read it is `stale`, one that someone else added is `not yours` (the admin may). A repeat of the
	// request id gets the first answer and writes once; the same id with other changes is a 409.
	.post("/planned-costs", smallBody, validate("json", plannedSaveBodySchema), async (c) => {
		const { requestId, ...body } = c.req.valid("json");
		const db = c.get("db");
		const viewer = c.get("viewer");
		const clock = c.get("clock");
		const request = JSON.stringify([
			"save",
			body.id ?? null,
			body.basis ?? null,
			body.name,
			body.amountCents,
			body.kind,
			body.date,
			body.event,
		]);
		const first = await replayPlanned(db, requestId, viewer, request, plannedSaveResultSchema);
		if (first !== undefined) return c.json(first);

		const costs = await plannedCostsOf(db);
		const checked = plannedSaveCheck(costs, viewer, body, clock.today);
		if (!checked.ok) {
			const answer: PlannedSaveResult =
				checked.kind === "refused"
					? { kind: "refused", errors: checked.errors, first: checked.first }
					: { kind: checked.kind, message: checked.message };
			return c.json(answer);
		}
		const { plan } = checked;
		const write = { requestId, request, viewer, clock };
		const again = async () => {
			const raced = await replayPlanned(db, requestId, viewer, request, plannedSaveResultSchema);
			return raced === undefined ? undefined : c.json(raced);
		};
		if (plan.kind === "same") {
			const same: PlannedSaveResult = { kind: "saved", id: plan.id, change: "same" };
			return c.json(same);
		}
		if (plan.kind === "create") {
			const created: PlannedSaveResult = { kind: "saved", id: plannedIdFor(requestId), change: "created" };
			try {
				const id = await persistNewPlanned(db, { ...write, fields: plan.fields, answer: created });
				if (id !== undefined) return c.json(created);
				const raced = await again();
				if (raced !== undefined) return raced;
				// Not written and no earlier copy of this press: the list filled up between core's check and the insert.
				const full: PlannedSaveResult = { kind: "full", message: PLANNED_FULL_WORDS };
				return c.json(full);
			} catch (error) {
				// Two copies of one press: the second insert is refused, and the first one's answer is the answer.
				const raced = await again();
				if (raced === undefined) throw error;
				return raced;
			}
		}
		const edited: PlannedSaveResult = { kind: "saved", id: plan.id, change: "edited" };
		const done = await persistPlannedEdit(db, {
			...write,
			id: plan.id,
			before: plan.before,
			fields: plan.fields,
			answer: edited,
		});
		if (done) return c.json(edited);
		const raced = await again();
		if (raced !== undefined) return raced;
		const stale: PlannedSaveResult = { kind: "stale", message: PLANNED_STALE_WORDS };
		return c.json(stale);
	})

	// Remove (archive) a row: it leaves the lists and the forecast, never the history. Same request-id and who-may rules as a save.
	.post(
		"/planned-costs/:id/remove",
		smallBody,
		validate("param", idParam),
		validate("json", plannedRemoveBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, basis } = c.req.valid("json");
			const db = c.get("db");
			const viewer = c.get("viewer");
			const clock = c.get("clock");
			const request = JSON.stringify(["remove", id, basis]);
			const first = await replayPlanned(db, requestId, viewer, request, plannedRemoveResultSchema);
			if (first !== undefined) return c.json(first);
			const checked = plannedRemoveCheck(await plannedCostsOf(db), viewer, { id, basis });
			if (!checked.ok) {
				const answer: PlannedRemoveResult = { kind: checked.kind, message: checked.message };
				return c.json(answer);
			}
			const answer: PlannedRemoveResult = { kind: "removed", same: false };
			const done = await persistPlannedRemove(db, {
				id,
				requestId,
				request,
				viewer,
				clock,
				before: checked.before,
				answer,
			});
			if (done) return c.json(answer);
			const raced = await replayPlanned(db, requestId, viewer, request, plannedRemoveResultSchema);
			const stale: PlannedRemoveResult = { kind: "stale", message: PLANNED_STALE_WORDS };
			return c.json(raced ?? stale);
		},
	);
