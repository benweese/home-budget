/**
 * The reminders' Discord ping (MR-457): at most ONE message per tick, listing the open reminders that came due (their day is today or
 * has gone by) and that Bob hasn't pinged for yet. From the hourly tick, only when the webhook secret is set, and only between
 * {@link ALERT_FIRST_HOUR}:00 and {@link ALERT_LAST_HOUR}:00 household time, so it never wakes anyone.
 *
 * What remembers a ping is the row's own `notified_at`, written ONLY after Discord took the post: a failed post leaves it empty and is
 * tried again at the next tick; a reminder ticked off or removed before its ping is never pinged; a changed day clears the mark
 * (`reminder-writes.ts`). If the mark can't be written it is tried once more; if that fails too the next tick posts the same
 * reminders again (a known limit, better than a missed one).
 *
 * Never throws, never logs, never changes what the tick did. The caller passes the webhook address in (only `scheduled.ts` reads the
 * secret). The text is the household's own words on its private channel, like the morning brief; mentions are switched off by `sendText`.
 */

import { momentInZone, reminderPingText, remindersToPing } from "@home-budget/core";
import { and, inArray, isNull } from "drizzle-orm";
import { clockAt } from "../api/clock.ts";
import { pingCandidatesOf } from "../api/reminders-data.ts";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { parseWebhook, sendText } from "../notify/discord.ts";
import type { Fetch } from "../simplefin/client.ts";
import { inAlertWindow } from "./low-balance.ts";

export type ReminderPingOutcome =
	/** No usable webhook: nothing was read or sent. */
	| "off"
	/** Before 07:00 or from 21:00 on (local). */
	| "not-now"
	/** Nothing is due that hasn't been pinged. */
	| "none"
	/** Discord took it and the reminders are marked (or, rarely, couldn't be: the next tick posts them again). */
	| "sent"
	/** Discord, the network or the database said no: nothing was remembered, a later tick tries again. */
	| "failed";

/** D1 binds at most 100 values to a statement: ids are marked 90 at a time. */
const CHUNK = 90;

/** Marks the reminders as pinged, trying once more when a write fails. Never throws. */
async function remember(db: Db, ids: readonly string[], at: string): Promise<void> {
	for (let from = 0; from < ids.length; from += CHUNK) {
		const chunk = ids.slice(from, from + CHUNK);
		for (let attempt = 0; attempt < 2; attempt++) {
			try {
				await db
					.update(t.reminders)
					.set({ notifiedAt: at })
					.where(
						and(
							inArray(t.reminders.id, chunk),
							isNull(t.reminders.notifiedAt),
							isNull(t.reminders.archivedAt),
						),
					);
				break;
			} catch {
				// Try again once; after that the next tick posts them again.
			}
		}
	}
}

/** Posts the reminders that came due, if there are any and it is time. See the file's comment. */
export async function postDueReminders(
	db: Db,
	webhookUrl: string | undefined,
	now: Date,
	send?: Fetch,
): Promise<ReminderPingOutcome> {
	try {
		// No (or a bad) webhook: do not even touch the database.
		if (parseWebhook(webhookUrl) === undefined) return "off";
		const rows = await db.select(t.settingColumns).from(t.settings);
		const { timeZone, today } = clockAt(now, false, rows);
		if (!inAlertWindow(momentInZone(now, timeZone).hour)) return "not-now";
		const due = remindersToPing(await pingCandidatesOf(db), today);
		const text = reminderPingText(due, today);
		if (text === undefined) return "none";
		const sent = await sendText(webhookUrl, text, send);
		// The address was checked above, so what is left is a post Discord refused.
		if (sent !== "sent") return "failed";
		await remember(
			db,
			due.map((r) => r.id),
			now.toISOString(),
		);
		return "sent";
	} catch {
		return "failed";
	}
}
