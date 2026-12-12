import { describe, expect, it } from "vitest";
import {
	accountLinks,
	DEFAULT_NAV_GROUP,
	NAV_GROUPS,
	matchRoute,
	navLinks,
	normalizePath,
	offeredTo,
	routeParam,
	type Route,
} from "../src/route-match.ts";

const page = (path: string): Route => ({ path, title: path, render: () => null });
const routes = [page("/"), page("/spend"), page("/gallery")];

describe("normalizePath", () => {
	it("drops trailing slashes and keeps the root", () => {
		expect(normalizePath("/spend/")).toBe("/spend");
		expect(normalizePath("/spend//")).toBe("/spend");
		expect(normalizePath("")).toBe("/");
		expect(normalizePath("/")).toBe("/");
	});
});

describe("matchRoute", () => {
	it("finds a route by exact path, with or without a trailing slash", () => {
		expect(matchRoute(routes, "/spend")?.path).toBe("/spend");
		expect(matchRoute(routes, "/spend/")?.path).toBe("/spend");
		expect(matchRoute(routes, "/")?.path).toBe("/");
	});

	it("matches nothing for an unknown or partial path", () => {
		expect(matchRoute(routes, "/nope")).toBeUndefined();
		expect(matchRoute(routes, "/spend/extra")).toBeUndefined();
		expect(matchRoute(routes, "/spe")).toBeUndefined();
	});
});

describe("navLinks", () => {
	const listed: Route[] = [
		page("/"),
		{ ...page("/dashboard"), nav: "Dashboard" },
		{ ...page("/spend"), nav: "Can I spend this?" },
		page("/gallery"),
	];
	it("lists only the pages with a nav label, in the registry's order", () => {
		expect(navLinks(listed, "/gallery")).toEqual([
			{ path: "/dashboard", label: "Dashboard", current: false, desktopOnly: false },
			{ path: "/spend", label: "Can I spend this?", current: false, desktopOnly: false },
		]);
	});
	it("marks the page being shown, with or without a trailing slash", () => {
		expect(navLinks(listed, "/spend").map((l) => l.current)).toEqual([false, true]);
		expect(navLinks(listed, "/dashboard/").map((l) => l.current)).toEqual([true, false]);
	});
	it("is empty when no page has a label", () => {
		expect(navLinks(routes, "/")).toEqual([]);
	});
});

describe("navLinks by role", () => {
	const listed: Route[] = [
		{ ...page("/dashboard"), nav: "Dashboard" },
		{ ...page("/spend"), nav: "Can I spend this?" },
		{ ...page("/reconcile"), nav: "Reconcile", audience: "admin" },
	];
	const paths = (role?: "admin" | "member") => navLinks(listed, "/spend", role).map((l) => l.path);
	it("offers an admin-only page to the admin", () => {
		expect(paths("admin")).toEqual(["/dashboard", "/spend", "/reconcile"]);
	});
	it("never offers an admin-only page to a member", () => {
		expect(paths("member")).toEqual(["/dashboard", "/spend"]);
	});
	it("fails closed: a role that isn't known yet is offered nothing admin-only", () => {
		expect(paths(undefined)).toEqual(["/dashboard", "/spend"]);
		expect(paths()).toEqual(["/dashboard", "/spend"]);
	});
	it("says which pages need a wide screen", () => {
		expect(
			navLinks([...listed, { ...page("/wide"), nav: "Wide", desktopOnly: true }], "/", "admin").map(
				(l) => l.desktopOnly,
			),
		).toEqual([false, false, false, true]);
	});
	it("a page with no audience is offered to every role, known or not", () => {
		for (const role of ["admin", "member", undefined] as const)
			expect(offeredTo(page("/x"), role)).toBe(true);
	});
	it("an admin-only page is offered to the admin and to no one else", () => {
		const route: Route = { ...page("/x"), audience: "admin" };
		expect(offeredTo(route, "admin")).toBe(true);
		expect(offeredTo(route, "member")).toBe(false);
		expect(offeredTo(route, undefined)).toBe(false);
	});
});

describe("a route with a :name part", () => {
	const withParam = [page("/"), page("/envelopes"), page("/envelopes/:id"), page("/spend")];

	it("matches one segment after its prefix, and an exact route still wins", () => {
		expect(matchRoute(withParam, "/envelopes/groceries")?.path).toBe("/envelopes/:id");
		expect(matchRoute(withParam, "/envelopes/groceries/")?.path).toBe("/envelopes/:id");
		expect(matchRoute(withParam, "/envelopes")?.path).toBe("/envelopes");
	});

	it("matches nothing for no segment, more than one, or another prefix", () => {
		expect(matchRoute(withParam, "/envelopes/a/b")).toBeUndefined();
		expect(matchRoute(withParam, "/envelope/a")).toBeUndefined();
		expect(matchRoute(withParam, "/spend/a")).toBeUndefined();
		expect(matchRoute([page("/envelopes/:id")], "/envelopes")).toBeUndefined();
	});

	it("gives the segment, decoded", () => {
		const route = withParam[2];
		if (route === undefined) throw new Error("no route");
		expect(routeParam(route, "/envelopes/groceries")).toBe("groceries");
		expect(routeParam(route, "/envelopes/a%20b")).toBe("a b");
		expect(routeParam(route, "/envelopes/a%2Fb")).toBe("a/b");
	});

	it("reads a part that isn't valid encoding as the empty string, and an exact route has none", () => {
		const route = withParam[2];
		const exact = withParam[1];
		if (route === undefined || exact === undefined) throw new Error("no route");
		expect(routeParam(route, "/envelopes/%E0%A4%A")).toBe("");
		expect(routeParam(route, "/envelopes")).toBeUndefined();
		expect(routeParam(exact, "/envelopes")).toBeUndefined();
	});

	it("is never in the menu by itself", () => {
		const listed: Route[] = [{ ...page("/envelopes"), nav: "Envelopes" }, page("/envelopes/:id")];
		expect(navLinks(listed, "/envelopes/groceries").map((l) => [l.path, l.current])).toEqual([
			["/envelopes", false],
		]);
	});
});

describe("the avatar menu's links", () => {
	const listed: Route[] = [
		{ ...page("/dashboard"), nav: "Dashboard" },
		{ ...page("/account"), nav: "Account", accountMenu: true },
		{ ...page("/settings"), nav: "Settings", audience: "admin", accountMenu: true },
		page("/gallery"),
	];
	it("keeps the pages under the avatar out of the page menu, and the page menu's out of the avatar's", () => {
		expect(navLinks(listed, "/", "admin").map((l) => l.path)).toEqual(["/dashboard"]);
		expect(accountLinks(listed, "/", "admin").map((l) => l.path)).toEqual(["/account", "/settings"]);
	});
	it("follows the role: a member and an unknown role get Account only", () => {
		expect(accountLinks(listed, "/", "member").map((l) => l.path)).toEqual(["/account"]);
		expect(accountLinks(listed, "/").map((l) => l.path)).toEqual(["/account"]);
	});
	it("marks the page you are on", () => {
		expect(accountLinks(listed, "/settings/", "admin").map((l) => l.current)).toEqual([false, true]);
	});
});

describe("a page's menu group", () => {
	const grouped: readonly Route[] = [
		{ path: "/a", title: "A", nav: "A", render: () => null },
		{ path: "/e1", title: "E1", nav: "E1", audience: "admin", group: "Manage", render: () => null },
		{ path: "/b", title: "B", nav: "B", render: () => null },
		{ path: "/e2", title: "E2", nav: "E2", audience: "admin", group: "Manage", render: () => null },
	];

	it("is carried on the link, and a page without one has none", () => {
		expect(navLinks(grouped, "/", "admin").map((l) => [l.path, l.group])).toEqual([
			["/a", undefined],
			["/e1", "Manage"],
			["/b", undefined],
			["/e2", "Manage"],
		]);
		expect("group" in (navLinks(grouped, "/", "admin")[0] ?? {})).toBe(false);
	});

	it("goes with the page's audience: a member, or nobody known yet, is offered none of the group", () => {
		expect(navLinks(grouped, "/", "member").map((l) => l.path)).toEqual(["/a", "/b"]);
		expect(navLinks(grouped, "/").map((l) => l.path)).toEqual(["/a", "/b"]);
	});
});

describe("a page's badge", () => {
	const inbox: Route = { ...page("/inbox"), nav: "Inbox", group: "Bob", badgeNoun: "unread" };
	const plain: Route = { ...page("/bob"), nav: "Ask Bob", group: "Bob" };
	const listed = [plain, inbox];

	it("has none unless the shell passes a count above zero for that path", () => {
		expect(navLinks(listed, "/").map((l) => "badge" in l)).toEqual([false, false]);
		expect(navLinks(listed, "/", undefined, {}).map((l) => "badge" in l)).toEqual([false, false]);
		expect(navLinks(listed, "/", undefined, { "/inbox": 0 }).map((l) => "badge" in l)).toEqual([
			false,
			false,
		]);
		expect(navLinks(listed, "/", undefined, { "/inbox": -2 }).map((l) => "badge" in l)).toEqual([
			false,
			false,
		]);
	});

	it("carries the count and its written words, for the page that has the count only", () => {
		const links = navLinks(listed, "/", undefined, { "/inbox": 3, "/other": 9 });
		expect(links.map((l) => l.badge)).toEqual([undefined, { count: 3, words: "3 unread" }]);
	});

	it("ignores a count that is not a whole number, and words a page with no badgeNoun by the number alone", () => {
		expect(navLinks(listed, "/", undefined, { "/inbox": 2.5 })[1]?.badge).toBeUndefined();
		expect(navLinks(listed, "/", undefined, { "/bob": 4 })[0]?.badge).toEqual({ count: 4, words: "4" });
	});

	it("words a count of exactly one with the singular noun when the route has one (', 1 flag' / ', 3 flags')", () => {
		const flags: Route = {
			...page("/dashboard"),
			nav: "Dashboard",
			badgeNoun: "flags",
			badgeNounOne: "flag",
		};
		expect(navLinks([flags], "/", undefined, { "/dashboard": 1 })[0]?.badge).toEqual({
			count: 1,
			words: "1 flag",
		});
		expect(navLinks([flags], "/", undefined, { "/dashboard": 3 })[0]?.badge).toEqual({
			count: 3,
			words: "3 flags",
		});
		expect(navLinks([flags], "/", undefined, { "/dashboard": 0 })[0]?.badge).toBeUndefined();
		// With no singular given, one reads like the rest.
		expect(navLinks(listed, "/", undefined, { "/inbox": 1 })[1]?.badge?.words).toBe("1 unread");
	});

	it("follows the audience: a count for a page the person is not offered shows nowhere", () => {
		const admin: Route = { ...inbox, audience: "admin" };
		expect(navLinks([admin], "/", "member", { "/inbox": 3 })).toEqual([]);
		expect(navLinks([admin], "/", "admin", { "/inbox": 3 })[0]?.badge?.count).toBe(3);
	});
});

describe("the groups", () => {
	it("are Daily, Manage and Bob, in that order, and a page with no group is filed under Daily", () => {
		expect(NAV_GROUPS).toEqual(["Daily", "Manage", "Bob"]);
		expect(DEFAULT_NAV_GROUP).toBe("Daily");
	});
});
