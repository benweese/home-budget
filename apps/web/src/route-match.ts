/** Pure path matching for the router (no browser needed, so it has plain Node tests). */

import type { ComponentChild } from "preact";
import type { Role } from "./data/data-source.ts";

/** The sidebar's groups, in the order they are drawn. A route's `group` is one of these; with none it is in "Daily". */
export const NAV_GROUPS = ["Daily", "Manage", "Bob"] as const;
export type NavGroup = (typeof NAV_GROUPS)[number];
/** The group a route with no `group` is filed under, so a new page appears in the menu without the registry saying where. */
export const DEFAULT_NAV_GROUP: NavGroup = "Daily";

export interface Route {
	/**
	 * Exact path, no trailing slash (except "/"). The last segment may be a named part, `/envelopes/:id`: it matches any one
	 * segment (never an empty one, never a slash) and `render` is given it, decoded.
	 */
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
	/**
	 * True for a page that lives under the avatar (Account, Settings) instead of in the page menu. It still needs a
	 * `nav` label (the words in the avatar menu) and still follows `audience`.
	 */
	readonly accountMenu?: true;
	/**
	 * The sidebar group this page sits under: "Daily" (the pages used every day; the default when a route says nothing),
	 * "Manage" (the admin's editors) or "Bob". A group with no page offered to this person is not drawn. Group pages keep `audience`.
	 */
	readonly group?: NavGroup;
	/**
	 * What a count on this page's menu entry is counting ("unread"): the badge's written words are "<count> <badgeNoun>".
	 * The counts themselves are not in the registry: the shell passes them to `navLinks` (keyed by path), so a page with a
	 * `badgeNoun` shows a badge only while it has a count above zero.
	 */
	readonly badgeNoun?: string;
	/** The same words for a count of exactly one ("flag" where `badgeNoun` is "flags"). Without it, one reads like the rest. */
	readonly badgeNounOne?: string;
	/**
	 * True for a page that has the docked Ask Bob box under its heading (the page draws `<AskBobDock />`; the shell turns it
	 * on from this flag, so the registry decides which pages have it). Leave it off Ask Bob's own page, Help, Emergency,
	 * Settings and the editors.
	 */
	readonly askBobDock?: true;
	/** The page. `param` is the decoded value of the path's `:name` part, undefined for a route without one. */
	readonly render: (param: string | undefined) => ComponentChild;
}

/** "/spend/" → "/spend", "" → "/". Query and hash are not part of a path. */
export function normalizePath(path: string): string {
	const trimmed = path.replace(/\/+$/, "");
	return trimmed === "" ? "/" : trimmed;
}

/** The `:name` part a route's path ends with: the path before it, with its trailing slash. None for an exact route. */
function paramPrefix(route: Route): string | undefined {
	const at = route.path.lastIndexOf("/:");
	return at < 0 || route.path.indexOf("/", at + 1) >= 0 ? undefined : route.path.slice(0, at + 1);
}

/** The one segment after `prefix` in `path`, or undefined when there is none, or more than one. */
function segmentAfter(prefix: string, path: string): string | undefined {
	if (!path.startsWith(prefix)) return undefined;
	const rest = path.slice(prefix.length);
	return rest === "" || rest.includes("/") ? undefined : rest;
}

/**
 * The route for a path, or undefined (the app shows its "not found" page). An exact route wins over one with a `:name`
 * part, so `/envelopes` is the Envelopes page and `/envelopes/groceries` is one envelope.
 */
export function matchRoute(routes: readonly Route[], path: string): Route | undefined {
	const wanted = normalizePath(path);
	return (
		routes.find((r) => r.path === wanted) ??
		routes.find((r) => {
			const prefix = paramPrefix(r);
			return prefix !== undefined && segmentAfter(prefix, wanted) !== undefined;
		})
	);
}

/**
 * The decoded value of the route's `:name` part in `path`: undefined for an exact route. A part that is not valid
 * percent-encoding reads as the empty string, which no envelope or other record is called.
 */
export function routeParam(route: Route, path: string): string | undefined {
	const prefix = paramPrefix(route);
	if (prefix === undefined) return undefined;
	const raw = segmentAfter(prefix, normalizePath(path));
	if (raw === undefined) return undefined;
	try {
		return decodeURIComponent(raw);
	} catch {
		return "";
	}
}

/** One entry of the "Switch page" navigation. */
export interface NavLink {
	readonly path: string;
	readonly label: string;
	/** True for the page being shown (it gets `aria-current="page"`). */
	readonly current: boolean;
	/** True for a page that needs a wide screen: the Menu leaves it out below 56rem. */
	readonly desktopOnly: boolean;
	/** The group the page sits under in the menu (from the route's `group`); the menu files a page with none under "Daily". */
	readonly group?: NavGroup;
	/** A count to draw beside the page's name (never zero: a page with nothing to count has no badge). */
	readonly badge?: NavBadge;
}

/** A count on a menu entry: the number, and the words a screen reader hears with it ("3 unread"). */
export interface NavBadge {
	readonly count: number;
	readonly words: string;
}

/** The counts the shell knows, by route path (the Inbox's unread count, once it exists). A path with none is not here. */
export type NavCounts = Readonly<Record<string, number>>;

/** Whether a person with this role (undefined while it isn't known) is offered the route in the navigation. */
export function offeredTo(route: Route, role: Role | undefined): boolean {
	return route.audience === undefined || route.audience === role;
}

function badgeFields(badge: NavBadge | undefined): { badge?: NavBadge } {
	return badge === undefined ? {} : { badge };
}

/** The badge for a route: its count when there is one above zero (whole numbers only), worded by the route's `badgeNoun`. */
function badgeOf(route: Route, counts: NavCounts | undefined): NavBadge | undefined {
	const count = counts?.[route.path];
	if (count === undefined || !Number.isInteger(count) || count <= 0) return undefined;
	return {
		count,
		words:
			route.badgeNoun === undefined
				? String(count)
				: `${String(count)} ${count === 1 ? (route.badgeNounOne ?? route.badgeNoun) : route.badgeNoun}`,
	};
}

function linksOf(
	routes: readonly Route[],
	path: string,
	role: Role | undefined,
	account: boolean,
	counts?: NavCounts,
): NavLink[] {
	const here = normalizePath(path);
	return routes.flatMap((r) =>
		r.nav === undefined || !offeredTo(r, role) || (r.accountMenu === true) !== account
			? []
			: [
					{
						path: r.path,
						label: r.nav,
						current: r.path === here,
						desktopOnly: r.desktopOnly === true,
						...(r.group === undefined ? {} : { group: r.group }),
						...badgeFields(badgeOf(r, counts)),
					},
				],
	);
}

/**
 * The pages of the page menu: those with a `nav` label that are offered to this role and don't live under the avatar,
 * in the registry's order, marking the one at `path`. A role that isn't known yet (still loading, or unreadable) gets
 * what everyone gets: nothing admin-only.
 */
export function navLinks(routes: readonly Route[], path: string, role?: Role, counts?: NavCounts): NavLink[] {
	return linksOf(routes, path, role, false, counts);
}

/** The pages under the avatar (Account, Settings for the admin), same rules as {@link navLinks}. */
export function accountLinks(routes: readonly Route[], path: string, role?: Role): NavLink[] {
	return linksOf(routes, path, role, true);
}
