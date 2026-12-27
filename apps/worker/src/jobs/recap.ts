/**
 * The monthly recap post: ONE message to the household's Discord channel on the 1st of each month, built by `discord/recap.ts` (last
 * month against the six before it, and who spent it). It rides the morning brief's mechanism: the same webhook and hourly tick, stateless
 * by slot (no table, no migration, no Setting). The first tick from 08:00 on the 1st (household time), an hour after the brief, posts it,
 * and an audit line `monthly-recap@<recapped month>` (table `scheduled_job`) says it went. The line is written ONLY after Discord took the
 * post, so a failed post (Discord down, a rate limit, numbers unreadable) is tried again at each later tick that morning; from noon it is
 * given up for the month. A month with no history or nothing spent says nothing (no post, no line). On whenever the webhook secret is set.
 *
 * Never throws, never logs, never changes what the tick did. The caller passes the webhook address in (only `scheduled.ts` reads the secret).
 */

import { addMonths, momentInZone, monthOf } from "@home-budget/core";
import { and, eq } from "drizzle-orm";
import { clockAt } from "../api/clock.ts";
import type { Bindings } from "../api/env.ts";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { loadRecapText } from "../discord/recap.ts";
import { parseWebhook, sendText } from "../notify/discord.ts";
import type { Fetch } from "../simplefin/client.ts";
import { JOB_RECORD_TABLE, record } from "./dispatch.ts";

/** The first local hour the recap may be posted (08:00), an hour after the morning brief. */
export const RECAP_FIRST_HOUR = 8;
/** The local hour from which a recap that hasn't gone is given up for the month (noon). */
export const RECAP_LAST_HOUR = 12;
/** The only day of the month it is posted. */
export const RECAP_DAY = 1;

/** The audit line that says a month's recap was posted (the month it recaps). */
export const recapRecordId = (month: string): string => `monthly-recap@${month}`;

/** What one tick did about the monthly recap. */
export type RecapOutcome =
	/** No usable webhook: nothing was read or sent. */
	| "off"
	/** Not the 1st, or before 08:00 or from noon on (local). */
	| "not-now"
	/** Already posted for this month. */
	| "done"
	/** Nothing to set out (no history, nothing spent) or the numbers couldn't be read: nothing was sent. */
	| "no-recap"
	/** Discord took it. */
	| "sent"
	/** Discord, the network or the clock said no: nothing was remembered, a later tick tries again. */
	| "failed";

/** Whether the local `day` and `hour` are inside the window the recap may go in. */
export const inRecapWindow = (day: number, hour: number): boolean =>
	day === RECAP_DAY && hour >= RECAP_FIRST_HOUR && hour < RECAP_LAST_HOUR;

/** Writes the month's line, trying once more when the first write fails. Never throws. */
async function remember(db: Db, id: string, after: string, at: string): Promise<void> {
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			await record(db, id, "alert", after, at);
			return;
		} catch {
			// Try again once; after that the next tick posts the recap again.
		}
	}
}

/** Posts the month's recap if it is time and it hasn't gone yet. See the file's comment. */
export async function postMonthlyRecap(
	env: Bindings,
	db: Db,
	webhookUrl: string | undefined,
	now: Date,
	send?: Fetch,
): Promise<RecapOutcome> {
	try {
		// No (or a bad) webhook: do not even touch the database.
		if (parseWebhook(webhookUrl) === undefined) return "off";
		const rows = await db.select(t.settingColumns).from(t.settings);
		const { timeZone } = clockAt(now, false, rows);
		const here = momentInZone(now, timeZone);
		if (!inRecapWindow(Number(here.date.slice(8, 10)), here.hour)) return "not-now";
		const month = addMonths(monthOf(here.date), -1);
		const id = recapRecordId(month);
		const [already] = await db
			.select({ id: t.auditLog.id })
			.from(t.auditLog)
			.where(and(eq(t.auditLog.tableName, JOB_RECORD_TABLE), eq(t.auditLog.recordId, id)));
		if (already !== undefined) return "done";
		const answer = await loadRecapText(env, now, { month });
		if (answer.kind !== "ok" || answer.view.state !== "ok") return "no-recap";
		const sent = await sendText(webhookUrl, answer.text, send);
		if (sent !== "sent") return "failed";
		const after = JSON.stringify({ job: "monthly-recap", month, chars: answer.text.length });
		await remember(db, id, after, now.toISOString());
		return "sent";
	} catch {
		return "failed";
	}
}
