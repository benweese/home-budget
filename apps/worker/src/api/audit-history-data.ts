/**
 * The admin's change history (MR-251): recent audit lines and reconcile runs, in the words core gives them. Read only.
 *
 * A line is only who, what kind of thing and when (`classifyAuditLine`): the audit log's own `before` and `after` text is never read
 * here except for an undo's two counts, so no amount, merchant, note, envelope, setting value or id reaches the page. What is left
 * out: the hourly jobs' slot lines, the lines a pull writes for each entry it adds or changes (the run is one line that says how many),
 * and the line each entry gets when an undo takes it back (the undo is one line).
 *
 * Two sources are merged newest first and cut by `skip` and a fixed page: each source is read up to `skip + page + 1` lines, which keeps
 * the merge exact without a cursor.
 */

import {
	AUDIT_PAGE,
	HIDDEN_AUDIT_TABLES,
	KNOWN_AUDIT_TABLES,
	auditTablesOf,
	classifyAuditLine,
	type AuditFilter,
	type AuditHistoryPage,
	type AuditLineFacts,
} from "@home-budget/core";
import { and, desc, eq, gt, inArray, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { UNDO_ENTRY_ACTION } from "./reconcile-undo.ts";

/** Which audit lines are listed under `area`. */
function auditWhere(area: AuditFilter): SQL | undefined {
	const listed = and(
		notInArray(t.auditLog.tableName, [...HIDDEN_AUDIT_TABLES]),
		// A pull's line for each entry, and an undo's: the run and the undo are each one line.
		or(
			ne(t.auditLog.tableName, "entries"),
			and(eq(t.auditLog.actorKind, "person"), ne(t.auditLog.action, UNDO_ENTRY_ACTION)),
		),
	);
	if (area === "all") return listed;
	if (area === "other") return and(listed, notInArray(t.auditLog.tableName, [...KNOWN_AUDIT_TABLES]));
	return and(listed, inArray(t.auditLog.tableName, [...auditTablesOf(area)]));
}

/** Runs worth a line: one that wrote something, or one that failed. A quiet run that found nothing is left out. */
const runWhere = or(
	and(
		eq(t.reconcileRuns.mode, "live"),
		eq(t.reconcileRuns.outcome, "ok"),
		gt(sql`${t.reconcileRuns.added} + ${t.reconcileRuns.updated}`, 0),
	),
	ne(t.reconcileRuns.outcome, "ok"),
);

const showsRuns = (area: AuditFilter): boolean => area === "all" || area === "reconcile";

/** One page of the history, newest first. */
export async function loadAuditHistory(db: Db, area: AuditFilter, skip: number): Promise<AuditHistoryPage> {
	const take = skip + AUDIT_PAGE + 1;
	const auditFilter = auditWhere(area);
	const [audit, runs, auditCount, runCount] = await Promise.all([
		db
			.select({
				id: t.auditLog.id,
				at: t.auditLog.at,
				actorKind: t.auditLog.actorKind,
				actorId: t.auditLog.actorId,
				action: t.auditLog.action,
				table: t.auditLog.tableName,
				reverted: t.reconcileUndos.reverted,
				leftAlone: t.reconcileUndos.leftAlone,
			})
			.from(t.auditLog)
			.leftJoin(
				t.reconcileUndos,
				and(
					eq(t.auditLog.tableName, "reconcile_runs"),
					eq(t.auditLog.action, "undo"),
					eq(t.reconcileUndos.runId, t.auditLog.recordId),
				),
			)
			.where(auditFilter)
			.orderBy(desc(t.auditLog.at), desc(t.auditLog.id))
			.limit(take),
		showsRuns(area)
			? db
					.select({
						id: t.reconcileRuns.id,
						at: t.reconcileRuns.startedAt,
						outcome: t.reconcileRuns.outcome,
						added: t.reconcileRuns.added,
						updated: t.reconcileRuns.updated,
					})
					.from(t.reconcileRuns)
					.where(runWhere)
					.orderBy(desc(t.reconcileRuns.startedAt), desc(t.reconcileRuns.id))
					.limit(take)
			: Promise.resolve([]),
		db
			.select({ n: sql<number>`count(*)` })
			.from(t.auditLog)
			.where(auditFilter),
		showsRuns(area)
			? db
					.select({ n: sql<number>`count(*)` })
					.from(t.reconcileRuns)
					.where(runWhere)
			: Promise.resolve([{ n: 0 }]),
	]);

	const lines: AuditLineFacts[] = [];
	for (const row of audit) {
		const kind = classifyAuditLine(row.table, row.action);
		if (kind === undefined) continue;
		lines.push({
			id: `audit-${String(row.id).padStart(12, "0")}`,
			at: row.at,
			actor: row.actorKind === "person" ? row.actorId : null,
			...kind,
			...(row.reverted === null || row.leftAlone === null
				? {}
				: { counts: [row.reverted, row.leftAlone] as const }),
		});
	}
	for (const run of runs) {
		const failed = run.outcome !== "ok";
		lines.push({
			id: `run-${run.id}`,
			at: run.at,
			actor: null,
			area: "reconcile",
			verb: failed ? "failed" : "ran",
			noun: "reconcile-run",
			...(failed ? {} : { counts: [run.added, run.updated] as const }),
		});
	}
	// Newest first; the id breaks a tie the same way on every read.
	lines.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
	const total = (auditCount.at(0)?.n ?? 0) + (runCount.at(0)?.n ?? 0);
	const page = lines.slice(skip, skip + AUDIT_PAGE);
	return { lines: page, total, hasMore: lines.length > skip + AUDIT_PAGE };
}
