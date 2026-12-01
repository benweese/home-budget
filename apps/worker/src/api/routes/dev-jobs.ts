/**
 * Local only: run one hourly tick by hand at a chosen moment, so the dispatcher can be tried without waiting for the
 * clock. `POST /api/dev/run-jobs` with `X-Now: <moment>` does what the Cron Trigger does at that moment and answers
 * with what ran. It exists only where `NOW_OVERRIDE=allowed` (the local config and the tests): anywhere else, even for an
 * Admin, it is a 404, the same as an address that isn't there. Admin only. It runs the stub job bodies: no bank, no
 * backup, no network.
 */

import { Hono } from "hono";
import { NOW_OVERRIDE_ALLOWED } from "../clock.ts";
import { requireAdmin } from "../auth.ts";
import type { AppEnv } from "../env.ts";
import { ApiError } from "../errors.ts";
import { runDueJobs } from "../../jobs/dispatch.ts";

export const devJobRoutes = new Hono<AppEnv>().post("/dev/run-jobs", requireAdmin("reconcile"), async (c) => {
	if (c.env.NOW_OVERRIDE !== NOW_OVERRIDE_ALLOWED) {
		throw new ApiError(404, "not_found", "There is nothing at that address.");
	}
	const tick = await runDueJobs(c.get("db"), c.get("clock").now);
	return c.json({
		now: c.get("clock").now.toISOString(),
		date: tick.date,
		hour: tick.hour,
		timeZone: tick.timeZone,
		mode: tick.mode,
		ran: tick.ran.map((r) => ({
			job: r.job.job,
			slot: r.job.slot,
			...(r.job.job === "pull" ? { mode: r.job.mode } : {}),
			caughtUp: r.job.caughtUp,
			action: r.action,
			message: r.message,
		})),
		alreadyTaken: tick.taken.map((j) => ({ job: j.job, slot: j.slot })),
	});
});
