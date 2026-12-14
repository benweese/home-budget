/**
 * The audit lines the bill-email handler writes: one per message, whatever happened. A line holds the outcome, a reason word,
 * ids and numbers (the item's id, a month, cents) and a short hash of the message id. NEVER the sender, the subject, the body, a
 * vendor's words or any email address: the email itself is not kept anywhere.
 */

import { and, eq, gte, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";

export const BILL_EMAIL_TABLE = "bill_email";

/** How many lines for dropped mail (a stranger, a failed check) are written in an hour: a flood can't fill the log. */
export const DROP_LINES_PER_HOUR = 20;

export type BillEmailOutcome =
	"set" | "proposed" | "check" | "unread" | "unmatched" | "drop" | "duplicate" | "off" | "error";

export interface AuditDetail {
	readonly reason?: string;
	readonly recurringId?: string;
	readonly month?: string;
	readonly amountCents?: number;
	readonly expectedCents?: number;
}

/** A short, stable, non-reversible reference for a message: the first 16 hex digits of the SHA-256 of its id. */
export async function messageRef(parts: readonly string[]): Promise<string> {
	const bytes = new TextEncoder().encode(parts.join("\u0000"));
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
	return [...digest.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Appends one line for the message. Dropped mail is capped per hour. Returns whether a line was written. */
export async function auditBillEmail(
	db: Db,
	at: string,
	ref: string,
	outcome: BillEmailOutcome,
	detail: AuditDetail = {},
): Promise<boolean> {
	if (outcome === "drop") {
		const since = new Date(Date.parse(at) - 3_600_000).toISOString();
		const row = await db
			.select({ n: sql<number>`count(*)` })
			.from(t.auditLog)
			.where(
				and(
					eq(t.auditLog.tableName, BILL_EMAIL_TABLE),
					eq(t.auditLog.action, "bill-email-drop"),
					gte(t.auditLog.at, since),
				),
			)
			.get();
		if ((row?.n ?? 0) >= DROP_LINES_PER_HOUR) return false;
	}
	await db.insert(t.auditLog).values({
		at,
		actorKind: "system",
		actorId: null,
		action: `bill-email-${outcome}`,
		tableName: BILL_EMAIL_TABLE,
		recordId: ref,
		before: null,
		after: JSON.stringify({ outcome, ...detail }),
		runId: null,
	});
	return true;
}

/** True when a message with this reference already left a line that isn't a drop (a retried delivery). */
export async function alreadyHandled(db: Db, ref: string): Promise<boolean> {
	const rows = await db
		.select({ id: t.auditLog.id })
		.from(t.auditLog)
		.where(
			and(
				eq(t.auditLog.tableName, BILL_EMAIL_TABLE),
				eq(t.auditLog.recordId, ref),
				inArray(t.auditLog.action, [
					"bill-email-set",
					"bill-email-proposed",
					"bill-email-check",
					"bill-email-unread",
					"bill-email-unmatched",
				]),
			),
		)
		.limit(1);
	return rows.length > 0;
}
