/**
 * The ONE place the email handler sets a single month's amount of a recurring item: `setOccurrenceAmount`.
 *
 * Per-occurrence overrides (the `occurrence_changes` table and its write) are another change's work and are not on `main` yet.
 * Until they are, this file holds a STUB: it records what it would have set as an audit line (action `bill-email-proposal`) and
 * reports `applied: false`, so the household is told "found, nothing changed" and no amount is ever written to the item itself
 * (the rule tables are written by people only).
 *
 * TO SWITCH ON THE REAL THING: replace the body of `setOccurrenceAmount` with a call to the override writer (the occurrence
 * edit's `persistOccurrence` with an `override` plan for that item and month's scheduled day, actor = system) and return
 * `{ applied: true }`. Nothing else in the handler changes. Keep the signature: the handler and its tests depend only on it.
 */

import { sql } from "drizzle-orm";
import type { Bindings } from "../api/env.ts";
import { createDb } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { BILL_EMAIL_TABLE } from "./audit.ts";

export interface OccurrenceResult {
	/** True when the month's amount really changed; false when it was only recorded as a proposal. */
	readonly applied: boolean;
}

/**
 * Sets the amount of `recurringId`'s occurrence in `month` ("YYYY-MM") to `cents` (signed like the item: money out is
 * negative). Never touches the recurring rule. `at` is the moment, `ref` the message's id hash.
 */
export async function setOccurrenceAmount(
	env: Bindings,
	recurringId: string,
	month: string,
	cents: number,
	meta: { readonly at: string; readonly ref: string },
): Promise<OccurrenceResult> {
	// STUB: record the proposal, change nothing.
	const db = createDb(env.DB);
	await db.insert(t.auditLog).select(
		sql`SELECT NULL, ${meta.at}, 'system', NULL, 'bill-email-proposal', ${BILL_EMAIL_TABLE}, ${meta.ref}, NULL,
			${JSON.stringify({ recurringId, month, amountCents: cents })}, NULL`,
	);
	return { applied: false };
}
