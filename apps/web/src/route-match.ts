/** Pure path matching for the router (no browser needed, so it has plain Node tests). */

import type { ComponentChild } from "preact";
import { withoutScenarioPairs } from "@home-budget/core";
import type { Role } from "./data/data-source.ts";

/** The pages of the sidebar that hold other pages (ADR 0052): each lists its own rows, as the Account page does. */
export type HubId = "bills" | "goals" | "reports";

/**
 * Where a page that is not in the sidebar's list is reached from: a hub ("bills", "goals", "reports": a row on that hub's
 * page), "account" (a row on the Account page: the admin's editors and Settings) or "foot" (the Account page itself, the
 * sidebar foot's one link).
 */
export type RouteHome = HubId | "account" | "foot";

const isHub = (home: RouteHome | undefined): home is HubId =>
	home !== undefined && home !== "account" && home !== "foot";

/** The Account page's lists: the admin's editors under "Manage", then everything else under "Settings and help". */
export const ACCOUNT_SECTIONS = ["Manage", "Settings and help"] as const;
/** Which of the Account page's lists a row is in. */
export type AccountSection = (typeof ACCOUNT_SECTIONS)[number];
/** The section a route with `home: "account"` and no `accountSection` is listed under. */
export const DEFAULT_ACCOUNT_SECTION: AccountSection = "Settings and help";

/** One page in the route table (`routes.tsx`): its address, how it is drawn and where it is listed. */
export interface Route {
	/**
	 * Exact path, no trailing slash (except "/"). The last segment may be a named part, `/envelopes/:id`: it matches any one
	 * segment (never an empty one, never a slash) and `render` is given it, decoded.
	 */
	readonly path: string;
	/** The page title (the tab and the screen-reader page name), before the app name. */
	readonly title: string;
	/**
	 * The words for this page where it is listed: in the "Switch page" navigation, or (with `home`) on the Account page.
	 * A page without them says why in `navExcluded`.
	 */
	readonly nav?: string;
	/** Why this page is deliberately not in the navigation (a footer link, a redirect, a developer page). */
	readonly navExcluded?: string;
	/** "admin": only the admin is offered this page in the navigation (the page itself still checks the role). */
	readonly audience?: Extract<Role, "admin">;
	/** True for a page that needs a wide screen: a phone shows "This screen is desktop only" instead. */
	readonly desktopOnly?: true;
	/**
	 * Where this page is reached from when it is NOT in the sidebar's list. A hub ("bills", "goals", "reports"): a row on
	 * that hub's page. "account": a row on the Account page. Both need `nav` for the row's name and `about` for its one plain
	 * line. "foot": the Account page itself, the sidebar foot's one link. A page with a `nav` label and no `home` is in the
	 * sidebar list. A test holds every page to being reachable, so none is left without a way in. A page in a hub has no
	 * `audience`: the hubs are the same for both people.
	 */
	readonly home?: RouteHome;
	/**
	 * Set on a hub's own page: the pages whose `home` is this hub are its rows. Its sidebar entry counts what its rows count
	 * (with its own `badgeNoun`) and is marked as the current section while one of them is shown.
	 */
	readonly hub?: HubId;
	/** For `home: "account"`: the Account page list the row is in ("Manage" for an editor); default "Settings and help". */
	readonly accountSection?: AccountSection;
	/** For a row (a hub or `home: "account"`): the one plain line under the row's name saying what the page is for. */
	readonly about?: string;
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
	/** True for a hub's entry while one of its rows is shown (it gets `aria-current="true"`). */
	readonly currentSection?: true;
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

/** A hub's count: what its rows count, added up (only whole numbers above zero, as a row's own badge). */
function hubCounts(
	routes: readonly Route[],
	route: Route,
	counts: NavCounts | undefined,
): NavCounts | undefined {
	if (route.hub === undefined) return counts;
	const total = routes
		.filter((r) => r.home === route.hub)
		.reduce((sum, r) => sum + (badgeOf(r, counts)?.count ?? 0), 0);
	return { [route.path]: total };
}

/**
 * The pages of the sidebar's list: those with a `nav` label and no `home` that are offered to this role, in the registry's
 * order, marking the one at `path` (or the hub that holds it). A role that isn't known yet (still loading, or unreadable)
 * gets what everyone gets: nothing admin-only.
 */
export function navLinks(routes: readonly Route[], path: string, role?: Role, counts?: NavCounts): NavLink[] {
	const here = normalizePath(path);
	const section = matchRoute(routes, here)?.home;
	return routes.flatMap((r) =>
		r.nav === undefined || r.home !== undefined || !offeredTo(r, role)
			? []
			: [
					{
						path: r.path,
						label: r.nav,
						current: r.path === here,
						desktopOnly: r.desktopOnly === true,
						...(r.hub !== undefined && r.hub === section ? { currentSection: true as const } : {}),
						...badgeFields(badgeOf(r, hubCounts(routes, r, counts))),
					},
				],
	);
}

/** One row of a hub's page: the page, its name, the one plain line, and its count if it has one. */
export interface HubLink {
	readonly path: string;
	readonly label: string;
	readonly about: string;
	/** True for a page that needs a wide screen: the hub leaves it out below 56rem, as the Menu does. */
	readonly desktopOnly: boolean;
	readonly badge?: NavBadge;
}

/** The hub a route is a row of, or whose page it is. */
export function hubRoute(routes: readonly Route[], route: Route): Route | undefined {
	return isHub(route.home) ? routes.find((r) => r.hub === route.home) : undefined;
}

/** The rows of a hub's page, in the registry's order. */
export function hubLinks(routes: readonly Route[], hub: HubId, counts?: NavCounts): HubLink[] {
	return routes.flatMap((r) =>
		r.home !== hub || r.nav === undefined || r.about === undefined || !offeredTo(r, undefined)
			? []
			: [
					{
						path: r.path,
						label: r.nav,
						about: r.about,
						desktopOnly: r.desktopOnly === true,
						...badgeFields(badgeOf(r, counts)),
					},
				],
	);
}

/** One row of the Account page's lists: the page, its name, and the one plain line saying what it is for. */
export interface AccountLink {
	readonly path: string;
	readonly label: string;
	readonly about: string;
	readonly section: AccountSection;
}

/**
 * The rows of the Account page's lists (`home: "account"`): the admin's editors and Settings, in the registry's order, only
 * the ones offered to this role (an unknown role gets nothing admin-only). The page groups them by `section`.
 */
export function accountLinks(routes: readonly Route[], role?: Role): AccountLink[] {
	return routes.flatMap((r) =>
		r.home !== "account" || r.nav === undefined || r.about === undefined || !offeredTo(r, role)
			? []
			: [
					{
						path: r.path,
						label: r.nav,
						about: r.about,
						section: r.accountSection ?? DEFAULT_ACCOUNT_SECTION,
					},
				],
	);
}

/**
 * What the sidebar foot's Account link says about where you are: "page" on the Account page itself (`aria-current`), "section"
 * on a page the Account page leads to (Settings, an editor: a bar and bold words and ", current section" in its name), else none.
 */
export function accountFoot(routes: readonly Route[], path: string): "page" | "section" | undefined {
	const route = matchRoute(routes, path);
	if (route?.home === "foot") return "page";
	return route?.home === "account" ? "section" : undefined;
}

/**
 * The address of an app link: the link's path and its own query (`/what-if?raise=5`), then the query the page has now (the mock's
 * `?as=` and `?mock=` switches), with the link's own pairs winning when both have one. A link with no query of its own is the path
 * and the current query, as it always was. `current` is `location.search` (with its `?`, or empty). The page's own What if pairs
 * (`raise`, `loss`, `cut`…) are never carried: they were read once when the page opened, and carrying them would put a change a
 * person removed back when they come back to the page.
 */
export function addressFor(
	href: string,
	current: string,
): { readonly path: string; readonly search: string } {
	const at = href.indexOf("?");
	const path = at < 0 ? href : href.slice(0, at);
	const carried = withoutScenarioPairs(current);
	if (at < 0) return { path, search: carried };
	const own = new URLSearchParams(href.slice(at + 1));
	const merged = new URLSearchParams(carried);
	for (const key of new Set(own.keys())) merged.delete(key);
	const text = [own.toString(), merged.toString()].filter((part) => part !== "").join("&");
	return { path, search: text === "" ? "" : `?${text}` };
}
