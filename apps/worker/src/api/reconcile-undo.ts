/**
 * "Undo the last reconcile" (MR-370, MR-371): reading what can be taken back, and taking it back.
 *
 * Core decides (`planUndo`: which run, which lines are still untouched); this file loads the facts and writes. The write is one
 * `db.batch` made only of SQL that decides again for itself, so a person's edit, a later pull or a second press between the read and
 * the write can't be overwritten: every statement is guarded on "this run has no undo yet and no newer live run wrote anything", and
 * on each line still carrying the run's own `updated_at`. What the batch did is then read back, never assumed.
 *
 * - **Adds** are archived (`archived_at`), never deleted, so the record keeps them. **Changes** get the columns a pull writes back as
 *   they were (`reconcile_changes.before_json`), and the roll state too, but only where it is still what the run left (`rollAfter`: a
 *   later quiet run may have rewritten it). A line's display position is put back only if it has none now. A write that only touched
 *   a roll state (no change to the entry) is neither recorded nor undone.
 * - **Every row is settled:** `reverted`, or `edited` (touched since) or `gone` (already removed). A row marked `reverted` for an added
 *   line is what keeps the bank line from being added again by the next pull (`skippedBankLines`).
 * - **Audit:** one line for the undo (`reconcile_runs`, `undo`, who and when, the counts), and one `reconcile-undo` line per entry
 *   (the run id only: no amount, note or bank text).
 * - **The run is named by the press** (`runId`, the one the admin was asked about). Any other newest run is a `stale` refusal that
 *   writes nothing, so a pull that wrote after the page was read is never undone unseen.
 * - **Idempotent on `requestId`:** the undo row is keyed by the run and by the request id; a repeat by the same person gets the first
 *   answer, another person's repeat is a 409. A repeat that is already past the first check writes no second audit line.
 */

import {
	planUndo,
	undoDoneWords,
	undoTarget,
	UNDO_NONE_WORDS,
	UNDO_STALE_WORDS,
	type UndoChangeFacts,
	type UndoEntryNow,
	type UndoPlan,
	type UndoRunFacts,
} from "@home-budget/core";
import type { ReconcileUndoResult } from "@home-budget/core/wire";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";

const ID_CHUNK = 90;

/** The audit action each entry an undo touched gets. The history leaves these out: the undo has its own line. */
export const UNDO_ENTRY_ACTION = "reconcile-undo";

/** What the Reconcile page can offer to undo, and which runs already were (MR-370). */
export interface LoadedUndo {
	readonly plan: UndoPlan;
	/** The runs that were undone, by run id (for the history's "Undone <when>."). */
	readonly undoneAt: ReadonlyMap<string, string>;
}

type RunRow = typeof t.reconcileRuns.$inferSelect;

const factsOf = (r: RunRow): UndoRunFacts => ({
	id: r.id,
	startedAt: r.startedAt,
	mode: r.mode,
	outcome: r.outcome,
	added: r.added,
	updated: r.updated,
});

/**
 * What an undo would do right now, from the database. `runs` are every run (the Reconcile read has them already). Only the target
 * run's rows are read (its id comes from the same core function the plan uses), and `planUndo` runs once.
 */
export async function loadUndo(db: Db, runs: readonly RunRow[]): Promise<LoadedUndo> {
	const facts = runs.map(factsOf);
	const target = undoTarget(facts);
	const [undos, rows] = await db.batch([
		db.select().from(t.reconcileUndos),
		db
			.select()
			.from(t.reconcileChanges)
			// No target: no run id matches, so nothing is read.
			.where(eq(t.reconcileChanges.runId, target?.id ?? "")),
	]);
	const undone = new Map(
		undos.map((u) => [u.runId, { at: u.at, reverted: u.reverted, leftAlone: u.leftAlone }]),
	);
	const undoneAt = new Map(undos.map((u) => [u.runId, u.at]));
	const changes: (UndoChangeFacts & { runId: string })[] = rows.map((r) => ({
		runId: r.runId,
		entryId: r.entryId,
		kind: r.kind,
		undone: r.undone,
	}));
	const entries = new Map<string, UndoEntryNow>();
	const ids = rows.map((r) => r.entryId);
	for (let at = 0; at < ids.length; at += ID_CHUNK) {
		const found = await db
			.select({ id: t.entries.id, archivedAt: t.entries.archivedAt, updatedAt: t.entries.updatedAt })
			.from(t.entries)
			.where(inArray(t.entries.id, ids.slice(at, at + ID_CHUNK)));
		for (const e of found) entries.set(e.id, { archived: e.archivedAt !== null, updatedAt: e.updatedAt });
	}
	// Only the target's rows were read, so a run with rows is a run that was recorded.
	const recorded = new Set(rows.map((r) => r.runId));
	return { plan: planUndo({ runs: facts, recorded, undone, changes, entries }), undoneAt };
}

const REFUSED_ALREADY = "That run was already undone.";

/** What the answer says for a run that has an undo row: the counts come from what the rows say happened. */
async function answerFor(db: Db, runId: string, reverted: number): Promise<ReconcileUndoResult> {
	const rows = await db
		.select({ undone: t.reconcileChanges.undone })
		.from(t.reconcileChanges)
		.where(eq(t.reconcileChanges.runId, runId));
	const leftEdited = rows.filter((r) => r.undone === "edited").length;
	const leftGone = rows.filter((r) => r.undone === "gone").length;
	return {
		kind: "done",
		reverted,
		leftEdited,
		leftGone,
		message: undoDoneWords(reverted, leftEdited, leftGone),
	};
}

/**
 * The statements of one undo of `runId` (stamped `stamp`) by `person` at `at`. All of them are guarded on the run having no undo
 * and no newer live run having written anything; they are listed in the order that makes each one's guard true for the next.
 */
export function undoStatements(
	db: Db,
	args: { runId: string; stamp: string; at: string; person: string; requestId: string },
): [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] {
	const { runId, stamp, at, person, requestId } = args;
	const guard = sql`NOT EXISTS (SELECT 1 FROM reconcile_undos WHERE run_id = ${runId})
		AND NOT EXISTS (SELECT 1 FROM reconcile_runs r WHERE r.mode = 'live' AND r.outcome = 'ok' AND r.added + r.updated > 0
			AND (r.started_at > ${stamp} OR (r.started_at = ${stamp} AND r.id < ${runId})))`;
	const rowsOf = (kind: "added" | "changed") =>
		sql`SELECT entry_id FROM reconcile_changes WHERE run_id = ${runId} AND kind = ${kind} AND undone IS NULL`;
	const before = (key: string) =>
		sql`(SELECT json_extract(c.before_json, ${`$.${key}`}) FROM reconcile_changes c WHERE c.run_id = ${runId} AND c.entry_id = ${t.entries.id})`;
	const untouched = sql`${t.entries.archivedAt} IS NULL AND ${t.entries.updatedAt} = ${stamp}`;
	const landed = (kind: "added" | "changed") =>
		kind === "added"
			? sql`EXISTS (SELECT 1 FROM entries e WHERE e.id = reconcile_changes.entry_id AND e.archived_at = ${at})`
			: sql`EXISTS (SELECT 1 FROM entries e WHERE e.id = reconcile_changes.entry_id AND e.archived_at IS NULL AND e.updated_at = ${at})`;
	const mark = (result: "reverted" | "gone" | "edited", also: ReturnType<typeof sql>) =>
		db
			.update(t.reconcileChanges)
			.set({ undone: result })
			.where(
				and(eq(t.reconcileChanges.runId, runId), sql`${t.reconcileChanges.undone} IS NULL`, also, guard),
			);
	const revertedChanged = sql`SELECT entry_id FROM reconcile_changes WHERE run_id = ${runId} AND kind = 'changed' AND undone = 'reverted'`;
	return [
		// 1. Lines the run added: archived (they stay in the record).
		db
			.update(t.entries)
			.set({ archivedAt: at, updatedAt: at })
			.where(and(sql`${t.entries.id} IN (${rowsOf("added")})`, untouched, guard)),
		mark("reverted", landed("added")),
		// 2. Lines the run changed: the columns it wrote, as they were.
		db
			.update(t.entries)
			.set({
				date: before("date"),
				amountCents: before("amountCents"),
				previousAmountCents: before("previousAmountCents"),
				status: before("status"),
				confirmed: before("confirmed"),
				unlocked: before("unlocked"),
				postedOn: before("postedOn"),
				owner: before("owner"),
				sortOrder: sql`COALESCE(${t.entries.sortOrder}, ${before("sortOrder")})`,
				expectedFinalCents: before("expectedFinalCents"),
				updatedAt: at,
			})
			.where(and(sql`${t.entries.id} IN (${rowsOf("changed")})`, untouched, guard)),
		mark("reverted", landed("changed")),
		// 3. Their roll state: set back, or made empty when the entry had none (an empty one reads as none).
		db
			.update(t.rollState)
			.set({
				origin: sql`(SELECT json_extract(c.before_json, '$.roll.origin') FROM reconcile_changes c WHERE c.run_id = ${runId} AND c.entry_id = ${t.rollState.entryId})`,
				vanishedOn: sql`(SELECT json_extract(c.before_json, '$.roll.vanishedOn') FROM reconcile_changes c WHERE c.run_id = ${runId} AND c.entry_id = ${t.rollState.entryId})`,
			})
			.where(
				and(
					sql`${t.rollState.entryId} IN (${revertedChanged})`,
					// Only where the roll state is still what the run left: a later quiet run may have rewritten it.
					sql`EXISTS (SELECT 1 FROM reconcile_changes c WHERE c.run_id = ${runId} AND c.entry_id = ${t.rollState.entryId}
						AND json_extract(c.before_json, '$.rollAfter') IS NOT NULL
						AND json_extract(c.before_json, '$.rollAfter.origin') IS ${t.rollState.origin}
						AND json_extract(c.before_json, '$.rollAfter.vanishedOn') IS ${t.rollState.vanishedOn})`,
					guard,
				),
			),
		db.insert(t.rollState).select(
			sql`SELECT c.entry_id, json_extract(c.before_json, '$.roll.origin'), json_extract(c.before_json, '$.roll.vanishedOn')
				FROM reconcile_changes c
				WHERE c.run_id = ${runId} AND c.kind = 'changed' AND c.undone = 'reverted'
					AND json_extract(c.before_json, '$.roll') IS NOT NULL
					AND NOT EXISTS (SELECT 1 FROM roll_state r WHERE r.entry_id = c.entry_id) AND ${guard}`,
		),
		// 4. Every other row is settled: already removed, or touched since.
		mark(
			"gone",
			sql`NOT EXISTS (SELECT 1 FROM entries e WHERE e.id = reconcile_changes.entry_id AND e.archived_at IS NULL)`,
		),
		mark("edited", sql`1 = 1`),
		// An envelope part the run moved with the amount goes back with it, if it is still what the run left.
		db
			.update(t.entryParts)
			.set({
				cents: sql`(SELECT json_extract(c.before_json, '$.part.was') FROM reconcile_changes c
					WHERE c.run_id = ${runId} AND c.entry_id = ${t.entryParts.entryId})`,
			})
			.where(
				and(
					sql`${t.entryParts.entryId} IN (${revertedChanged})`,
					sql`${t.entryParts.cents} = (SELECT json_extract(c.before_json, '$.part.now') FROM reconcile_changes c
						WHERE c.run_id = ${runId} AND c.entry_id = ${t.entryParts.entryId})`,
					guard,
				),
			),
		// What this run paired on the lines just taken back is forgotten, so the next pull matches them afresh (MR-499).
		db
			.delete(t.bankLinks)
			.where(
				and(
					eq(t.bankLinks.runId, runId),
					sql`${t.bankLinks.entryId} IN (SELECT entry_id FROM reconcile_changes WHERE run_id = ${runId} AND undone = 'reverted')`,
					guard,
				),
			),
		// 5. The undo itself, with the counts the rows say, then its audit lines.
		db.insert(t.reconcileUndos).select(
			sql`SELECT ${runId}, ${requestId}, ${person}, ${at},
					(SELECT count(*) FROM reconcile_changes WHERE run_id = ${runId} AND undone = 'reverted'),
					(SELECT count(*) FROM reconcile_changes WHERE run_id = ${runId} AND undone IN ('edited', 'gone'))
				WHERE ${guard}`,
		),
		db.insert(t.auditLog).select(
			sql`SELECT NULL, u.at, 'person', u.person_id, 'undo', 'reconcile_runs', u.run_id, NULL,
					json_object('requestId', u.request_id, 'reverted', u.reverted, 'leftAlone', u.left_alone), NULL
				FROM reconcile_undos u WHERE u.run_id = ${runId}
					AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.action = 'undo' AND a.table_name = 'reconcile_runs' AND a.record_id = u.run_id)`,
		),
		db.insert(t.auditLog).select(
			sql`SELECT NULL, u.at, 'person', u.person_id, ${UNDO_ENTRY_ACTION}, 'entries', c.entry_id, NULL,
					json_object('undoOf', c.run_id), NULL
				FROM reconcile_changes c JOIN reconcile_undos u ON u.run_id = c.run_id
				WHERE c.run_id = ${runId} AND c.undone = 'reverted'
					AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.action = ${UNDO_ENTRY_ACTION} AND a.table_name = 'entries'
						AND a.record_id = c.entry_id AND json_extract(a.after, '$.undoOf') = c.run_id)`,
		),
	];
}

/**
 * One press of "Undo the last reconcile" by `viewer` (an Admin: the route checks), for the run the admin was asked about (`runId`).
 * `runId` is not part of the idempotency key: a repeat of the press is answered from its first undo whatever it names.
 */
export async function undoLastReconcile(
	db: Db,
	viewer: Viewer,
	clock: Clock,
	requestId: string,
	runId: string,
): Promise<ReconcileUndoResult> {
	// A repeat of this very press: the answer it got, by the same person only.
	const first = await db
		.select()
		.from(t.reconcileUndos)
		.where(eq(t.reconcileUndos.requestId, requestId))
		.get();
	if (first !== undefined) {
		if (first.personId !== viewer.id) {
			throw new ApiError(409, "conflict", "That request id was already used. Make a new request.");
		}
		return answerFor(db, first.runId, first.reverted);
	}
	const runs = await db.select().from(t.reconcileRuns);
	const { plan } = await loadUndo(db, runs);
	const { offer } = plan;
	// The press is for the run the question named. Another one is the newest now (a pull wrote since the page was read).
	if (plan.runId !== undefined && plan.runId !== runId) {
		return { kind: "refused", reason: "stale", message: UNDO_STALE_WORDS };
	}
	if (offer.kind === "undone") return { kind: "refused", reason: "already", message: REFUSED_ALREADY };
	if (offer.kind === "none")
		return { kind: "refused", reason: "nothing", message: UNDO_NONE_WORDS[offer.reason] };
	if (plan.runId === undefined || plan.stamp === undefined) {
		return { kind: "refused", reason: "nothing", message: UNDO_NONE_WORDS.never };
	}
	await db.batch(
		undoStatements(db, {
			runId: plan.runId,
			stamp: plan.stamp,
			at: clock.now.toISOString(),
			person: viewer.id,
			requestId,
		}),
	);
	const done = await db.select().from(t.reconcileUndos).where(eq(t.reconcileUndos.runId, plan.runId)).get();
	// Nothing was written when a newer run or a second press got there first.
	if (done === undefined) return { kind: "refused", reason: "stale", message: UNDO_STALE_WORDS };
	if (done.requestId !== requestId) return { kind: "refused", reason: "already", message: REFUSED_ALREADY };
	return answerFor(db, plan.runId, done.reverted);
}
