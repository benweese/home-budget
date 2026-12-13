/**
 * A tiny path router: the current path is a signal, `navigate` changes it (and the address bar). Add a page by
 * adding one entry to `routes.tsx`; matching is in `route-match.ts`.
 */

import { signal } from "@preact/signals";
import { PATHS } from "./paths.ts";
import { addressFor, normalizePath } from "./route-match.ts";

/** The path being shown. Set from the address bar at start-up and by `navigate`. */
export const currentPath = signal(normalizePath(location.pathname));

/**
 * The page shown before this one in this visit (undefined at the first page), not counting the Account page: "Report a problem"
 * is a row on it, so the page a person was on is the one before the Account page. "Report a problem" reads it to say which page
 * the person was on; it is never stored and never sent anywhere but into that one field.
 */
export const cameFrom = signal<string | undefined>(undefined);

const showPath = (next: string): void => {
	if (next !== currentPath.value && currentPath.value !== PATHS.account) cameFrom.value = currentPath.value;
	currentPath.value = next;
};

/**
 * Goes to a path, which may carry its own query (`/what-if?raise=5`: see `addressFor`). The page's query string stays (it carries the mock switches), so a link inside the app keeps its
 * `?mock=…`. `replace` swaps the history entry (a redirect), otherwise Back returns here.
 */
export function navigate(path: string, options: { replace?: boolean } = {}): void {
	const { path: bare, search } = addressFor(path, location.search);
	const next = normalizePath(bare);
	const url = `${next}${search}`;
	if (options.replace) history.replaceState(null, "", url);
	else history.pushState(null, "", url);
	showPath(next);
}

window.addEventListener("popstate", () => {
	showPath(normalizePath(location.pathname));
});
