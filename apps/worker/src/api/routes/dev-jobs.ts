/**
 * Local only: run one hourly tick by hand at a chosen moment, so the dispatcher can be tried without waiting for the
 * clock. `POST /api/dev/run-jobs` with `X-Now: <moment>` does what the Cron Trigger does at that moment and answers
 * with what ran. It exists only where `NOW_OVERRIDE=allowed` (the local config and the tests): anywhere else, even for an
 * Admin, it is a 404, the same as an address that isn't there. Admin only. It runs the stub job bodies: no bank, no
 * backup, no network.
 */

import { Hono } from "hono";
import { defineMiddleware } from "hono/handler";
import { NOW_OVERRIDE_ALLOWED, realNow } from "../clock.ts";
import { requireAdmin } from "../auth.ts";
import type { AppEnv } from "../env.ts";
import { ApiError } from "../errors.ts";
import { runDueJobs } from "../../jobs/dispatch.ts";

/** A dev tick may be at most this far from the real time, so one can't plant a far-future slot in the record. */
export const DEV_TICK_MAX_SKEW_HOURS = 6;

/**
 * Everything under `/api/dev/` is a plain 404 wherever the override isn't allowed. The app runs it before the login, on
 * purpose: the answer is the same for someone who isn't signed in, a Member and an Admin, so a deployment check can see
 * the 404 without a login. It reveals only that the `dev` prefix is special (every other unknown path is a 401 before the
 * login), and no data; everything else still fails closed.
 */
export const devRoutesOff = defineMiddleware<AppEnv>(async (c, next) => {
	if (c.env.NOW_OVERRIDE !== NOW_OVERRIDE_ALLOWED) {
		throw new ApiError(404, "not_found", "There is nothing at that address.");
	}
	await next();
});

/** Local only: runs one hourly tick at the `X-Now` moment (Admin only; a 404 unless `NOW_OVERRIDE=allowed`). */
export const devJobRoutes = new Hono<AppEnv>().post(
	"/dev/run-jobs",
	// Also here, so the route is safe on its own wherever it is mounted.
	devRoutesOff,
	requireAdmin("reconcile"),
	async (c) => {
		const skewHours = Math.abs(c.get("clock").now.getTime() - realNow().getTime()) / 3_600_000;
		if (skewHours > DEV_TICK_MAX_SKEW_HOURS) {
			throw new ApiError(
				400,
				"invalid_now",
				`A dev tick must be within ${String(DEV_TICK_MAX_SKEW_HOURS)} hours of the real time.`,
			);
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
			configErrors: tick.configErrors,
		});
	},
);
