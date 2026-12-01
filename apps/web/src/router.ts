/**
 * A tiny path router: the current path is a signal, `navigate` changes it (and the address bar). Add a page by
 * adding one entry to `routes.tsx`; matching is in `route-match.ts`.
 */

import { signal } from "@preact/signals";
import { normalizePath } from "./route-match.ts";

/** The path being shown. Set from the address bar at start-up and by `navigate`. */
export const currentPath = signal(normalizePath(location.pathname));

/**
 * Goes to a path. The query string stays (it carries the mock switches), so a link inside the app keeps its
 * `?mock=…`. `replace` swaps the history entry (a redirect), otherwise Back returns here.
 */
export function navigate(path: string, options: { replace?: boolean } = {}): void {
	const next = normalizePath(path);
	const url = `${next}${location.search}`;
	if (options.replace) history.replaceState(null, "", url);
	else history.pushState(null, "", url);
	currentPath.value = next;
}

window.addEventListener("popstate", () => {
	currentPath.value = normalizePath(location.pathname);
});
