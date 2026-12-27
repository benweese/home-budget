/**
 * The College page's routes (MR-560 to MR-566): everyone signed in reads the household's kids and assumptions; adding, changing and
 * removing a kid and saving the assumptions are the admin's (a member gets 403 before the body is read). The sums are core's; the
 * writes are `college-writes.ts`. A check that doesn't pass is 200 data (`refused`, `stale`, `gone`) and writes nothing.
 */

import {
	collegeAssumptionsBodySchema,
	collegeKidCreateBodySchema,
	collegeKidEditBodySchema,
	collegeKidRemoveBodySchema,
	collegeResponseSchema,
} from "@home-budget/core/wire";
import { Hono, type Context } from "hono";
import { requireAdmin } from "../auth.ts";
import { loadCollegeResponse } from "../college-data.ts";
import { addKid, editKid, removeKid, saveAssumptions } from "../college-writes.ts";
import type { AppEnv } from "../env.ts";
import { idParam, validate } from "../schemas.ts";
import { smallBody } from "./pages.ts";

const pressOf = (c: Context<AppEnv>, requestId: string) => ({
	db: c.get("db"),
	clock: c.get("clock"),
	viewer: c.get("viewer"),
	requestId,
});

/** The College page: anyone signed in reads, the Admin writes (MR-560 to MR-566). */
export const collegeRoutes = new Hono<AppEnv>()
	// The page's data, checked on the way out against the wire schema the page parses.
	.get("/college", async (c) => {
		const response = await loadCollegeResponse(c.get("db"), c.get("clock"), c.get("viewer"));
		return c.json(collegeResponseSchema.parse(response));
	})
	.post(
		"/college/kids",
		requireAdmin("college"),
		smallBody,
		validate("json", collegeKidCreateBodySchema),
		async (c) => {
			const { requestId, kid } = c.req.valid("json");
			return c.json(await addKid(pressOf(c, requestId), kid));
		},
	)
	.patch(
		"/college/kids/:id",
		requireAdmin("college"),
		smallBody,
		validate("param", idParam),
		validate("json", collegeKidEditBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, basis, kid } = c.req.valid("json");
			return c.json(await editKid(pressOf(c, requestId), id, basis, kid));
		},
	)
	.post(
		"/college/kids/:id/remove",
		requireAdmin("college"),
		smallBody,
		validate("param", idParam),
		validate("json", collegeKidRemoveBodySchema),
		async (c) => {
			const { id } = c.req.valid("param");
			const { requestId, basis } = c.req.valid("json");
			return c.json(await removeKid(pressOf(c, requestId), id, basis));
		},
	)
	.put(
		"/college/assumptions",
		requireAdmin("college"),
		smallBody,
		validate("json", collegeAssumptionsBodySchema),
		async (c) => {
			const { requestId, basis, assumptions } = c.req.valid("json");
			return c.json(await saveAssumptions(pressOf(c, requestId), basis, assumptions));
		},
	);
