/**
 * Find and fix on the Lynx Ledger (MR-180): the Admin's search over every line and the one press that puts many lines in one
 * envelope. Core decides (`ledgerSearch`, `bulkFixCheck`); this file loads what the check needs from D1 and writes what its plan
 * says, one line at a time through the same write the single-line fix uses (`persistChange`, MR-141), so each line is guarded by its
 * own `updated_at`, writes its own audit line and keeps its own Undo. A line that changed since it was listed is skipped and counted.
 *
 * A press is idempotent on its request id (the whole answer is stored under it), and each line's own write is stored under
 * `<requestId>.<position>`, so a press that was cut off half way and is sent again counts the lines it already fixed as fixed, not
 * as changed meanwhile. The batch's Undo walks those lines' own Undo rows (so it has the same limits: the person who made the
 * change, the {@link KEEP_MINUTES} minutes the rows are kept, and only while nothing wrote to a line since).
 *
 * D1 allows 100 bound values in one statement, so ids are read in chunks.
 */

import {
	bulkFixCheck,
	bulkFixAnswer,
	bulkUndoSummary,
	LEDGER_AUDIT_NOTES,
	LEDGER_UNDO_GONE,
	type BulkFixRequest,
	type BulkLineResult,
	type LedgerSnapshot,
} from "@home-budget/core";
import {
	ledgerChangeUndoAnswerSchema,
	type BulkFixAnswer,
	type BulkUndoAnswer,
} from "@home-budget/core/wire";
import { inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import {
	envelopeAuditName,
	persistChange,
	readBatchRequest,
	replayLedger,
	saveBatchRequest,
	undoIdFor,
	undoLedgerChange,
	type EntryRow,
	type PartRow,
} from "./ledger-writes.ts";
import type { Household } from "./load.ts";
import type { Privacy } from "./privacy.ts";

/** D1 binds at most 100 values to a statement. */
const CHUNK = 90;

const chunks = <T>(list: readonly T[]): T[][] =>
	Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, (i + 1) * CHUNK));

/** The line's own request id inside a batch: stable for the same press, so a resend finds what it already did. */
export const lineRequestId = (requestId: string, position: number): string =>
	`${requestId}.${String(position)}`;

/** The entries' rows and parts, as they are now (one read per chunk of ids). */
async function loadRows(
	db: Db,
	ids: readonly string[],
): Promise<Map<string, { readonly row: EntryRow; readonly parts: readonly PartRow[] }>> {
	const found = new Map<string, { row: EntryRow; parts: PartRow[] }>();
	for (const part of chunks(ids)) {
		const [rows, parts] = await db.batch([
			db.select().from(t.entries).where(inArray(t.entries.id, part)),
			db
				.select()
				.from(t.entryParts)
				.where(inArray(t.entryParts.entryId, part))
				.orderBy(t.entryParts.position),
		]);
		for (const row of rows) found.set(row.id, { row, parts: [] });
		for (const p of parts) found.get(p.entryId)?.parts.push(p);
	}
	return found;
}

/** How many audit lines each entry has: a line's Undo is good only while this is what it was right after the change. */
async function auditCounts(db: Db, ids: readonly string[]): Promise<Map<string, number>> {
	const counts = new Map<string, number>();
	for (const part of chunks(ids)) {
		const rows = await db
			.select({ id: t.auditLog.recordId, n: sql<number>`count(*)` })
			.from(t.auditLog)
			.where(sql`${t.auditLog.tableName} = 'entries' AND ${inArray(t.auditLog.recordId, part)}`)
			.groupBy(t.auditLog.recordId);
		for (const row of rows) counts.set(row.id, row.n);
	}
	return counts;
}

/** The line requests this person already wrote (a press sent again after it was cut off). */
async function writtenKeys(db: Db, viewer: Viewer, keys: readonly string[]): Promise<Set<string>> {
	const done = new Set<string>();
	for (const part of chunks(keys)) {
		const rows = await db
			.select({ key: t.ledgerWork.key, actorId: t.ledgerWork.actorId })
			.from(t.ledgerWork)
			.where(
				inArray(
					t.ledgerWork.key,
					part.map((k) => `request:${k}`),
				),
			);
		for (const row of rows) if (row.actorId === viewer.id) done.add(row.key.slice("request:".length));
	}
	return done;
}

const batchAnswer = z.object({ undoIds: z.array(z.string()) });

/** What the line is called in the admin's own list: the note, or a word when it is gone. */
const nameOf = (snapshot: LedgerSnapshot, id: string): string =>
	snapshot.ledger.entries.find((e) => e.id === id)?.note.trim() || "(no name)";

/** One press of Fix them (Admin only, MR-180): the envelope to put the picked lines in. */
export interface BulkInput {
	readonly requestId: string;
	readonly envelopeId: string;
	readonly lines: BulkFixRequest["lines"];
}

/**
 * One press of Fix them. `snapshot` is the Admin's own ledger snapshot with the whole history (`whole`), `household` the rows it was
 * made from, `privacy` hides what the Admin may not see. Returns the answer to send (and stores it under the request id).
 */
export async function bulkFix(
	db: Db,
	args: {
		readonly viewer: Viewer;
		readonly clock: Clock;
		readonly body: BulkInput;
		readonly snapshot: LedgerSnapshot;
		readonly household: Household;
		readonly privacy: Privacy;
	},
): Promise<BulkFixAnswer> {
	const { viewer, clock, body, snapshot, household, privacy } = args;
	const { requestId } = body;
	// A line the Admin may not see is not there for them: it is never even named to the check.
	const stamps = new Map(
		household.entries.filter((e) => !hiddenFrom(privacy, e)).map((e) => [e.id, e.updatedAt] as const),
	);
	const checked = bulkFixCheck(snapshot, body, stamps, clock.now);
	if (!checked.ok) return { ok: false, message: checked.message };
	const { plan } = checked;
	const positioned = plan.outcomes.map((o, position) => ({ o, position }));
	const fixes = positioned.filter((p) => p.o.kind === "fix");
	const ids = fixes.map((f) => f.o.id);
	const [rows, counts, already] = await Promise.all([
		loadRows(db, ids),
		auditCounts(db, ids),
		// A line this press already fixed (it was cut off and sent again) reads as "already there" now, or as changed (its own
		// write moved its version past the one the page listed): asked about for EVERY position, before the version check.
		writtenKeys(
			db,
			viewer,
			positioned.map((p) => lineRequestId(requestId, p.position)),
		),
	]);
	const results = new Map<string, BulkLineResult>();
	const undoIds: string[] = [];
	for (const { o, position } of positioned) {
		const lineId = lineRequestId(requestId, position);
		const written = already.has(lineId);
		// A line this press wrote skips the version check (its version has moved on because of the press itself) and is fixed.
		if (written && (o.kind !== "skip" || o.why === "stale")) {
			results.set(o.id, "fixed");
			undoIds.push(undoIdFor(lineId));
		} else if (o.kind === "skip") results.set(o.id, o.why);
		else if (o.kind === "same") results.set(o.id, "same");
	}
	for (const { o, position } of fixes) {
		if (o.kind !== "fix") continue;
		const lineId = lineRequestId(requestId, position);
		if (results.has(o.id)) continue;
		const before = rows.get(o.id);
		if (before === undefined || before.row.archivedAt !== null) {
			results.set(o.id, "gone");
			continue;
		}
		// The check ran on the rows read at the start: the line must be exactly as it was listed and as it was read then.
		if (before.row.updatedAt !== stamps.get(o.id)) {
			results.set(o.id, "stale");
			continue;
		}
		const answer = {
			ok: true as const,
			plan: { write: o.write, confirmation: "", undone: o.undone, undoName: "" },
			undoId: undoIdFor(lineId),
		};
		const done = await persistChange(db, {
			requestId: lineId,
			viewer,
			clock,
			before,
			write: o.write,
			auditWords: LEDGER_AUDIT_NOTES.bulkFix,
			auditStates: {
				before: { envelope: envelopeAuditName(household, before.parts) },
				after: { envelope: envelopeAuditName(household, o.write.parts), note: "same" },
			},
			undone: o.undone,
			answer,
			// The request row's kind is only a label that stops a request id being reused for another sort of change; a line's own
			// row here shares the "private" kind (the change that sets an envelope on a locked line), whichever the page called it.
			kind: "private",
			undoId: answer.undoId,
			auditBefore: counts.get(o.id) ?? 0,
		});
		results.set(o.id, done ? "fixed" : "stale");
		if (done) undoIds.push(answer.undoId);
	}
	const answer = bulkFixAnswer({
		batchId: requestId,
		plan,
		results,
		nameOf: (id) => nameOf(snapshot, id),
	});
	await saveBatchRequest(db, { requestId, kind: "bulk-fix", viewer, clock, answer: { ...answer, undoIds } });
	return answer;
}

/** Whether the viewer may not see what this entry says: someone else's Private line, a hidden envelope, or its tag in the note. */
export const hiddenFrom = (
	privacy: Privacy,
	entry: {
		readonly id: string;
		readonly note: string;
		readonly parts: readonly { readonly envelopeId: string }[];
	},
): boolean =>
	privacy.entryHidden(entry.id) ||
	entry.parts.some((p) => privacy.hides(p.envelopeId)) ||
	privacy.note(entry.note) !== entry.note;

/**
 * The Undo of a whole batch: every line's own Undo, in order. A line that changed after the fix, or whose Undo ran out, is counted
 * and left as it is. Only the person who made the batch can undo it.
 */
export async function bulkUndo(
	db: Db,
	args: {
		readonly viewer: Viewer;
		readonly clock: Clock;
		readonly requestId: string;
		readonly batchId: string;
	},
): Promise<BulkUndoAnswer> {
	const { viewer, clock, requestId, batchId } = args;
	const stored = batchAnswer.safeParse(await readBatchRequest(db, batchId, "bulk-fix", viewer, clock));
	if (!stored.success) return { kind: "refused", message: LEDGER_UNDO_GONE };
	let undone = 0;
	let refused = 0;
	// An Undo that was cut off and sent again: the lines it already answered (undone, or refused) answer the same, from their own
	// request rows (as the single-line route does), so what went back counts as undone and nothing is asked twice. One read finds
	// which lines have an answer; only those are replayed.
	const answered = await writtenKeys(
		db,
		viewer,
		stored.data.undoIds.map((_, position) => lineRequestId(requestId, position)),
	);
	for (const [position, undoId] of stored.data.undoIds.entries()) {
		const lineId = lineRequestId(requestId, position);
		const result =
			(answered.has(lineId)
				? await replayLedger(db, lineId, "undo", viewer, clock, ledgerChangeUndoAnswerSchema)
				: undefined) ?? (await undoLedgerChange(db, { undoId, requestId: lineId, viewer, clock }));
		if (result.kind === "undone") undone += 1;
		else refused += 1;
	}
	const answer: BulkUndoAnswer = {
		kind: "undone",
		undone,
		refused,
		message: bulkUndoSummary(undone, refused),
	};
	await saveBatchRequest(db, { requestId, kind: "bulk-undo", viewer, clock, answer });
	return answer;
}
