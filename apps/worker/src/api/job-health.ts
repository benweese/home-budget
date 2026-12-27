/**
 * The job-health line: is the bank data fresh? Named timing constants live here, not in Settings (the plan keeps
 * timing rules in code). Fresh means the last LIVE reconcile run that worked (dry runs don't count) was within
 * {@link DATA_STALE_HOURS}; the data is also stale when reconcile is off, the bank needs a re-login, or checking's
 * bank-updated day is before the previous business day (no false alarm over a weekend or holiday).
 */

import { previousBusinessDay, type IsoDate } from "@home-budget/core";
import type { ReconcileMode } from "../db/settings.ts";

/** No good live run for this long: the numbers may be out of date (a Member's banner; the spend check asks). */
export const DATA_STALE_HOURS = 36;
/** No good live run for this long: the job-health line warns (an Admin's dashboard). */
export const JOB_LATE_HOURS = 26;

/** How fresh the bank data is. A Member is only ever told ok, late or stale. */
export type JobStatus = "ok" | "late" | "stale" | "needs-relogin" | "off";

/** The facts {@link jobStatus} decides from. */
export interface JobStatusInput {
	readonly mode: ReconcileMode;
	readonly needsRelogin: boolean;
	/** The last live run that worked (ISO moment); none = never. */
	readonly lastGoodLiveRunAt: string | undefined;
	/** The bank's own "updated" day on checking's last good pull. */
	readonly checkingBankUpdatedOn: IsoDate | undefined;
	readonly now: Date;
	readonly today: IsoDate;
}

const HOUR_MS = 3_600_000;

/** Decides the job-health line. Off and needs-relogin win over age; then stale, late and ok. */
export function jobStatus(input: JobStatusInput): JobStatus {
	if (input.mode === "off") return "off";
	if (input.needsRelogin) return "needs-relogin";
	if (input.lastGoodLiveRunAt === undefined) return "stale";
	const ageHours = (input.now.getTime() - new Date(input.lastGoodLiveRunAt).getTime()) / HOUR_MS;
	if (ageHours > DATA_STALE_HOURS) return "stale";
	if (
		input.checkingBankUpdatedOn !== undefined &&
		input.checkingBankUpdatedOn < previousBusinessDay(input.today)
	) {
		return "stale";
	}
	return ageHours > JOB_LATE_HOURS ? "late" : "ok";
}

/** What a Member is told: she never sees the mode or the bank's login state, only whether the numbers are fresh. */
export function memberJobStatus(status: JobStatus): "ok" | "late" | "stale" {
	return status === "off" || status === "needs-relogin" ? "stale" : status;
}
