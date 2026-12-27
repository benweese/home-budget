/**
 * Reading receipts for one viewer (MR-505). A receipt attached to a charge the viewer may not read (a Private transaction someone else
 * ticked, or a line of their private envelope) is left out whole: its photo would say what it was. So is one whose charge has since been
 * removed, unless the viewer added it.
 */

import type { Receipt, ReceiptCharge, ReceiptLine } from "@home-budget/core";
import { isIsoDate } from "@home-budget/core";
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Viewer } from "./env.ts";
import { loadHousehold } from "./load.ts";
import { privacyFor } from "./privacy.ts";

type ReceiptRow = (typeof t.receipts)["$inferSelect"];

const linesSchema = z.array(z.object({ description: z.string(), cents: z.number().int() }));

/** The stored lines; a row someone edited by hand into nonsense reads as having none. */
export function linesOf(text: string): readonly ReceiptLine[] {
	try {
		const read = linesSchema.safeParse(JSON.parse(text));
		return read.success ? read.data : [];
	} catch {
		return [];
	}
}

/** A stored row as core's receipt; a bad date or unreadable lines read as none. */
export const receiptOfRow = (row: ReceiptRow): Receipt => ({
	id: row.id,
	status: row.status,
	store: row.store,
	receiptNumber: row.receiptNumber,
	boughtOn: row.boughtOn !== null && isIsoDate(row.boughtOn) ? row.boughtOn : null,
	totalCents: row.totalCents,
	taxCents: row.taxCents,
	lines: linesOf(row.lines),
	entryId: row.entryId,
	file: row.fileType,
	createdBy: row.createdBy,
	updatedAt: row.updatedAt,
});

/** The receipts and charges one viewer may be shown. */
export interface ReceiptView {
	/** The receipts this viewer may see; a charge that is gone reads as not attached. */
	readonly receipts: readonly Receipt[];
	/** Every money-out line this viewer may attach one to. */
	readonly charges: readonly ReceiptCharge[];
}

/** Reads receipts for one viewer, leaving out any tied to a charge they may not read (MR-505). */
export async function loadReceiptView(db: Db, viewer: Viewer): Promise<ReceiptView> {
	const [household, rows] = await Promise.all([
		loadHousehold(db),
		db.select().from(t.receipts).where(isNull(t.receipts.archivedAt)).orderBy(asc(t.receipts.id)),
	]);
	const privacy = privacyFor(household, viewer);
	const hidden = new Set<string>();
	const charges: ReceiptCharge[] = [];
	const chargeable = new Set<string>();
	const live = new Set<string>();
	for (const entry of household.entries) {
		live.add(entry.id);
		if (
			privacy.entryHidden(entry.id) ||
			entry.parts.some((p) => privacy.hides(p.envelopeId)) ||
			privacy.note(entry.note) !== entry.note
		) {
			hidden.add(entry.id);
		} else if (entry.amountCents < 0 && entry.status !== "planned") {
			chargeable.add(entry.id);
			charges.push({ id: entry.id, date: entry.date, amountCents: entry.amountCents, label: entry.note });
		}
	}
	const receipts = rows.flatMap((row) => {
		const { entryId } = row;
		if (entryId === null) return [receiptOfRow(row)];
		if (hidden.has(entryId)) return [];
		// A line that is gone can't say whether it was private, so only the person who added the receipt still sees it.
		if (!live.has(entryId) && row.createdBy !== viewer.id) return [];
		const receipt = receiptOfRow(row);
		return [chargeable.has(entryId) ? receipt : { ...receipt, entryId: null }];
	});
	return { receipts, charges };
}

/** One row by id, removed or not. */
export const receiptRow = (db: Db, id: string): Promise<ReceiptRow | undefined> =>
	db.select().from(t.receipts).where(eq(t.receipts.id, id)).get();

/** The stored file of a receipt this viewer may see; undefined otherwise. */
export async function receiptFileOf(
	db: Db,
	viewer: Viewer,
	id: string,
): Promise<{ readonly key: string; readonly type: NonNullable<ReceiptRow["fileType"]> } | undefined> {
	const view = await loadReceiptView(db, viewer);
	if (!view.receipts.some((r) => r.id === id)) return undefined;
	const row = await db
		.select({ key: t.receipts.fileKey, type: t.receipts.fileType })
		.from(t.receipts)
		.where(and(eq(t.receipts.id, id), isNull(t.receipts.archivedAt)))
		.get();
	return row === undefined || row.key === null || row.type === null
		? undefined
		: { key: row.key, type: row.type };
}
