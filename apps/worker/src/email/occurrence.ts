/**
 * The ONE place the email handler sets a single month's amount of a recurring item: `setOccurrenceAmount`.
 *
 * It is the Lynx Ledger's own "Edit this one" for the bill's planned date (core's `billOccurrenceInMonth` finds the date from the item and
 * the month, `occurrenceEditCheck` checks it, the route's `occurrenceWrite` saves it), so the check, the audit line and the Put it back are
 * the app's own. The recurring rule is never touched. The change is attributed to the reserved person `SYSTEM_EMAIL_PERSON` (created on first use: no role,
 * archived, so never listed), because the change row and the request's work row name a person.
 *
 * It writes nothing, and says so (`applied: false`, with a reason), when the item's date in that month is gone (passed, already
 * a transaction, skipped), is not exactly one, or the amount is what the date says already; the handler then posts "found, nothing was
 * changed" and the proposal is kept as an audit line (action `bill-email-proposal`).
 */

import { billOccurrenceInMonth, occurrenceEditCheck } from "@home-budget/core";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { clockAt } from "../api/clock.ts";
import type { Bindings } from "../api/env.ts";
import type { Viewer } from "../api/env.ts";
import { occurrenceWrite } from "../api/routes/ledger.ts";
import { readInput } from "../api/routes/pages.ts";
import { ledgerSnapshotOf } from "../api/snapshots.ts";
import { createDb, type Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { BILL_EMAIL_TABLE } from "./audit.ts";

/** The reserved person the email's changes are attributed to (created on first use, `ensureSystemPerson`). Never a login. */
// `role: "admin"` only satisfies `Viewer`; the stored row has no role (no login) and is archived (see `ensureSystemPerson`).
export const SYSTEM_EMAIL_PERSON: Viewer = {
	id: "system-bob-email",
	name: "Bob (from email)",
	role: "admin",
};

/** Whether a forwarded bill changed the month's amount, and if not, why. */
export interface OccurrenceResult {
	/** True when the month's amount really changed; false when it was only recorded as a proposal. */
	readonly applied: boolean;
	/** When not applied: `none` (no such planned date), `many`, `same` (already that amount) or `refused`. */
	readonly why?: "none" | "many" | "same" | "refused";
}

/**
 * Makes sure the reserved person exists (a no-op once it does): no role (no login) and archived from the start, so it is never in a
 * list, a picker, a tag or a count. Written here, only when a bill is about to be set, so no migration or seed carries a person that
 * is not one.
 */
export async function ensureSystemPerson(db: Db, at: string): Promise<void> {
	await db.insert(t.people).select(
		sql`SELECT ${SYSTEM_EMAIL_PERSON.id}, ${SYSTEM_EMAIL_PERSON.name}, NULL, 'bob-from-email', NULL, NULL, NULL, NULL, NULL, NULL, NULL, ${at}, ${at}
			WHERE NOT EXISTS (SELECT 1 FROM people WHERE id = ${SYSTEM_EMAIL_PERSON.id})`,
	);
}

const dollarsText = (cents: number): string =>
	`${String(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, "0")}`;

/**
 * Sets the amount of `recurringId`'s occurrence in `month` ("YYYY-MM") to `cents` (signed like the item: money out is
 * negative). Never touches the recurring rule. `at` is the moment, `ref` the message's id hash (also the request id, so the same
 * message writes once).
 */
export async function setOccurrenceAmount(
	env: Bindings,
	recurringId: string,
	month: string,
	cents: number,
	meta: { readonly at: string; readonly ref: string },
): Promise<OccurrenceResult> {
	const db = createDb(env.DB);
	const recordProposal = async (): Promise<void> => {
		await db.insert(t.auditLog).select(
			sql`SELECT NULL, ${meta.at}, 'system', NULL, 'bill-email-proposal', ${BILL_EMAIL_TABLE}, ${meta.ref}, NULL,
				${JSON.stringify({ recurringId, month, amountCents: cents })}, NULL`,
		);
	};
	const settingRows = await db.select(t.settingColumns).from(t.settings);
	const clock = clockAt(new Date(meta.at), false, settingRows);
	// The Ledger is read as the household's admin (the reserved person is archived, so the snapshot has no such person); the change is
	// recorded as the reserved person.
	const admin = await db
		.select({ id: t.people.id, name: t.people.name })
		.from(t.people)
		.where(and(eq(t.people.role, "admin"), isNull(t.people.archivedAt)))
		.orderBy(asc(t.people.id))
		.get();
	if (admin === undefined) {
		await recordProposal();
		return { applied: false, why: "refused" };
	}
	const reader: Viewer = { id: admin.id, name: admin.name, role: "admin" };
	const snapshot = ledgerSnapshotOf(await readInput(db, clock, reader));
	const found = billOccurrenceInMonth(snapshot, recurringId, month, clock.now);
	if (!found.ok) {
		await recordProposal();
		return { applied: false, why: found.reason };
	}
	// Already what that date says: nothing to write.
	if (found.amountCents === cents) {
		await recordProposal();
		return { applied: false, why: "same" };
	}
	await ensureSystemPerson(db, meta.at);
	const request = {
		...found.ref,
		amountText: dollarsText(Math.abs(cents)),
		name: found.name,
		date: found.date,
	};
	const answer = await occurrenceWrite(
		db,
		reader,
		clock,
		`email-${meta.ref}`,
		"edit",
		found.ref,
		(snap, now) => occurrenceEditCheck(snap, request, now),
		SYSTEM_EMAIL_PERSON,
	);
	if (!answer.ok) {
		await recordProposal();
		return { applied: false, why: answer.kind === "same" ? "same" : "refused" };
	}
	return { applied: true };
}
