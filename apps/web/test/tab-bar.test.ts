import { describe, expect, it } from "vitest";
import { ENVELOPE_CHARGES_ROUTE, PATHS, envelopeChargesPath } from "../src/paths.ts";
import { ACCOUNT_EXTRA_LINKS } from "../src/pages/account/account-links.ts";
import type { Route } from "../src/route-match.ts";
import { TAB_BAR_SHOWS_WORDS, TAB_ORDER, tabBar } from "../src/tab-bar.ts";

/** The routes table's shape for the pages that matter here (made up in place: the real table pulls in every page). */
const entry = (path: string, nav: string | undefined, extra: Partial<Route> = {}): Route => ({
	path,
	title: path,
	...(nav === undefined ? { navExcluded: "test" } : { nav }),
	render: () => null,
	...extra,
});
const routes: readonly Route[] = [
	entry(PATHS.home, undefined),
	entry(PATHS.spend, "Can I spend this?"),
	entry(PATHS.dashboard, "Dashboard"),
	entry(PATHS.ledger, "The Lynx Ledger"),
	entry(PATHS.ledgerSearch, undefined),
	entry(PATHS.envelopes, "Envelopes"),
	entry(PATHS.bills, "Bills and dates", { hub: "bills" }),
	entry(PATHS.goals, "Goals", { hub: "goals" }),
	entry(PATHS.reports, "Reports", { hub: "reports" }),
	entry(PATHS.bob, "Ask Bob"),
	entry(PATHS.reminders, "Reminders", { home: "bills" }),
	entry(PATHS.plans, "Savings plans", { home: "goals" }),
	entry(PATHS.debts, "Debts", { home: "goals" }),
	entry(PATHS.recap, "Monthly recap", { home: "reports" }),
	entry(ENVELOPE_CHARGES_ROUTE, undefined),
	entry(PATHS.reconcile, "Reconcile", { audience: "admin", home: "account" }),
	entry(PATHS.aliases, "Aliases", { audience: "admin", home: "account" }),
	entry(PATHS.cards, "Cards", { audience: "admin", home: "account" }),
	entry(PATHS.tags, "Tags", { audience: "admin", home: "account" }),
	entry(PATHS.recurring, "Recurring", { audience: "admin", home: "account" }),
	entry(PATHS.moneyMovements, "Money movements", { audience: "admin", home: "account" }),
	entry(PATHS.account, "Account", { home: "foot" }),
	entry(PATHS.settings, "Settings", { audience: "admin", home: "account" }),
	entry(PATHS.help, undefined),
	entry(PATHS.emergency, undefined),
	entry(PATHS.gallery, undefined),
];

const states = (path: string, role?: "admin" | "member") => {
	const model = tabBar(routes, path, role);
	return { tabs: model.tabs.map((t) => [t.path, t.state] as const), menu: model.menu.state };
};
const quiet = (current: string) => ({
	tabs: [
		["/spend", current === "/spend" ? "page" : undefined],
		["/ledger", current === "/ledger" ? "page" : undefined],
		["/goals", current === "/goals" ? "page" : undefined],
		["/bob", current === "/bob" ? "page" : undefined],
	],
	menu: undefined,
});

describe("the tab bar's model", () => {
	it("ships icons only: the one switch for the words under the icons is off", () => {
		expect(TAB_BAR_SHOWS_WORDS).toBe(false);
	});

	it("has the four pages in the owner's order, named exactly as the sidebar names them, then the Menu", () => {
		const model = tabBar(routes, "/spend", "admin");
		expect(TAB_ORDER).toEqual([PATHS.spend, PATHS.ledger, PATHS.goals, PATHS.bob]);
		expect(model.tabs.map((t) => [t.path, t.label])).toEqual([
			["/spend", "Can I spend this?"],
			["/ledger", "The Lynx Ledger"],
			["/goals", "Goals"],
			["/bob", "Ask Bob"],
		]);
		expect(model.menu.label).toBe("Menu");
	});

	it("takes each name from the routes table, so a renamed page is renamed here", () => {
		const renamed: Route[] = routes.map((r) => (r.path === "/ledger" ? { ...r, nav: "Renamed ledger" } : r));
		expect(tabBar(renamed, "/spend", "admin").tabs.map((t) => t.label)).toContain("Renamed ledger");
	});

	it("gives every tab its own icon and a short word that is part of its full name", () => {
		const model = tabBar(routes, "/spend", "member");
		const all = [...model.tabs, model.menu];
		expect(new Set(all.map((t) => t.icon)).size).toBe(5);
		expect(all.map((t) => t.icon)).toEqual(["spend", "ledger", "goals", "bob", "menu"]);
		expect(model.tabs.map((t) => t.word)).toEqual(["Spend", "Ledger", "Goals", "Ask Bob"]);
		// WCAG 2.5.3: the word drawn under an icon is in the name a voice user hears.
		for (const tab of all) expect(tab.label.toLowerCase(), tab.word).toContain(tab.word.toLowerCase());
	});

	for (const path of ["/spend", "/ledger", "/goals", "/bob"]) {
		it(`marks only ${path} as the current page when you are on it`, () => {
			expect(states(path, "admin")).toEqual(quiet(path));
			expect(states(path, "member")).toEqual(quiet(path));
		});
	}

	it("ignores a trailing slash", () => {
		expect(states("/ledger/", "admin")).toEqual(quiet("/ledger"));
	});

	it("marks the Ledger as the current SECTION on its Search page, and no tab on one envelope's charges (Envelopes is in the panel)", () => {
		expect(states(PATHS.ledgerSearch, "admin").tabs).toEqual([
			["/spend", undefined],
			["/ledger", "section"],
			["/goals", undefined],
			["/bob", undefined],
		]);
		expect(states(PATHS.ledgerSearch, "admin").menu).toBeUndefined();
		for (const role of ["admin", "member"] as const) {
			expect(states(envelopeChargesPath("groceries"), role)).toEqual({ ...quiet(""), menu: "section" });
		}
	});

	it("marks the Goals tab as the current SECTION on a page the Goals hub holds, and not the Menu", () => {
		for (const path of [PATHS.plans, PATHS.debts]) {
			for (const role of ["admin", "member"] as const) {
				const found = states(path, role);
				expect(found.tabs, path).toEqual([
					["/spend", undefined],
					["/ledger", undefined],
					["/goals", "section"],
					["/bob", undefined],
				]);
				expect(found.menu, path).toBeUndefined();
			}
		}
	});

	it("marks the Menu (and no tab) on Envelopes, the Dashboard, a hub with no tab and the pages in it", () => {
		for (const path of [
			PATHS.envelopes,
			envelopeChargesPath("groceries"),
			PATHS.dashboard,
			PATHS.bills,
			PATHS.reports,
			PATHS.reminders,
			PATHS.recap,
		]) {
			expect(states(path, "member"), path).toEqual({ ...quiet(""), menu: "section" });
		}
		expect(states(PATHS.goals, "member")).toEqual(quiet("/goals"));
	});

	for (const path of [
		PATHS.dashboard,
		PATHS.envelopes,
		ENVELOPE_CHARGES_ROUTE,
		PATHS.account,
		PATHS.settings,
		PATHS.reconcile,
		PATHS.aliases,
		PATHS.cards,
		PATHS.tags,
		PATHS.recurring,
		PATHS.moneyMovements,
		PATHS.help,
		PATHS.emergency,
	]) {
		it(`marks the Menu as the current section on ${path}, which lives in the panel, and no tab`, () => {
			const admin = states(path, "admin");
			expect(admin.menu).toBe("section");
			expect(admin.tabs.every(([, state]) => state === undefined)).toBe(true);
		});
	}

	it("marks the Menu for every page the panel holds: the sidebar list, the Account page and its rows", () => {
		for (const route of routes) {
			const inPanel =
				route.nav !== undefined ||
				ACCOUNT_EXTRA_LINKS.some((l) => l.path === route.path) ||
				route.path === PATHS.emergency ||
				route.path === ENVELOPE_CHARGES_ROUTE;
			const isTab = TAB_ORDER.includes(route.path) || route.home === "goals";
			const model = tabBar(routes, route.path, "admin");
			expect(model.menu.state === "section", route.path).toBe(inPanel && !isTab);
		}
		for (const link of ACCOUNT_EXTRA_LINKS) expect(states(link.path, "admin").menu).toBe("section");
	});

	it("marks nothing on the landing redirect, the gallery or a page that isn't there", () => {
		for (const path of ["/", PATHS.gallery, "/nope", "/spend/extra"]) {
			expect(states(path, "admin"), path).toEqual(quiet(""));
		}
	});

	it("marks nothing while there is no route table entry for the path (an empty table)", () => {
		expect(tabBar([], "/spend", "admin").tabs).toEqual([]);
		expect(tabBar([], "/spend", "admin").menu.state).toBeUndefined();
	});

	it("leaves out a tab whose page is not this person's, and keeps the order of the rest", () => {
		const closed: Route[] = routes.map((r) =>
			r.path === "/ledger" ? { ...r, audience: "admin" as const } : r,
		);
		expect(tabBar(closed, "/spend", "member").tabs.map((t) => t.path)).toEqual(["/spend", "/goals", "/bob"]);
		expect(tabBar(closed, "/spend", undefined).tabs.map((t) => t.path)).toEqual(["/spend", "/goals", "/bob"]);
		expect(tabBar(closed, "/spend", "admin").tabs.map((t) => t.path)).toEqual([
			"/spend",
			"/ledger",
			"/goals",
			"/bob",
		]);
	});

	it("gives a Member and the admin the same five today (no everyday page is the admin's)", () => {
		expect(tabBar(routes, "/spend", "member").tabs.map((t) => t.path)).toEqual(
			tabBar(routes, "/spend", "admin").tabs.map((t) => t.path),
		);
		expect(tabBar(routes, "/spend", undefined).tabs).toHaveLength(4);
	});

	it("a tab for a page the table has no `nav` words for is left out rather than drawn without a name", () => {
		const bare: Route[] = routes.map((r) => (r.path === "/bob" ? entry("/bob", undefined) : r));
		expect(tabBar(bare, "/spend", "admin").tabs.map((t) => t.path)).toEqual(["/spend", "/ledger", "/goals"]);
	});
});
