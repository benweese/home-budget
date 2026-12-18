/**
 * The Debts page's routes (MR-390 to MR-395, ADR 0038): everyone signed in reads the household's debts; adding one, changing one and
 * marking one paid off are the admin's (a member gets 403 before the body is read). The money maths is core's (`debtsPage`); the writes
 * are `debt-writes.ts`. A check that doesn't pass is 200 data (`refused`, `stale`, `gone`) and writes nothing.
 */

import {
	debtCreateBodySchema,
	debtEditBodySchema,
	debtPaidOffBodySchema,
	debtsQuerySchema,
	debtsResponseSchema,
} from "@home-budget/core/wire";
import { Hono } from "hono";
import { requireAdmin } from "../auth.ts";
import { addDebt, editDebt, markPaidOff } from "../debt-writes.ts";
import { loadDebtsResponse } from "../debts-data.ts";
import type { AppEnv } from "../env.ts";
import { idParam, validate } from "../schemas.ts";
import { smallBody } from "./pages.ts";

export const debtRoutes = new Hono<AppEnv>()
	// The page's data for this viewer, checked on the way out against the wire schema the page parses. `?extra=` is the cents a month
	// to plan with on top of the payments (default 0).
	.get("/debts", validate("query", debtsQuerySchema), async (c) => {
		const { extra } = c.req.valid("query");
		const response = await loadDebtsResponse(c.get("db"), c.get("clock"), c.get("viewer"), extra ?? 0);
		return c.json(debtsResponseSchema.parse(response));
	})
	.post("/debts", requireAdmin("debts"), smallBody, validate("json", debtCreateBodySchema), async (c) => {
		const { requestId, debt, recurringId } = c.req.valid("json");
		return c.json(
			await addDebt(c.get("db"), c.get("clock"), c.get("viewer"), requestId, debt, recurringId ?? null),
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
			const { requestId, basis, debt, recurringId } = c.req.valid("json");
			return c.json(
				await editDebt(c.get("db"), c.get("clock"), c.get("viewer"), requestId, id, basis, debt, recurringId),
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
	);
