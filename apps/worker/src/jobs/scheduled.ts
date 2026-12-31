/**
 * The Cron Trigger entry point. Cloudflare calls `scheduled` once an hour (UTC) with the moment it was due
 * (`scheduledTime`); everything else is `runDueJobs`. The trigger is one hourly cron, `0 * * * *`, set in the generated
 * config for both modes (`scripts/generate-config-lib.ts`); the local `wrangler.jsonc` has none.
 *
 * A job that failed is already in the audit log; it is also thrown once the whole tick is done, so the invocation counts
 * as failed in Cloudflare's error monitoring (Workers Issues) and the owner hears about a backup that didn't happen. The
 * message holds the job names and error codes only, never a value.
 *
 * If the `DISCORD_WEBHOOK_URL` secret is set, a tick that ran a real job or fell back on a bad Setting also posts ONE
 * message to that Discord channel (`notify/tick.ts` builds it, `notify/discord.ts` sends it). It is sent before a failure is
 * thrown, never throws itself and never changes what the tick did.
 *
 * The same secret also carries the morning brief (`jobs/brief.ts`): once per household day, at the first tick from 07:00, with real
 * amounts, after the tick's own notice. It goes even when a job failed (the household still gets its morning message), and a
 * failed job is thrown right after it, every time: the brief never throws, so it can't swallow the failure.
 *
 * The low-balance alert (`jobs/low-balance.ts`) rides the same tick and secret: when the forecast dips under the cushion
 * within five days, ONE message per dip. It never throws either. So does the monthly recap (`jobs/recap.ts`): ONE message on the
 * 1st of the month (last month against the six before it, and who spent it). So do the free-form reminders (`jobs/reminders.ts`): ONE message
 * when open reminders come due, each pinged once. A debt payment that has not shown up is posted once too (`jobs/debt-alerts.ts`).
 */

import { createDb, type Db } from "../db/index.ts";
import type { Bindings } from "../api/env.ts";
import { sendNotice } from "../notify/discord.ts";
import { joinNotices } from "../notify/overdue.ts";
import { tickNotice } from "../notify/tick.ts";
import { recordBalances } from "./balances.ts";
import { liveBodies } from "./bodies.ts";
import { postDailyBrief } from "./brief.ts";
import { postDebtAlerts } from "./debt-alerts.ts";
import { postLowBalanceAlert } from "./low-balance.ts";
import { postMonthlyRecap } from "./recap.ts";
import { postDueReminders } from "./reminders.ts";
import { endMortgageSetAsides } from "./mortgage-changeover.ts";
import { runDueJobs } from "./dispatch.ts";
import { markOverdueAlerted, pendingOverdueAlert, type OverdueAlert } from "./overdue.ts";

/** The part of Cloudflare's `ScheduledController` used here (the app's own type checking has no Workers globals). */
export interface Tick {
	readonly scheduledTime: number;
}

/**
 * The hourly Cron Trigger: runs the due jobs and the Escrow change-over, then posts to Discord. A failed job is thrown
 * last so Cloudflare records it.
 */
export async function scheduled(controller: Tick, env: Bindings): Promise<void> {
	const db = createDb(env.DB);
	const bodies = liveBodies(env, db);
	let tick;
	try {
		tick = await runDueJobs(db, new Date(controller.scheduledTime), bodies.run, bodies.real);
	} catch (error) {
		// The tick itself broke (no time zone, a database that won't answer): no result to report, so say so, then fail as before.
		const kind = error instanceof Error && /^[A-Za-z0-9_]{1,40}$/.test(error.name) ? error.name : "Error";
		await sendNotice(env.DISCORD_WEBHOOK_URL, {
			level: "error",
			text: `The hourly tick itself failed (${kind}), so no job ran this hour.`,
		});
		throw error;
	}
	// The change-over to the Escrow split: the old mortgage set-aside items are ended by themselves. A check that can't run must
	// not hide what the tick did, so it never throws.
	try {
		await endMortgageSetAsides(db, new Date(controller.scheduledTime));
	} catch {
		// Nothing to do: the next tick looks again.
	}
	// The day's balances for the net worth trend (MR-642). After the jobs, so a late pull is in; it never hides what the tick did.
	try {
		await recordBalances(db, new Date(controller.scheduledTime));
	} catch (error) {
		// The next tick tries again. Only the error's kind is logged: its message can hold row values.
		console.error(`Balances not recorded: ${error instanceof Error ? error.name : "Error"}`);
	}
	// The missed-run check: a pull that never ran leaves no line of its own, so look at the clock. Its alert rides in the tick's
	// one message and is remembered only once Discord has taken it (a failed post is tried again at the next tick).
	const now = new Date(controller.scheduledTime);
	const overdue = await overdueAlert(db, now);
	const notice = joinNotices(tickNotice(tick), overdue?.notice);
	if (notice !== undefined) {
		const sent = await sendNotice(env.DISCORD_WEBHOOK_URL, notice);
		if (sent === "sent" && overdue !== undefined) await rememberAlert(db, overdue, now);
	}
	// The failure is worked out first and thrown last: the brief (which never throws) goes in between, so a bad backup
	// doesn't cost the household their morning message, and the brief can never swallow the failure.
	const failed = tick.ran.filter((ran) => ran.action === "failed");
	const failure =
		failed.length > 0
			? new Error(
					`Scheduled job failed: ${failed.map((ran) => `${ran.job.job} (${ran.message})`).join(", ")}. See the scheduled_job lines in the audit log.`,
				)
			: undefined;
	await postDailyBrief(env, db, env.DISCORD_WEBHOOK_URL, now);
	// The low-balance alert (once per dip, quiet on old numbers) also never throws.
	await postLowBalanceAlert(env, db, env.DISCORD_WEBHOOK_URL, now);
	// The monthly recap goes on the 1st, an hour after the brief (once a month, never throws).
	await postMonthlyRecap(env, db, env.DISCORD_WEBHOOK_URL, now);
	// Reminders that came due get ONE message, marked pinged only once Discord took it (never throws).
	await postDueReminders(db, env.DISCORD_WEBHOOK_URL, now);
	// A debt payment that hasn't shown up gets ONE message too (never throws).
	await postDebtAlerts(db, env.DISCORD_WEBHOOK_URL, now);
	if (failure !== undefined) throw failure;
}

/** The overdue alert still to post, or none. Never throws: a check that can't run must not hide what the tick did. */
async function overdueAlert(db: Db, now: Date): Promise<OverdueAlert | undefined> {
	try {
		return await pendingOverdueAlert(db, now);
	} catch {
		return undefined;
	}
}

/** Notes that the alert was posted; a database that won't answer means it is posted again next tick, never a failed tick. */
async function rememberAlert(db: Db, alert: OverdueAlert, now: Date): Promise<void> {
	try {
		await markOverdueAlerted(db, alert, now);
	} catch {
		// Nothing to do: the alert is simply sent again at the next tick.
	}
}
