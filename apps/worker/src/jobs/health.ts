/**
 * The job-health check (the daily `job-health` job): is the bank data fresh, and did the nightly backup land?
 *
 * It only reads. When something is wrong it throws a {@link HealthError} whose message is one plain sentence per problem
 * (no ids, amounts or bank text: only our own words; the body in `bodies.ts` logs it, like the backup's), so the run is a `failed@job-health@<slot>` line in the audit log and a
 * failed invocation in Cloudflare's error monitoring: that is the alert. When all is well it returns one line.
 *
 * What counts as a problem:
 * - **needs-relogin**: the bank connection needs a new login in SimpleFIN Bridge.
 * - **pull-failed**: the newest pull failed, no pull has worked since, and the last good one is over
 *   {@link PULL_FAILED_AFTER_HOURS} hours old (or there never was one). The pull's own failed run is already an alert; a single
 *   missed slot, which the next slot may fix, is not raised again here on the default schedule (see the constant for why that takes 12 hours, not 6).
 * - **pull-stale / pull-late**: live mode only, from core's freshness rules (`jobStatus`): the last good LIVE run is
 *   older than {@link JOB_LATE_HOURS} (late) or {@link DATA_STALE_HOURS} (stale), or checking's bank-updated day is too old.
 *   In dry-run mode the last good pull of any kind is held to {@link JOB_LATE_HOURS} (pull-late).
 * - **backup-failed**: the newest failed backup try is newer than the newest backup that worked.
 * - **backup-late**: the last backup that worked is older than {@link BACKUP_LATE_HOURS}.
 * - **backup-missing**: no backup has ever worked, and the dispatcher has been running for longer than that.
 *
 * Mode `off` skips the bank checks (nothing is pulled), never the backup check. A household that never connected
 * SimpleFIN raises nothing in dry-run (no pull has happened to check); in live mode a missing good run is stale.
 */

import { type IsoDate } from "@home-budget/core";
import { and, asc, desc, eq, like, sql } from "drizzle-orm";
import { clockAt } from "../api/clock.ts";
import { DATA_STALE_HOURS, JOB_LATE_HOURS, jobStatus } from "../api/job-health.ts";
import { loadJobHealth } from "../api/reconcile-data.ts";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { RECONCILE_MODES, SETTING_KEYS, settingOn, type ReconcileMode } from "../db/settings.ts";

const HOUR_MS = 3_600_000;
/**
 * A backup that worked is "late" past this. One hour under the pull's 26: the backup runs once a night and the check runs a
 * couple of hours after it, so a night that never ran is already about 26 hours old at the next check, and exactly 26 would
 * not be over it.
 */
export const BACKUP_LATE_HOURS = 25;
/**
 * A failed pull is only a health problem when no pull has worked for this long: the next slot is hours away and may fix it.
 * The default slots are 6 hours apart and the check runs 3 hours after the 3 AM one, so after ONE missed 3 AM pull the last
 * good one (9 PM) is already 9 hours old. At 6 that single miss always raised this too (a second alert for the same
 * failure, 2026-12-10); 12 lets one missed slot pass and raises once two in a row have failed (on the default schedule: with
 * slots further apart, one miss already leaves the last good pull over 12 hours old and is raised). This check is not what
 * hears a failure that goes on: every failed pull is its own alert, and live mode's late (26 h) and stale (36 h) rules catch
 * the rest. A slot that fails alone every day, between good ones, is heard only by its own alert.
 */
export const PULL_FAILED_AFTER_HOURS = 12;
const JOB_RECORD_TABLE = "scheduled_job";

/** The fixed word for one kind of health problem. */
export type HealthCode =
	| "needs-relogin"
	| "pull-failed"
	| "pull-stale"
	| "pull-late"
	| "backup-failed"
	| "backup-late"
	| "backup-missing";

/** One thing the health check found wrong. */
export interface HealthProblem {
	readonly code: HealthCode;
	readonly message: string;
}

/** A health check that found something wrong. `code` is the most serious problem's fixed word. */
export class HealthError extends Error {
	readonly code: HealthCode;
	readonly problems: readonly HealthProblem[];
	constructor(problems: readonly [HealthProblem, ...HealthProblem[]]) {
		super(problems.map((p) => p.message).join(" "));
		this.name = "HealthError";
		this.code = problems[0].code;
		this.problems = problems;
	}
}

/** The rows the health check judges. */
export interface HealthFacts {
	readonly mode: ReconcileMode;
	readonly now: Date;
	readonly today: IsoDate;
	/** The job-health row, as saved by the pull (none until a pull has run). */
	readonly pull:
		| {
				readonly lastGoodPullAt: string | null;
				readonly lastGoodLiveRunAt: string | null;
				readonly lastError: string | null;
				readonly lastErrorAt: string | null;
				readonly needsRelogin: boolean;
		  }
		| undefined;
	readonly checkingBankUpdatedOn: IsoDate | undefined;
	/** When the newest backup that worked was claimed, and when the newest failed try was recorded. */
	readonly backup: {
		readonly lastGoodAt: string | undefined;
		readonly lastFailedAt: string | undefined;
		/** When the dispatcher first wrote any job line (how long it has been alive). */
		readonly firstJobLineAt: string | undefined;
	};
}

/**
 * Hours since a stored moment. A moment that can't be read counts as infinitely old, so it raises the alarm instead of
 * slipping through every "older than" test (a comparison with NaN is always false).
 */
const ageHours = (now: Date, iso: string): number => {
	const then = Date.parse(iso);
	return Number.isNaN(then) ? Infinity : (now.getTime() - then) / HOUR_MS;
};

/** The moment as stored, or none when it can't be read (core's freshness rules would let a NaN pass). */
const readable = (iso: string | null | undefined): string | undefined =>
	iso === null || iso === undefined || Number.isNaN(Date.parse(iso)) ? undefined : iso;

/**
 * True when `later` is strictly after `earlier`, or when either can't be read. Parsed, not compared as text: the database
 * keeps a moment with or without fractional seconds, and as text "…:00Z" sorts after "…:00.500Z".
 */
const isAfter = (later: string, earlier: string): boolean => !(Date.parse(earlier) >= Date.parse(later));

/** What is wrong, most serious first. Pure: no clock, no database. */
export function healthProblems(facts: HealthFacts): HealthProblem[] {
	const problems: HealthProblem[] = [];
	const { mode, now, pull, backup } = facts;

	if (mode !== "off") {
		if (pull?.needsRelogin === true) {
			problems.push({
				code: "needs-relogin",
				message: "The bank connection needs a new login in SimpleFIN Bridge.",
			});
		}
		if (
			pull !== undefined &&
			pull.lastErrorAt !== null &&
			(pull.lastGoodPullAt === null ||
				(isAfter(pull.lastErrorAt, pull.lastGoodPullAt) &&
					ageHours(now, pull.lastGoodPullAt) > PULL_FAILED_AFTER_HOURS))
		) {
			problems.push({ code: "pull-failed", message: "The newest bank pull failed." });
		}
		if (mode === "live") {
			const status = jobStatus({
				mode,
				// The re-login problem is already listed; keep this to freshness.
				needsRelogin: false,
				// A moment that can't be read is the same as none: stale.
				lastGoodLiveRunAt: readable(pull?.lastGoodLiveRunAt),
				checkingBankUpdatedOn: facts.checkingBankUpdatedOn,
				now,
				today: facts.today,
			});
			if (status === "stale") {
				problems.push({
					code: "pull-stale",
					message: `No live bank pull has worked in over ${String(DATA_STALE_HOURS)} hours (or the bank's own data is old): the numbers may be out of date.`,
				});
			} else if (status === "late") {
				problems.push({
					code: "pull-late",
					message: `No live bank pull has worked in over ${String(JOB_LATE_HOURS)} hours.`,
				});
			}
		} else if (
			pull?.lastGoodPullAt !== null &&
			pull?.lastGoodPullAt !== undefined &&
			ageHours(now, pull.lastGoodPullAt) > JOB_LATE_HOURS
		) {
			problems.push({
				code: "pull-late",
				message: `No bank pull has worked in over ${String(JOB_LATE_HOURS)} hours (dry-run).`,
			});
		}
	}

	if (
		backup.lastFailedAt !== undefined &&
		(backup.lastGoodAt === undefined || isAfter(backup.lastFailedAt, backup.lastGoodAt))
	) {
		problems.push({
			code: "backup-failed",
			message: "The newest nightly backup failed and none has worked since.",
		});
	} else if (backup.lastGoodAt !== undefined) {
		if (ageHours(now, backup.lastGoodAt) > BACKUP_LATE_HOURS) {
			problems.push({
				code: "backup-late",
				message: `The last nightly backup that worked is over ${String(BACKUP_LATE_HOURS)} hours old.`,
			});
		}
	} else if (backup.firstJobLineAt !== undefined && ageHours(now, backup.firstJobLineAt) > JOB_LATE_HOURS) {
		problems.push({
			code: "backup-missing",
			message: `No nightly backup has ever worked, and the hourly jobs have been running for over ${String(JOB_LATE_HOURS)} hours.`,
		});
	}
	return problems;
}

/**
 * The newest audit line `at` for a record-id pattern, or undefined. `action` limits it to one action: a backup claim made
 * by a stub (`would-run`) is not a backup, only the real body's `run` is.
 */
async function newestAt(db: Db, pattern: string, action?: string): Promise<string | undefined> {
	const [row] = await db
		.select({ at: t.auditLog.at })
		.from(t.auditLog)
		.where(
			and(
				eq(t.auditLog.tableName, JOB_RECORD_TABLE),
				like(t.auditLog.recordId, pattern),
				...(action === undefined ? [] : [eq(t.auditLog.action, action)]),
			),
		)
		.orderBy(desc(sql`julianday(${t.auditLog.at})`), desc(t.auditLog.id))
		.limit(1);
	return row?.at;
}

/** Reads the facts the check needs. Read-only. */
export async function loadHealthFacts(db: Db, now: Date): Promise<HealthFacts> {
	const rows = await db.select(t.settingColumns).from(t.settings);
	const { today } = clockAt(now, false, rows);
	const modeRow = settingOn(rows, SETTING_KEYS.reconcileMode, today);
	const mode = RECONCILE_MODES.find((m) => m === modeRow?.value) ?? "off";
	const record = await loadJobHealth(db);
	const [first] = await db
		.select({ at: t.auditLog.at })
		.from(t.auditLog)
		.where(eq(t.auditLog.tableName, JOB_RECORD_TABLE))
		.orderBy(asc(sql`julianday(${t.auditLog.at})`), asc(t.auditLog.id))
		.limit(1);
	return {
		mode,
		now,
		today,
		pull: record.row,
		checkingBankUpdatedOn: record.checkingBankUpdatedOn,
		backup: {
			lastGoodAt: await newestAt(db, "backup@%", "run"),
			lastFailedAt: await newestAt(db, "failed@backup@%"),
			firstJobLineAt: first?.at,
		},
	};
}

/**
 * Runs the check. Returns one line when all is well; throws a {@link HealthError} naming every problem otherwise.
 */
export async function runHealthCheck(db: Db, now: Date): Promise<string> {
	const facts = await loadHealthFacts(db, now);
	const [first, ...rest] = healthProblems(facts);
	if (first !== undefined) {
		const problems: readonly [HealthProblem, ...HealthProblem[]] = [first, ...rest];
		throw new HealthError(problems);
	}
	const bank =
		facts.mode === "off"
			? "bank pull is off"
			: facts.mode === "live"
				? "live bank data is fresh"
				: "dry-run pulls are fresh";
	return `Job health is fine: ${bank}, backup is current.`;
}
