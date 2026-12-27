/**
 * The writes behind the Receipts page (MR-502): a file sent in, what the model read off it, a checked save and a remove. Core decides
 * (`receiptSaveCheck`), this file persists exactly that in one `db.batch`: an audit line, then the change only while that line exists.
 *
 * The audit line is content-free (no store, amount or line words): it keeps the request id, a fingerprint of what was asked and the
 * receipt's id, so a repeat of the same request writes nothing and gets the same answer. Nothing is deleted.
 */

import type { ReceiptFileType, ReceiptReading, ReceiptSaveRequest } from "@home-budget/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { ApiError } from "./errors.ts";
import { auditWhen } from "./item-writes.ts";

/** The id a new row gets from the request that made it (so two copies of one press can only insert once). */
export const receiptIdFor = (requestId: string): string => `receipt-${requestId}`;

/** A short fingerprint of a request, so the audit log never holds what was in it. */
export async function fingerprint(request: unknown): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(request)));
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

const USED = "That request id was already used for something else. Make a new request.";

/**
 * The receipt a request id already wrote, or undefined when it wrote nothing yet. Someone else's repeat, or the same id with other
 * contents, is a 409.
 */
export async function replayReceipt(
	db: Db,
	requestId: string,
	viewer: Viewer,
	print: string,
): Promise<string | undefined> {
	const line = await db
		.select({ recordId: t.auditLog.recordId, actorId: t.auditLog.actorId, after: t.auditLog.after })
		.from(t.auditLog)
		.where(
			and(
				eq(t.auditLog.tableName, "receipts"),
				sql`json_extract(${t.auditLog.after}, '$.requestId') = ${requestId}`,
			),
		)
		.get();
	if (line === undefined) return undefined;
	if (line.actorId !== viewer.id || line.after?.includes(`"print":"${print}"`) !== true) {
		throw new ApiError(409, "conflict", USED);
	}
	return line.recordId;
}

const requestUnseen = (requestId: string) =>
	sql`NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'receipts' AND json_extract(after, '$.requestId') = ${requestId})`;

const lineWritten = (id: string, requestId: string) =>
	sql`EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'receipts' AND record_id = ${id} AND json_extract(after, '$.requestId') = ${requestId})`;

interface Common {
	readonly requestId: string;
	readonly print: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
}

const wrote = (results: readonly unknown[]): boolean => {
	const changed = results.at(1);
	return Array.isArray(changed) && changed.length > 0;
};

interface RowValues {
	readonly status: "review" | "confirmed";
	readonly store: string | null;
	readonly receiptNumber: string | null;
	readonly boughtOn: string | null;
	readonly totalCents: number | null;
	readonly taxCents: number | null;
	readonly lines: string;
	readonly entryId: string | null;
	readonly fileKey: string | null;
	readonly fileType: ReceiptFileType | null;
}

/** A new row and its audit line, only while no line has this request id. */
async function insert(db: Db, write: Common, id: string, row: RowValues): Promise<boolean> {
	const { requestId, print, viewer, clock } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		db.insert(t.auditLog).select(
			sql`SELECT NULL, ${at}, 'person', ${viewer.id}, 'create', 'receipts', ${id}, NULL,
				${JSON.stringify({ requestId, print })}, NULL
				WHERE ${requestUnseen(requestId)} AND NOT EXISTS (SELECT 1 FROM receipts WHERE id = ${id})`,
		),
		db
			.insert(t.receipts)
			.select(
				sql`SELECT ${id}, ${row.status}, ${row.store}, ${row.receiptNumber}, ${row.boughtOn}, ${row.totalCents}, ${row.taxCents}, ${row.lines},
					${row.entryId}, ${row.fileKey}, ${row.fileType}, ${viewer.id}, ${at}, ${at}, NULL
					WHERE ${lineWritten(id, requestId)} AND NOT EXISTS (SELECT 1 FROM receipts WHERE id = ${id})`,
			)
			.returning({ id: t.receipts.id }),
	];
	return wrote(await db.batch(statements));
}

/** A file just stored: a receipt waiting to be read and checked. */
export const persistUpload = (
	db: Db,
	write: Common & { readonly id: string; readonly fileKey: string; readonly fileType: ReceiptFileType },
): Promise<boolean> =>
	insert(db, write, write.id, {
		status: "review",
		store: null,
		receiptNumber: null,
		boughtOn: null,
		totalCents: null,
		taxCents: null,
		lines: "[]",
		entryId: null,
		fileKey: write.fileKey,
		fileType: write.fileType,
	});

const valuesOf = (request: ReceiptSaveRequest) => ({
	status: "confirmed" as const,
	store: request.store.trim(),
	receiptNumber: request.receiptNumber?.trim() ?? null,
	boughtOn: request.boughtOn,
	totalCents: request.totalCents,
	taxCents: request.taxCents,
	lines: JSON.stringify(request.lines.map((l) => ({ description: l.description.trim(), cents: l.cents }))),
	entryId: request.entryId,
});

/** A receipt typed in by hand. */
export const persistTyped = (db: Db, write: Common, request: ReceiptSaveRequest): Promise<boolean> =>
	insert(db, write, receiptIdFor(write.requestId), { ...valuesOf(request), fileKey: null, fileType: null });

/** Changes a row, only while it is as it was read (`basis`), with its audit line. */
async function change(
	db: Db,
	write: Common & { readonly id: string; readonly basis: string },
	action: "update" | "archive",
	set: Partial<typeof t.receipts.$inferInsert>,
): Promise<boolean> {
	const { id, basis, requestId, print, viewer, clock } = write;
	const at = clock.now.toISOString();
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action,
				table: "receipts",
				recordId: id,
				before: null,
				after: { requestId, print },
			},
			sql`${requestUnseen(requestId)} AND EXISTS (SELECT 1 FROM receipts WHERE id = ${id} AND archived_at IS NULL AND updated_at = ${basis})`,
		),
		db
			.update(t.receipts)
			.set({ ...set, updatedAt: at })
			.where(
				and(
					eq(t.receipts.id, id),
					isNull(t.receipts.archivedAt),
					eq(t.receipts.updatedAt, basis),
					lineWritten(id, requestId),
				),
			)
			.returning({ id: t.receipts.id }),
	];
	return wrote(await db.batch(statements));
}

/** Saves what a person checked and confirmed on a receipt. False when the receipt changed since `basis`. */
export const persistCheck = (
	db: Db,
	write: Common & { readonly id: string; readonly basis: string },
	request: ReceiptSaveRequest,
): Promise<boolean> => change(db, write, "update", valuesOf(request));

/**
 * Saves what the model read off a receipt's file, for a person to check. False when the receipt changed since
 * `basis`.
 */
export const persistRead = (
	db: Db,
	write: Common & { readonly id: string; readonly basis: string },
	reading: ReceiptReading,
): Promise<boolean> =>
	change(db, write, "update", {
		store: reading.store,
		receiptNumber: reading.receiptNumber,
		boughtOn: reading.boughtOn,
		totalCents: reading.totalCents,
		taxCents: reading.taxCents,
		lines: JSON.stringify(reading.lines),
	});

/** Archives a receipt. False when it changed since `basis`. */
export const persistRemove = (
	db: Db,
	write: Common & { readonly id: string; readonly basis: string },
): Promise<boolean> => change(db, write, "archive", { archivedAt: write.clock.now.toISOString() });
