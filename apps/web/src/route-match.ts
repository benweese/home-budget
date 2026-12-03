/** Pure path matching for the router (no browser needed, so it has plain Node tests). */

import type { ComponentChild } from "preact";
import type { Role } from "./data/data-source.ts";

export interface Route {
	/** Exact path, no trailing slash (except "/"). */
	readonly path: string;
	/** The page title (the tab and the screen-reader page name), before the app name. */
	readonly title: string;
	/** The words for this page in the "Switch page" navigation. A page without them says why in `navExcluded`. */
	readonly nav?: string;
	/** Why this page is deliberately not in the navigation (a footer link, a redirect, a developer page). */
	readonly navExcluded?: string;
	/** "admin": only the admin is offered this page in the navigation (the page itself still checks the role). */
	readonly audience?: Extract<Role, "admin">;
	/** True for a page that needs a wide screen: a phone shows "This screen is desktop only" instead. */
	readonly desktopOnly?: true;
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
	/** True for a page that needs a wide screen: the phone's row of links leaves it out. */
	readonly desktopOnly: boolean;
}

/** Whether a person with this role (undefined while it isn't known) is offered the route in the navigation. */
export function offeredTo(route: Route, role: Role | undefined): boolean {
	return route.audience === undefined || route.audience === role;
}

/**
 * The pages that have a `nav` label and are offered to this role, in the registry's order, marking the one at `path`.
 * A role that isn't known yet (still loading, or unreadable) gets what everyone gets: nothing admin-only.
 */
export function navLinks(routes: readonly Route[], path: string, role?: Role): NavLink[] {
	const here = normalizePath(path);
	return routes.flatMap((r) =>
		r.nav === undefined || !offeredTo(r, role)
			? []
			: [{ path: r.path, label: r.nav, current: r.path === here, desktopOnly: r.desktopOnly === true }],
	);
}
