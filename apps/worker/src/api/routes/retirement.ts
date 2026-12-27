/**
 * The Retirement page's routes (MR-540 to MR-550, ADR 0051): everyone signed in reads it; every write is the admin's (a member gets 403
 * before the body is read). The maths is core's; the writes are `retirement-writes.ts`. A check that doesn't pass is 200 data
 * (`refused`, `stale`, `gone`) and writes nothing.
 */

import {
	retirementAccountCreateBodySchema,
	retirementAccountEditBodySchema,
	retirementAccountRemoveBodySchema,
	retirementAssumptionsBodySchema,
	retirementBalanceBodySchema,
	retirementEstimateBodySchema,
	retirementProfileBodySchema,
	retirementResponseSchema,
} from "@home-budget/core/wire";
import { Hono, type Context } from "hono";
import { requireAdmin } from "../auth.ts";
import type { AppEnv } from "../env.ts";
import { loadRetirementResponse } from "../retirement-data.ts";
import {
	addAccount,
	editAccount,
	removeAccount,
	saveAssumptions,
	saveBalance,
	saveEstimate,
	saveProfile,
	type RetirementWriter,
} from "../retirement-writes.ts";
import { idParam, validate } from "../schemas.ts";
import { smallBody } from "./pages.ts";

const writer = (c: Context<AppEnv>): RetirementWriter => ({
	db: c.get("db"),
	clock: c.get("clock"),
	viewer: c.get("viewer"),
});

/** The Retirement page: anyone signed in reads, the Admin writes (MR-540 to MR-550). */
export const retirementRoutes = new Hono<AppEnv>()
	.get("/retirement", async (c) => {
		const response = await loadRetirementResponse(c.get("db"), c.get("clock"), c.get("viewer"));
		return c.json(retirementResponseSchema.parse(response));
	})
	.put(
		"/retirement/people/:id",
		requireAdmin("retirement"),
		smallBody,
		validate("param", idParam),
		validate("json", retirementProfileBodySchema),
		async (c) => c.json(await saveProfile(writer(c), c.req.valid("param").id, c.req.valid("json"))),
	)
	.post(
		"/retirement/accounts",
		requireAdmin("retirement"),
		smallBody,
		validate("json", retirementAccountCreateBodySchema),
		async (c) => c.json(await addAccount(writer(c), c.req.valid("json"))),
	)
	.patch(
		"/retirement/accounts/:id",
		requireAdmin("retirement"),
		smallBody,
		validate("param", idParam),
		validate("json", retirementAccountEditBodySchema),
		async (c) => c.json(await editAccount(writer(c), c.req.valid("param").id, c.req.valid("json"))),
	)
	.post(
		"/retirement/accounts/:id/archive",
		requireAdmin("retirement"),
		smallBody,
		validate("param", idParam),
		validate("json", retirementAccountRemoveBodySchema),
		async (c) => c.json(await removeAccount(writer(c), c.req.valid("param").id, c.req.valid("json"))),
	)
	.post(
		"/retirement/accounts/:id/balance",
		requireAdmin("retirement"),
		smallBody,
		validate("param", idParam),
		validate("json", retirementBalanceBodySchema),
		async (c) => c.json(await saveBalance(writer(c), c.req.valid("param").id, c.req.valid("json"))),
	)
	.post(
		"/retirement/estimates",
		requireAdmin("retirement"),
		smallBody,
		validate("json", retirementEstimateBodySchema),
		async (c) => c.json(await saveEstimate(writer(c), c.req.valid("json"))),
	)
	.put(
		"/retirement/assumptions",
		requireAdmin("retirement"),
		smallBody,
		validate("json", retirementAssumptionsBodySchema),
		async (c) => c.json(await saveAssumptions(writer(c), c.req.valid("json"))),
	);
