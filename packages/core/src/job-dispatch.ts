/**
 * The hourly job dispatcher: one trigger fires every hour (UTC), and this says which jobs are due at the household's
 * local time. Pure: no clock, no database, no network. The caller passes the moment, the household time zone (a
 * Setting), the schedule (Settings, with defaults) and what already ran, and runs what comes back.
 *
 * Jobs: the daily bank pulls (at most {@link MAX_PULLS_PER_DAY}; their hours come from Settings), the job-health
 * check and the nightly backup (one hour each, from Settings).
 *
 * How it decides (the Sheet's "slot" idea, made DST-proof):
 * - A **slot** is one scheduled local hour on one local day, written `'YYYY-MM-DDTHH'` (the hour is the scheduled
 *   one, not the hour it ran in). Slot keys sort as text in time order.
 * - Each job's **slot to run** is its most recent slot at or before the household's local date + hour (before the
 *   job's first hour of the day, yesterday's last one). It is due when its key is later than the job's last run
 *   (`lastRuns`) and it is at most {@link CATCH_UP_HOURS} local hours old. Older missed slots are never replayed: a
 *   pull is idempotent, so the newest slot is all a catch-up needs, and a day can never hold more runs than slots.
 * - **Spring forward:** a slot in the hour that doesn't exist (02:00 on the change day) is still the latest slot
 *   once 03:00 arrives, so it runs once, then. If 03:00 is itself a slot, that one runs and 02:00's is dropped.
 * - **Fall back:** the repeated hour has the same date and hour both times, so the same slot key; once the caller has
 *   recorded the first run, the second pass finds nothing due.
 * - **Missed hour:** the next tick finds the slot still the latest one and not yet run, so it runs then (inside the
 *   window); a double fire in one hour finds it already run.
 * - **Mode** (`reconcile_mode`): `off` returns no pulls, `dry-run` returns pulls marked dry-run, `live` as is. The
 *   health check and the backup don't depend on it.
 *
 * Hours are whole local hours from `momentInZone`, so a half-hour zone (an hourly tick lands at :30 there) works the
 * same way: the tick's local hour is what counts. The window counts wall-clock hours, so across a clock change it
 * can be an hour off in either direction; that only moves the edge of a catch-up by an hour.
 */

import { daysBetween, addDays, momentInZone, type IsoDate } from "./dates.ts";
import type { ReconcileMode } from "./freshness.ts";

/** Every job the dispatcher knows, in the order they are returned. */
export const JOB_KINDS = ["pull", "job-health", "backup"] as const;
/** A job the hourly tick can run. */
export type JobKind = (typeof JOB_KINDS)[number];

/** The bank pulls never exceed this many a day (the plan: four pulls a day, permanently). */
export const MAX_PULLS_PER_DAY = 4;

/** A missed slot is caught up for this many local hours after its hour, then left for the next one. */
export const CATCH_UP_HOURS = 6;

/** When each job runs, in whole local hours 0–23. */
export interface JobSchedule {
	/** One to {@link MAX_PULLS_PER_DAY} different hours. */
	readonly pullHours: readonly number[];
	/** The job-health check, once a day. */
	readonly jobHealthHour: number;
	/** The nightly backup, once a day. */
	readonly backupHour: number;
}

/**
 * The schedule when Settings has no row for a key: pulls at 03, 09, 15 and 21; the backup at 04 (after the first
 * pull, so it holds the newest data); the job-health check at 06 (after both).
 */
export const DEFAULT_JOB_SCHEDULE: JobSchedule = {
	pullHours: [3, 9, 15, 21],
	jobHealthHour: 6,
	backupHour: 4,
};

/** What each job last ran for: its slot key. A job missing here has never run. */
export type LastRuns = Readonly<Partial<Record<JobKind, string>>>;

/** A bank pull is recorded as what it was: a live one writes, a dry-run one only reports. */
export type PullMode = Exclude<ReconcileMode, "off">;

interface DueBase {
	/** The slot to record when it runs, `'YYYY-MM-DDTHH'`. */
	readonly slot: string;
	/** The local day and hour the job was scheduled for. */
	readonly slotDate: IsoDate;
	readonly slotHour: number;
	/** True when it is running later than its hour (a missed tick, or a skipped hour). */
	readonly caughtUp: boolean;
}

/** One job to run now; a pull also says whether it is a dry run. */
export type DueJob =
	| (DueBase & { readonly job: "pull"; readonly mode: PullMode })
	| (DueBase & { readonly job: "job-health" | "backup" });

/** What the dispatcher needs to decide what is due. */
export interface DueJobsInput {
	/** The moment of the tick. */
	readonly now: Date;
	/** The household time zone (IANA name, from Settings). */
	readonly timeZone: string;
	readonly schedule: JobSchedule;
	/** `reconcile_mode`: `off` means no pulls. */
	readonly mode: ReconcileMode;
	readonly lastRuns: LastRuns;
}

/** The jobs due at this tick, with the household's day and hour they were judged by. */
export interface DueJobs {
	/** The household's local day and hour at `now`. */
	readonly date: IsoDate;
	readonly hour: number;
	/** What to run now, in {@link JOB_KINDS} order. */
	readonly jobs: readonly DueJob[];
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** The key of a slot: `'2026-03-08T03'`. */
export function slotKey(date: IsoDate, hour: number): string {
	return `${date}T${pad2(hour)}`;
}

const isHour = (n: number): boolean => Number.isInteger(n) && n >= 0 && n <= 23;

/** What is wrong with a schedule, in words; empty when it is fine. */
export function jobScheduleProblems(schedule: JobSchedule): string[] {
	const problems: string[] = [];
	const { pullHours } = schedule;
	if (pullHours.length < 1 || pullHours.length > MAX_PULLS_PER_DAY) {
		problems.push(
			`There must be 1 to ${String(MAX_PULLS_PER_DAY)} pull hours, not ${String(pullHours.length)}.`,
		);
	}
	if (!pullHours.every(isHour)) problems.push("Every pull hour must be a whole number from 0 to 23.");
	if (new Set(pullHours).size !== pullHours.length) problems.push("The pull hours must all be different.");
	if (!isHour(schedule.jobHealthHour))
		problems.push("The job-health hour must be a whole number from 0 to 23.");
	if (!isHour(schedule.backupHour)) problems.push("The backup hour must be a whole number from 0 to 23.");
	return problems;
}

/** One hour from a Setting's text (`"4"`): whole digits, 0 to 23. Throws a plain message otherwise. */
export function parseHour(text: string, what: string): number {
	if (!/^\d{1,2}$/.test(text.trim())) throw new RangeError(`${what} must be a whole hour from 0 to 23`);
	const hour = Number(text.trim());
	if (!isHour(hour)) throw new RangeError(`${what} must be a whole hour from 0 to 23`);
	return hour;
}

/** The pull hours from a Setting's text: a JSON list like `[3, 9, 15, 21]`. Throws a plain message otherwise. */
export function parsePullHours(text: string, what: string): number[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw new RangeError(`${what} must be a JSON list of hours, like [3, 9, 15, 21]`);
	}
	if (!Array.isArray(parsed) || !parsed.every((h): h is number => typeof h === "number")) {
		throw new RangeError(`${what} must be a JSON list of hours, like [3, 9, 15, 21]`);
	}
	const problems = jobScheduleProblems({ ...DEFAULT_JOB_SCHEDULE, pullHours: parsed });
	if (problems.length > 0) throw new RangeError(`${what}: ${problems.join(" ")}`);
	return [...parsed].sort((a, b) => a - b);
}

/** The latest of these hours at or before `hour`, else undefined. `hours` is sorted. */
function latestAtOrBefore(hours: readonly number[], hour: number): number | undefined {
	let found: number | undefined;
	for (const h of hours) if (h <= hour) found = h;
	return found;
}

/** The slot a job would run for now: its latest slot at or before the local day + hour, or null when out of reach. */
function slotToRun(
	hours: readonly number[],
	date: IsoDate,
	hour: number,
	lastRun: string | undefined,
): { slot: string; slotDate: IsoDate; slotHour: number } | null {
	const today = latestAtOrBefore(hours, hour);
	const last = hours.at(-1);
	if (last === undefined) return null;
	const slotDate = today === undefined ? addDays(date, -1) : date;
	const slotHour = today ?? last;
	const slot = slotKey(slotDate, slotHour);
	if (lastRun !== undefined && slot <= lastRun) return null;
	const hoursLate = daysBetween(slotDate, date) * 24 + hour - slotHour;
	if (hoursLate > CATCH_UP_HOURS) return null;
	return { slot, slotDate, slotHour };
}

/** A job's scheduled hours, sorted. */
function hoursFor(schedule: JobSchedule, job: JobKind): readonly number[] {
	switch (job) {
		case "pull":
			return [...schedule.pullHours].sort((a, b) => a - b);
		case "job-health":
			return [schedule.jobHealthHour];
		case "backup":
			return [schedule.backupHour];
	}
}

const lastRunOf = (lastRuns: LastRuns, job: JobKind): string | undefined =>
	job === "pull" ? lastRuns.pull : job === "backup" ? lastRuns.backup : lastRuns["job-health"];

/**
 * Which jobs are due at this tick. Throws a RangeError for a bad schedule, a bad moment or an unknown time zone
 * (a misconfigured household should be loud, not silently idle).
 */
export function dueJobs(input: DueJobsInput): DueJobs {
	const { now, timeZone, schedule, mode, lastRuns } = input;
	const problems = jobScheduleProblems(schedule);
	if (problems.length > 0) throw new RangeError(`Bad job schedule: ${problems.join(" ")}`);
	const { date, hour } = momentInZone(now, timeZone);
	const jobs: DueJob[] = [];
	for (const job of JOB_KINDS) {
		if (job === "pull" && mode === "off") continue;
		const due = slotToRun(hoursFor(schedule, job), date, hour, lastRunOf(lastRuns, job));
		if (due === null) continue;
		const base = { ...due, caughtUp: due.slotDate !== date || due.slotHour !== hour };
		if (job === "pull") {
			jobs.push({ ...base, job, mode: mode === "live" ? "live" : "dry-run" });
		} else {
			jobs.push({ ...base, job });
		}
	}
	return { date, hour, jobs };
}
