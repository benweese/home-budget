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
 */

import { createDb } from "../db/index.ts";
import type { Bindings } from "../api/env.ts";
import { sendNotice } from "../notify/discord.ts";
import { tickNotice } from "../notify/tick.ts";
import { liveBodies } from "./bodies.ts";
import { runDueJobs } from "./dispatch.ts";

/** The part of Cloudflare's `ScheduledController` used here (the app's own type checking has no Workers globals). */
export interface Tick {
	readonly scheduledTime: number;
}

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
	const notice = tickNotice(tick);
	if (notice !== undefined) await sendNotice(env.DISCORD_WEBHOOK_URL, notice);
	const failed = tick.ran.filter((ran) => ran.action === "failed");
	if (failed.length > 0)
		throw new Error(
			`Scheduled job failed: ${failed.map((ran) => `${ran.job.job} (${ran.message})`).join(", ")}. See the scheduled_job lines in the audit log.`,
		);
}
