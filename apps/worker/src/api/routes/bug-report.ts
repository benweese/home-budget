/**
 * "Report a problem", for anyone signed in (Member and Admin): `GET /api/bug-report` says whether it is set up (the page shows
 * a resting state when it isn't) and `POST /api/bug-report` files one GitHub issue (`bug-report/file.ts`, shared with Discord's
 * `/bug`). The reporter is ALWAYS the session's person: the body names no one and no role. Not set up is a 503 `not_set_up`, over
 * the hourly limit a 429 `report_limit`, GitHub not taking it a 502 `upstream_failed`; none of them says why in detail. The
 * words of a report are never logged or stored here (the audit lines are fixed words and the issue number).
 */

import { BUG_REPORT_OUTCOME_WORDS, BUG_REPORT_PROBLEM_WORDS } from "@home-budget/core";
import { bugReportBodySchema } from "@home-budget/core/wire";
import { Hono } from "hono";
import { fileBugReport, reportSetup } from "../../bug-report/file.ts";
import type { AppEnv } from "../env.ts";
import { ApiError } from "../errors.ts";
import { emptyQuery, validate } from "../schemas.ts";
import { smallBody } from "./pages.ts";

/** "Report a problem": whether it is set up, and filing one report; anyone signed in. */
export const bugReportRoutes = new Hono<AppEnv>()
	.get("/bug-report", validate("query", emptyQuery), (c) => c.json({ on: reportSetup(c.env) !== undefined }))

	.post("/bug-report", smallBody, validate("json", bugReportBodySchema), async (c) => {
		const body = c.req.valid("json");
		const viewer = c.get("viewer");
		const result = await fileBugReport(
			c.env,
			c.get("db"),
			{ key: viewer.id, personId: viewer.id, role: viewer.role, source: "app" },
			body,
			c.get("clock").now,
			{
				defer: (work) => {
					try {
						c.executionCtx.waitUntil(work);
					} catch {
						// No execution context (a test calling the app directly): the line is simply not kept alive.
					}
				},
			},
		);
		switch (result.kind) {
			case "logged":
				return c.json({ number: result.number });
			case "off":
				throw new ApiError(503, "not_set_up", BUG_REPORT_OUTCOME_WORDS.off);
			case "refused":
				throw new ApiError(400, "invalid_request", BUG_REPORT_PROBLEM_WORDS[result.problem], [
					{ path: "text", message: BUG_REPORT_PROBLEM_WORDS[result.problem] },
				]);
			case "limit":
				throw new ApiError(429, "report_limit", BUG_REPORT_OUTCOME_WORDS.limit);
			case "failed":
				throw new ApiError(502, "upstream_failed", BUG_REPORT_OUTCOME_WORDS.failed);
		}
	});
