/**
 * The morning brief's schedule: ONE message to the household's Discord channel per local day, built by `discord/brief.ts`.
 *
 * Stateless by slot, like the pull slots (no new table, no migration, no Setting): the first hourly tick at or after
 * {@link BRIEF_FIRST_HOUR}:00 household time posts it, and an audit line `daily-brief@<local date>` (table `scheduled_job`, the
 * same record `pull-overdue@<slot>` uses) says the day's brief was posted. The line is written ONLY after Discord took the post, so
 * a failed post (Discord down, a rate limit, numbers not readable yet) is tried again at each later tick that morning. From
 * {@link BRIEF_LAST_HOUR}:00 on it is given up for the day. It is on whenever the webhook secret is set.
 *
 * If that line can't be written (the database hiccups right after the post) it is written once more; if that fails too, the day
 * stays open and the next tick posts the brief a second time.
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

/** What one tick did about the morning brief. */
export type BriefOutcome =
	/** No usable webhook: nothing was read or sent. */
	| "off"
	/** Before 07:00 or from noon on (local): not the time. */
	| "not-now"
	/** Already posted today. */
	| "done"
	/** The numbers couldn't be read: nothing was sent, a later tick tries again. */
	| "no-brief"
	/** Discord took it (the day's line is written, or, rarely, couldn't be: see the file's comment). */
	| "sent"
	/** Discord, the network or the clock said no: nothing was remembered, a later tick tries again. */
	| "failed";

/** Whether `hour` (local, 0 to 23) is inside the window the brief may go in. */
export const inBriefWindow = (hour: number): boolean => hour >= BRIEF_FIRST_HOUR && hour < BRIEF_LAST_HOUR;

/** Writes the day's line, trying once more when the first write fails. Never throws. */
async function remember(db: Db, id: string, after: string, at: string): Promise<void> {
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			await record(db, id, "alert", after, at);
			return;
		} catch {
			// Try again once; after that the next tick posts the brief again.
		}
	}
}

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
		// Remembered only now: a failed post above leaves the day open for the next tick. The post has gone, so from here the
		// answer is "sent" whatever happens to the line: it is written again once if the first write fails, and if that fails
		// too the next tick posts the brief a second time (a known limit, better than a day with none).
		const after = JSON.stringify({ job: "daily-brief", date: here.date, chars: text.length });
		await remember(db, id, after, now.toISOString());
		return "sent";
	} catch {
		return "failed";
	}
}
