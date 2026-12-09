/**
 * Pure helpers for the Ask Bob page: how an answer's plain text is split into lines, when the question counter shows, and
 * when a resting Bob is back (on the household's clock). No money is worked out here: figures are written by core.
 */

import { dateInZone, daysBetween, formatDay, formatTime, momentInZone } from "@home-budget/core";
import { BOB_COUNTER_FROM } from "./bob-words.ts";

/** An answer's plain text as its lines, in order: a line break stays a break, blank lines and stray spaces go. Never HTML. */
export function answerLines(text: string): string[] {
	return text
		.split(/\r\n|\r|\n/)
		.map((line) => line.trim())
		.filter((line) => line !== "");
}

/** How many characters are left, when it is time to say so (within {@link BOB_COUNTER_FROM} of the limit); otherwise none. */
export function charactersLeft(typed: number, max: number): number | undefined {
	const left = max - typed;
	return left <= BOB_COUNTER_FROM ? Math.max(0, left) : undefined;
}

/** When a resting Bob is back: already (the moment has passed), or the words for it. */
export type BackWhen = { readonly kind: "passed" } | { readonly kind: "at"; readonly text: string };

/**
 * When a resting Bob is back, in words on the household's clock: "today at 9:00 AM", "tomorrow at 9:00 AM" or
 * "Sat, Dec 12 at 9:00 AM". `undefined` when `resetsAt` isn't a moment (an invalid date never compares, and the zone check throws) or the zone isn't one; "passed" when it already has.
 */
export function backWhen(resetsAt: string, now: Date, timeZone: string): BackWhen | undefined {
	const at = new Date(resetsAt);
	if (at.getTime() <= now.getTime()) return { kind: "passed" };
	try {
		const moment = momentInZone(at, timeZone);
		const days = daysBetween(dateInZone(now, timeZone), moment.date);
		const day = days <= 0 ? "today" : days === 1 ? "tomorrow" : formatDay(moment.date);
		return { kind: "at", text: `${day} at ${formatTime(moment.hour, moment.minute)}` };
	} catch {
		return undefined;
	}
}
