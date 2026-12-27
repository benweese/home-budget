/**
 * The Worker side of the hourly dispatcher. One trigger fires every hour (UTC); `runDueJobs` reads the household's
 * time zone, job hours and `reconcile_mode` from Settings, finds what already ran, asks core's `dueJobs` which jobs are
 * due, and runs them. The backup, pull and health bodies are real, a stub (see `bodies.ts`) only records that it would have run.
 *
 * - **Record = the audit log** (no new table): one `system` line per run, `table_name` `scheduled_job`, `record_id`
 *   `<job>@<slot>` (e.g. `pull@2026-03-08T09`), action `would-run` (a dry-run pull is `dry-run`), the details in
 *   `after`. The newest `record_id` per job is "what it last ran for" (`lastRuns`), so the log is also the memory.
 * - **A slot is claimed before it runs**: the line goes in with a conditional INSERT (only when no line for that slot
 *   exists), so a second trigger in the same hour, or two at once, finds it taken and skips it. A body that throws is
 *   recorded as a `failed` line (`failed@<job>@<slot>`, append-only) and the rest of the tick still runs. A failed slot is
 *   not retried (the next slot runs as usual), except a real job in `RETRY_AFTER_FAILURE` (the backup): it is claimed only
 *   after it succeeded, so a failure leaves the slot free and each later tick in the catch-up window tries again (its
 *   failure lines are `failed@<job>@<slot>@<tick time>`, one per try).
 * - **Future slots are ignored**: "last ran" only looks at slots up to the household's current local slot, so a dev tick
 *   at a far-future moment or a time zone change can't switch a job off.
 * - **Settings** (all optional; the default applies when a key has no value in force): `job_pull_hours` (JSON list of 1
 *   to 4 local hours, default `[3, 9, 15, 21]`), `job_health_hour` (default 6), `backup_hour` (default 4). The mode is
 *   `reconcile_mode` (a missing or bad one means `off`: no pulls). A bad Setting never stops the other jobs: it falls
 *   back and a `config-error` line (`config-error@<key>@<local date>`, the key only, never the value) says so.
 */

import {
	DEFAULT_JOB_SCHEDULE,
	dueJobs,
	momentInZone,
	parseHour,
	parsePullHours,
	slotKey,
	type DueJob,
	type IsoDate,
	type JobKind,
	type JobSchedule,
	type LastRuns,
} from "@home-budget/core";
import { and, desc, eq, like, lte, sql } from "drizzle-orm";
import { clockAt } from "../api/clock.ts";
import { BackupError } from "../backup/crypto.ts";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import {
	RECONCILE_MODES,
	salesTaxPlaceOn,
	SETTING_KEYS,
	settingOn,
	type ReconcileMode,
	type SettingRow,
} from "../db/settings.ts";
import { PullError } from "../pull/run.ts";
import {
	NO_REAL_JOBS,
	RETRY_AFTER_FAILURE,
	runStubBody,
	startedRunning,
	wouldRun,
	type JobBody,
} from "./bodies.ts";
import { HealthError } from "./health.ts";

/** The Settings keys the dispatcher reads (the reconcile mode is `SETTING_KEYS.reconcileMode`). */
export const JOB_SETTING_KEYS = {
	pullHours: "job_pull_hours",
	jobHealthHour: "job_health_hour",
	backupHour: "backup_hour",
} as const;

/** The `table_name` of a run's audit line. */
export const JOB_RECORD_TABLE = "scheduled_job";

/**
 * The household's job schedule in force on a day: Settings, or the default for any key without a value. A key whose
 * value is bad also gets its default, and `onBad` hears which key (the other keys are read as usual), so one bad Setting
 * never stops the jobs that don't depend on it.
 */
export function jobScheduleFrom(
	rows: readonly SettingRow[],
	day: IsoDate,
	onBad: (key: string) => void = () => undefined,
): JobSchedule {
	const read = <T>(key: string, parse: (value: string) => T, fallback: T): T => {
		const row = settingOn(rows, key, day);
		// A blank row is a turned-off key (the Settings editor): the default, and nothing to report.
		if (row === undefined || row.value === "") return fallback;
		try {
			return parse(row.value);
		} catch {
			onBad(key);
			return fallback;
		}
	};
	return {
		pullHours: read(
			JOB_SETTING_KEYS.pullHours,
			(v) => parsePullHours(v, JOB_SETTING_KEYS.pullHours),
			DEFAULT_JOB_SCHEDULE.pullHours,
		),
		jobHealthHour: read(
			JOB_SETTING_KEYS.jobHealthHour,
			(v) => parseHour(v, JOB_SETTING_KEYS.jobHealthHour),
			DEFAULT_JOB_SCHEDULE.jobHealthHour,
		),
		backupHour: read(
			JOB_SETTING_KEYS.backupHour,
			(v) => parseHour(v, JOB_SETTING_KEYS.backupHour),
			DEFAULT_JOB_SCHEDULE.backupHour,
		),
	};
}

/** `reconcile_mode` in force, or `off` (no pulls) when it is missing or not live / dry-run / off; `onBad` hears it. */
export function modeOrOff(
	rows: readonly SettingRow[],
	day: IsoDate,
	onBad: (key: string) => void,
): ReconcileMode {
	const row = settingOn(rows, SETTING_KEYS.reconcileMode, day);
	const mode = RECONCILE_MODES.find((m) => m === row?.value);
	if (mode === undefined) {
		onBad(SETTING_KEYS.reconcileMode);
		return "off";
	}
	return mode;
}

/**
 * The slot each job last ran for, from the audit log: its newest line at or before `current` (the household's local slot
 * right now). A slot later than that (a dev tick at a far-future moment, or a time zone change) is ignored, so it can't
 * switch a job off until that moment arrives.
 */
export async function loadLastRuns(db: Db, current: string): Promise<LastRuns> {
	const newest = async (job: JobKind): Promise<string | undefined> => {
		const [row] = await db
			.select({ recordId: t.auditLog.recordId })
			.from(t.auditLog)
			.where(
				and(
					eq(t.auditLog.tableName, JOB_RECORD_TABLE),
					like(t.auditLog.recordId, `${job}@%`),
					lte(t.auditLog.recordId, `${job}@${current}`),
				),
			)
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
	/** The mode the tick used: `off` when `reconcile_mode` was bad. */
	readonly mode: ReconcileMode;
	/** The jobs that ran (claimed their slot and ran their body). */
	readonly ran: readonly RanJob[];
	/** The jobs that were due but whose slot another trigger had already taken. */
	readonly taken: readonly DueJob[];
	/** Settings keys that had a bad (or, for the mode, missing) value and were replaced by their fallback. */
	readonly configErrors: readonly string[];
	/** The ones of those not yet recorded today: a Setting stays bad all day, but a notice about it is sent once. */
	readonly newConfigErrors: readonly string[];
}

/** One job a tick ran, or only recorded. */
export interface RanJob {
	readonly job: DueJob;
	/** `would-run` / `dry-run`: a stub; `run`: a real body ran; `failed`: it threw. */
	readonly action: "would-run" | "dry-run" | "run" | "failed";
	readonly message: string;
	/** A failed job only: our own plain sentence about what is late or failed (never a value), from {@link failureDetail}. */
	readonly detail?: string;
}

/**
 * Appends a system line for `recordId`, unless a line for it exists. True when this call wrote it. Lines are append-only:
 * a claim, a failure or a config error is never changed or removed.
 */
export async function record(
	db: Db,
	recordId: string,
	action: string,
	after: string,
	at: string,
): Promise<boolean> {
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
 * What a failed job leaves in the audit line and in the tick's answer: the error's class name, plus its `code` when it has a
 * short plain one. Never the message: a real bank call's error text can carry account details, and the audit log is not
 * where those belong.
 */
function failureLabel(error: unknown): string {
	if (!(error instanceof Error)) return "unknown error";
	const name = /^[A-Za-z0-9_]{1,40}$/.test(error.name) ? error.name : "Error";
	const code: unknown = Reflect.get(error, "code");
	return typeof code === "string" && /^[A-Za-z0-9_.-]{1,40}$/.test(code) ? `${name}: ${code}` : name;
}

/**
 * The sentence behind a failure, when the error is one of ours that is written to hold no value: the bank pull's, the
 * health check's and the backup's. Any other error has none (its message can hold anything).
 */
function failureDetail(error: unknown): { readonly detail: string } | Record<string, never> {
	const ours = error instanceof PullError || error instanceof HealthError || error instanceof BackupError;
	return ours && error.message.length > 0 ? { detail: error.message.slice(0, 400) } : {};
}

/**
 * One hourly tick at `now`: runs whatever is due at the household's local time and records it.
 *
 * A bad value for one Setting (the reconcile mode, or one job hour) never stops the jobs that don't depend on it: that
 * key falls back (the mode to `off`, so no pulls; an hour to its default) and a `config-error` line names the key, once a
 * day, never the value. Only a bad time zone throws: nothing can be scheduled without one. A body that throws is recorded
 * (`failed@<job>@<slot>`) and the rest of the tick still runs; a failed slot is not retried (the backup excepted, above).
 */
export async function runDueJobs(
	db: Db,
	now: Date,
	run: JobBody = runStubBody,
	/** The jobs `run` really does; every other job is a stub and is recorded as one. */
	real: ReadonlySet<JobKind> = NO_REAL_JOBS,
): Promise<TickResult> {
	const rows = await db.select(t.settingColumns).from(t.settings);
	const { timeZone, today } = clockAt(now, false, rows);
	const at = now.toISOString();
	const bad = new Set<string>();
	const onBad = (key: string): void => void bad.add(key);
	const mode = modeOrOff(rows, today, onBad);
	const schedule = jobScheduleFrom(rows, today, onBad);
	// The sales tax place isn't a job's setting, but a value the checks can't read is the same kind of news: said once a day.
	if (salesTaxPlaceOn(rows, today).bad === true) onBad(SETTING_KEYS.salesTaxPlace);
	const here = momentInZone(now, timeZone);
	const lastRuns = await loadLastRuns(db, slotKey(here.date, here.hour));
	const due = dueJobs({ now, timeZone, schedule, mode, lastRuns });
	const configErrors = [...bad];
	const newConfigErrors: string[] = [];
	for (const key of configErrors) {
		const fresh = await record(
			db,
			`config-error@${key}@${due.date}`,
			"config-error",
			JSON.stringify({ key, fallback: key === SETTING_KEYS.reconcileMode ? "off" : "default" }),
			at,
		);
		if (fresh) newConfigErrors.push(key);
	}
	const ran: RanJob[] = [];
	const taken: DueJob[] = [];
	for (const job of due.jobs) {
		const isReal = real.has(job.job);
		const action = isReal ? "run" : job.job === "pull" && job.mode === "dry-run" ? "dry-run" : "would-run";
		const started = isReal ? startedRunning(job) : wouldRun(job);
		const after = JSON.stringify({
			job: job.job,
			slot: job.slot,
			...(job.job === "pull" ? { mode: job.mode } : {}),
			caughtUp: job.caughtUp,
			localDate: due.date,
			localHour: due.hour,
			stub: !isReal,
			message: started,
		});
		if (isReal && RETRY_AFTER_FAILURE.has(job.job)) {
			// Run first, claim on success: a failure leaves the slot free, so the next hourly tick (inside the catch-up
			// window) tries again. Two ticks at once may both run the body; it is idempotent, and only one claim line lands.
			let result: string | undefined;
			try {
				result = await run(job, now);
			} catch (error) {
				const reason = failureLabel(error);
				await record(
					db,
					`failed@${job.job}@${job.slot}@${at}`,
					"failed",
					JSON.stringify({ job: job.job, slot: job.slot, error: reason }),
					at,
				);
				ran.push({ job, action: "failed", message: reason, ...failureDetail(error) });
				continue;
			}
			const message = result ?? started;
			await record(
				db,
				`${job.job}@${job.slot}`,
				action,
				JSON.stringify({ ...JSON.parse(after), message }),
				at,
			);
			ran.push({ job, action, message });
			continue;
		}
		if (!(await record(db, `${job.job}@${job.slot}`, action, after, at))) {
			taken.push(job);
			continue;
		}
		try {
			const result = await run(job, now);
			ran.push({ job, action, message: result ?? started });
		} catch (error) {
			const reason = failureLabel(error);
			await record(
				db,
				`failed@${job.job}@${job.slot}`,
				"failed",
				JSON.stringify({ job: job.job, slot: job.slot, error: reason }),
				at,
			);
			ran.push({ job, action: "failed", message: reason, ...failureDetail(error) });
		}
	}
	return { date: due.date, hour: due.hour, timeZone, mode, ran, taken, configErrors, newConfigErrors };
}
