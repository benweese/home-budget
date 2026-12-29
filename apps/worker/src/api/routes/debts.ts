/**
 * The Debts page's routes (MR-420 to MR-425, ADR 0038): everyone signed in reads the household's debts; adding one, changing one and
 * marking one paid off are the admin's (a member gets 403 before the body is read). The money maths is core's (`debtsPage`); the writes
 * are `debt-writes.ts`. A check that doesn't pass is 200 data (`refused`, `stale`, `gone`) and writes nothing.
 */

import {
	debtCreateBodySchema,
	debtEditBodySchema,
	debtPaidOffBodySchema,
	debtPlanCreateBodySchema,
	debtPlanEditBodySchema,
	debtPlanEndBodySchema,
	debtsQuerySchema,
	debtsResponseSchema,
} from "@home-budget/core/wire";
import { Hono } from "hono";
import { requireAdmin } from "../auth.ts";
import { createPlan, editPlan, endPlan } from "../debt-plan-writes.ts";
import { addDebt, editDebt, markPaidOff } from "../debt-writes.ts";
import { loadDebtsResponse } from "../debts-data.ts";
import type { AppEnv } from "../env.ts";
import { idParam, validate } from "../schemas.ts";
import { smallBody } from "./pages.ts";

/** The Debts page and the debt management plan: anyone signed in reads, the Admin writes. */
export const debtRoutes = new Hono<AppEnv>()
	// The page's data for this viewer, checked on the way out against the wire schema the page parses. `?extra=` is the cents a month
	// to plan with on top of the payments (default 0).
	.get("/debts", validate("query", debtsQuerySchema), async (c) => {
		const { extra } = c.req.valid("query");
		const response = await loadDebtsResponse(c.get("db"), c.get("clock"), c.get("viewer"), extra ?? 0);
		return c.json(debtsResponseSchema.parse(response));
	})
	.post("/debts", requireAdmin("debts"), smallBody, validate("json", debtCreateBodySchema), async (c) => {
		const { requestId, debt, recurringId, planId } = c.req.valid("json");
		return c.json(
			await addDebt(
				c.get("db"),
				c.get("clock"),
				c.get("viewer"),
				requestId,
				debt,
				recurringId ?? null,
				planId ?? null,
			),
		);
	})
	.patch(
		"/debts/:id",
		requireAdmin("debts"),
		smallBody,
		validate("param", idParam),
		validate("json", debtEditBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, basis, debt, recurringId, planId } = c.req.valid("json");
			return c.json(
				await editDebt(
					c.get("db"),
					c.get("clock"),
					c.get("viewer"),
					requestId,
					id,
					basis,
					debt,
					recurringId,
					planId,
				),
			);
		},
	)
	.post(
		"/debts/:id/paid-off",
		requireAdmin("debts"),
		smallBody,
		validate("param", idParam),
		validate("json", debtPaidOffBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, basis } = c.req.valid("json");
			return c.json(await markPaidOff(c.get("db"), c.get("clock"), c.get("viewer"), requestId, id, basis));
		},
	)
	// The debt management plan (MR-480 to MR-483): set it up, change it, end it. Admin only, like every Debts write.
	.post(
		"/debts/plan",
		requireAdmin("debts"),
		smallBody,
		validate("json", debtPlanCreateBodySchema),
		async (c) => {
			const { requestId, name, recurringId, rolloverOrder, secondRecurringId, newPull1, newPull2 } =
				c.req.valid("json");
			return c.json(
				await createPlan(
					c.get("db"),
					c.get("clock"),
					c.get("viewer"),
					requestId,
					name,
					recurringId ?? null,
					rolloverOrder,
					{ secondRecurringId, newPull1, newPull2 },
				),
			);
		},
	)
	.patch(
		"/debts/plan/:id",
		requireAdmin("debts"),
		smallBody,
		validate("param", idParam),
		validate("json", debtPlanEditBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, basis, name, recurringId, rolloverOrder, secondRecurringId, newPull1, newPull2 } =
				c.req.valid("json");
			return c.json(
				await editPlan(
					c.get("db"),
					c.get("clock"),
					c.get("viewer"),
					requestId,
					id,
					basis,
					name,
					recurringId,
					rolloverOrder,
					{ secondRecurringId, newPull1, newPull2 },
				),
			);
		},
	)
	.post(
		"/debts/plan/:id/end",
		requireAdmin("debts"),
		smallBody,
		validate("param", idParam),
		validate("json", debtPlanEndBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, basis } = c.req.valid("json");
			return c.json(await endPlan(c.get("db"), c.get("clock"), c.get("viewer"), requestId, id, basis));
		},
	);
