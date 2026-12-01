/**
 * The Worker side of the hourly dispatcher. One trigger fires every hour (UTC); `runDueJobs` reads the household's
 * time zone, job hours and `reconcile_mode` from Settings, finds what already ran, asks core's `dueJobs` which jobs are
 * due, and runs them. Today every job body is a stub (see `bodies.ts`): the run is recorded, nothing else happens.
 *
 * - **Record = the audit log** (no new table): one `system` line per run, `table_name` `scheduled_job`, `record_id`
 *   `<job>@<slot>` (e.g. `pull@2026-03-08T09`), action `would-run` (a dry-run pull is `dry-run`), the details in
 *   `after`. The newest `record_id` per job is "what it last ran for" (`lastRuns`), so the log is also the memory.
 * - **A slot is claimed before it runs**: the line goes in with a conditional INSERT (only when no line for that slot
 *   exists), so a second trigger in the same hour, or two at once, finds it taken and skips it. A real body that fails
 *   records its own failure; retrying a failed run is its design to settle.
 * - **Settings** (all optional; the default applies when a key has no value in force): `job_pull_hours` (JSON list of 1
 *   to 4 local hours, default `[3, 9, 15, 21]`), `job_health_hour` (default 6), `backup_hour` (default 4). The mode is
 *   `reconcile_mode` (required, like everywhere else).
 */

import {
	DEFAULT_JOB_SCHEDULE,
	dueJobs,
	parseHour,
	parsePullHours,
	type DueJob,
	type IsoDate,
	type JobKind,
	type JobSchedule,
	type LastRuns,
} from "@home-budget/core";
import { and, desc, eq, like, sql } from "drizzle-orm";
import { clockAt } from "../api/clock.ts";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import {
	RECONCILE_MODES,
	SETTING_KEYS,
	settingOn,
	type ReconcileMode,
	type SettingRow,
} from "../db/settings.ts";
import { wouldRun } from "./bodies.ts";

/** The Settings keys the dispatcher reads (the reconcile mode is `SETTING_KEYS.reconcileMode`). */
export const JOB_SETTING_KEYS = {
	pullHours: "job_pull_hours",
	jobHealthHour: "job_health_hour",
	backupHour: "backup_hour",
} as const;

/** The `table_name` of a run's audit line. */
export const JOB_RECORD_TABLE = "scheduled_job";

/** The household's job schedule in force on a day: Settings, or the default for any key without a value. */
export function jobScheduleFrom(rows: readonly SettingRow[], day: IsoDate): JobSchedule {
	const pulls = settingOn(rows, JOB_SETTING_KEYS.pullHours, day);
	const health = settingOn(rows, JOB_SETTING_KEYS.jobHealthHour, day);
	const backup = settingOn(rows, JOB_SETTING_KEYS.backupHour, day);
	return {
		pullHours:
			pulls === undefined
				? DEFAULT_JOB_SCHEDULE.pullHours
				: parsePullHours(pulls.value, JOB_SETTING_KEYS.pullHours),
		jobHealthHour:
			health === undefined
				? DEFAULT_JOB_SCHEDULE.jobHealthHour
				: parseHour(health.value, JOB_SETTING_KEYS.jobHealthHour),
		backupHour:
			backup === undefined
				? DEFAULT_JOB_SCHEDULE.backupHour
				: parseHour(backup.value, JOB_SETTING_KEYS.backupHour),
	};
}

function modeFrom(rows: readonly SettingRow[], day: IsoDate): ReconcileMode {
	const row = settingOn(rows, SETTING_KEYS.reconcileMode, day);
	if (row === undefined)
		throw new RangeError(`Setting "${SETTING_KEYS.reconcileMode}" has no value in force on ${day}`);
	const mode = RECONCILE_MODES.find((m) => m === row.value);
	if (mode === undefined) {
		throw new RangeError(
			`Setting "${SETTING_KEYS.reconcileMode}" must be live, dry-run or off, got ${JSON.stringify(row.value)}`,
		);
	}
	return mode;
}

/** The slot each job last ran for, from the audit log. */
export async function loadLastRuns(db: Db): Promise<LastRuns> {
	const newest = async (job: JobKind): Promise<string | undefined> => {
		const [row] = await db
			.select({ recordId: t.auditLog.recordId })
			.from(t.auditLog)
			.where(and(eq(t.auditLog.tableName, JOB_RECORD_TABLE), like(t.auditLog.recordId, `${job}@%`)))
			.orderBy(desc(t.auditLog.recordId))
			.limit(1);
		return row?.recordId.slice(job.length + 1);
	};
	const [pull, jobHealth, backup] = [
		await newest("pull"),
		await newest("job-health"),
		await newest("backup"),
	];
	return {
		...(pull === undefined ? {} : { pull }),
		...(jobHealth === undefined ? {} : { "job-health": jobHealth }),
		...(backup === undefined ? {} : { backup }),
	};
}

/** What one tick did. */
export interface TickResult {
	/** The household's local day and hour at the tick. */
	readonly date: string;
	readonly hour: number;
	readonly timeZone: string;
	readonly mode: ReconcileMode;
	/** The jobs that ran (claimed their slot and ran their body). */
	readonly ran: readonly RanJob[];
	/** The jobs that were due but whose slot another trigger had already taken. */
	readonly taken: readonly DueJob[];
}

export interface RanJob {
	readonly job: DueJob;
	readonly action: "would-run" | "dry-run";
	readonly message: string;
}

/** Claims the job's slot in the audit log, unless a line for it exists. True when this call took it. */
async function claim(db: Db, job: DueJob, action: string, after: string, at: string): Promise<boolean> {
	const recordId = `${job.job}@${job.slot}`;
	const inserted = await db
		.insert(t.auditLog)
		.select(
			sql`SELECT NULL, ${at}, 'system', NULL, ${action}, ${JOB_RECORD_TABLE}, ${recordId}, NULL, ${after}, NULL
				WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = ${JOB_RECORD_TABLE} AND record_id = ${recordId})`,
		)
		.returning({ id: t.auditLog.id });
	return inserted.length > 0;
}

/**
 * One hourly tick at `now`: runs whatever is due at the household's local time and records it. Throws (loudly) on a
 * bad time zone, schedule or mode in Settings; the Worker logs it and the next tick tries again.
 */
export async function runDueJobs(db: Db, now: Date): Promise<TickResult> {
	const rows = await db.select().from(t.settings);
	const { timeZone, today } = clockAt(now, false, rows);
	const mode = modeFrom(rows, today);
	const schedule = jobScheduleFrom(rows, today);
	const lastRuns = await loadLastRuns(db);
	const due = dueJobs({ now, timeZone, schedule, mode, lastRuns });
	const ran: RanJob[] = [];
	const taken: DueJob[] = [];
	for (const job of due.jobs) {
		const action = job.job === "pull" && job.mode === "dry-run" ? "dry-run" : "would-run";
		const message = wouldRun(job);
		const after = JSON.stringify({
			job: job.job,
			slot: job.slot,
			...(job.job === "pull" ? { mode: job.mode } : {}),
			caughtUp: job.caughtUp,
			localDate: due.date,
			localHour: due.hour,
			stub: true,
			message,
		});
		if (await claim(db, job, action, after, now.toISOString())) ran.push({ job, action, message });
		else taken.push(job);
	}
	return { date: due.date, hour: due.hour, timeZone, mode, ran, taken };
}
