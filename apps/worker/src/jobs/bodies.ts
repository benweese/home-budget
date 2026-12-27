/**
 * What each job does when it runs. The backup (`../backup/`), the bank pull (`../pull/`) and the job-health check (`./health.ts`) are real;
 * a stub only says what it WOULD do. The dispatcher and its record do not change.
 */

import type { DueJob, JobKind } from "@home-budget/core";
import { BackupError } from "../backup/crypto.ts";
import { describeOutcome, runBackup, type BackupEnv } from "../backup/run.ts";
import type { Db } from "../db/index.ts";
import { manualPullRecently } from "../pull/guard.ts";
import { runPull } from "../pull/run.ts";
import type { Fetch } from "../simplefin/client.ts";
import { HealthError, runHealthCheck } from "./health.ts";

/** What a stub says it would have done, kept in the record of the run. */
export function wouldRun(job: DueJob): string {
	switch (job.job) {
		case "pull":
			return job.mode === "live"
				? "Would pull the bank and reconcile (live)."
				: "Would pull the bank and reconcile (dry-run: report only, nothing written).";
		case "job-health":
			return "Would check the job-health line.";
		case "backup":
			return "Would write the nightly backup.";
	}
}

/** What a real body says when it starts, kept in the claim line (its outcome is in the bucket, or in a failure line). */
export function startedRunning(job: DueJob): string {
	switch (job.job) {
		case "backup":
			return "Writing the nightly backup.";
		case "pull":
			return job.mode === "live"
				? "Pulling the bank and reconciling (live)."
				: "Pulling the bank (dry-run: nothing is written).";
		case "job-health":
			return "Checking the job-health line.";
	}
}

/**
 * What running a job does. It may throw (the dispatcher records the failure and the tick goes on) and may return one
 * plain line about what it did (counts, never values). `now` is the tick's moment.
 */
export type JobBody = (job: DueJob, now: Date) => Promise<string | undefined>;

/** Does nothing; what a tick runs when no real bodies are passed in (the local dev tick). */
export const runStubBody: JobBody = () => Promise.resolve(undefined);

/** The jobs whose body does real work in a given set of bodies. Stubs only say what they would do. */
export const NO_REAL_JOBS: ReadonlySet<JobKind> = new Set<JobKind>();

/**
 * The real jobs that may run again after a failure: the dispatcher does not claim their slot until they have succeeded, so
 * a later tick inside the catch-up window tries again. Only for a body that is safe to run twice (the backup: one `head`
 * says "done", and its write never replaces an object). Every other job claims its slot first and is not retried.
 */
export const RETRY_AFTER_FAILURE: ReadonlySet<JobKind> = new Set<JobKind>(["backup"]);

/** The job bodies of a tick, and which of them really do something. */
export interface LiveBodies {
	readonly run: JobBody;
	/** The jobs `run` really does (the others are stubs). */
	readonly real: ReadonlySet<JobKind>;
}

/**
 * The bodies the hourly trigger runs: the real backup, the real bank pull and the real job-health check. A backup problem (no key, a bad key, no
 * bucket, an unknown table) is logged once as a plain sentence that holds no key and no data, then thrown, so it is a
 * failed run in the audit log and a failed invocation in Cloudflare's error monitoring.
 */
export function liveBodies(
	env: BackupEnv & { readonly SETTINGS_KEY?: string | undefined },
	db: Db,
	send?: Fetch,
): LiveBodies {
	const run: JobBody = async (job, now) => {
		if (job.job === "pull") {
			// A pull that fails is saved by `runPull` (the run, the log, the health row) and thrown as a `PullError`: the
			// dispatcher keeps its code in the record. No line is logged here: the codes and sentences hold no bank text.
			// A press of "Pull now" a moment ago may still be running: two live pulls at once could add a bank line twice.
			if (await manualPullRecently(db, now))
				return "Someone pulled the bank by hand a moment ago, so this pull stood aside.";
			return runPull(db, job.mode, now, {
				settingsKey: env.SETTINGS_KEY,
				...(send === undefined ? {} : { send }),
			});
		}
		if (job.job === "job-health") {
			try {
				return await runHealthCheck(db, now);
			} catch (error) {
				// Our own plain sentences (what is late or failed), never an id, a value or bank text.
				if (error instanceof HealthError) console.error(`Job health: ${error.message}`);
				throw error;
			}
		}
		try {
			return describeOutcome(await runBackup(env, job.slotDate, now));
		} catch (error) {
			if (error instanceof BackupError) console.error(error.message);
			throw error;
		}
	};
	return { run, real: new Set<JobKind>(["backup", "pull", "job-health"]) };
}
