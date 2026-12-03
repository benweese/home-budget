/**
 * The Cron Trigger entry point. Cloudflare calls `scheduled` once an hour (UTC) with the moment it was due
 * (`scheduledTime`); everything else is `runDueJobs`. The trigger itself is production wiring and isn't set up here
 * (`wrangler.jsonc` is local only): when it is, it is a single hourly cron, `0 * * * *`.
 */

import { createDb } from "../db/index.ts";
import type { Bindings } from "../api/env.ts";
import { runDueJobs } from "./dispatch.ts";

/** The part of Cloudflare's `ScheduledController` used here (the app's own type checking has no Workers globals). */
export interface Tick {
	readonly scheduledTime: number;
}

export async function scheduled(controller: Tick, env: Bindings): Promise<void> {
	await runDueJobs(createDb(env.DB), new Date(controller.scheduledTime));
}
