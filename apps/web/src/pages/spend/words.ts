/** Plain-English lines the Partner page builds from view-model data. Dates and money use core's formatters. */

import { formatDay, formatMoney, formatTime, type NeedsNoteRow, type UpdatedAt } from "@home-budget/core";

/**
 * The always-on "Updated" line: "Updated today, 9:02 AM", "Updated yesterday, 6:30 PM", "Updated Mon, Nov 30,
 * 7:00 AM", or "Not updated yet" when there has never been a live run. The day and time are already in the
 * household's time zone (the view model did that), so nothing here converts a zone.
 */
export function updatedLine(updated: UpdatedAt | undefined): string {
	if (updated === undefined) return "Not updated yet";
	const time = formatTime(updated.hour, updated.minute);
	const day = updated.daysAgo === 0 ? "today" : updated.daysAgo === 1 ? "yesterday" : formatDay(updated.date);
	return `Updated ${day}, ${time}`;
}

/** The visible label of a needs-a-note row: it names the app, the day and what moved, so each box is unambiguous. */
export function noteRowLabel(row: NeedsNoteRow): string {
	return `What was the ${row.app} payment for? (${row.direction} ${formatMoney(row.cents)} on ${formatDay(row.date)})`;
}

/** What the "Save" button of a row is called for a screen reader (starts with the visible word "Save"). */
export function noteRowSaveName(row: NeedsNoteRow): string {
	return `Save note for ${row.app}, ${row.direction} ${formatMoney(row.cents)} on ${formatDay(row.date)}`;
}
