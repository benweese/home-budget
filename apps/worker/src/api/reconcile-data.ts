/**
 * The reconcile side: job health, the run history, the pull log and what needs the Admin. Read only; the reconcile job
 * itself (a later phase) writes these tables. A Member only ever gets {@link jobHealthView}'s short form.
 */

import {
	parseIsoDate,
	reconcileLists,
	type AccountRole,
	type DidntPostItem,
	type DropAskItem,
	type IsoDate,
	type NotAtBankItem,
	type ReconcileLists,
	type RollState,
	type UndoOffer,
	type BankAccountFacts,
} from "@home-budget/core";
import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { HouseholdSettings, ReconcileMode } from "../db/settings.ts";
import type { Household } from "./load.ts";
import type { Clock, Viewer } from "./env.ts";
import { jobStatus, memberJobStatus, type JobStatus } from "./job-health.ts";
import type { EntryView } from "./views.ts";

/** One reconcile run as the Reconcile page shows it (Admin only). */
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
	/** The moment the admin took this run back (MR-370); left out when never. */
	readonly undoneAt?: string;
}

/** One account's line in one pull's log (Admin only). */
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

/** A stored run as the page shows it; `undoneAt` is set when the run was undone. */
export function runView(row: typeof t.reconcileRuns.$inferSelect, undoneAt?: string): RunView {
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
		...(undoneAt === undefined ? {} : { undoneAt }),
	};
}

/** The stored facts about the last pulls, before anyone's role is applied. */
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

/** The job-health line for one viewer: the pull's detail is there for the Admin only. */
export interface JobHealthView {
	/** A Member only ever gets ok, late or stale. */
	readonly status: JobStatus;
	/** The last LIVE run that worked: "Updated <day, time>". */
	readonly lastGoodLiveRunAt: string | null;
	/** The link to the Reconcile page: on for an Admin, shown but disabled for a Member. */
	readonly reconcileLink: { readonly enabled: boolean; readonly reason: string | null };
	/** Admin only: how reconcile is set and what went wrong. Absent for a Member. */
	readonly detail?: {
		readonly mode: ReconcileMode;
		/** The last pull that worked (ISO moment). */
		readonly lastGoodPullAt: string | null;
		readonly needsRelogin: boolean;
		readonly lastError: string | null;
		readonly lastErrorAt: string | null;
		readonly lastRun: RunView | null;
	};
}

/** Builds {@link JobHealthView}, cutting a Member down to a status and the last good time. */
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
	const common = { lastGoodLiveRunAt: row?.lastGoodLiveRunAt ?? null };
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
			lastGoodPullAt: row?.lastGoodPullAt ?? null,
			needsRelogin: row?.needsRelogin ?? false,
			lastError: row?.lastError ?? null,
			lastErrorAt: row?.lastErrorAt ?? null,
			lastRun: record.lastRun === undefined ? null : runView(record.lastRun),
		},
	};
}

/** The answer of `GET /api/reconcile` (Admin only). */
export interface ReconcileResponse {
	/** What "Undo the last reconcile" can do right now (MR-370). */
	readonly undo: UndoOffer;
	readonly mode: ReconcileMode;
	/** The household's time zone: the page shows run times on its clock. */
	readonly timeZone: string;
	readonly health: JobHealthView;
	readonly lastRun: RunView | null;
	/** Newest first; one run when `run` was asked for. */
	readonly runs: RunView[];
	/** One line per account per pull, newest first; one run's when `run` was asked for. */
	readonly pulls: PullView[];
	/** Every account SimpleFIN has returned (core's order). */
	readonly bankAccounts: readonly BankAccountFacts[];
	readonly needsAdmin: {
		/** Entries reconcile set the bank's amount on ("was $X"), still Pending or Posted. */
		readonly amountDiffers: EntryView[];
		/** Pending items that vanished at the bank a week or more ago: "Drop this?" (`id`, `kind` and `actions` are core's). */
		readonly dropAsks: (DropAskItem & { readonly entry: EntryView })[];
		/** Unposted entries that rolled their cap and stay put: Still coming / Skip this one / Ended. */
		readonly didntPost: (DidntPostItem & { readonly entry: EntryView })[];
		/** Entries typed as Posted that the last live run couldn't pair with a bank line. A link, no buttons. */
		readonly notAtBank: (NotAtBankItem & { readonly entry: EntryView })[];
	};
}

/** Every entry's roll state (the day it started rolling, the day its bank item vanished), by entry id. Archived entries are left out. */
export async function loadRollStates(db: Db): Promise<Map<string, RollState>> {
	const rows = await db
		.select({ entryId: t.rollState.entryId, origin: t.rollState.origin, vanishedOn: t.rollState.vanishedOn })
		.from(t.rollState)
		.innerJoin(t.entries, eq(t.rollState.entryId, t.entries.id))
		.where(isNull(t.entries.archivedAt))
		.orderBy(asc(t.rollState.entryId));
	return new Map(
		rows.map((r) => [
			r.entryId,
			{
				...(r.origin === null ? {} : { origin: parseIsoDate(r.origin) }),
				...(r.vanishedOn === null ? {} : { vanishedOn: parseIsoDate(r.vanishedOn) }),
			},
		]),
	);
}

/**
 * What needs the Admin, worked out from the entries, the roll state a live run kept and the newest live run that
 * worked (core's `reconcileLists`). One place, so the page and the buttons agree on what is still waiting.
 */
export async function loadReconcileLists(
	db: Db,
	household: Household,
	clock: Clock,
	settings: HouseholdSettings,
): Promise<ReconcileLists> {
	const [rollStates, newestLive] = await Promise.all([
		loadRollStates(db),
		db
			.select()
			.from(t.reconcileRuns)
			.where(and(eq(t.reconcileRuns.mode, "live"), eq(t.reconcileRuns.outcome, "ok")))
			.orderBy(desc(t.reconcileRuns.startedAt), desc(t.reconcileRuns.id))
			.limit(1),
	]);
	const live = newestLive.at(0);
	return reconcileLists({
		entries: household.entries.map((e) => ({
			id: e.id,
			date: e.date,
			amountCents: e.amountCents,
			note: e.note,
			status: e.status,
			source: e.source,
			confirmed: e.confirmed,
			...(e.unlocked === true ? { unlocked: true } : {}),
			createdAt: e.createdAt,
		})),
		rollStates,
		lastLiveRun:
			live === undefined
				? undefined
				: {
						startedAt: live.startedAt,
						windowFrom: parseIsoDate(live.windowFrom),
						windowTo: parseIsoDate(live.windowTo),
					},
		today: clock.today,
		rollCapDays: settings.rollCapDays,
		paycheckWords: settings.paycheckWords,
	});
}
