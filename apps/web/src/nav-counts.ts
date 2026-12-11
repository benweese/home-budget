import { signal } from "@preact/signals";
import type { NavCounts } from "./route-match.ts";

/**
 * The counts the sidebar draws as badges beside a page's name, by route path ("/inbox": 3). Empty today: a page that has a
 * count (the Inbox, later) sets its entry here and gives its route a `badgeNoun` ("unread"); `navLinks` turns a count above
 * zero into the badge. Nothing in the registry or the sidebar changes when one is added.
 */
export const navCounts = signal<NavCounts>({});
