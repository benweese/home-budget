/**
 * The Savings plans page's routes (MR-225, MR-226): its snapshot and its one write, for both people. The snapshot is built per
 * viewer (`plans-data.ts`): another person's private plan is not in it, only the amount set aside as a bare number. The write is a
 * core `PlanProposal` and goes through `applyPlanProposal` (`plan-writes.ts`), the same function Bob and the Discord buttons call.
 * A check that doesn't pass is 200 data (`refused`, `gone`) and writes nothing.
 */

import { plansSnapshotSchema, planWriteBodySchema } from "@home-budget/core/wire";
import { Hono } from "hono";
import type { AppEnv } from "../env.ts";
import { applyPlanProposal } from "../plan-writes.ts";
import { loadPlansSnapshot } from "../plans-data.ts";
import { emptyQuery, validate } from "../schemas.ts";
import { smallBody } from "./pages.ts";

/** The Savings plans page's snapshot and its one write, for anyone signed in (MR-225, MR-226). */
export const planRoutes = new Hono<AppEnv>()
	// The page's data for this viewer. Checked on the way out against the wire schema the page parses.
	.get("/plans", validate("query", emptyQuery), async (c) => {
		const snapshot = await loadPlansSnapshot(c.get("db"), c.get("clock"), c.get("viewer"));
		return c.json(plansSnapshotSchema.parse(snapshot));
	})
	// Make, change, close or reopen a plan, or record money set aside: one route, one validated path.
	.post("/plans", smallBody, validate("json", planWriteBodySchema), async (c) => {
		const { requestId, proposal } = c.req.valid("json");
		return c.json(await applyPlanProposal(c.get("db"), c.get("clock"), c.get("viewer"), proposal, requestId));
	});
