/**
 * The audit lines the bill-email handler writes: one per message, whatever happened. A line holds the outcome, a reason word,
 * ids and numbers (the item's id, a month, cents) and a short hash of the message id. NEVER the sender, the subject, the body, a
 * vendor's words or any email address: the email itself is not kept anywhere.
 */

import { and, eq, gte, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { SendResult } from "../notify/discord.ts";

/** The audit table name of the bill-email lines, which the hourly caps count. */
export const BILL_EMAIL_TABLE = "bill_email";

/** How many lines of ANY kind the handler writes in an hour: nothing a flood sends can fill the log. */
export const AUDIT_LINES_PER_HOUR = 20;
/** Of those, how many may be for dropped mail (a stranger, a failed check): a flood of strangers can't use up the room for a real bill. */
export const DROP_LINES_PER_HOUR = 10;
/** How many Discord posts the handler makes in an hour. */
export const POSTS_PER_HOUR = 5;
/** The outcomes that post to Discord (one post each, while under the cap). */
const POSTING = ["set", "proposed", "check", "unread", "unmatched"] as const;

/** What happened to one forwarded bill. */
export type BillEmailOutcome =
	"set" | "proposed" | "check" | "unread" | "unmatched" | "drop" | "duplicate" | "off" | "error";

/**
 * What became of the Discord line for a message: Discord's own answer, or `capped` when the hour's post cap was used up. A message
 * that posts nothing (a dropped one, a duplicate, an error) has no `post` field at all.
 */
export type PostResult = SendResult | "capped";

/** The ids and numbers a bill-email audit line may hold; never words from the email. */
export interface AuditDetail {
	readonly reason?: string;
	readonly recurringId?: string;
	readonly month?: string;
	readonly amountCents?: number;
	readonly expectedCents?: number;
	/** Whether the Discord line went out, and if not, why (the line is written after the post, so it can hold the answer). */
	readonly post?: PostResult;
	/** Only when `post` is `failed`: `timeout`, `network` or `http-<status>` (429 rate limit, 404 the webhook is gone). */
	readonly postWhy?: "timeout" | "network" | `http-${string}`;
}

/** A short, stable, non-reversible reference for a message: the first 16 hex digits of the SHA-256 of its id. */
export async function messageRef(parts: readonly string[]): Promise<string> {
	const bytes = new TextEncoder().encode(parts.join("\u0000"));
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
	return [...digest.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const hourBefore = (at: string): string => new Date(Date.parse(at) - 3_600_000).toISOString();

async function countLines(db: Db, at: string, actions: readonly string[] | undefined): Promise<number> {
	const row = await db
		.select({ n: sql<number>`count(*)` })
		.from(t.auditLog)
		.where(
			and(
				eq(t.auditLog.tableName, BILL_EMAIL_TABLE),
				actions === undefined
					? sql`${t.auditLog.action} LIKE 'bill-email-%'`
					: inArray(t.auditLog.action, [...actions]),
				gte(t.auditLog.at, hourBefore(at)),
			),
		)
		.get();
	return row?.n ?? 0;
}

/** True when the hour's line cap is already used: the handler then ignores the message without reading it. */
export async function auditFull(db: Db, at: string): Promise<boolean> {
	return (await countLines(db, at, undefined)) >= AUDIT_LINES_PER_HOUR;
}

/**
 * True while this hour's Discord posts (counted from the lines that post, NOT yet including this message's, which is written
 * after the post) are under the cap.
 */
export async function mayPost(db: Db, at: string): Promise<boolean> {
	return (
		(await countLines(
			db,
			at,
			POSTING.map((o) => `bill-email-${o}`),
		)) < POSTS_PER_HOUR
	);
}

/**
 * Appends one line for the message. Every line is capped per hour (and dropped mail at less than that). Returns whether a line was
 * written. The count and the insert are two statements, so two messages at the very same moment can overshoot a cap by a line or
 * two (documented in ADR 0050).
 */
export async function auditBillEmail(
	db: Db,
	at: string,
	ref: string,
	outcome: BillEmailOutcome,
	detail: AuditDetail = {},
): Promise<boolean> {
	if (await auditFull(db, at)) return false;
	if (outcome === "drop" && (await countLines(db, at, ["bill-email-drop"])) >= DROP_LINES_PER_HOUR)
		return false;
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
