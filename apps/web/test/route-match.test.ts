import { describe, expect, it } from "vitest";
import {
	ACCOUNT_SECTIONS,
	accountFoot,
	accountLinks,
	DEFAULT_ACCOUNT_SECTION,
	hubLinks,
	hubRoute,
	matchRoute,
	navLinks,
	addressFor,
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

describe("the Account page's links", () => {
	const listed: Route[] = [
		{ ...page("/dashboard"), nav: "Dashboard" },
		{ ...page("/account"), nav: "Account", home: "foot" },
		{
			...page("/aliases"),
			nav: "Aliases",
			audience: "admin",
			home: "account",
			accountSection: "Manage",
			about: "A line.",
		},
		{ ...page("/settings"), nav: "Settings", audience: "admin", home: "account", about: "Another line." },
		page("/gallery"),
	];
	it("keeps the pages reached from Account out of the sidebar's list, and the list's out of the Account page's", () => {
		expect(navLinks(listed, "/", "admin").map((l) => l.path)).toEqual(["/dashboard"]);
		expect(accountLinks(listed, "admin").map((l) => l.path)).toEqual(["/aliases", "/settings"]);
	});
	it("carries each row's name, its one plain line and its section (Settings and help unless the route says Manage)", () => {
		expect(accountLinks(listed, "admin")).toEqual([
			{ path: "/aliases", label: "Aliases", about: "A line.", section: "Manage" },
			{ path: "/settings", label: "Settings", about: "Another line.", section: DEFAULT_ACCOUNT_SECTION },
		]);
	});
	it("follows the audience: a member, and a role that isn't known, get none of the admin's rows", () => {
		expect(accountLinks(listed, "member")).toEqual([]);
		expect(accountLinks(listed)).toEqual([]);
	});
	it("leaves out a row with no name or no plain line, so a half-written route never draws a blank row", () => {
		const half: Route[] = [
			{ ...page("/a"), nav: "A", home: "account" },
			{ ...page("/b"), home: "account", about: "Line." },
		];
		expect(accountLinks(half, "admin")).toEqual([]);
	});
	it("has two sections, Manage first", () => {
		expect(ACCOUNT_SECTIONS).toEqual(["Manage", "Settings and help"]);
		expect(DEFAULT_ACCOUNT_SECTION).toBe("Settings and help");
	});
});

describe("the foot's Account link state", () => {
	const listed: Route[] = [
		{ ...page("/spend"), nav: "Can I spend this?" },
		{ ...page("/account"), nav: "Account", home: "foot" },
		{ ...page("/aliases"), nav: "Aliases", audience: "admin", home: "account", about: "A line." },
		page("/help"),
	];
	it("is the page on Account, the section on a page Account leads to, and nothing elsewhere", () => {
		expect(accountFoot(listed, "/account")).toBe("page");
		expect(accountFoot(listed, "/account/")).toBe("page");
		expect(accountFoot(listed, "/aliases")).toBe("section");
		expect(accountFoot(listed, "/spend")).toBeUndefined();
		expect(accountFoot(listed, "/help")).toBeUndefined();
		expect(accountFoot(listed, "/nowhere")).toBeUndefined();
	});
});

describe("a page's badge", () => {
	const inbox: Route = { ...page("/inbox"), nav: "Inbox", badgeNoun: "unread" };
	const plain: Route = { ...page("/bob"), nav: "Ask Bob" };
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

describe("the hubs", () => {
	const hubbed: Route[] = [
		{ ...page("/spend"), nav: "Spend" },
		{ ...page("/bills"), nav: "Bills", hub: "bills", badgeNoun: "due" },
		{ ...page("/goals"), nav: "Goals", hub: "goals" },
		{ ...page("/reminders"), nav: "Reminders", home: "bills", about: "Dates.", badgeNoun: "due" },
		{ ...page("/planned"), nav: "Planned", home: "bills", about: "Costs." },
		{ ...page("/debts"), nav: "Debts", home: "goals", about: "Owed." },
		{ ...page("/taxes"), nav: "Taxes", home: "goals", about: "Tax.", desktopOnly: true },
		{ ...page("/nameless"), home: "goals", about: "No name." },
		{ ...page("/bare"), nav: "No line", home: "goals" },
		{ ...page("/secret"), nav: "Secret", home: "goals", about: "Admin.", audience: "admin" },
		{ ...page("/settings"), nav: "Settings", home: "account", about: "Numbers." },
	];
	const entry = (path: string, counts?: Record<string, number>, at = "/spend") =>
		navLinks(hubbed, at, "admin", counts).find((l) => l.path === path);

	it("lists only the hubs and the everyday pages in the sidebar, never a hub's rows", () => {
		expect(navLinks(hubbed, "/spend", "admin").map((l) => l.path)).toEqual(["/spend", "/bills", "/goals"]);
	});

	it("gives a hub's rows in the table's order, with their name and line, leaving out a half-written or admin-only one", () => {
		expect(hubLinks(hubbed, "goals")).toEqual([
			{ path: "/debts", label: "Debts", about: "Owed.", desktopOnly: false },
			{ path: "/taxes", label: "Taxes", about: "Tax.", desktopOnly: true },
		]);
		expect(hubLinks(hubbed, "reports")).toEqual([]);
	});

	it("marks a hub as the current section on each of its rows, and as the page on itself", () => {
		expect(entry("/bills", undefined, "/reminders")).toMatchObject({ current: false, currentSection: true });
		expect(entry("/goals", undefined, "/debts")).toMatchObject({ current: false, currentSection: true });
		expect(entry("/bills", undefined, "/debts")?.currentSection).toBeUndefined();
		expect(entry("/bills", undefined, "/bills")).toMatchObject({ current: true });
		expect(entry("/bills", undefined, "/bills")?.currentSection).toBeUndefined();
		for (const path of ["/spend", "/settings", "/nope"]) {
			expect(entry("/bills", undefined, path)?.currentSection, path).toBeUndefined();
			expect(entry("/spend", undefined, path)?.currentSection, path).toBeUndefined();
		}
	});

	it("counts a hub's entry from its rows, in the hub's own words, and shows the row's count on the row", () => {
		const counts = { "/reminders": 2, "/planned": 1 };
		expect(entry("/bills", counts)?.badge).toEqual({ count: 3, words: "3 due" });
		expect(entry("/goals", counts)?.badge).toBeUndefined();
		expect(hubLinks(hubbed, "bills", counts).map((l) => l.badge)).toEqual([
			{ count: 2, words: "2 due" },
			{ count: 1, words: "1" },
		]);
	});

	it("shows no count for a hub with nothing to count, and ignores a count that is not a whole number above zero", () => {
		expect(entry("/bills")?.badge).toBeUndefined();
		expect(entry("/bills", { "/reminders": 0 })?.badge).toBeUndefined();
		expect(entry("/bills", { "/reminders": Number.NaN, "/planned": 4 })?.badge?.count).toBe(4);
		// A count filed under the hub's own address is not its rows'.
		expect(entry("/bills", { "/bills": 9 })?.badge).toBeUndefined();
	});

	it("finds the hub of a row, and none for a page that is not in one", () => {
		const find = (path: string) => {
			const route = matchRoute(hubbed, path);
			return route === undefined ? undefined : hubRoute(hubbed, route)?.path;
		};
		expect(find("/reminders")).toBe("/bills");
		expect(find("/debts")).toBe("/goals");
		for (const path of ["/spend", "/bills", "/settings"]) expect(find(path), path).toBeUndefined();
	});
});

describe("addressFor", () => {
	it("a plain path keeps the page's own query, as it always did", () => {
		expect(addressFor("/dashboard", "?as=admin&mock=empty")).toEqual({
			path: "/dashboard",
			search: "?as=admin&mock=empty",
		});
		expect(addressFor("/dashboard", "")).toEqual({ path: "/dashboard", search: "" });
	});

	it("a path with its own query puts it first and keeps the page's switches after it", () => {
		expect(addressFor("/what-if?raise=5", "?as=admin")).toEqual({
			path: "/what-if",
			search: "?raise=5&as=admin",
		});
		expect(addressFor("/what-if?loss=morticia&cut=gym,2500", "?as=member&mock=empty")).toEqual({
			path: "/what-if",
			search: "?loss=morticia&cut=gym%2C2500&as=member&mock=empty",
		});
		expect(addressFor("/what-if?stop", "")).toEqual({ path: "/what-if", search: "?stop=" });
	});

	it("the link's own pair wins over the page's with the same key, and a repeated key is kept", () => {
		expect(addressFor("/what-if?as=member&raise=5", "?as=admin&x=1")).toEqual({
			path: "/what-if",
			search: "?as=member&raise=5&x=1",
		});
		expect(addressFor("/what-if?loss=a&loss=b", "?loss=old")).toEqual({
			path: "/what-if",
			search: "?loss=a&loss=b",
		});
	});

	it("the What if pairs are never carried over to another link: only the switches and other pairs are", () => {
		expect(addressFor("/dashboard", "?as=admin&raise=5&cut-env=a&loss=x&mock=empty")).toEqual({
			path: "/dashboard",
			search: "?as=admin&mock=empty",
		});
		expect(addressFor("/what-if", "?raise=5&raise-cents=1&stop&skip=a&move=a,2027-01-01&cut=b")).toEqual({
			path: "/what-if",
			search: "",
		});
		expect(addressFor("/what-if?raise=7", "?as=member&raise=5&loss=x")).toEqual({
			path: "/what-if",
			search: "?raise=7&as=member",
		});
	});

	it("an empty query after the question mark is no query", () => {
		expect(addressFor("/what-if?", "")).toEqual({ path: "/what-if", search: "" });
		expect(addressFor("/what-if?", "?as=admin")).toEqual({ path: "/what-if", search: "?as=admin" });
	});
});
