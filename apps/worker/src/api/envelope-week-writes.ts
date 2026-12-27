/**
 * The write behind "Close this week" and "Reopen" on a weekly envelope (MR-184, MR-185): one row of `envelope_closures` for the
 * envelope and the week, and one audit line. Like `envelope-writes.ts`: core decides (`weekChangeCheck`), this file persists exactly
 * that in one `db.batch`. The audit line is written only while the envelope's history still holds the line count the person saw and
 * no line has this request id, and the closure row changes only once that line is written, so two presses can't both win and a stale
 * press writes nothing. Nothing is deleted: a close inserts the week's row (or clears `reopened_at` when the week was closed and
 * reopened before), a reopen fills `reopened_at`.
 */

import type { IsoDate, WeekAction } from "@home-budget/core";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Clock, Viewer } from "./env.ts";
import { atVersion, lineWritten, requestUnseen } from "./envelope-writes.ts";
import { auditWhen } from "./item-writes.ts";

/** A close or reopen of one weekly envelope's week that core accepted (Admin only, MR-184, MR-185). */
export interface WeekChangeWrite {
	readonly requestId: string;
	/** What was asked, as `replayEnvelope` compares it. */
	readonly request: string;
	readonly viewer: Viewer;
	readonly clock: Clock;
	readonly id: string;
	/** The `version` the person was looking at. */
	readonly version: number;
	readonly action: WeekAction;
	/** The week's first day (this week's Tuesday). */
	readonly week: IsoDate;
	/** What the person is told; kept with the audit line so a repeat says the same. */
	readonly answer: unknown;
}

/** The closure for this envelope and week stands (it exists and has not been reopened). */
const closedNow = (id: string, week: IsoDate) =>
	sql`EXISTS (SELECT 1 FROM envelope_closures WHERE envelope_id = ${id} AND week_start = ${week} AND reopened_at IS NULL)`;

/** The envelope is a weekly one that is not archived. */
const weeklyRow = (id: string) =>
	sql`EXISTS (SELECT 1 FROM envelopes WHERE id = ${id} AND cadence = 'weekly' AND archived_at IS NULL)`;

/**
 * Closes or reopens a weekly envelope for `week`, with its audit line. Nothing is written when the envelope is gone, it changed
 * since, the week is already in that state, or this request's line already exists: the caller reads the answer back from the line.
 */
export async function persistWeekChange(db: Db, write: WeekChangeWrite): Promise<void> {
	const { id, version, requestId, request, viewer, clock, action, week, answer } = write;
	const at = clock.now.toISOString();
	const closing = action === "close";
	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		auditWhen(
			db,
			{
				at,
				actorId: viewer.id,
				action: closing ? "close-week" : "reopen-week",
				table: "envelopes",
				recordId: id,
				before: { weekClosed: !closing, week },
				after: { weekClosed: closing, week, requestId, request, answer },
			},
			sql`${weeklyRow(id)} AND ${requestUnseen(requestId)} AND ${atVersion(id, version)} AND ${
				closing ? sql`NOT ${closedNow(id, week)}` : closedNow(id, week)
			}`,
		),
	];
	const landed = lineWritten(id, requestId, at);
	const row = and(eq(t.envelopeClosures.envelopeId, id), eq(t.envelopeClosures.weekStart, week));
	if (closing) {
		// A week closed and reopened before: take that row back (its key never changes). Otherwise this is the first time it is closed.
		statements.push(
			db
				.update(t.envelopeClosures)
				.set({ reopenedAt: null, closedBy: viewer.id, closedAt: at })
				.where(and(row, isNotNull(t.envelopeClosures.reopenedAt), landed)),
			db.insert(t.envelopeClosures).select(
				sql`SELECT ${id}, ${week}, ${viewer.id}, ${at}, NULL WHERE ${landed}
					AND NOT EXISTS (SELECT 1 FROM envelope_closures WHERE envelope_id = ${id} AND week_start = ${week})`,
			),
		);
	} else {
		statements.push(db.update(t.envelopeClosures).set({ reopenedAt: at }).where(and(row, landed)));
	}
	await db.batch(statements);
}
