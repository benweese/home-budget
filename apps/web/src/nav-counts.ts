import { signal } from "@preact/signals";
import { PATHS } from "./paths.ts";
import type { NavCounts } from "./route-match.ts";

/**
 * What is known to count, by route path. The number of open warning flags is under the Dashboard's
 * (`pages/flags/flags-count.ts`), the number of due reminders under Reminders' (`pages/reminders/reminders-count.ts`); the menu
 * draws them as one ({@link shownCounts}). A page whose count the menu draws gives its route a `badgeNoun` ("to do").
 */
export const navCounts = signal<NavCounts>({});

/**
 * The counts the menu draws: one badge on **Dashboard** for everything on the To do list that can be answered or ticked off (open
 * flags and due reminders, MR-475), so no other page nags about them too.
 */
export function shownCounts(counts: NavCounts): NavCounts {
	const { [PATHS.dashboard]: flags, [PATHS.reminders]: reminders, ...rest } = counts;
	if (flags === undefined && reminders === undefined) return rest;
	return { ...rest, [PATHS.dashboard]: (flags ?? 0) + (reminders ?? 0) };
}
