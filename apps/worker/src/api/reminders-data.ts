/** The reminders that aren't removed, as core reads them: what a page read, a save check and the Discord job run on. */

import { parseIsoDate, type PingCandidate, type Reminder } from "@home-budget/core";
import { asc, isNull } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";

type ReminderRow = typeof t.reminders.$inferSelect;

/** A stored row as a core reminder. */
export const reminderFromRow = (row: ReminderRow): Reminder => ({
	id: row.id,
	text: row.text,
	date: parseIsoDate(row.dueOn),
	done: row.doneAt !== null,
	createdBy: row.createdBy,
});

/** A stored row as a reminder that knows whether Bob has pinged for it. */
export const pingCandidateFromRow = (row: ReminderRow): PingCandidate => ({
	...reminderFromRow(row),
	notified: row.notifiedAt !== null,
});

const open = async (db: Db): Promise<ReminderRow[]> =>
	db
		.select()
		.from(t.reminders)
		.where(isNull(t.reminders.archivedAt))
		.orderBy(asc(t.reminders.dueOn), asc(t.reminders.id));

/** The household's reminders that aren't removed, for the page and the save checks. */
export async function remindersOf(db: Db): Promise<Reminder[]> {
	return (await open(db)).map(reminderFromRow);
}

/** The same rows plus whether each was already pinged, for the Discord reminder job. */
export async function pingCandidatesOf(db: Db): Promise<PingCandidate[]> {
	return (await open(db)).map(pingCandidateFromRow);
}
