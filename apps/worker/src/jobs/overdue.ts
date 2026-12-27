/**
 * The missed-run check: is a bank pull overdue, and has the channel been told? (MR-170, `docs/hourly-jobs.md`.)
 *
 * The dispatcher records a pull that FAILED (a `failed@pull@<slot>` line) and the tick says so; a pull that never ran at all
 * leaves no line. Core's `pullOverdue` looks at the clock instead: the household's pull hours, the last pull that worked
 * (`job_health.last_good_pull_at`), the grace period. This file loads those facts and wraps the answer two ways:
 *
 * - {@link checkPullOverdue}: the plain answer, for the health route's `?check=pull` (an outside monitor can ask it, even
 *   when the hourly trigger is dead and nothing inside the Worker would run).
 * - {@link pendingOverdueAlert}: what the hourly tick posts, once per missed slot. A slot whose own pull failed is left out
 *   (the tick already said so), and a slot that was posted before is remembered by an audit line `pull-overdue@<slot>`
 *   (table `scheduled_job`, written only after Discord took the post, so a failed post is tried again next hour).
 *
 * Quiet by design: mode `off` and a household whose SimpleFIN isn't connected expect no pulls, so neither is ever overdue.
 * Read-only apart from the one line; never logs.
 */

import { pullOverdue, type MissedPull, type PullOverdue } from "@home-budget/core";
import { eq, inArray } from "drizzle-orm";
import { clockAt } from "../api/clock.ts";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { loadSealed } from "../simplefin/store.ts";
import type { Notice } from "../notify/discord.ts";
import { overdueNotice } from "../notify/overdue.ts";
import { jobScheduleFrom, modeOrOff, record } from "./dispatch.ts";

/** The audit line that says a slot's overdue alert was posted. */
export const overdueRecordId = (slot: string): string => `pull-overdue@${slot}`;

/** The same check the tick makes, at `now`, as plain data. Throws for a missing time zone, like the tick. */
export async function checkPullOverdue(db: Db, now: Date): Promise<PullOverdue> {
	const rows = await db.select(t.settingColumns).from(t.settings);
	const { timeZone, today } = clockAt(now, false, rows);
	const mode = modeOrOff(rows, today, () => undefined);
	// Mode off is core's call (no pulls expected). No bank connected: the pull says "not connected" and records nothing, so there is nothing to be late.
	if ((await loadSealed(db)) === null) return { overdue: false };
	const [health] = await db
		.select({ lastGoodPullAt: t.jobHealth.lastGoodPullAt })
		.from(t.jobHealth)
		.where(eq(t.jobHealth.id, 1));
	const lastGood = health?.lastGoodPullAt;
	return pullOverdue({
		now,
		timeZone,
		mode,
		pullHours: jobScheduleFrom(rows, today).pullHours,
		lastGoodPullAt: lastGood === null || lastGood === undefined ? undefined : new Date(lastGood),
	});
}

/** An overdue-pull notice not yet posted. */
export interface OverdueAlert {
	readonly notice: Notice;
	/** The slot the alert is about (its audit line is `pull-overdue@<slot>`). */
	readonly slot: string;
	/** How many slots are behind it. */
	readonly missed: number;
}

/** The alert still to be posted at `now`, or none: nothing overdue, the newest unreported slot already posted, or all failed ones. */
export async function pendingOverdueAlert(db: Db, now: Date): Promise<OverdueAlert | undefined> {
	const check = await checkPullOverdue(db, now);
	if (!check.overdue) return undefined;
	const failed = await db
		.select({ recordId: t.auditLog.recordId })
		.from(t.auditLog)
		.where(
			inArray(
				t.auditLog.recordId,
				check.missed.map((m) => `failed@pull@${m.slot}`),
			),
		);
	const reported = new Set(failed.map((row) => row.recordId));
	// A slot whose pull ran and failed was already reported by its own tick; what is left never ran, or was cut off.
	const unreported: MissedPull | undefined = check.missed.findLast(
		(m) => !reported.has(`failed@pull@${m.slot}`),
	);
	if (unreported === undefined) return undefined;
	const [already] = await db
		.select({ id: t.auditLog.id })
		.from(t.auditLog)
		.where(eq(t.auditLog.recordId, overdueRecordId(unreported.slot)));
	if (already !== undefined) return undefined;
	return {
		notice: overdueNotice(unreported, check.missed.length),
		slot: unreported.slot,
		missed: check.missed.length,
	};
}

/** Remembers that the slot's alert was posted. False when a line was already there (a second tick got there first). */
export async function markOverdueAlerted(db: Db, alert: OverdueAlert, now: Date): Promise<boolean> {
	return record(
		db,
		overdueRecordId(alert.slot),
		"alert",
		JSON.stringify({ job: "pull", slot: alert.slot, missed: alert.missed }),
		now.toISOString(),
	);
}
