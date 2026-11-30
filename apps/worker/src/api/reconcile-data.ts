/**
 * The reconcile side: job health, the run history, the pull log and what needs the Admin. Read only; the reconcile job
 * itself (a later phase) writes these tables. A Member only ever gets {@link jobHealthView}'s short form.
 */

import { daysBetween, parseIsoDate, type AccountRole, type IsoDate } from "@home-budget/core";
import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { ReconcileMode } from "../db/settings.ts";
import type { Clock, Viewer } from "./env.ts";
import { jobStatus, memberJobStatus, type JobStatus } from "./job-health.ts";
import type { EntryView } from "./views.ts";

export interface RunView {
	readonly id: string;
	readonly startedAt: string;
	readonly finishedAt: string | null;
	readonly mode: "live" | "dry-run";
	/** A dry run reported only; nothing was written. */
	readonly dryRun: boolean;
	readonly outcome: "ok" | "error" | "needs-relogin";
	readonly windowFrom: IsoDate;
	readonly windowTo: IsoDate;
	readonly today: IsoDate;
	readonly matched: number;
	readonly amountDiffers: number;
	readonly missing: number;
	readonly extra: number;
	readonly pending: number;
	readonly added: number;
	readonly updated: number;
	/** Bank − record at the posted-through day; null when the check couldn't run. */
	readonly balanceDiffCents: number | null;
	readonly error: string | null;
}

export interface PullView {
	readonly id: string;
	readonly runId: string;
	readonly accountRole: AccountRole;
	readonly pulledAt: string;
	readonly ok: boolean;
	readonly error: string | null;
	readonly itemCount: number;
	readonly pendingCount: number;
	readonly bankUpdatedOn: IsoDate | null;
}

export function runView(row: typeof t.reconcileRuns.$inferSelect): RunView {
	return {
		id: row.id,
		startedAt: row.startedAt,
		finishedAt: row.finishedAt,
		mode: row.mode,
		dryRun: row.mode === "dry-run",
		outcome: row.outcome,
		windowFrom: parseIsoDate(row.windowFrom),
		windowTo: parseIsoDate(row.windowTo),
		today: parseIsoDate(row.today),
		matched: row.matched,
		amountDiffers: row.amountDiffers,
		missing: row.missing,
		extra: row.extra,
		pending: row.pending,
		added: row.added,
		updated: row.updated,
		balanceDiffCents: row.balanceDiffCents,
		error: row.error,
	};
}

export interface JobHealthRecord {
	readonly row: typeof t.jobHealth.$inferSelect | undefined;
	readonly checkingBankUpdatedOn: IsoDate | undefined;
	readonly lastRun: typeof t.reconcileRuns.$inferSelect | undefined;
}

/** The job-health row, checking's last good pull (the bank's own updated day) and the newest run. */
export async function loadJobHealth(db: Db): Promise<JobHealthRecord> {
	const [healthRows, pulls, runs] = await db.batch([
		db.select().from(t.jobHealth).where(eq(t.jobHealth.id, 1)),
		db
			.select({ bankUpdatedOn: t.pullLog.bankUpdatedOn })
			.from(t.pullLog)
			.innerJoin(t.accounts, eq(t.pullLog.accountId, t.accounts.id))
			.where(and(eq(t.accounts.role, "checking"), eq(t.pullLog.ok, true), isNotNull(t.pullLog.bankUpdatedOn)))
			.orderBy(desc(t.pullLog.pulledAt), desc(t.pullLog.id))
			.limit(1),
		db
			.select()
			.from(t.reconcileRuns)
			.orderBy(desc(t.reconcileRuns.startedAt), desc(t.reconcileRuns.id))
			.limit(1),
	]);
	const updated = pulls.at(0)?.bankUpdatedOn;
	return {
		row: healthRows.at(0),
		checkingBankUpdatedOn: updated === null || updated === undefined ? undefined : parseIsoDate(updated),
		lastRun: runs.at(0),
	};
}

export interface JobHealthView {
	/** A Member only ever gets ok, late or stale. */
	readonly status: JobStatus;
	/** The last pull that worked (ISO moment). */
	readonly lastGoodPullAt: string | null;
	/** The last LIVE run that worked: "Updated <day, time>". */
	readonly lastGoodLiveRunAt: string | null;
	/** The link to the Reconcile page: on for an Admin, shown but disabled for a Member. */
	readonly reconcileLink: { readonly enabled: boolean; readonly reason: string | null };
	/** Admin only: how reconcile is set and what went wrong. Absent for a Member. */
	readonly detail?: {
		readonly mode: ReconcileMode;
		readonly needsRelogin: boolean;
		readonly lastError: string | null;
		readonly lastErrorAt: string | null;
		readonly lastRun: RunView | null;
	};
}

export function jobHealthView(
	record: JobHealthRecord,
	mode: ReconcileMode,
	clock: Clock,
	viewer: Viewer,
): JobHealthView {
	const { row } = record;
	const status = jobStatus({
		mode,
		needsRelogin: row?.needsRelogin ?? false,
		lastGoodLiveRunAt: row?.lastGoodLiveRunAt ?? undefined,
		checkingBankUpdatedOn: record.checkingBankUpdatedOn,
		now: clock.now,
		today: clock.today,
	});
	const common = {
		lastGoodPullAt: row?.lastGoodPullAt ?? null,
		lastGoodLiveRunAt: row?.lastGoodLiveRunAt ?? null,
	};
	if (viewer.role !== "admin") {
		return {
			status: memberJobStatus(status),
			...common,
			reconcileLink: { enabled: false, reason: "Only an Admin can open the Reconcile page." },
		};
	}
	return {
		status,
		...common,
		reconcileLink: { enabled: true, reason: null },
		detail: {
			mode,
			needsRelogin: row?.needsRelogin ?? false,
			lastError: row?.lastError ?? null,
			lastErrorAt: row?.lastErrorAt ?? null,
			lastRun: record.lastRun === undefined ? null : runView(record.lastRun),
		},
	};
}

export interface ReconcileResponse {
	readonly mode: ReconcileMode;
	readonly health: JobHealthView;
	readonly lastRun: RunView | null;
	/** Newest first; one run when `run` was asked for. */
	readonly runs: RunView[];
	/** One line per account per pull, newest first; one run's when `run` was asked for. */
	readonly pulls: PullView[];
	readonly needsAdmin: {
		/** Entries reconcile set the bank's amount on ("was $X"), still Pending or Posted. */
		readonly amountDiffers: EntryView[];
		/** Pending items that vanished at the bank a week or more ago: "Drop this?". */
		readonly dropAsks: { readonly entry: EntryView; readonly vanishedOn: IsoDate; readonly days: number }[];
	};
}

/** Roll state rows of entries whose pending bank item vanished (still in the record, not archived). */
export async function loadVanished(db: Db): Promise<{ entryId: string; vanishedOn: IsoDate }[]> {
	const rows = await db
		.select({ entryId: t.rollState.entryId, vanishedOn: t.rollState.vanishedOn })
		.from(t.rollState)
		.innerJoin(t.entries, eq(t.rollState.entryId, t.entries.id))
		.where(and(isNotNull(t.rollState.vanishedOn), isNull(t.entries.archivedAt)))
		.orderBy(asc(t.rollState.entryId));
	return rows.flatMap((r) =>
		r.vanishedOn === null ? [] : [{ entryId: r.entryId, vanishedOn: parseIsoDate(r.vanishedOn) }],
	);
}

/** Days since a pending item vanished; "Drop this?" is asked from `DROP_ASK_DAYS` on. */
export const daysSinceVanished = (vanishedOn: IsoDate, today: IsoDate): number =>
	daysBetween(vanishedOn, today);
