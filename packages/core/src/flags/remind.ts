/**
 * "Remind me in a week" (MR-247): a flag the household answers "not now" is hidden for a while and raises again by itself. The route
 * takes the last day it stays hidden (`snoozeUntil`); these pure functions pick that day, check one the route is sent, and say
 * whether a dismissal still hides its flag on a given day. Nothing here reads a clock: the day comes in, from the household's own
 * time zone (the flags view carries it as `today`).
 */

import { addDays, type IsoDate } from "../dates.ts";

/** "Remind me in a week" means the flag comes back this many days after the day it was pressed. */
export const REMIND_DAYS = 7;

/** The furthest day a dismissal may be hidden through: a year after today. */
export const MAX_SNOOZE_DAYS = 365;

/** What the route says when the last day is not after today or is more than a year away. */
export const SNOOZE_REFUSED_WORDS = "Pick a day after today and within a year, or leave it out.";

/** The days a reminder is made of. */
export interface FlagReminder {
	/** The last day the flag stays hidden: what the app sends as `snoozeUntil`. */
	readonly hiddenThrough: IsoDate;
	/** The day it is raised again, and what the household is told ("It comes back on ..."). */
	readonly comesBackOn: IsoDate;
}

/** "Remind me in a week" pressed on `today`: hidden through the 6 days after, back on the 7th. */
export function remindInAWeek(today: IsoDate): FlagReminder {
	return { hiddenThrough: addDays(today, REMIND_DAYS - 1), comesBackOn: addDays(today, REMIND_DAYS) };
}

/** Whether a last day may be sent on `today`: after today (a flag hidden through today alone would be asked again tomorrow by accident) and within a year. */
export function snoozeAllowed(today: IsoDate, hiddenThrough: IsoDate): boolean {
	return hiddenThrough > today && hiddenThrough <= addDays(today, MAX_SNOOZE_DAYS);
}

/** What the newest row for a flag says: `dismissed` (with its last day, or none for good) or `undone`. */
export interface FlagDismissalRow {
	readonly kind: "dismissed" | "undone";
	readonly snoozeUntil: string | null;
}

/**
 * Whether the newest row for a flag hides it on `today`: a dismissal with no last day hides for good, one with a last day hides
 * through that day and the flag is raised again the day after; an Undo shows it. Only the newest row counts, so a dismissal
 * after an Undo hides it again.
 */
export function hidesOn(newest: FlagDismissalRow, today: IsoDate): boolean {
	return newest.kind === "dismissed" && (newest.snoozeUntil === null || newest.snoozeUntil >= today);
}
