/**
 * "Needs a note": a Venmo or Zelle payment (either direction) whose note has no words besides the app's name
 * (tags don't count). Reconcile writes those bank lines with just "Venmo" or "Zelle"; the person's own words
 * go in later. The list on each page is the last {@link NEEDS_NOTE_DAYS} days.
 */

import { addDays, daysBetween, stripNoteTags, type IsoDate } from "@home-budget/core";

/** How far back the needs-a-note list looks. */
export const NEEDS_NOTE_DAYS = 45;

const APP_WORDS = new Set(["venmo", "zelle"]);

/** True when the note names Venmo or Zelle and says nothing else (its #tags are ignored). */
export function needsNote(note: string): boolean {
	const words = stripNoteTags(note)
		.toLowerCase()
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => word !== "");
	return words.some((word) => APP_WORDS.has(word)) && words.every((word) => APP_WORDS.has(word));
}

/** True when `date` is inside the needs-a-note look-back from `today` (today included, nothing after it). */
export function inNeedsNoteWindow(date: IsoDate, today: IsoDate): boolean {
	return daysBetween(addDays(today, -NEEDS_NOTE_DAYS), date) >= 0 && daysBetween(date, today) >= 0;
}
