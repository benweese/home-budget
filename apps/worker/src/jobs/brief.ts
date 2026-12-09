/**
 * The morning brief's schedule: ONE message to the household's Discord channel per local day, built by `discord/brief.ts`.
 *
 * Stateless by slot, like the pull slots (no new table, no migration, no Setting): the first hourly tick at or after
 * {@link BRIEF_FIRST_HOUR}:00 household time posts it, and an audit line `daily-brief@<local date>` (table `scheduled_job`, the
 * same record `pull-overdue@<slot>` uses) says the day's brief was posted. The line is written ONLY after Discord took the post, so
 * a failed post (Discord down, a rate limit, numbers not readable yet) is tried again at each later tick that morning. From
 * {@link BRIEF_LAST_HOUR}:00 on it is given up for the day. It is on whenever the webhook secret is set.
 *
 * Never throws, never logs, never changes what the tick did. The caller passes the webhook address in (only `scheduled.ts`
 * reads the secret).
 */

import { momentInZone } from "@home-budget/core";
import { and, eq } from "drizzle-orm";
import { clockAt } from "../api/clock.ts";
import type { Bindings } from "../api/env.ts";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { loadBrief } from "../discord/brief.ts";
import { parseWebhook, sendText } from "../notify/discord.ts";
import type { Fetch } from "../simplefin/client.ts";
import { JOB_RECORD_TABLE, record } from "./dispatch.ts";

/** The first local hour the brief may be posted (07:00). */
export const BRIEF_FIRST_HOUR = 7;

/** The local hour from which a brief that hasn't gone is given up for the day (noon). */
export const BRIEF_LAST_HOUR = 12;

/** The audit line that says a day's brief was posted. */
export const briefRecordId = (date: string): string => `daily-brief@${date}`;

export type BriefOutcome =
	/** No usable webhook: nothing was read or sent. */
	| "off"
	/** Before 07:00 or from noon on (local): not the time. */
	| "not-now"
	/** Already posted today. */
	| "done"
	/** The numbers couldn't be read: nothing was sent, a later tick tries again. */
	| "no-brief"
	/** Discord took it. */
	| "sent"
	/** Discord, the network or the clock said no: nothing was remembered, a later tick tries again. */
	| "failed";

/** Whether `hour` (local, 0 to 23) is inside the window the brief may go in. */
export const inBriefWindow = (hour: number): boolean => hour >= BRIEF_FIRST_HOUR && hour < BRIEF_LAST_HOUR;

/** Posts today's brief if it is time and it hasn't gone yet. See the file's comment. */
export async function postDailyBrief(
	env: Bindings,
	db: Db,
	webhookUrl: string | undefined,
	now: Date,
	send?: Fetch,
): Promise<BriefOutcome> {
	try {
		// No (or a bad) webhook: do not even touch the database.
		if (parseWebhook(webhookUrl) === undefined) return "off";
		const rows = await db.select(t.settingColumns).from(t.settings);
		const { timeZone } = clockAt(now, false, rows);
		const here = momentInZone(now, timeZone);
		if (!inBriefWindow(here.hour)) return "not-now";
		const id = briefRecordId(here.date);
		const [already] = await db
			.select({ id: t.auditLog.id })
			.from(t.auditLog)
			.where(and(eq(t.auditLog.tableName, JOB_RECORD_TABLE), eq(t.auditLog.recordId, id)));
		if (already !== undefined) return "done";
		const text = await loadBrief(env, now);
		if (text === undefined) return "no-brief";
		const sent = await sendText(webhookUrl, text, send);
		// The address was checked above, so "off" and "bad-url" are not possible here: what is left is a post Discord refused.
		if (sent !== "sent") return "failed";
		// Remembered only now: a failed post above leaves the day open for the next tick.
		await record(
			db,
			id,
			"alert",
			JSON.stringify({ job: "daily-brief", date: here.date, chars: text.length }),
			now.toISOString(),
		);
		return "sent";
	} catch {
		return "failed";
	}
}
