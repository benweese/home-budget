/**
 * Persisting what core's write plans say, and nothing else. A route re-checks with core on fresh rows
 * (`partnerAdd`, `dashboardAddCharge`, `partnerSaveNote`, `partnerMove`), and only a result that says `write` /
 * `saved` reaches this file. One `db.batch` per write (atomic): the rows, then one audit line that also keeps the
 * answer, so a repeat of the same request id gets the first answer back without writing again.
 *
 * Rules kept here: the owner of a new entry comes from core's plan (the session person, or the note's owner tag),
 * `created_by` is always the session person; rows are inserted (never replaced, the database refuses it) or, for a
 * note, UPDATEd on the one column with a guard on the note it read; nothing is deleted.
 */

import { HOUSEHOLD, type AddPlan, type EnvelopeMove } from "@home-budget/core";
import { and, eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import * as t from "../db/schema.ts";
import type { Db } from "../db/index.ts";
import { moveRow } from "../db/map.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import type { Household } from "./load.ts";

/** The row ids a request id makes. Seed ids carry three digits and request ids at least eight characters, so they never meet. */
export const entryIdFor = (requestId: string): string => `entry-${requestId}`;
export const moveIdFor = (requestId: string): string => `move-${requestId}`;

const stamp = (clock: Clock): string => clock.now.toISOString();

const runBatch = async (db: Db, statements: readonly BatchItem<"sqlite">[]): Promise<void> => {
	const [first, ...rest] = statements;
	if (first !== undefined) await db.batch([first, ...rest]);
};

/**
 * The answer a request id got the first time, or undefined when it has none yet. A request id belongs to the person
 * who made it: someone else's repeat is a 409, never their answer.
 */
export async function replayOf<S extends z.ZodType>(
	db: Db,
	tableName: "entries" | "envelope_moves",
	recordId: string,
	viewer: Viewer,
	answer: S,
): Promise<z.output<S> | undefined> {
	const line = await db
		.select({ after: t.auditLog.after, actorId: t.auditLog.actorId })
		.from(t.auditLog)
		.where(
			and(
				eq(t.auditLog.tableName, tableName),
				eq(t.auditLog.recordId, recordId),
				eq(t.auditLog.action, "create"),
			),
		)
		.get();
	if (line === undefined) return undefined;
	if (line.actorId !== viewer.id) {
		throw new ApiError(409, "conflict", "That request id was already used. Make a new request.");
	}
	let parsed: unknown;
	try {
		parsed = line.after === null ? undefined : JSON.parse(line.after);
	} catch {
		parsed = undefined;
	}
	const stored =
		typeof parsed === "object" && parsed !== null && "answer" in parsed ? parsed.answer : undefined;
	const result = answer.safeParse(stored);
	if (!result.success) {
		throw new ApiError(409, "conflict", "That request id was already used. Make a new request.");
	}
	return result.data;
}

/** What a plan may write, checked against the rows: every envelope exists and the owner is a person or the household. */
export function planProblems(household: Household, plan: AddPlan): string[] {
	const known = new Set(household.envelopes.map((e) => e.id));
	const ids = [
		...plan.entry.parts.map((p) => p.envelopeId),
		...(plan.move === undefined ? [] : [plan.move.from, plan.move.to]),
	];
	const owners = new Set([HOUSEHOLD, ...household.people.map((p) => p.id)]);
	return [
		...(ids.every((id) => known.has(id)) ? [] : ["That envelope isn't available. Reload the page."]),
		...(owners.has(plan.entry.ownerId) ? [] : ["That owner isn't in the household."]),
	];
}

export interface AddWrite {
	readonly requestId: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	readonly plan: AddPlan;
	/** What the person is told: stored with the audit line, so a repeat of the request says the same. */
	readonly answer: unknown;
}

/** Writes an Add it / Add a charge plan: the entry, its parts, the move a pull made, and the audit line. */
export async function persistAdd(db: Db, write: AddWrite): Promise<void> {
	const { requestId, viewer, clock, plan, answer } = write;
	const { entry } = plan;
	const id = entryIdFor(requestId);
	const at = stamp(clock);
	const moveId = plan.move === undefined ? undefined : moveIdFor(requestId);
	const statements: BatchItem<"sqlite">[] = [
		db.insert(t.entries).values({
			id,
			date: entry.date,
			amountCents: entry.amountCents,
			status: entry.status,
			source: "typed",
			confirmed: false,
			note: entry.note,
			owner: entry.ownerId,
			// The session person, whatever the plan or the request said.
			createdBy: viewer.id,
			createdAt: at,
			updatedAt: at,
		}),
		...(entry.parts.length === 0
			? []
			: [
					db.insert(t.entryParts).values(
						entry.parts.map((p, position) => ({
							entryId: id,
							position,
							envelopeId: p.envelopeId,
							cents: p.cents,
						})),
					),
				]),
		...(plan.move === undefined || moveId === undefined
			? []
			: [db.insert(t.envelopeMoves).values(moveRow(sessionMove(plan.move, viewer, clock), moveId, at))]),
		db.insert(t.auditLog).values({
			at,
			actorKind: "person",
			actorId: viewer.id,
			action: "create",
			tableName: "entries",
			recordId: id,
			before: null,
			after: JSON.stringify({ requestId, moveId: moveId ?? null, answer }),
		}),
	];
	await runBatch(db, statements);
}

/** A move made by the person at the keyboard, on the day the server says it is. */
const sessionMove = (move: EnvelopeMove, viewer: Viewer, clock: Clock): EnvelopeMove => ({
	...move,
	by: viewer.id,
	madeOn: clock.today,
});

export interface MoveWrite {
	readonly requestId: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	readonly move: EnvelopeMove;
	readonly answer: unknown;
}

/** Writes a plain move between two envelopes, and its audit line. */
export async function persistMove(db: Db, write: MoveWrite): Promise<void> {
	const { requestId, viewer, clock, move, answer } = write;
	const id = moveIdFor(requestId);
	const at = stamp(clock);
	await runBatch(db, [
		db.insert(t.envelopeMoves).values(moveRow(sessionMove(move, viewer, clock), id, at)),
		db.insert(t.auditLog).values({
			at,
			actorKind: "person",
			actorId: viewer.id,
			action: "create",
			tableName: "envelope_moves",
			recordId: id,
			before: null,
			after: JSON.stringify({ requestId, answer }),
		}),
	]);
}

export interface NoteWrite {
	readonly entryId: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	readonly oldNote: string;
	readonly newNote: string;
}

/**
 * Saves a note: the note column and `updated_at`, nothing else, and only while the entry still holds the note that
 * was read (a person or reconcile may have changed it since). The audit line goes in first and under the same
 * condition, in one batch, so an entry that changed leaves neither. Returns false when it changed. (Plain prepared
 * statements: the audit line is a conditional INSERT ... SELECT, which Drizzle's batch can't express.)
 */
export async function persistNote(d1: D1Database, write: NoteWrite): Promise<boolean> {
	const { entryId, viewer, clock, oldNote, newNote } = write;
	const at = stamp(clock);
	const [, updated] = await d1.batch([
		d1
			.prepare(
				`INSERT INTO audit_log (at, actor_kind, actor_id, action, table_name, record_id, before, after)
				 SELECT ?1, 'person', ?2, 'update', 'entries', ?3, ?4, ?5
				 WHERE EXISTS (SELECT 1 FROM entries WHERE id = ?3 AND note = ?6 AND archived_at IS NULL)`,
			)
			.bind(
				at,
				viewer.id,
				entryId,
				JSON.stringify({ note: oldNote }),
				JSON.stringify({ note: newNote }),
				oldNote,
			),
		d1
			.prepare(
				`UPDATE entries SET note = ?1, updated_at = ?2 WHERE id = ?3 AND note = ?4 AND archived_at IS NULL`,
			)
			.bind(newNote, at, entryId, oldNote),
	]);
	return (updated?.meta.changes ?? 0) > 0;
}
