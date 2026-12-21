/**
 * How many reminders are due or overdue, for the sidebar's badge on **Reminders** (MR-472). Every page shows the sidebar, so it can't
 * wait for the Reminders page to open: the shell reads the list once after sign-in ({@link readDueReminders}), and the page's own
 * controller reports what it has read or changed ({@link reportDueReminders}), so a tick or a remove moves the number at once. The count
 * goes into `navCounts` (the badge slot the sidebar already has); nothing here draws. A read that fails leaves no number, so no badge,
 * and says nothing: the page has its own words for that.
 */

import { dueReminderCount, type RemindersData } from "@home-budget/core";
import { navCounts } from "../../nav-counts.ts";
import { PATHS } from "../../paths.ts";
import type { DataSource } from "../../data/data-source.ts";

/** Counts every sign-out or person switch, so a late answer for the person who has gone writes nothing. */
let generation = 0;

/** Which person's session this is, as a number that {@link clearDueReminders} moves on: take it before a read, hand it to the report. */
export const remindersGeneration = (): number => generation;

/** Says how many reminders are due or overdue, from a list a controller has just read or changed. */
export function reportDueReminders(data: RemindersData, since?: number): void {
	if (since !== undefined && since !== generation) return;
	navCounts.value = { ...navCounts.value, [PATHS.reminders]: dueReminderCount(data.reminders, data.today) };
}

/** Forgets the count (a different person is signed in): no badge until the next read. */
export function clearDueReminders(): void {
	generation += 1;
	navCounts.value = Object.fromEntries(
		Object.entries(navCounts.value).filter(([path]) => path !== PATHS.reminders),
	);
}

/** The list of the read that is still out, shared by whoever asks meanwhile (the shell and the dashboard's Flags card: one request, not two). */
let reading:
	| {
			readonly source: Pick<DataSource, "reminders">;
			readonly promise: Promise<RemindersData>;
			/** Whose session it was for: a read that began before a person switch is never handed to the next person. */
			readonly generation: number;
	  }
	| undefined;

/** Reads the reminders; a call made while an earlier read of the same source is still out gets that read's answer. */
export function readRemindersShared(source: Pick<DataSource, "reminders">): Promise<RemindersData> {
	if (reading?.source === source && reading.generation === generation) return reading.promise;
	const promise = source.reminders().finally(() => {
		if (reading?.promise === promise) reading = undefined;
	});
	reading = { source, promise, generation };
	return promise;
}

/** The shell's one read, once the person is known. It does nothing when a page has already said, and swallows a failure (no badge, no error). */
export async function readDueReminders(load: () => Promise<Pick<DataSource, "reminders">>): Promise<void> {
	if (navCounts.value[PATHS.reminders] !== undefined) return;
	const since = generation;
	try {
		const data = await readRemindersShared(await load());
		if (navCounts.value[PATHS.reminders] === undefined) reportDueReminders(data, since);
	} catch {
		// No number, no badge.
	}
}
