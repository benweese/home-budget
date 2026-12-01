/**
 * What each job does when it runs. For now every body is a stub that only says what it WOULD do: no bank (SimpleFIN)
 * call, no backup written, no network. The real bodies replace these one at a time (the bank pull and reconcile, the
 * job-health check, the encrypted backup); the dispatcher and its record do not change.
 */

import type { DueJob } from "@home-budget/core";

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

/** What running a job does. Stubs do nothing; a real body (a pull, a backup) goes here and may throw. */
export type JobBody = (job: DueJob) => Promise<void>;

export const runStubBody: JobBody = () => Promise.resolve();
