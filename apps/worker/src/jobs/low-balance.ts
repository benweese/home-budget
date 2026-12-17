/**
 * The low-balance alert's schedule (MR-350, `docs/hourly-jobs.md`): at most ONE Discord message per dip, from the hourly tick.
 *
 * Stateless like the morning brief (no table, no migration, no cron of its own): each tick, inside {@link ALERT_FIRST_HOUR}:00 to
 * {@link ALERT_LAST_HOUR}:00 household time and only when the webhook secret is set and there is a level to measure against (the optional
 * `low_balance_floor` Setting, else the cushion), it asks core's `lowBalanceWarning` about the next five days. A dip is posted when it is new, and remembered by an audit line
 * `low-balance@<dip date>@<n>` (table `scheduled_job`, written ONLY after Discord took the post; its `after` holds the balance it was posted with, so
 * core's `lowBalanceAlertDue` can tell a worse dip from the same one). A failed post leaves nothing behind and is tried again at the next tick.
 *
 * Quiet on purpose: old or missing bank data says nothing (`unknown`), so a stale balance never raises a false alarm; a household with neither a floor nor a
 * cushion gets no alert. Never throws, never logs, never changes what the tick did. The caller passes the webhook in
 * (only `scheduled.ts` reads the secret).
 */

import {
	LOW_BALANCE_LOOK_AHEAD_DAYS,
	lowBalanceAlertDue,
	lowBalanceWarning,
	momentInZone,
} from "@home-budget/core";
import { and, eq, like } from "drizzle-orm";
import { clockAt } from "../api/clock.ts";
import type { Bindings } from "../api/env.ts";
import { lowBalanceLevelOn } from "../db/settings.ts";
import { createDb, type Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { dashboardView } from "../discord/household.ts";
import { lowBalanceText } from "../discord/low-balance.ts";
import { parseWebhook, sendText } from "../notify/discord.ts";
import type { Fetch } from "../simplefin/client.ts";
import { JOB_RECORD_TABLE, record } from "./dispatch.ts";

/** The first local hour the alert may be posted (07:00), so it never wakes anyone. */
export const ALERT_FIRST_HOUR = 7;

/** The local hour from which no alert goes out until tomorrow (21:00). */
export const ALERT_LAST_HOUR = 21;

/** The audit line for the `n`th post about the dip on `date` (n starts at 1). */
export const lowBalanceRecordId = (date: string, n: number): string => `low-balance@${date}@${String(n)}`;

export type LowBalanceOutcome =
	/** No usable webhook: nothing was read or sent. */
	| "off"
	/** Before 07:00 or from 21:00 on (local). */
	| "not-now"
	/** Neither a floor nor a usable cushion is set. */
	| "no-floor"
	/** The numbers couldn't be read: nothing was sent. */
	| "no-data"
	/** The bank data is old or missing: nothing is said either way. */
	| "unknown"
	/** No day in the next five ends under the floor. */
	| "clear"
	/** A dip, but this one (or one as bad) was already posted. */
	| "done"
	/** Discord took it and the line is written (or, rarely, couldn't be: the next tick posts it again). */
	| "sent"
	/** Discord, the network or the clock said no, or something broke: nothing was remembered, a later tick tries again. */
	| "failed";

/** Whether `hour` (local, 0 to 23) is inside the window the alert may go in. */
export const inAlertWindow = (hour: number): boolean => hour >= ALERT_FIRST_HOUR && hour < ALERT_LAST_HOUR;

/** The highest post number and the balances (cents) this dip day was already posted with, from its audit lines; a line that can't be read counts as no balance. */
async function alreadyPosted(db: Db, date: string): Promise<{ highest: number; balances: number[] }> {
	const rows = await db
		.select({ recordId: t.auditLog.recordId, after: t.auditLog.after })
		.from(t.auditLog)
		.where(
			and(eq(t.auditLog.tableName, JOB_RECORD_TABLE), like(t.auditLog.recordId, `low-balance@${date}@%`)),
		);
	const balances = rows.flatMap((row) => {
		try {
			const parsed: unknown = JSON.parse(row.after ?? "");
			const cents: unknown =
				typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, "balanceCents") : undefined;
			return typeof cents === "number" && Number.isSafeInteger(cents) ? [cents] : [];
		} catch {
			return [];
		}
	});
	// The next line is numbered after the highest one, never by counting: `record` ignores an id that exists, so a gap in the numbers
	// (a line that was never written) must not make the next write a silent no-op that posts the dip again every tick.
	const highest = Math.max(
		0,
		...rows
			.map((row) => Number(row.recordId.slice(row.recordId.lastIndexOf("@") + 1)))
			.filter(Number.isSafeInteger),
	);
	return { highest, balances };
}

/** Writes the post's line, trying once more when the first write fails. Never throws. */
async function remember(db: Db, id: string, after: string, at: string): Promise<void> {
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			await record(db, id, "alert", after, at);
			return;
		} catch {
			// Try again once; after that the next tick posts the alert again.
		}
	}
}

/** Posts the low-balance alert if there is a new dip. See the file's comment. */
export async function postLowBalanceAlert(
	env: Bindings,
	db: Db,
	webhookUrl: string | undefined,
	now: Date,
	send?: Fetch,
): Promise<LowBalanceOutcome> {
	try {
		// No (or a bad) webhook: do not even touch the database.
		if (parseWebhook(webhookUrl) === undefined) return "off";
		const rows = await db.select(t.settingColumns).from(t.settings);
		const { timeZone, today } = clockAt(now, false, rows);
		if (!inAlertWindow(momentInZone(now, timeZone).hour)) return "not-now";
		const floorCents = lowBalanceLevelOn(rows, today);
		if (floorCents === undefined) return "no-floor";
		let snapshot;
		try {
			snapshot = await dashboardView(env, now);
		} catch {
			// The bank hasn't reported checking yet, or the numbers can't be read: no alert is better than a wrong one.
			return "no-data";
		}
		const result = lowBalanceWarning(snapshot, now, {
			floorCents,
			lookAheadDays: LOW_BALANCE_LOOK_AHEAD_DAYS,
		});
		if (result.kind === "unknown") return "unknown";
		if (result.kind === "clear") return "clear";
		const { dip } = result;
		const before = await alreadyPosted(db, dip.date);
		if (!lowBalanceAlertDue(dip, before.balances)) return "done";
		const sent = await sendText(webhookUrl, lowBalanceText(dip, floorCents), send);
		// The address was checked above, so what is left is a post Discord refused.
		if (sent !== "sent") return "failed";
		const after = JSON.stringify({ job: "low-balance", date: dip.date, balanceCents: dip.balanceCents });
		await remember(db, lowBalanceRecordId(dip.date, before.highest + 1), after, now.toISOString());
		return "sent";
	} catch {
		return "failed";
	}
}

/**
 * What the alert would say at `now` for a floor of `floorCents` (the Setting's value when none is given), for the preview script: the
 * text, or a plain sentence saying why there is none. Reads only; sends and writes nothing; ignores the hour window and the audit
 * lines (a repeat would be silent, but the preview shows what the dip says).
 */
export async function previewLowBalance(env: Bindings, now: Date, floorCents?: number): Promise<string> {
	try {
		const rows = await createDb(env.DB).select(t.settingColumns).from(t.settings);
		const floor = floorCents ?? lowBalanceLevelOn(rows, clockAt(now, false, rows).today);
		if (floor === undefined)
			return "No floor or cushion is set: nothing would be sent. Pass a floor, in cents, to see a dip.";
		const result = lowBalanceWarning(await dashboardView(env, now), now, {
			floorCents: floor,
			lookAheadDays: LOW_BALANCE_LOOK_AHEAD_DAYS,
		});
		if (result.kind === "unknown") return "The bank numbers are old or missing, so nothing would be sent.";
		if (result.kind === "clear")
			return `No day in the next ${String(LOW_BALANCE_LOOK_AHEAD_DAYS)} days ends under the floor.`;
		return lowBalanceText(result.dip, floor);
	} catch {
		return "The numbers can't be read yet (the bank hasn't reported checking, or the local database isn't set up: run db:reset:local).";
	}
}
