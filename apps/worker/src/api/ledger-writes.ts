/**
 * What the Lynx Ledger writes: an add, an edit, a Private change, a Remove and the Undo of each. Like `writes.ts`, core
 * decides (`ledgerAddCheck`, `ledgerEditCheck`, `ledgerPrivateCheck`, `ledgerRemoveCheck`) and this file persists exactly
 * what its plan says, in one `db.batch`. Every statement after the first is conditional on the entry still being as it
 * was read (its `updated_at`), so a change that lost a race leaves nothing behind, not even its audit line.
 *
 * Remove is a real delete (ADR 0020): the rows go (the database lets a Planned, Charged or Pending entry the bank has not
 * confirmed go, and nothing else). The audit line says only that a change happened, in fixed words (`LEDGER_AUDIT_NOTES`): never an
 * amount, a description or a name.
 *
 * The two kinds of short-lived rows live in `ledger_work` (never history, purged here on every write):
 *   - `request:<requestId>`: the answer the request got, so a retry writes once.
 *   - `undo:<undoId>`: the entry as it was, for the Undo that is good right after a change. Gone as soon as it is used.
 *     This is the only copy of a removed transaction, and only the person who made the change may use it.
 * Both words and copies are kept {@link KEEP_MINUTES} minutes, whatever they hold (an answer's words name the transaction), then
 * the next ledger write wipes them.
 * Undo is good only while nothing has written to the entry since: the entry's audit lines are counted when the change is
 * saved, and the count has to be the same when Undo is pressed.
 */

import {
	canUndo,
	LEDGER_AUDIT_NOTES,
	LINE_NOTE_WORDS,
	LEDGER_REORDERED,
	LEDGER_UNDO_GONE,
	LEDGER_UNDO_STALE,
	type LedgerEntryWrite,
	type OccurrencePlan,
} from "@home-budget/core";
import { and, count, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { z } from "zod";
import type { Db } from "../db/index.ts";
import { ENTRY_SOURCES, ENTRY_STATUSES, MOVEMENT_KINDS, type MovementKind } from "../db/enums.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import type { Household } from "./load.ts";
import { ApiError } from "./errors.ts";

/** A stored entry as the Ledger writes read and restore it. */
export type EntryRow = typeof t.entries.$inferSelect;
/** One stored envelope split of an entry. */
export type PartRow = typeof t.entryParts.$inferSelect;

/**
 * Why nobody but the person who ticked Private may take a Private transaction back: the verdict a stranger gets for any
 * transaction ("not yours"), so it says nothing about the transaction.
 */
export const notYours = (): Extract<ReturnType<typeof canUndo>, { readonly ok: false }> => {
	const verdict = canUndo(undefined, { id: "nobody", role: "member" });
	if (verdict.ok) throw new Error("A stranger may not undo");
	return verdict;
};

/** How long the Undo of a change, and the answer to a request id (for a retry), are kept. */
export const KEEP_MINUTES = 30;

/** A request id for an Undo's own row is made from the request that made the change. */
export const undoIdFor = (requestId: string): string => `undo-${requestId}`;

const requestKey = (requestId: string): string => `request:${requestId}`;
const undoKey = (undoId: string): string => `undo:${undoId}`;

/** What the three kinds of change are called in a stored request, so an id can't be reused for another kind. */
export type LedgerRequestKind =
	| "add"
	| "borrow"
	| "edit"
	| "private"
	| "remove"
	| "undo-add"
	| "undo"
	| "reorder"
	| "note"
	| "occurrence-edit"
	| "occurrence-skip"
	| "occurrence-restore"
	| "unlock"
	| "relock"
	| "bulk-fix"
	| "bulk-undo";

const USED = "That request id was already used. Make a new request.";
const USED_OTHER = "That request id was already used for another change. Make a new request.";

const stamp = (clock: Clock): string => clock.now.toISOString();

/** Whether a short-lived row is still inside its {@link KEEP_MINUTES}: one the next write has not wiped yet is not kept past its time. */
const isKept = (createdAt: string, clock: Clock): boolean =>
	Date.parse(createdAt) >= clock.now.getTime() - KEEP_MINUTES * 60_000;

const runBatch = async (db: Db, statements: readonly BatchItem<"sqlite">[]): Promise<void> => {
	const [first, ...rest] = statements;
	if (first !== undefined) await db.batch([first, ...rest]);
};

/** Runs the statements as one atomic batch and returns what the last one answered (a `returning` list). */
const batchLast = async (db: Db, statements: readonly BatchItem<"sqlite">[]): Promise<readonly unknown[]> => {
	const [first, ...rest] = statements;
	if (first === undefined) return [];
	const results: readonly unknown[] = await db.batch([first, ...rest]);
	const last = z.array(z.unknown()).safeParse(results.at(-1));
	return last.success ? last.data : [];
};

const storedRequest = z.object({ kind: z.string(), answer: z.unknown() });

/**
 * The answer a request id got the first time, or undefined when it has none. A request id belongs to the person who made
 * it and to one kind of change: anyone else's repeat, or another kind, is a 409. The same person's repeat gets the FIRST
 * answer whatever the new body says (a retry of one press is the same press; an edited form makes a new id).
 */
export async function replayLedger<S extends z.ZodType>(
	db: Db,
	requestId: string,
	kind: LedgerRequestKind,
	viewer: Viewer,
	clock: Clock,
	answer: S,
): Promise<z.output<S> | undefined> {
	const row = await db
		.select({
			actorId: t.ledgerWork.actorId,
			payload: t.ledgerWork.payload,
			createdAt: t.ledgerWork.createdAt,
		})
		.from(t.ledgerWork)
		.where(eq(t.ledgerWork.key, requestKey(requestId)))
		.get();
	if (row === undefined || !isKept(row.createdAt, clock)) return undefined;
	if (row.actorId !== viewer.id) throw new ApiError(409, "conflict", USED);
	let parsed: z.infer<typeof storedRequest> | undefined;
	try {
		const read = storedRequest.safeParse(JSON.parse(row.payload));
		parsed = read.success ? read.data : undefined;
	} catch {
		parsed = undefined;
	}
	if (parsed === undefined) throw new ApiError(409, "conflict", USED);
	if (parsed.kind !== kind) throw new ApiError(409, "conflict", USED_OTHER);
	const result = answer.safeParse(parsed.answer);
	if (!result.success) throw new ApiError(409, "conflict", USED);
	return result.data;
}

/** True when a request id was already used by any other write route (an add of Partner's page, a move). */
export async function usedElsewhere(db: Db, requestId: string): Promise<boolean> {
	const line = await db
		.select({ id: t.auditLog.id })
		.from(t.auditLog)
		.where(
			and(
				sql`${t.auditLog.tableName} IN ('entries', 'envelope_moves')`,
				sql`${t.auditLog.recordId} IN (${`entry-${requestId}`}, ${`move-${requestId}`})`,
			),
		)
		.get();
	return line !== undefined;
}

/** How many audit lines an entry has: Undo is good only while this is what it was right after the change. */
export async function auditCountOf(db: Db, entryId: string): Promise<number> {
	const row = await db
		.select({ n: count() })
		.from(t.auditLog)
		.where(and(eq(t.auditLog.tableName, "entries"), eq(t.auditLog.recordId, entryId)))
		.get();
	return row?.n ?? 0;
}

/** An envelope as the audit line names it: its tag, or "none", "split" or "private" (a private envelope's tag is not the log's to keep). */
export function envelopeAuditName(
	household: Household,
	parts: readonly { readonly envelopeId: string }[],
): string {
	if (parts.length === 0) return "none";
	if (parts.length > 1) return "split";
	const envelope = household.envelopes.find((e) => e.id === parts.at(0)?.envelopeId);
	return envelope === undefined ? "unknown" : envelope.private ? "private" : envelope.tag;
}

/**
 * Stores the answer of a whole batch (a bulk fix or its undo) under its request id, so a retry gets the same words. `answer` may
 * carry more than the page is told (the undo ids of a bulk fix): the replay parses it with the page's own schema, which drops them.
 */
export async function saveBatchRequest(
	db: Db,
	args: {
		readonly requestId: string;
		readonly kind: "bulk-fix" | "bulk-undo";
		readonly viewer: Viewer;
		readonly clock: Clock;
		readonly answer: unknown;
	},
): Promise<void> {
	const { requestId, kind, viewer, clock, answer } = args;
	await runBatch(db, [
		purge(db, clock),
		requestRow(db, { requestId, kind, viewer, entryId: "batch", answer, at: stamp(clock) }, sql`1`),
	]);
}

/** The stored answer of a batch the viewer made and that is still kept, whole (with what the page isn't told); none otherwise. */
export async function readBatchRequest(
	db: Db,
	requestId: string,
	kind: "bulk-fix",
	viewer: Viewer,
	clock: Clock,
): Promise<unknown> {
	const row = await db
		.select({
			actorId: t.ledgerWork.actorId,
			payload: t.ledgerWork.payload,
			createdAt: t.ledgerWork.createdAt,
		})
		.from(t.ledgerWork)
		.where(eq(t.ledgerWork.key, requestKey(requestId)))
		.get();
	if (row === undefined || row.actorId !== viewer.id || !isKept(row.createdAt, clock)) return undefined;
	const read = storedRequest.safeParse(safeJson(row.payload));
	return read.success && read.data.kind === kind ? read.data.answer : undefined;
}

/** The entry's row and parts, as they are now (archived or not), or undefined when there is none. */
export async function loadEntry(
	db: Db,
	entryId: string,
): Promise<{ readonly row: EntryRow; readonly parts: readonly PartRow[] } | undefined> {
	const [rows, parts] = await db.batch([
		db.select().from(t.entries).where(eq(t.entries.id, entryId)),
		db.select().from(t.entryParts).where(eq(t.entryParts.entryId, entryId)).orderBy(t.entryParts.position),
	]);
	const row = rows.at(0);
	return row === undefined ? undefined : { row, parts };
}

// ---------------------------------------------------------------------------------------------------------------
// Statements shared by the writes

/** Short-lived rows past their time go, on every ledger write. */
const purge = (db: Db, clock: Clock): BatchItem<"sqlite"> => {
	const before = new Date(clock.now.getTime() - KEEP_MINUTES * 60_000).toISOString();
	return db.delete(t.ledgerWork).where(sql`${t.ledgerWork.createdAt} < ${before}`);
};

/** The entry is still as it was read: not changed since, not archived. */
const stillSql = (entryId: string, updatedAt: string) =>
	sql`EXISTS (SELECT 1 FROM entries WHERE id = ${entryId} AND updated_at = ${updatedAt} AND archived_at IS NULL)`;

/**
 * One audit line, written under `when` (an SQL condition) so a lost race leaves none. The words only: never what the entry held.
 * An unlock or a lock again also says what the lock was `before` and is `after`, in the log's own columns (still no amount).
 */
const auditLine = (
	db: Db,
	args: {
		at: string;
		actorId: string;
		action: string;
		entryId: string;
		words: string;
		before?: Readonly<Record<string, string>>;
		after?: Readonly<Record<string, string>>;
	},
	when: ReturnType<typeof sql>,
): BatchItem<"sqlite"> =>
	db.insert(t.auditLog).select(
		sql`SELECT NULL, ${args.at}, 'person', ${args.actorId}, ${args.action}, 'entries', ${args.entryId},
			${args.before === undefined ? null : JSON.stringify(args.before)},
			${JSON.stringify({ ...args.after, what: args.words })}, NULL WHERE ${when}`,
	);

/** A short-lived row, written under `when`. */
const workRow = (
	db: Db,
	args: {
		key: string;
		kind: "request" | "undo";
		actorId: string;
		entryId: string;
		payload: unknown;
		auditCount: number;
		at: string;
	},
	when: ReturnType<typeof sql>,
): BatchItem<"sqlite"> =>
	db.insert(t.ledgerWork).select(
		sql`SELECT ${args.key}, ${args.kind}, ${args.actorId}, ${args.entryId}, ${JSON.stringify(args.payload)},
			${args.auditCount}, ${args.at} WHERE ${when}`,
	);

const requestRow = (
	db: Db,
	args: {
		requestId: string;
		kind: LedgerRequestKind;
		viewer: Viewer;
		entryId: string;
		answer: unknown;
		at: string;
	},
	when: ReturnType<typeof sql>,
): BatchItem<"sqlite"> =>
	workRow(
		db,
		{
			key: requestKey(args.requestId),
			kind: "request",
			actorId: args.viewer.id,
			entryId: args.entryId,
			payload: { kind: args.kind, answer: args.answer },
			auditCount: 0,
			at: args.at,
		},
		when,
	);

/** The parts of an entry, written under `when` (one statement per part: a few at most). */
const partRows = (
	db: Db,
	entryId: string,
	parts: readonly { readonly envelopeId: string; readonly cents: number }[],
	when: ReturnType<typeof sql>,
): BatchItem<"sqlite">[] =>
	parts.map((p, position) =>
		db
			.insert(t.entryParts)
			.select(sql`SELECT ${entryId}, ${position}, ${p.envelopeId}, ${p.cents} WHERE ${when}`),
	);

/** The Undo copy of an entry: everything a write can change, and the words an Undo says. */
interface UndoPayload {
	readonly removed: boolean;
	readonly row: EntryRow;
	readonly parts: readonly { readonly envelopeId: string; readonly cents: number }[];
	readonly undone: string;
	/** A remove only: the bank lines that were this entry, and its roll state (MR-499, MR-155). */
	readonly bankLines?: readonly string[];
	readonly roll?: { readonly origin: string | null; readonly vanishedOn: string | null } | undefined;
}

const nullable = <S extends z.ZodType>(schema: S) => z.union([schema, z.null()]);

/** An entry row as the Undo copy keeps it: read back with a real schema, never cast. */
const entryRowSchema: z.ZodType<EntryRow> = z.object({
	id: z.string(),
	date: z.string(),
	amountCents: z.number().int(),
	previousAmountCents: nullable(z.number().int()),
	expectedFinalCents: nullable(z.number().int()),
	status: z.enum(ENTRY_STATUSES),
	source: z.enum(ENTRY_SOURCES),
	confirmed: z.boolean(),
	note: z.string(),
	owner: z.string(),
	merchant: nullable(z.string()),
	movementKind: nullable(z.enum(MOVEMENT_KINDS)),
	recurringId: nullable(z.string()),
	scheduledDate: nullable(z.string()),
	postedOn: nullable(z.string()),
	createdBy: nullable(z.string()),
	privateBy: nullable(z.string()),
	neededNote: z.boolean(),
	// An Undo copy made before notes existed has none.
	userNote: nullable(z.string()).default(null),
	// An Undo copy made before the unlock existed has none: it was never unlocked.
	unlocked: z.boolean().default(false),
	fundReturn: nullable(z.literal(1)),
	sortOrder: nullable(z.number().int()),
	createdAt: z.string(),
	updatedAt: z.string(),
	archivedAt: nullable(z.string()),
});

const undoPayload = z.object({
	removed: z.boolean(),
	row: entryRowSchema,
	parts: z.array(z.object({ envelopeId: z.string(), cents: z.number().int() })),
	undone: z.string(),
	bankLines: z.array(z.string()).default([]),
	roll: z.object({ origin: nullable(z.string()), vanishedOn: nullable(z.string()) }).optional(),
});

// ---------------------------------------------------------------------------------------------------------------
// Add

/** A new transaction from the Lynx Ledger that core accepted, as {@link persistAdd} saves it. */
export interface AddWrite {
	readonly requestId: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	readonly entry: {
		readonly date: string;
		readonly amountCents: number;
		readonly note: string;
		readonly status: EntryRow["status"];
		readonly ownerId: string;
		readonly privateBy?: string | undefined;
		readonly parts: readonly { readonly envelopeId: string; readonly cents: number }[];
		/** The money movement the entry is saved as (a planned mortgage borrow); none = read from the note later, like any typed one. */
		readonly movementKind?: MovementKind | undefined;
	};
	/** The kind the stored request is filed under, so its id can't be reused for another change (the default is an add). */
	readonly kind?: LedgerRequestKind;
	/** The audit line's words. */
	readonly words?: string;
	/** What the person is told, stored so a repeat of the request says the same. */
	readonly answer: { readonly entryId: string } & Record<string, unknown>;
}

/** Writes an add: the entry, its parts, one audit line and the request's answer. The entry's id is made from the request id. */
export async function persistAdd(db: Db, write: AddWrite): Promise<void> {
	const { requestId, viewer, clock, entry, answer } = write;
	const id = answer.entryId;
	const at = stamp(clock);
	const always = sql`1`;
	await runBatch(db, [
		purge(db, clock),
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
			privateBy: entry.privateBy ?? null,
			...(entry.movementKind === undefined ? {} : { movementKind: entry.movementKind }),
			createdAt: at,
			updatedAt: at,
		}),
		...partRows(db, id, entry.parts, always),
		auditLine(
			db,
			{ at, actorId: viewer.id, action: "create", entryId: id, words: write.words ?? LEDGER_ADDED },
			always,
		),
		requestRow(db, { requestId, kind: write.kind ?? "add", viewer, entryId: id, answer, at }, always),
	]);
}

/** The audit's words for an add: that, not what. */
export const LEDGER_ADDED = "Added on the Lynx Ledger.";

// ---------------------------------------------------------------------------------------------------------------
// Edit, Private

/** An edit, a Private change or a locked-line fix that core accepted, with what Undo needs to put the entry back. */
export interface ChangeWrite {
	readonly requestId: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	/** The entry as it was read: the write goes through only while it still is. */
	readonly before: { readonly row: EntryRow; readonly parts: readonly PartRow[] };
	readonly write: LedgerEntryWrite;
	/** The audit line's words (`LEDGER_AUDIT_NOTES.edit`, `.private` or `.fix`). */
	readonly auditWords: string;
	/** What an envelope or note fix on a locked line changed, in the log's own columns: the envelope's tag and whether the note changed, never the words. */
	readonly auditStates?: {
		readonly before: Readonly<Record<string, string>>;
		readonly after: Readonly<Record<string, string>>;
	};
	/** What an Undo says once it has put the entry back. */
	readonly undone: string;
	/** What the person is told. */
	readonly answer: unknown;
	readonly kind: "edit" | "private";
	readonly undoId: string;
	/** The entry's audit lines before this write. */
	readonly auditBefore: number;
}

/** The new row's `previous_amount_cents` and `expected_final_cents`, kept only where the database's checks still allow them. */
function keptFacts(
	before: EntryRow,
	write: LedgerEntryWrite,
): Pick<EntryRow, "previousAmountCents" | "expectedFinalCents"> {
	const previous = before.previousAmountCents;
	const keepPrevious =
		previous !== null && write.status !== "planned" && previous !== write.amountCents ? previous : null;
	return {
		previousAmountCents: keepPrevious,
		expectedFinalCents: write.status === "pending" ? before.expectedFinalCents : null,
	};
}

/**
 * Writes an edit or a Private change (the same columns either way), the Undo copy and the audit line. Returns false when
 * the entry changed since it was read: nothing was written then.
 */
export async function persistChange(db: Db, w: ChangeWrite): Promise<boolean> {
	const { requestId, viewer, clock, before, write } = w;
	const id = before.row.id;
	const at = stamp(clock);
	const still = stillSql(id, before.row.updatedAt);
	const kept = keptFacts(before.row, write);
	// Whose it was and whose it is now go in the log beside any envelope fix: ids, never words.
	const states =
		write.ownerId === undefined
			? w.auditStates
			: {
					before: { ...w.auditStates?.before, owner: before.row.owner },
					after: { ...w.auditStates?.after, owner: write.ownerId },
				};
	const payload: UndoPayload = {
		removed: false,
		row: before.row,
		parts: before.parts.map((p) => ({ envelopeId: p.envelopeId, cents: p.cents })),
		undone: w.undone,
	};
	const updated = await batchLast(db, [
		purge(db, clock),
		auditLine(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				entryId: id,
				words: w.auditWords,
				...(states === undefined ? {} : states),
			},
			still,
		),
		workRow(
			db,
			{
				key: undoKey(w.undoId),
				kind: "undo",
				actorId: viewer.id,
				entryId: id,
				payload,
				auditCount: w.auditBefore + 1,
				at,
			},
			still,
		),
		requestRow(db, { requestId, kind: w.kind, viewer, entryId: id, answer: w.answer, at }, still),
		db.delete(t.entryParts).where(and(eq(t.entryParts.entryId, id), still)),
		// The parts go back under the same condition; the entry's own update (last) is what moves `updated_at`.
		...partRows(db, id, write.parts, still),
		db
			.update(t.entries)
			.set({
				date: write.date,
				amountCents: write.amountCents,
				note: write.note,
				status: write.status,
				confirmed: write.confirmed,
				privateBy: write.privateBy ?? null,
				neededNote: write.neededNote,
				unlocked: write.unlocked,
				...(write.ownerId === undefined ? {} : { owner: write.ownerId }),
				previousAmountCents: kept.previousAmountCents,
				expectedFinalCents: kept.expectedFinalCents,
				// A line on another day is a new line there: it loses the place it held among its old day's lines (MR-155).
				...(write.date === before.row.date ? {} : { sortOrder: null }),
				updatedAt: at,
			})
			.where(and(eq(t.entries.id, id), still))
			.returning({ id: t.entries.id }),
	]);
	return updated.length > 0;
}

// ---------------------------------------------------------------------------------------------------------------
// Unlock, lock again (MR-140)

/** Unlocking or relocking one locked line (Admin only, MR-140). */
export interface LockWrite {
	readonly requestId: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	/** The entry as it was read: the write goes through only while it still is. */
	readonly before: { readonly row: EntryRow; readonly parts: readonly PartRow[] };
	readonly kind: "unlock" | "relock";
	/** What the person is told, stored so a repeat of the request says the same. */
	readonly answer: unknown;
}

/**
 * Unlocks a locked line or locks an unlocked one: one UPDATE of `confirmed` and `unlocked` and nothing else (the amount, day,
 * note, envelope, source and the bank's posted day stay as they are, so the line is still the bank's and a later pull pairs it
 * with the same bank line). The audit line, the request's answer and the update all stand or fall with the entry still being as
 * it was read, and the update names the state it needs (a locked line to unlock, an unlocked one to lock again). There is no Undo:
 * the other button is the way back. Returns false when the entry changed since it was read, and nothing was written then.
 */
export async function persistLock(db: Db, w: LockWrite): Promise<boolean> {
	const { requestId, viewer, clock, before, kind } = w;
	const id = before.row.id;
	const at = stamp(clock);
	const still = stillSql(id, before.row.updatedAt);
	const unlocking = kind === "unlock";
	const updated = await batchLast(db, [
		purge(db, clock),
		auditLine(
			db,
			{
				at,
				actorId: viewer.id,
				action: kind,
				entryId: id,
				words: unlocking ? LEDGER_AUDIT_NOTES.unlock : LEDGER_AUDIT_NOTES.relock,
				before: { lock: unlocking ? "locked" : "unlocked" },
				after: { lock: unlocking ? "unlocked" : "locked" },
			},
			still,
		),
		requestRow(db, { requestId, kind, viewer, entryId: id, answer: w.answer, at }, still),
		db
			.update(t.entries)
			.set({ confirmed: !unlocking, unlocked: unlocking, updatedAt: at })
			.where(
				and(
					eq(t.entries.id, id),
					still,
					unlocking
						? sql`${t.entries.status} = 'posted' AND ${t.entries.confirmed} = 1`
						: sql`${t.entries.status} = 'posted' AND ${t.entries.confirmed} = 0 AND ${t.entries.unlocked} = 1`,
				),
			)
			.returning({ id: t.entries.id }),
	]);
	return updated.length > 0;
}

// ---------------------------------------------------------------------------------------------------------------
// Remove

/** A Ledger Remove, which really deletes the rows and keeps a short-lived copy for Undo. */
export interface RemoveWrite {
	readonly requestId: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	readonly before: { readonly row: EntryRow; readonly parts: readonly PartRow[] };
	readonly undone: string;
	readonly answer: unknown;
	readonly undoId: string;
	readonly auditBefore: number;
}

/** Deletes a transaction for good. The only copy is the Undo row, kept a few minutes. Returns false when the entry changed since it was read. */
export async function persistRemove(db: Db, w: RemoveWrite): Promise<boolean> {
	const { requestId, viewer, clock, before } = w;
	const id = before.row.id;
	const at = stamp(clock);
	const still = stillSql(id, before.row.updatedAt);
	const [links, rolls] = await db.batch([
		db.select().from(t.bankLinks).where(eq(t.bankLinks.entryId, id)),
		db.select().from(t.rollState).where(eq(t.rollState.entryId, id)),
	]);
	const roll = rolls.at(0);
	const payload: UndoPayload = {
		removed: true,
		row: before.row,
		parts: before.parts.map((p) => ({ envelopeId: p.envelopeId, cents: p.cents })),
		undone: w.undone,
		bankLines: links.map((l) => l.bankLineId),
		roll: roll === undefined ? undefined : { origin: roll.origin, vanishedOn: roll.vanishedOn },
	};
	const deleted = await batchLast(db, [
		purge(db, clock),
		auditLine(
			db,
			{ at, actorId: viewer.id, action: "delete", entryId: id, words: LEDGER_AUDIT_NOTES.remove },
			still,
		),
		workRow(
			db,
			{
				key: undoKey(w.undoId),
				kind: "undo",
				actorId: viewer.id,
				entryId: id,
				payload,
				auditCount: w.auditBefore + 1,
				at,
			},
			still,
		),
		requestRow(db, { requestId, kind: "remove", viewer, entryId: id, answer: w.answer, at }, still),
		// The bank's pending line for it is not added again (MR-499). Only the bank's own id is kept.
		db
			.update(t.bankLinks)
			.set({ removedAt: at })
			.where(and(eq(t.bankLinks.entryId, id), still)),
		db.delete(t.rollState).where(and(eq(t.rollState.entryId, id), still)),
		db.delete(t.entryParts).where(and(eq(t.entryParts.entryId, id), still)),
		db
			.delete(t.entries)
			.where(
				and(
					eq(t.entries.id, id),
					still,
					sql`${t.entries.status} IN ('planned', 'charged', 'pending') AND ${t.entries.confirmed} = 0`,
				),
			)
			.returning({ id: t.entries.id }),
	]);
	return deleted.length > 0;
}

// ---------------------------------------------------------------------------------------------------------------
// Undo

/** Undo of an add: deletes the transaction just added, for good. Returns false when the entry changed since it was read. */
export async function persistUndoAdd(
	db: Db,
	w: {
		readonly requestId: string;
		readonly viewer: Viewer;
		readonly clock: Clock;
		readonly row: EntryRow;
		readonly answer: unknown;
	},
): Promise<boolean> {
	const { requestId, viewer, clock, row } = w;
	const id = row.id;
	const at = stamp(clock);
	const still = stillSql(id, row.updatedAt);
	const deleted = await batchLast(db, [
		purge(db, clock),
		auditLine(
			db,
			{ at, actorId: viewer.id, action: "delete", entryId: id, words: LEDGER_AUDIT_NOTES.remove },
			still,
		),
		requestRow(db, { requestId, kind: "undo-add", viewer, entryId: id, answer: w.answer, at }, still),
		db.delete(t.rollState).where(and(eq(t.rollState.entryId, id), still)),
		db.delete(t.entryParts).where(and(eq(t.entryParts.entryId, id), still)),
		db
			.delete(t.entries)
			.where(
				and(
					eq(t.entries.id, id),
					still,
					sql`${t.entries.status} IN ('planned', 'charged') AND ${t.entries.confirmed} = 0`,
				),
			)
			.returning({ id: t.entries.id }),
	]);
	return deleted.length > 0;
}

/** Whether an Undo went through, with the words to tell the person. */
export type UndoOutcome =
	| { readonly kind: "undone"; readonly message: string }
	| { readonly kind: "refused"; readonly message: string };

/**
 * Puts an entry back as it was before an edit, a Private change or a remove (a delete's Undo makes the row again, with the same
 * id). Only the person who made the change, and only while nothing has written to the entry since. A refusal is an answer.
 */
export async function undoLedgerChange(
	db: Db,
	args: {
		readonly undoId: string;
		readonly requestId: string;
		readonly viewer: Viewer;
		readonly clock: Clock;
	},
): Promise<UndoOutcome> {
	const { undoId, requestId, viewer, clock } = args;
	const at = stamp(clock);
	const record = await db
		.select()
		.from(t.ledgerWork)
		.where(and(eq(t.ledgerWork.key, undoKey(undoId)), eq(t.ledgerWork.kind, "undo")))
		.get();
	const refuse = async (message: string, entryId?: string): Promise<UndoOutcome> => {
		const answer: UndoOutcome = { kind: "refused", message };
		// A refusal is remembered too, so a retry of the same press gets the same words.
		if (entryId !== undefined) {
			await runBatch(db, [requestRow(db, { requestId, kind: "undo", viewer, entryId, answer, at }, sql`1`)]);
		}
		return answer;
	};
	if (record === undefined || record.actorId !== viewer.id || !isKept(record.createdAt, clock)) {
		return refuse(LEDGER_UNDO_GONE);
	}
	const read = undoPayload.safeParse(safeJson(record.payload));
	if (!read.success) return refuse(LEDGER_UNDO_GONE, record.entryId);
	const entryId = record.entryId;
	const now = await loadEntry(db, entryId);
	const lines = await auditCountOf(db, entryId);
	if (lines !== record.auditCount) return refuse(LEDGER_UNDO_STALE, entryId);
	const copy = read.data;
	const old = copy.row;
	const answer: UndoOutcome = { kind: "undone", message: copy.undone };
	const dropUndo = db.delete(t.ledgerWork).where(eq(t.ledgerWork.key, undoKey(undoId)));
	if (copy.removed) {
		if (now !== undefined) return refuse(LEDGER_UNDO_STALE, entryId);
		// A pull has since given one of its bank lines to another transaction (it posted): bringing this back would count it twice.
		const mine = await db.select().from(t.bankLinks).where(eq(t.bankLinks.entryId, entryId));
		const waiting = new Set(mine.filter((l) => l.removedAt !== null).map((l) => l.bankLineId));
		if (!copy.bankLines.every((id) => waiting.has(id))) return refuse(LEDGER_UNDO_STALE, entryId);
		try {
			await runBatch(db, [
				purge(db, clock),
				db.insert(t.entries).values({ ...old, updatedAt: at }),
				...partRows(db, entryId, copy.parts, sql`1`),
				...(copy.roll === undefined ? [] : [db.insert(t.rollState).values({ entryId, ...copy.roll })]),
				// Its bank line is its own again.
				db.update(t.bankLinks).set({ removedAt: null }).where(eq(t.bankLinks.entryId, entryId)),
				auditLine(
					db,
					{ at, actorId: viewer.id, action: "restore", entryId, words: LEDGER_AUDIT_NOTES.restore },
					sql`1`,
				),
				requestRow(db, { requestId, kind: "undo", viewer, entryId, answer, at }, sql`1`),
				dropUndo,
			]);
		} catch {
			// Two presses at once: the second insert is refused (the id is back already), so it is stale, not an error.
			return refuse(LEDGER_UNDO_STALE, entryId);
		}
		return answer;
	}
	if (now === undefined) return refuse(LEDGER_UNDO_STALE, entryId);
	const still = stillSql(entryId, now.row.updatedAt);
	const updated = await batchLast(db, [
		purge(db, clock),
		auditLine(
			db,
			{ at, actorId: viewer.id, action: "restore", entryId, words: LEDGER_AUDIT_NOTES.restore },
			still,
		),
		requestRow(db, { requestId, kind: "undo", viewer, entryId, answer, at }, still),
		db.delete(t.entryParts).where(and(eq(t.entryParts.entryId, entryId), still)),
		...partRows(db, entryId, copy.parts, still),
		dropUndo,
		db
			.update(t.entries)
			.set({
				date: old.date,
				amountCents: old.amountCents,
				previousAmountCents: old.previousAmountCents,
				expectedFinalCents: old.expectedFinalCents,
				status: old.status,
				confirmed: old.confirmed,
				note: old.note,
				privateBy: old.privateBy,
				owner: old.owner,
				neededNote: old.neededNote,
				unlocked: old.unlocked,
				updatedAt: at,
			})
			.where(and(eq(t.entries.id, entryId), still))
			.returning({ id: t.entries.id }),
	]);
	if (updated.length > 0) return answer;
	return refuse(LEDGER_UNDO_STALE, entryId);
}

function safeJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

// ---------------------------------------------------------------------------------------------------------------
// Reorder (MR-155)

/** A new order for one day's lines (MR-155); display only. */
export interface ReorderWrite {
	readonly requestId: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	/** The day's column key. */
	readonly day: string;
	/**
	 * Each line of the day: the place and the date it held when core checked (no place = null) and the place to write (null clears
	 * it). Every line of the day goes in (the guard checks the whole day), but only a line whose place changes is updated.
	 */
	readonly lines: readonly {
		readonly entryId: string;
		readonly was: number | null;
		/** The day the line was on when core checked: a line that has moved days since is not given a place on its new day. */
		readonly date: string;
		readonly sortOrder: number | null;
	}[];
	/** What the person is told, stored so a repeat of the request says the same. */
	readonly answer: unknown;
}

/**
 * Writes a day's order: one place per line, one audit line and the request's answer, all or nothing. It touches no line's
 * `updated_at` and writes no audit line per entry, so an Undo of an edit stays good after a reorder. The request row goes in first,
 * under a guard that every line still holds the place and the day core read (and is not archived); every update then goes in only
 * once that row exists, so a lost race leaves nothing behind. Returns false when it lost.
 */
export async function persistReorder(db: Db, w: ReorderWrite): Promise<boolean> {
	const { requestId, viewer, clock, day, lines } = w;
	const at = stamp(clock);
	const key = requestKey(requestId);
	const read = JSON.stringify(lines.map((l) => [l.entryId, l.was, l.date]));
	const guard = sql`(SELECT COUNT(*) FROM json_each(${read}) AS j
		JOIN entries AS e ON e.id = json_extract(j.value, '$[0]')
		WHERE e.archived_at IS NULL AND e.sort_order IS json_extract(j.value, '$[1]')
			AND e.date = json_extract(j.value, '$[2]')) = ${lines.length}`;
	const wrote = sql`EXISTS (SELECT 1 FROM ledger_work WHERE key = ${key} AND created_at = ${at})`;
	const written = await batchLast(db, [
		purge(db, clock),
		db.insert(t.auditLog).select(
			sql`SELECT NULL, ${at}, 'person', ${viewer.id}, 'reorder', 'ledger_day', ${day},
				NULL, ${JSON.stringify({ what: LEDGER_REORDERED, lines: lines.length })}, NULL WHERE ${guard}`,
		),
		workRow(
			db,
			{
				key,
				kind: "request",
				actorId: viewer.id,
				entryId: `day-${day}`,
				payload: { kind: "reorder", answer: w.answer },
				auditCount: 0,
				at,
			},
			guard,
		),
		// A line whose place is already what is asked needs no statement (the guard above still covers it): a big day stays
		// well inside a batch.
		...lines
			.filter((l) => l.sortOrder !== l.was)
			.map((l) =>
				db
					.update(t.entries)
					.set({ sortOrder: l.sortOrder })
					.where(and(eq(t.entries.id, l.entryId), isNull(t.entries.archivedAt), wrote)),
			),
		db
			.select({ key: t.ledgerWork.key })
			.from(t.ledgerWork)
			.where(and(eq(t.ledgerWork.key, key), eq(t.ledgerWork.createdAt, at))),
	]);
	return written.length > 0;
}

// ---------------------------------------------------------------------------------------------------------------
// A person's note on a line (MR-270)

/** A person's own note on any line, bank and locked lines included (MR-270). */
export interface UserNoteWrite {
	readonly requestId: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	readonly entryId: string;
	/** What the line's note was when it was read ("" = none): the write goes through only while it still is. */
	readonly was: string;
	/** What it becomes ("" = none): already checked by core. */
	readonly note: string;
	/** What the person is told, stored so a repeat of the request says the same. */
	readonly answer: unknown;
}

// One planned date of a recurring item (MR-251 to MR-253)

/** A skip, override or restore of one planned date of a recurring item (MR-251 to MR-253). */
export interface OccurrenceWrite {
	readonly requestId: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	readonly plan: OccurrencePlan;
	/** The newest change row for this date when core checked (0 = none): the write is refused when another landed since. */
	readonly newest: number;
	/** What the person is told, stored so a repeat of the request says the same. */
	readonly answer: unknown;
}

/**
 * Writes a line's note: the audit line (who and when, in fixed words: never the note), the request's answer and the one column's
 * update, all or nothing. It touches nothing else about the line, not even `updated_at` (an Undo of an earlier edit stays good), and
 * every statement after the first stands or falls with the line still holding the note core read, so two people typing at once
 * write one note and the second hears "changed". Returns false when it lost.
 */
export async function persistUserNote(db: Db, w: UserNoteWrite): Promise<boolean> {
	const { requestId, viewer, clock, entryId } = w;
	const at = stamp(clock);
	const key = requestKey(requestId);
	const still = sql`EXISTS (SELECT 1 FROM entries WHERE id = ${entryId} AND archived_at IS NULL
		AND COALESCE(user_note, '') = ${w.was})`;
	const wrote = sql`EXISTS (SELECT 1 FROM ledger_work WHERE key = ${key} AND created_at = ${at})`;
	const written = await batchLast(db, [
		purge(db, clock),
		db.insert(t.auditLog).select(
			sql`SELECT NULL, ${at}, 'person', ${viewer.id}, 'note', 'entry_user_note', ${entryId},
				NULL, ${JSON.stringify({ what: LINE_NOTE_WORDS.audit, cleared: w.note === "" })}, NULL WHERE ${still}`,
		),
		requestRow(db, { requestId, kind: "note", viewer, entryId, answer: w.answer, at }, still),
		db
			.update(t.entries)
			.set({ userNote: w.note === "" ? null : w.note })
			.where(and(eq(t.entries.id, entryId), isNull(t.entries.archivedAt), wrote)),
		db
			.select({ key: t.ledgerWork.key })
			.from(t.ledgerWork)
			.where(and(eq(t.ledgerWork.key, key), eq(t.ledgerWork.createdAt, at))),
	]);
	return written.length > 0;
}

/** The newest `occurrence_changes` row id for a planned date, 0 when there is none. */
export async function newestOccurrenceChange(db: Db, itemId: string, scheduled: string): Promise<number> {
	const row = await db
		.select({ id: sql<number>`COALESCE(MAX(${t.occurrenceChanges.id}), 0)` })
		.from(t.occurrenceChanges)
		.where(
			and(eq(t.occurrenceChanges.recurringId, itemId), eq(t.occurrenceChanges.occurrenceDate, scheduled)),
		)
		.get();
	return row?.id ?? 0;
}

/**
 * Writes one change of a planned date: the change row, one content-free audit line and the request's answer, all or nothing. The rule
 * (the `recurring` row) is never touched. Every statement is conditional on the item being live and on no other change having landed
 * for the date since core read it, so a lost race leaves nothing behind. Returns false when it lost.
 */
export async function persistOccurrence(db: Db, w: OccurrenceWrite): Promise<boolean> {
	const { requestId, viewer, clock, plan } = w;
	const at = stamp(clock);
	const key = requestKey(requestId);
	const { itemId, scheduled } = plan.ref;
	const o = plan.override;
	const guard = sql`EXISTS (SELECT 1 FROM recurring WHERE id = ${itemId} AND archived_at IS NULL)
		AND (SELECT COALESCE(MAX(id), 0) FROM occurrence_changes WHERE recurring_id = ${itemId} AND occurrence_date = ${scheduled}) = ${w.newest}`;
	const written = await batchLast(db, [
		purge(db, clock),
		db.insert(t.auditLog).select(
			sql`SELECT NULL, ${at}, 'person', ${viewer.id}, ${`occurrence-${plan.kind}`}, 'occurrence_changes', ${`${itemId}|${scheduled}`},
				NULL, ${JSON.stringify({ what: plan.audit })}, NULL WHERE ${guard}`,
		),
		db.insert(t.occurrenceChanges).select(
			sql`SELECT NULL, ${requestId}, ${itemId}, ${scheduled}, ${o === undefined ? "restore" : o.action},
				${o?.amountCents ?? null}, ${o?.name ?? null}, ${o?.day ?? null}, ${viewer.id}, ${at} WHERE ${guard}`,
		),
		workRow(
			db,
			{
				key,
				kind: "request",
				actorId: viewer.id,
				entryId: `occurrence-${itemId}`,
				payload: { kind: `occurrence-${plan.kind}`, answer: w.answer },
				auditCount: 0,
				at,
			},
			sql`EXISTS (SELECT 1 FROM occurrence_changes WHERE request_id = ${requestId} AND changed_at = ${at})`,
		),
		db
			.select({ key: t.ledgerWork.key })
			.from(t.ledgerWork)
			.where(and(eq(t.ledgerWork.key, key), eq(t.ledgerWork.createdAt, at))),
	]);
	return written.length > 0;
}
