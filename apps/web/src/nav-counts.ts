import { signal } from "@preact/signals";
import type { NavCounts } from "./route-match.ts";

/**
 * The counts the sidebar draws as badges beside a page's name, by route path ("/dashboard": 3). A page that has a count sets its
 * entry here and gives its route a `badgeNoun` ("flags"); `navLinks` turns a count above zero into the badge. The Dashboard's is the
 * number of open warning flags, set by `pages/flags/flags-count.ts`; later the Inbox. Nothing in the registry or the sidebar changes
 * when one is added.
 */
export const navCounts = signal<NavCounts>({});
