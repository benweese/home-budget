/**
 * The write behind a weekly envelope's Change amount (MR-183). Like `envelope-writes.ts`: core decides (`weeklyAmountCheck`), this
 * file persists exactly that in one `db.batch`, with one audit line that also keeps the request id, what was asked and the answer,
 * so a repeat of the same request gets the first answer back and writes nothing. The amount is one row of
 * `envelope_weekly_amounts` ("from this week's first day, this many cents"): a change that starts on a day that already has a row
 * updates that row's cents (its key never changes), and any other day inserts a new row. Weeks before it keep the amount they had.
 * The audit line is written only while the envelope's history still holds the line count the person saw (`version`), and the row
 * is touched only when that line was written, so two presses can't both win and a stale one writes nothing.
 */

import type { IsoDate } from "@home-budget/core";
import { and, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { activeRow, atVersion, lineWritten, requestUnseen } from "./envelope-writes.ts";
import { auditWhen } from "./item-writes.ts";

/** A weekly amount change that core accepted (Admin only, MR-183). */
export interface WeeklyAmountWrite {
	readonly requestId: string;
	/** What was asked, as `replayEnvelope` compares it. */
	readonly request: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	readonly id: string;
	/** The `version` the person was looking at. */
	readonly version: number;
	/** The first day the new amount is in force. */
	readonly from: IsoDate;
	readonly cents: number;
	/** The amount in force on that day before the change (none when no amount was in force). */
	readonly before: number | null;
	/** What the person is told; kept with the audit line so a repeat says the same. */
	readonly answer: unknown;
}

/** Writes the audit line and the amount row, only while the envelope is unchanged since `version`. The caller reads back whether it landed. */
export async function persistWeeklyAmount(db: Db, write: WeeklyAmountWrite): Promise<void> {
	const { id, version, requestId, request, viewer, clock, from, cents, before, answer } = write;
	const at = clock.now.toISOString();
	const landed = lineWritten(id, requestId, at);
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: "update",
				table: "envelopes",
				recordId: id,
				before: { weeklyAmountCents: before, from },
				after: { weeklyAmountCents: cents, from, requestId, request, answer },
			},
			sql`${activeRow(id)} AND ${requestUnseen(requestId)} AND ${atVersion(id, version)}`,
		),
		db
			.update(t.envelopeWeeklyAmounts)
			.set({ cents })
			.where(
				and(
					eq(t.envelopeWeeklyAmounts.envelopeId, id),
					eq(t.envelopeWeeklyAmounts.effectiveFrom, from),
					landed,
				),
			),
		db.insert(t.envelopeWeeklyAmounts).select(
			sql`SELECT ${id}, ${from}, ${cents} WHERE ${landed}
				AND NOT EXISTS (SELECT 1 FROM envelope_weekly_amounts WHERE envelope_id = ${id} AND effective_from = ${from})`,
		),
	];
	await db.batch(statements);
}
