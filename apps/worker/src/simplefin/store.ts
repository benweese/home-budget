/**
 * Where the SimpleFIN access URL lives: the `sealed_value` column of ONE row of the existing `settings` table
 * (`simplefin_access`, made empty by migration 0004; no new table). Only this file reads or writes that column. It
 * holds the encrypted value (`sealed.ts`), never the plain one, and nothing here returns, logs or audits the value: the
 * audit line says only that the connection was made or removed.
 */

import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";

/** The settings row that holds the sealed access URL. */
export const SIMPLEFIN_KEY = "simplefin_access";
/** Its day: the row is not effective-dated (the connection is whatever is stored now), so it has one fixed day. */
export const SIMPLEFIN_DAY = "2000-01-01";

const where = and(eq(t.settings.key, SIMPLEFIN_KEY), eq(t.settings.effectiveFrom, SIMPLEFIN_DAY));

/** The sealed text, or null when nothing is stored. */
export async function loadSealed(db: Db): Promise<string | null> {
	const [row] = await db.select({ sealed: t.settings.sealedValue }).from(t.settings).where(where);
	return row?.sealed ?? null;
}

/**
 * The audit line (a conditional INSERT ... SELECT, NULL id = the next number), written only while the row is there: a write
 * that stored nothing leaves no line saying it did. The line says only that the connection was made or removed.
 */
const auditLine = (db: Db, action: "connect" | "disconnect", personId: string, at: string) =>
	db.insert(t.auditLog).select(
		sql`SELECT NULL, ${at}, 'person', ${personId}, ${action}, 'settings', ${`${SIMPLEFIN_KEY}@${SIMPLEFIN_DAY}`}, NULL,
			${JSON.stringify({ connected: action === "connect" })}, NULL
			WHERE EXISTS (SELECT 1 FROM settings WHERE key = ${SIMPLEFIN_KEY} AND effective_from = ${SIMPLEFIN_DAY})`,
	);

/**
 * Sets the stored value (null wipes it) and writes the audit line, in one batch. Throws when the row isn't there, so a
 * caller never says "saved" about a value that went nowhere (migration 0004 makes the row, and Settings rows are never deleted).
 */
async function setSealed(
	db: Db,
	value: string | null,
	action: "connect" | "disconnect",
	personId: string,
	at: string,
): Promise<void> {
	const [updated] = await db.batch([
		db.update(t.settings).set({ sealedValue: value }).where(where).returning({ key: t.settings.key }),
		auditLine(db, action, personId, at),
	]);
	if (updated.length !== 1) throw new RangeError("The SimpleFIN row is missing");
}

/** Stores the sealed value (replacing any earlier one) and writes the audit line. */
export const saveSealed = (db: Db, sealed: string, personId: string, at: string): Promise<void> =>
	setSealed(db, sealed, "connect", personId, at);

/** Wipes the stored value (the column goes back to null) and writes the audit line. */
export const wipeSealed = (db: Db, personId: string, at: string): Promise<void> =>
	setSealed(db, null, "disconnect", personId, at);
