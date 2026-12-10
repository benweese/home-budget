/**
 * Closing a weekly envelope for one week (MR-184): "we are not shopping this week". Groceries, Shopping and Eating out can't be
 * closed for good (MR-130), so the admin closes one for the week holding today and reopens it any day of that week. While it is
 * closed it holds nothing back (the forecast and the Open total leave it out) and its card says "Closed this week"; what was
 * spent in the week still counts and still shows. The week after, it opens again by itself, so there is nothing to undo.
 *
 * Pure: the page's record of the envelope and who is asking go in; whether the press is allowed, and the words if it is not,
 * come out. The Worker runs the same check on its own rows. The days (this week's Tuesday) come from `envelopeWeek`.
 */

import { weekActionOf, type EnvelopeRecord, type EnvelopeViewer, type WeekAction } from "./envelopes-page.ts";

/** Why a member has no button on a weekly row (MR-132: a member looks, the admin changes). */
export const CLOSE_WEEK_NOT_FOR_YOU = "Only the admin closes a weekly envelope for the week.";

/** The two presses that find the page out of date: it is already in the state the press asks for. */
export const ALREADY_CLOSED_FOR_WEEK = "It is already closed for this week. The list has been read again.";
export const NOT_CLOSED_FOR_WEEK = "It isn't closed this week. The list has been read again.";

/** Only a weekly envelope closes for a week; a custom or fund envelope is closed for good from its own row. */
export const ONLY_WEEKLY_CLOSES_FOR_WEEK =
	"Only a weekly envelope closes for a week. Close this one for good from its own row.";

export type WeekChangeCheck = { readonly ok: true } | { readonly ok: false; readonly message: string };

/**
 * Whether `action` may be done to this envelope by this viewer now: the admin, on a weekly envelope the viewer can see, closing one
 * that is open this week or reopening one that is closed. The refusal says why in words.
 */
export function weekChangeCheck(
	record: EnvelopeRecord,
	action: WeekAction,
	viewer: EnvelopeViewer,
): WeekChangeCheck {
	if (viewer !== "admin") return { ok: false, message: CLOSE_WEEK_NOT_FOR_YOU };
	if (record.hidden || !record.builtIn || record.cadence !== "weekly") {
		return { ok: false, message: ONLY_WEEKLY_CLOSES_FOR_WEEK };
	}
	const closed = record.closedThisWeek === true;
	if (action === "close" && closed) return { ok: false, message: ALREADY_CLOSED_FOR_WEEK };
	if (action === "reopen" && !closed) return { ok: false, message: NOT_CLOSED_FOR_WEEK };
	return { ok: true };
}

/** Why a weekly row has no week button, in words; empty when it has one or is not a weekly row. */
export const closeWeekReason = (record: EnvelopeRecord, viewer: EnvelopeViewer): string =>
	record.builtIn &&
	record.cadence === "weekly" &&
	!record.hidden &&
	weekActionOf(record, viewer) === undefined
		? CLOSE_WEEK_NOT_FOR_YOU
		: "";
