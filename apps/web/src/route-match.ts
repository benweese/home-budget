/** Pure path matching for the router (no browser needed, so it has plain Node tests). */

import type { ComponentChild } from "preact";

export interface Route {
	/** Exact path, no trailing slash (except "/"). */
	readonly path: string;
	/** The page title (the tab and the screen-reader page name), before the app name. */
	readonly title: string;
	/** The words for this page in the "Switch page" navigation; a page without it isn't listed there. */
	readonly nav?: string;
	readonly render: () => ComponentChild;
}

/** "/spend/" → "/spend", "" → "/". Query and hash are not part of a path. */
export function normalizePath(path: string): string {
	const trimmed = path.replace(/\/+$/, "");
	return trimmed === "" ? "/" : trimmed;
}

/** The route for a path, or undefined (the app shows its "not found" page). */
export function matchRoute(routes: readonly Route[], path: string): Route | undefined {
	const wanted = normalizePath(path);
	return routes.find((r) => r.path === wanted);
}

/** One entry of the "Switch page" navigation. */
export interface NavLink {
	readonly path: string;
	readonly label: string;
	/** True for the page being shown (it gets `aria-current="page"`). */
	readonly current: boolean;
}

/** The pages that have a `nav` label, in the registry's order, marking the one at `path`. */
export function navLinks(routes: readonly Route[], path: string): NavLink[] {
	const here = normalizePath(path);
	return routes.flatMap((r) =>
		r.nav === undefined ? [] : [{ path: r.path, label: r.nav, current: r.path === here }],
	);
}
