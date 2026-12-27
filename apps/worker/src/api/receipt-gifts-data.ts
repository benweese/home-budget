/**
 * Marking gifts bought from a receipt (MR-507): the season a receipt's day falls in, and the one write. Core decides
 * (`receiptGiftsCheck`); this file persists exactly that. All picked gifts change in one `db.batch` of two statements, each taking the
 * picks as ONE JSON value (D1 allows 100 bound values in a statement, a receipt up to 100 lines): the audit lines go in only while the
 * receipt and every gift are still as checked and the season is open, and the gifts change only when their line is there.
 */

import type { ReceiptGiftChange, ReceiptGiftSeason } from "@home-budget/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { seasonRowsOf } from "./christmas-data.ts";
import type { Clock, Viewer } from "./env.ts";

/** The season of `year` as stored, with the receipt item each gift was marked from. A removed receipt has let go of its gifts. */
export async function receiptGiftSeason(db: Db, year: number): Promise<ReceiptGiftSeason> {
	const [season, linked] = await Promise.all([
		seasonRowsOf(db, year),
		db
			.select({
				id: t.christmasGifts.id,
				receiptId: t.christmasGifts.receiptId,
				line: t.christmasGifts.receiptLine,
			})
			.from(t.christmasGifts)
			.innerJoin(t.receipts, eq(t.receipts.id, t.christmasGifts.receiptId))
			.where(and(eq(t.christmasGifts.year, year), isNull(t.receipts.archivedAt))),
	]);
	return {
		...season,
		receiptOf: new Map(
			linked.flatMap(({ id, receiptId, line }) =>
				receiptId === null ? [] : [[id, { receiptId, line: line ?? "" }] as const],
			),
		),
	};
}

/** The gifts a person marked bought from one receipt, as core accepted them (MR-507). */
export interface ReceiptGiftsWrite {
	readonly requestId: string;
	/** A hash of what was asked, as `replayChristmas` compares it. */
	readonly request: string;
	/** What the person is told; kept with each audit line so a repeat says the same. */
	readonly answer: unknown;
	readonly viewer: Viewer;
	readonly clock: Clock;
	readonly receiptId: string;
	/** The receipt's last change as checked. */
	readonly receiptBasis: string;
	readonly year: number;
	readonly changes: readonly ReceiptGiftChange[];
}

/** Writes every change or none. False when something moved since it was checked, or this request id was seen. */
export async function persistReceiptGifts(db: Db, write: ReceiptGiftsWrite): Promise<boolean> {
	const { requestId, request, answer, viewer, clock, receiptId, receiptBasis, year, changes } = write;
	const at = clock.now.toISOString();
	const picks = JSON.stringify(
		changes.map(({ id, before, after, lineKey, lineUsed }) => ({
			id,
			line: lineKey,
			used: lineUsed,
			// The gift as it was checked.
			recipient: before.recipient,
			item: before.item,
			links: JSON.stringify(before.links),
			planned: before.plannedCents,
			actual: before.actualCents,
			buyer: before.buyer,
			store: before.store,
			on: before.purchasedOn,
			wrapped: Number(before.wrapped),
			sent: Number(before.sent),
			note: before.note,
			fund: before.fundId,
			// What it becomes.
			toCents: after.actualCents,
			toStore: after.store,
			toOn: after.purchasedOn,
			// The audit line: ids and what kind of change, never the words of a gift.
			before: JSON.stringify({ buyer: before.buyer }),
			after: JSON.stringify({
				buyer: after.buyer,
				priceChanged: before.actualCents !== after.actualCents,
				purchasedChanged: before.purchasedOn !== after.purchasedOn,
				receiptId,
				requestId,
				request,
				answer,
			}),
		})),
	);
	const field = (name: string) => sql.raw(`json_extract(p.value, '$.${name}')`);
	const results: unknown[] = await db.batch([
		db.insert(t.auditLog).select(sql`
			SELECT NULL, ${at}, 'person', ${viewer.id}, 'update', 'christmas_gifts', ${field("id")}, ${field("before")}, ${field("after")}, NULL
			FROM json_each(${picks}) AS p
			WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'christmas_gifts' AND json_extract(after, '$.requestId') = ${requestId})
			AND NOT EXISTS (SELECT 1 FROM christmas_seasons WHERE year = ${year})
			AND EXISTS (SELECT 1 FROM receipts WHERE id = ${receiptId} AND updated_at = ${receiptBasis} AND archived_at IS NULL)
			AND NOT EXISTS (SELECT 1 FROM json_each(${picks}) AS p WHERE NOT EXISTS (
				SELECT 1 FROM christmas_gifts AS g WHERE g.id = ${field("id")} AND g.year = ${year} AND g.archived_at IS NULL
				AND g.recipient IS ${field("recipient")} AND g.item IS ${field("item")} AND g.links IS ${field("links")}
				AND (g.purchased_on IS NULL OR g.receipt_id IS NULL
					OR EXISTS (SELECT 1 FROM receipts AS gone WHERE gone.id = g.receipt_id AND gone.archived_at IS NOT NULL))
				AND g.planned_cents IS ${field("planned")} AND g.actual_cents IS ${field("actual")} AND g.buyer IS ${field("buyer")}
				AND g.store IS ${field("store")} AND g.purchased_on IS ${field("on")} AND g.wrapped IS ${field("wrapped")}
				AND g.sent IS ${field("sent")} AND g.note IS ${field("note")} AND g.fund_id IS ${field("fund")}))
			AND NOT EXISTS (SELECT 1 FROM json_each(${picks}) AS p WHERE ${field("used")} IS NOT (
				SELECT count(*) FROM christmas_gifts AS u WHERE u.receipt_id = ${receiptId} AND u.receipt_line = ${field("line")}
				AND u.year = ${year} AND u.purchased_on IS NOT NULL AND u.archived_at IS NULL))
		`),
		db
			.update(t.christmasGifts)
			.set({
				actualCents: sql`(SELECT ${field("toCents")} FROM json_each(${picks}) AS p WHERE ${field("id")} = christmas_gifts.id)`,
				store: sql`(SELECT ${field("toStore")} FROM json_each(${picks}) AS p WHERE ${field("id")} = christmas_gifts.id)`,
				purchasedOn: sql`(SELECT ${field("toOn")} FROM json_each(${picks}) AS p WHERE ${field("id")} = christmas_gifts.id)`,
				receiptId,
				receiptLine: sql`(SELECT ${field("line")} FROM json_each(${picks}) AS p WHERE ${field("id")} = christmas_gifts.id)`,
			})
			.where(
				sql`id IN (SELECT ${field("id")} FROM json_each(${picks}) AS p)
					AND EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'christmas_gifts' AND record_id = christmas_gifts.id AND at = ${at}
					AND json_extract(after, '$.requestId') = ${requestId})`,
			)
			.returning({ id: t.christmasGifts.id }),
	]);
	const changed = results.at(1);
	return Array.isArray(changed) && changed.length === changes.length;
}
