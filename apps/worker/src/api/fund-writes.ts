/**
 * The write behind a fund's "Money back from savings" and "Give money back" (MR-135): one typed entry tagged to the fund, a deposit as money in, a
 * check back as money out marked as a return. Core decides what the entry is (`fundMoneyCheck`, `fundEntryNote`, `fundEntryAmount`,
 * `newTypedEntry`); this file persists exactly that in one `db.batch`: the entry, its one part for the fund, and one audit line that
 * also keeps the answer, so a repeat of the same request id gets the first answer back and writes nothing. Like Add it, the entry's
 * owner is the household, `created_by` is the session person, and nothing is replaced or deleted.
 */

import {
	HOUSEHOLD,
	type EntryStatus,
	type FundCorrectionRequest,
	type FundMoneyRequest,
} from "@home-budget/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";

/** The entry a fund's money request makes: its own prefix, so it never meets an Add it entry or a seeded id. */
export const fundEntryIdFor = (requestId: string): string => `fund-${requestId}`;

/** Money back from savings, or a check back, on one fund (Admin only, MR-135). */
export interface FundMoneyWrite {
	readonly requestId: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	readonly fundId: string;
	readonly request: Pick<FundMoneyRequest, "kind" | "cents" | "day">;
	/** What core made of the request: the signed amount, the words and the status for the day. */
	readonly amountCents: number;
	readonly note: string;
	readonly status: EntryStatus;
	/** What the person is told; kept with the audit line so a repeat says the same. */
	readonly answer: unknown;
}

/** Writes the entry, its part and the audit line. Returns the new entry's id. A second copy of the request throws (the id is taken). */
export async function persistFundMoney(db: Db, write: FundMoneyWrite): Promise<string> {
	const { requestId, viewer, clock, fundId, request, amountCents, note, status, answer } = write;
	const id = fundEntryIdFor(requestId);
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		db.insert(t.entries).values({
			id,
			date: request.day,
			amountCents,
			status,
			source: "typed",
			confirmed: false,
			note,
			owner: HOUSEHOLD,
			createdBy: viewer.id,
			fundReturn: request.kind === "return" ? 1 : null,
			createdAt: at,
			updatedAt: at,
		}),
		db.insert(t.entryParts).values({ entryId: id, position: 0, envelopeId: fundId, cents: request.cents }),
		db.insert(t.auditLog).values({
			at,
			actorKind: "person",
			actorId: viewer.id,
			action: "create",
			tableName: "entries",
			recordId: id,
			before: null,
			after: JSON.stringify({ requestId, fundId, kind: request.kind, answer }),
		}),
	];
	await db.batch(statements);
	return id;
}

// ---------------------------------------------------------------------------------------------------------------
// A fund's correction and its Undo (MR-138)
// ---------------------------------------------------------------------------------------------------------------

/** The correction a request makes: its own prefix, so it never meets another id. */
export const fundCorrectionIdFor = (requestId: string): string => `fcor-${requestId}`;

/** A correction of what a fund has left (Admin only, MR-138), kept as a new dated line. */
export interface FundCorrectionWrite {
	readonly requestId: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	readonly fundId: string;
	/** What core made of the form: what Left should be, the difference that makes it so, the day and the note. */
	readonly request: FundCorrectionRequest;
	/** What the person is told; kept with the audit line so a repeat says the same. */
	readonly answer: unknown;
}

/**
 * Writes the correction row and its audit line in one batch. Nothing else changes: no entry is written, rewritten or removed, and
 * checking is untouched. The difference was worked out from the fund as it was read, so the row goes in only while the fund still
 * has `known` (its rows plus its undone rows: a new row or an Undo both move it): a second press that read the same Left, from another tab or by another
 * admin, finds the count moved and writes nothing, so the same difference is never taken twice. A second copy of the request
 * throws (the id is taken). Returns the new correction's id, or undefined when the fund changed first.
 */
export async function persistFundCorrection(
	db: Db,
	write: FundCorrectionWrite & { readonly known: number },
): Promise<string | undefined> {
	const { requestId, viewer, clock, fundId, request, answer, known } = write;
	const id = fundCorrectionIdFor(requestId);
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		db
			.insert(t.fundCorrections)
			.select(
				sql`SELECT ${id}, ${fundId}, ${request.day}, ${request.deltaCents}, ${request.note}, ${viewer.id}, ${at}, NULL, NULL
					WHERE (SELECT COUNT(*) + COUNT(undone_at) FROM fund_corrections WHERE envelope_id = ${fundId}) = ${known}`,
			)
			.returning({ id: t.fundCorrections.id }),
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "create",
				table: "fund_corrections",
				recordId: id,
				before: null,
				after: {
					requestId,
					fundId,
					leftCents: request.leftCents,
					deltaCents: request.deltaCents,
					day: request.day,
					answer,
				},
			},
			sql`EXISTS (SELECT 1 FROM fund_corrections WHERE id = ${id} AND created_at = ${at})`,
		),
	];
	const results: unknown[] = await db.batch(statements);
	const written = results.at(0);
	return Array.isArray(written) && written.length > 0 ? id : undefined;
}

/** A fund's correction rows plus its undone ones, so a new row and an Undo both move it: what `persistFundCorrection` checks. */
export async function countFundCorrections(db: Db, fundId: string): Promise<number> {
	const row = await db
		.select({ n: sql<number>`COUNT(*) + COUNT(${t.fundCorrections.undoneAt})` })
		.from(t.fundCorrections)
		.where(eq(t.fundCorrections.envelopeId, fundId))
		.get();
	return row?.n ?? 0;
}

/** The Undo of one fund correction (Admin only). */
export interface FundCorrectionUndoWrite {
	readonly requestId: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	readonly correctionId: string;
	readonly answer: unknown;
}

/** One audit line for an Undo, found by the correction and the press that made it. */
const undoLine = (correctionId: string, requestId: string) =>
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'fund_corrections' AND record_id = ${correctionId} AND action = 'undo' AND json_extract(after, '$.requestId') = ${requestId})`;

/**
 * Marks a correction undone (the row stays, so its history does) and writes the audit line, in one batch: the line is written only
 * while the correction is still counted, and the update only when that line landed, so a second press writes nothing. Returns
 * whether this call undid it.
 */
export async function persistFundCorrectionUndo(db: Db, write: FundCorrectionUndoWrite): Promise<boolean> {
	const { requestId, viewer, clock, correctionId, answer } = write;
	const at = clock.now.toISOString();
	const counted = sql`EXISTS (SELECT 1 FROM fund_corrections WHERE id = ${correctionId} AND undone_at IS NULL)`;
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "undo",
				table: "fund_corrections",
				recordId: correctionId,
				before: { undoneAt: null },
				after: { undoneAt: at, requestId, answer },
			},
			counted,
		),
		db
			.update(t.fundCorrections)
			.set({ undoneAt: at, undoneBy: viewer.id })
			.where(
				and(
					eq(t.fundCorrections.id, correctionId),
					isNull(t.fundCorrections.undoneAt),
					undoLine(correctionId, requestId),
				),
			)
			.returning({ id: t.fundCorrections.id }),
	];
	const results: unknown[] = await db.batch(statements);
	const changed = results.at(1);
	return Array.isArray(changed) && changed.length > 0;
}

/** The answer a request id's Undo got the first time (the same person's repeat), or undefined. */
export async function replayFundCorrectionUndo<S extends z.ZodType>(
	db: Db,
	correctionId: string,
	requestId: string,
	viewer: Viewer,
	answer: S,
): Promise<z.output<S> | undefined> {
	const line = await db
		.select({ after: t.auditLog.after, actorId: t.auditLog.actorId })
		.from(t.auditLog)
		.where(
			and(
				eq(t.auditLog.tableName, "fund_corrections"),
				eq(t.auditLog.recordId, correctionId),
				eq(t.auditLog.action, "undo"),
				sql`json_extract(${t.auditLog.after}, '$.requestId') = ${requestId}`,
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
	return result.success ? result.data : undefined;
}
