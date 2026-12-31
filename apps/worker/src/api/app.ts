/**
 * The `/api` routes, in one chain so Hono RPC can type them (`AppType`): `hc<AppType>(origin)` gives apps/web a
 * typed client. The security headers and `no-store` are set by the root app around everything here (`src/index.ts`).
 * Order matters: `/api/health` and Discord's `POST /api/discord/interactions` answer without a login or a clock. Then, for
 * everyone, the write guards of `cross-site.ts` (a write another site started is a 403; a write body that isn't JSON is a 415)
 * and the clock-header check. Then `authenticate`, the clock and the write limit of `rate-limit.ts`; everything after
 * `authenticate` needs a signed-in person.
 */

import { Hono } from "hono";
import { createDb } from "../db/index.ts";
import { checkPullOverdue } from "../jobs/overdue.ts";
import { authenticate } from "./auth.ts";
import { readClock, readNowHeader, realNow } from "./clock.ts";
import { refuseCrossSiteWrites, requireJsonBody } from "./cross-site.ts";
import { ApiError } from "./errors.ts";
import { limitWrites } from "./rate-limit.ts";
import type { AppEnv } from "./env.ts";
import { accountRoutes } from "./routes/account.ts";
import { adminRoutes } from "./routes/admin.ts";
import { aliasCleanupRoutes } from "./routes/alias-cleanup.ts";
import { bobRoutes } from "./routes/bob.ts";
import { bugReportRoutes } from "./routes/bug-report.ts";
import { debtRoutes } from "./routes/debts.ts";
import { taxRoutes } from "./routes/taxes.ts";
import { retirementRoutes } from "./routes/retirement.ts";
import { discordRoutes } from "./routes/discord.ts";
import { envelopeEditorRoutes } from "./routes/envelope-editor.ts";
import { flagRoutes } from "./routes/flags.ts";
import { insightsRoutes } from "./routes/insights.ts";
import { netWorthRoutes } from "./routes/net-worth.ts";
import { yearReviewRoutes } from "./routes/year-review.ts";
import { recapRoutes } from "./routes/recap.ts";
import { breakdownRoutes } from "./routes/breakdown.ts";
import { envelopeWeekRoutes } from "./routes/envelope-week.ts";
import { weeklyAmountRoutes } from "./routes/weekly-amount.ts";
import { devJobRoutes, devRoutesOff } from "./routes/dev-jobs.ts";
import { ledgerRoutes } from "./routes/ledger.ts";
import { pageRoutes } from "./routes/pages.ts";
import { planRoutes } from "./routes/plans.ts";
import { christmasRoutes } from "./routes/christmas.ts";
import { collegeRoutes } from "./routes/college.ts";
import { plannedCostRoutes } from "./routes/planned-costs.ts";
import { readRoutes } from "./routes/read.ts";
import { receiptRoutes } from "./routes/receipts.ts";
import { reminderRoutes } from "./routes/reminders.ts";
import { saleEventRoutes } from "./routes/sale-events.ts";
import { tagRoutes } from "./routes/tags.ts";

/**
 * Every `/api` route in one chain, which `src/index.ts` mounts. The order of the `use` calls is the security
 * order: see the file header.
 */
export const api = new Hono<AppEnv>()
	/**
	 * Liveness check for the shell and the e2e smoke tests. No login, and it ignores `X-Now`. Plain, it touches nothing.
	 * `?check=pull` also runs the missed-run check (MR-170) at the real time, for an outside uptime monitor: 200 `ok`, or 503
	 * `pull-overdue` when a pull is overdue. That is the net for a dead hourly trigger, which nothing inside the Worker can see.
	 */
	.get("/health", async (c) => {
		const check = c.req.query("check");
		if (check === undefined) return c.json({ status: "ok" as const });
		if (check !== "pull") {
			throw new ApiError(400, "invalid_request", "The check must be pull, or left out.");
		}
		const result = await checkPullOverdue(createDb(c.env.DB), realNow());
		if (!result.overdue) return c.json({ status: "ok" as const });
		return c.json(
			{ status: "pull-overdue" as const, slot: result.latest.slot, missed: result.missed.length },
			503,
		);
	})
	// Discord's bot endpoint: no Access login (Discord can't carry one) and no clock header. Its own guards are the signature
	// and the server check, in routes/discord.ts.
	.route("/", discordRoutes)
	// A write that another site started is refused before anything else looks at it (cross-site.ts).
	.use("*", refuseCrossSiteWrites)
	// A write body that isn't declared as JSON is refused too, so a body-less schema never reads it as `{}` (cross-site.ts).
	.use("*", requireJsonBody)
	.use("*", readNowHeader)
	// Before the login, on purpose: where the dev routes are off they are a 404 for everyone, so a deployment check can
	// see it without a login. That reveals only that the prefix is special, never data; every other path still fails
	// closed with a 401.
	.use("/dev/*", devRoutesOff)
	// Behind the login and the clock: a person writing faster than a household ever does is told to wait (rate-limit.ts).
	.use("*", authenticate, readClock, limitWrites)
	.route("/", readRoutes)
	.route("/", pageRoutes)
	.route("/", bobRoutes)
	.route("/", bugReportRoutes)
	.route("/", flagRoutes)
	.route("/", aliasCleanupRoutes)
	.route("/", ledgerRoutes)
	.route("/", envelopeEditorRoutes)
	.route("/", planRoutes)
	.route("/", debtRoutes)
	.route("/", taxRoutes)
	.route("/", retirementRoutes)
	.route("/", plannedCostRoutes)
	.route("/", christmasRoutes)
	.route("/", collegeRoutes)
	.route("/", insightsRoutes)
	.route("/", yearReviewRoutes)
	.route("/", netWorthRoutes)
	.route("/", recapRoutes)
	.route("/", breakdownRoutes)
	.route("/", envelopeWeekRoutes)
	.route("/", weeklyAmountRoutes)
	.route("/", accountRoutes)
	.route("/", tagRoutes)
	.route("/", saleEventRoutes)
	.route("/", reminderRoutes)
	.route("/", receiptRoutes)
	.route("/", adminRoutes)
	.route("/", devJobRoutes);
