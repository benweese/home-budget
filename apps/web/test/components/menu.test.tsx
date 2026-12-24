import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import { DesktopOnly } from "../../src/components/DesktopOnly.tsx";
import { getDataSource } from "../../src/data/index.ts";
import { PATHS } from "../../src/paths.ts";
import { ACCOUNT_EXTRA_LINKS } from "../../src/pages/account/account-links.ts";
import { accountLinks, matchRoute, navLinks } from "../../src/route-match.ts";
import { navigate } from "../../src/router.ts";
import { routes } from "../../src/routes.tsx";
import { mount } from "./render.tsx";
import { openPanel } from "./sidebar-helpers.ts";

afterEach(async () => {
	history.replaceState(null, "", "/");
	navigate("/", { replace: true });
	await page.viewport(414, 800);
});

const shown = (el: Element): boolean =>
	el.checkVisibility({ checkVisibilityCSS: true, contentVisibilityAuto: true });
const visibleNavLinks = (root: HTMLElement) =>
	[...root.querySelectorAll('nav[aria-label="Switch page"] a')].filter(shown);
/** A page's name without the count of open flags the Dashboard link may carry (", 7 flags" for a screen reader, then the digits). */
const pageName = (text: string | null | undefined) => text?.replace(/, \d+ flags?\d+$/, "");
const texts = (els: readonly Element[]) => els.map((el) => pageName(el.textContent));

/** Opens the shell at a path on the mock (the query carries the role and any scenario). */
async function openShell(path: string, search: string): Promise<HTMLElement> {
	history.replaceState(null, "", `${path}${search}`);
	navigate(path, { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByRole("heading", { level: 1 })).toBeVisible();
	return root;
}
/**
 * The shell once it has read the session: the role decides what the Account page lists and the foot link is drawn from the same
 * read, so the foot link is the signal. The demo login's button is NOT: it makes a read of its own, which can answer first.
 */
async function readyShell(path: string, search: string): Promise<HTMLElement> {
	const root = await openShell(path, search);
	await expect.poll(() => root.querySelector(".site-person button") !== null).toBe(true);
	// Where the sidebar is the permanent column its foot link is drawn from the same read, so it is the signal; a phone's
	// panel is not in the page until the Menu is pressed.
	if (root.querySelector(".site-sidebar") !== null)
		await expect.poll(() => root.querySelector(".sidebar-foot-link") !== null).toBe(true);
	return root;
}

// ---------------------------------------------------------------------------------------------------------------
// The routes table is the one source of the menu

test("every menu entry is a real route, once, with its own words", () => {
	const listed = routes.filter((r) => r.nav !== undefined);
	expect(listed.map((r) => r.path)).toEqual([
		"/spend",
		"/dashboard",
		"/ledger",
		"/bill-calendar",
		"/envelopes",
		"/plans",
		"/christmas",
		"/debts",
		"/college",
		"/taxes",
		"/planned-costs",
		"/reminders",
		"/receipts",
		"/what-if",
		"/bob",
		"/reconcile",
		"/aliases",
		"/cleanup",
		"/cards",
		"/tags",
		"/recurring",
		"/setup",
		"/money-movements",
		"/account",
		"/settings",
		"/retirement",
		"/year-review",
		"/recap",
		"/breakdown",
		"/report",
	]);
	// The Account page is the foot's link, the admin's editors, Settings and Report a problem are rows on the Account page, the rest the sidebar's list.
	expect(listed.filter((r) => r.home === "foot").map((r) => r.path)).toEqual(["/account"]);
	expect(listed.filter((r) => r.home === "account").map((r) => r.path)).toEqual([
		"/reconcile",
		"/aliases",
		"/cleanup",
		"/cards",
		"/tags",
		"/recurring",
		"/setup",
		"/money-movements",
		"/settings",
		"/retirement",
		"/year-review",
		"/recap",
		"/breakdown",
		"/report",
	]);
	for (const route of listed) {
		expect(matchRoute(routes, route.path)).toBe(route);
		expect(route.navExcluded).toBeUndefined();
	}
	expect(new Set(listed.map((r) => r.nav)).size).toBe(listed.length);
	expect(new Set(routes.map((r) => r.path)).size).toBe(routes.length);
});

test("the sidebar's list is the everyday pages, in the order the owner chose, for both roles (no group, no Manage link)", () => {
	const inList = routes.filter((r) => r.nav !== undefined && r.home === undefined);
	expect(inList.map((r) => [r.path, r.nav])).toEqual([
		["/spend", "Can I spend this?"],
		["/dashboard", "Dashboard"],
		["/ledger", "The Lynx Ledger"],
		["/bill-calendar", "Bill calendar"],
		["/envelopes", "Envelopes"],
		["/plans", "Savings plans"],
		["/christmas", "Christmas"],
		["/debts", "Debts"],
		["/college", "College"],
		["/taxes", "Taxes"],
		["/planned-costs", "Planned costs"],
		["/reminders", "Reminders"],
		["/receipts", "Receipts"],
		["/what-if", "What if"],
		["/bob", "Ask Bob"],
	]);
	for (const route of inList) expect(route.audience, route.path).toBeUndefined();
	expect(routes.some((r) => r.nav === "Manage")).toBe(false);
});

test("every row on the Account page has a name and one plain line, the editors and Settings are the admin's, Report a problem is everyone's, and the editors are listed under Manage", () => {
	const rows = routes.filter((r) => r.home === "account");
	for (const route of rows) {
		expect(route.audience, route.path).toBe(
			["/report", "/year-review", "/recap", "/breakdown"].includes(route.path) ? undefined : "admin",
		);
		expect(route.nav?.trim().length ?? 0, route.path).toBeGreaterThan(2);
		expect(route.about?.trim().length ?? 0, route.path).toBeGreaterThan(10);
		// One plain line: a sentence, not a paragraph.
		expect(route.about?.split(/\s+/).length ?? 0, route.path).toBeLessThanOrEqual(25);
	}
	expect(accountLinks(routes, "admin").map((l) => [l.path, l.section])).toEqual([
		["/reconcile", "Manage"],
		["/aliases", "Manage"],
		["/cleanup", "Manage"],
		["/cards", "Manage"],
		["/tags", "Manage"],
		["/recurring", "Manage"],
		["/setup", "Manage"],
		["/money-movements", "Manage"],
		["/settings", "Settings and help"],
		["/retirement", "Settings and help"],
		["/year-review", "Settings and help"],
		["/recap", "Settings and help"],
		["/breakdown", "Settings and help"],
		["/report", "Settings and help"],
	]);
	// A Member is offered Year in review, Monthly recap, Spending breakdown and Report a problem, and nothing of the admin's.
	expect(accountLinks(routes, "member").map((l) => [l.path, l.section])).toEqual([
		["/year-review", "Settings and help"],
		["/recap", "Settings and help"],
		["/breakdown", "Settings and help"],
		["/report", "Settings and help"],
	]);
	// While the role is not known: the same, so the page is always reachable.
	expect(accountLinks(routes).map((l) => l.path)).toEqual([
		"/year-review",
		"/recap",
		"/breakdown",
		"/report",
	]);
	// It is a row on the Account page and never a sidebar link.
	expect(routes.find((r) => r.path === "/year-review")).toMatchObject({
		home: "account",
		nav: "Year in review",
	});
	expect(navLinks(routes, "/", "member").some((l) => l.path === "/year-review")).toBe(false);
});

// The guard against an orphaned page: nothing in the routes table may be left without a way in.
for (const role of ["admin", "member"] as const) {
	test(`every page ${role === "admin" ? "the admin" : "a Member"} can open is reachable from the sidebar, the Account page or the foot (or says where else it is linked)`, () => {
		const fromSidebar = navLinks(routes, "/", role).map((l) => l.path);
		const fromAccount = [...accountLinks(routes, role), ...ACCOUNT_EXTRA_LINKS].map((l) => l.path);
		const fromFoot = routes.filter((r) => r.home === "foot").map((r) => r.path);
		const reachable = new Set([...fromSidebar, ...fromAccount, ...fromFoot]);
		// A page is in at most one of the sidebar and the Account page's own rows.
		expect(fromSidebar.filter((path) => fromAccount.includes(path))).toEqual([]);
		for (const route of routes) {
			const offered = route.audience === undefined || route.audience === role;
			if (!offered) continue;
			if (route.nav !== undefined) expect(reachable.has(route.path), route.path).toBe(true);
			// No label means it is a footer link, a redirect, a developer page or an in-page link, and the reason is written down.
			else expect(route.navExcluded?.trim().length ?? 0, route.path).toBeGreaterThan(10);
		}
		// Every extra row on the Account page points at a real page.
		for (const link of ACCOUNT_EXTRA_LINKS) expect(matchRoute(routes, link.path), link.path).toBeDefined();
	});
}

test("every route not in the menu is there on purpose, with the reason written down", () => {
	const left = routes.filter((r) => r.nav === undefined);
	expect(left.map((r) => r.path)).toEqual([
		"/",
		"/ledger/search",
		"/envelopes/:id",
		"/help",
		"/emergency",
		"/gallery",
	]);
	for (const route of left) expect(route.navExcluded?.trim().length ?? 0).toBeGreaterThan(10);
});

test("the Lynx Ledger is in the menu for both roles, on a phone and on a wide screen", () => {
	const ledger = routes.find((r) => r.path === "/ledger");
	expect(ledger).toMatchObject({ title: "The Lynx Ledger", nav: "The Lynx Ledger" });
	expect(ledger?.audience).toBeUndefined();
	expect(ledger?.desktopOnly).toBeUndefined();
});

test("Envelopes is in the menu for both roles, on a phone and on a wide screen", () => {
	const envelopes = routes.find((r) => r.path === "/envelopes");
	expect(envelopes).toMatchObject({ title: "Envelopes", nav: "Envelopes" });
	expect(envelopes?.audience).toBeUndefined();
	expect(envelopes?.desktopOnly).toBeUndefined();
});

test("only the admin is offered Reconcile, Aliases, Cards, Tags, Recurring, Household setup, Money movements, Settings and Retirement, and every one of them fits a phone (Taxes, for everyone, is the one that doesn't)", () => {
	expect(routes.filter((r) => r.audience !== undefined).map((r) => [r.path, r.audience])).toEqual([
		["/reconcile", "admin"],
		["/aliases", "admin"],
		["/cleanup", "admin"],
		["/cards", "admin"],
		["/tags", "admin"],
		["/recurring", "admin"],
		["/setup", "admin"],
		["/money-movements", "admin"],
		["/settings", "admin"],
		["/retirement", "admin"],
	]);
	// Taxes is the one wide-screen page (a phone shows its "desktop only" card, and the Menu leaves it out).
	expect(routes.filter((r) => r.desktopOnly === true).map((r) => r.path)).toEqual(["/taxes"]);
});

test("every address the app links to is a real route", () => {
	for (const path of Object.values(PATHS)) expect(matchRoute(routes, path)).toBeDefined();
});

// ---------------------------------------------------------------------------------------------------------------
// The sidebar, per role

test("desktop, admin: the sidebar is one flat list of the everyday pages in order, no groups, no Manage; the page you are on is marked", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=admin");
	expect(root.querySelector('nav[aria-label="Switch page"] :is(details, summary)')).toBeNull();
	const links = visibleNavLinks(root);
	expect(texts(links)).toEqual([
		"Can I spend this?",
		"Dashboard",
		"The Lynx Ledger",
		"Bill calendar",
		"Envelopes",
		"Savings plans",
		"Christmas",
		"Debts",
		"College",
		"Taxes",
		"Planned costs",
		"Reminders",
		"Receipts",
		"What if",
		"Ask Bob",
	]);
	expect(links.map((a) => a.getAttribute("aria-current"))).toEqual([
		"page",
		null,
		null,
		null,
		null,
		null,
		null,
		null,
		null,
		null,
		null,
		null,
		null,
		null,
		null,
	]);
	expect(links.map((a) => a.getAttribute("href"))).toEqual([
		"/spend?as=admin",
		"/dashboard?as=admin",
		"/ledger?as=admin",
		"/bill-calendar?as=admin",
		"/envelopes?as=admin",
		"/plans?as=admin",
		"/christmas?as=admin",
		"/debts?as=admin",
		"/college?as=admin",
		"/taxes?as=admin",
		"/planned-costs?as=admin",
		"/reminders?as=admin",
		"/receipts?as=admin",
		"/what-if?as=admin",
		"/bob?as=admin",
	]);
	// No title is a heading, and no Menu button is on a wide screen.
	expect(root.querySelector('nav[aria-label="Switch page"] :is(h1, h2, h3, h4, h5, h6)')).toBeNull();
	expect(root.querySelector(".tab-bar")).toBeNull();
});

test("desktop, admin: the shell is ready only when the Account page's lists are complete, even if the app's own session read is the slow one", async () => {
	await page.viewport(1280, 900);
	history.replaceState(null, "", "/account?as=admin");
	// The app and the demo login each read the session; hold back the app's read (the one that decides the role) so the login's button comes first.
	const source = await getDataSource();
	const real = source.session.bind(source);
	let held = 0;
	source.session = async () => {
		if (new Error().stack?.includes("signed-in")) {
			held += 1;
			await new Promise((resolve) => setTimeout(resolve, 150));
		}
		return real();
	};
	try {
		await readyShell("/account", "?as=admin");
		// The foot link is the signal; the Account page reads the session itself, so the admin's Manage list follows.
		await expect.element(page.getByRole("heading", { level: 2, name: "Manage" })).toBeVisible();
		// The test means nothing if the app's read was never the held one (say, signed-in.ts were renamed).
		expect(held, "the app's own session read was held back").toBeGreaterThan(0);
	} finally {
		source.session = real;
	}
});

test("desktop, admin: on a Manage page no page link is marked, and the foot link is the current section", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/cards", "?as=admin");
	expect(visibleNavLinks(root).map((a) => a.getAttribute("aria-current"))).toEqual([
		null,
		null,
		null,
		null,
		null,
		null,
		null,
		null,
		null,
		null,
		null,
		null,
		null,
		null,
		null,
	]);
	const foot = root.querySelector(".sidebar-foot-link");
	expect(foot?.getAttribute("aria-current")).toBeNull();
	expect(foot?.textContent).toContain("current section");
});

test('desktop, admin: the foot is one link to Account (Gomez Account and settings), no pop-up, and no "Signed in as" line', async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=admin");
	expect(root.querySelector(".site-header")?.textContent).not.toContain("Signed in as");
	const foot = [...root.querySelectorAll(".sidebar-foot a")];
	expect(texts(foot)).toEqual(["Gomez Account and settings"]);
	expect(foot.map((a) => a.getAttribute("href"))).toEqual(["/account?as=admin"]);
	expect(root.querySelector(".sidebar-foot :is(details, summary, button)")).toBeNull();
});

test("the page you are on has a bar, bold words and aria-current, not only a different colour", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=admin");
	const [spend, dashboard] = visibleNavLinks(root);
	const here = getComputedStyle(spend ?? root);
	const other = getComputedStyle(dashboard ?? root);
	// A 4px bar at the left edge and bold words say "you are here" without colour; the others are plain weight with no bar.
	expect(Number(here.fontWeight)).toBeGreaterThanOrEqual(700);
	expect(here.borderInlineStartWidth).toBe("4px");
	expect(here.borderInlineStartStyle).toBe("solid");
	expect(here.borderInlineStartColor).not.toBe("rgba(0, 0, 0, 0)");
	expect(Number(other.fontWeight)).toBeLessThan(700);
	expect(other.borderInlineStartWidth).toBe("4px");
	expect(other.borderInlineStartColor).toBe("rgba(0, 0, 0, 0)");
});

test("on Reconcile the sidebar's list marks nothing (Reconcile is reached from the Account page)", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/reconcile", "?as=admin");
	expect(visibleNavLinks(root).filter((a) => a.getAttribute("aria-current") === "page")).toEqual([]);
	await expect.element(page.getByRole("heading", { level: 1, name: "Reconcile" })).toBeVisible();
});

test("desktop, member: the same pages, no Reconcile, editors, Settings or Manage anywhere in the sidebar; the foot is Account", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=member");
	expect(texts(visibleNavLinks(root))).toEqual([
		"Can I spend this?",
		"Dashboard",
		"The Lynx Ledger",
		"Bill calendar",
		"Envelopes",
		"Savings plans",
		"Christmas",
		"Debts",
		"College",
		"Taxes",
		"Planned costs",
		"Reminders",
		"Receipts",
		"What if",
		"Ask Bob",
	]);
	expect(texts([...root.querySelectorAll(".sidebar-foot a")])).toEqual(["Morticia Account and settings"]);
	for (const word of ["Reconcile", "Settings", "Aliases", "Manage"]) {
		expect(root.querySelector(".site-sidebar")?.textContent ?? "").not.toContain(
			word === "Settings" ? "Settings," : word,
		);
	}
	for (const path of [
		"/reconcile",
		"/settings",
		"/aliases",
		"/cleanup",
		"/cards",
		"/tags",
		"/recurring",
		"/setup",
		"/money-movements",
	]) {
		expect(root.querySelector(`nav a[href^="${path}"]`)).toBeNull();
	}
});

test("phone, admin: the Menu panel has the same pages and the Account link under them", async () => {
	await page.viewport(390, 844);
	const root = await readyShell("/spend", "?as=admin");
	// Closed: the navigation is not in the page at all, and the bottom bar has the Menu tab.
	expect(root.querySelector('nav[aria-label="Switch page"]')).toBeNull();
	const panel = await openPanel(root);
	expect(texts(visibleNavLinks(root))).toEqual([
		"Can I spend this?",
		"Dashboard",
		"The Lynx Ledger",
		"Bill calendar",
		"Envelopes",
		"Savings plans",
		"Christmas",
		"Debts",
		"College",
		"Planned costs",
		"Reminders",
		"Receipts",
		"What if",
		"Ask Bob",
	]);
	await expect
		.poll(() => texts([...panel.querySelectorAll(".sidebar-foot a")]))
		.toEqual(["Gomez Account and settings"]);
	// One navigation, not a second copy of it.
	expect(root.querySelectorAll('nav[aria-label="Switch page"]')).toHaveLength(1);
	await page.viewport(1280, 900);
	// Widened, the panel closes and the same navigation is the sidebar column, with the same pages and Taxes, which needs the width.
	await expect.poll(() => root.querySelector("dialog.site-panel")).toBeNull();
	await expect.poll(() => visibleNavLinks(root).length).toBe(15);
	expect(root.querySelectorAll('nav[aria-label="Switch page"]')).toHaveLength(1);
	expect(root.querySelector(".tab-bar")).toBeNull();
});

test("a tablet under 74rem gets the Reconcile page itself, and the Menu panel does not list it", async () => {
	await page.viewport(800, 900);
	const root = await readyShell("/reconcile", "?as=admin");
	await openPanel(root);
	expect(texts(visibleNavLinks(root))).not.toContain("Reconcile");
	await page.getByRole("button", { name: "Close menu" }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
	expect(root.textContent).not.toContain("desktop only");
});

test("menu entries and the foot link are 44px tall targets with their written names", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=admin");
	for (const a of visibleNavLinks(root)) expect(a.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	expect(root.querySelector(".sidebar-foot-link")?.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	await expect.element(page.getByRole("link", { name: /^Dashboard/ })).toBeVisible();
});

test("keyboard, desktop: Tab walks the pages in order, then the Account link; Enter on the Account link opens it", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=admin");
	const first = root.querySelector('nav[aria-label="Switch page"] a');
	if (!(first instanceof HTMLElement)) throw new Error("no sidebar");
	first.focus();
	const walked: (string | null | undefined)[] = [pageName(document.activeElement?.textContent)];
	for (let i = 0; i < 15; i++) {
		await userEvent.tab();
		walked.push(pageName(document.activeElement?.textContent));
	}
	expect(walked).toEqual([
		"Can I spend this?",
		"Dashboard",
		"The Lynx Ledger",
		"Bill calendar",
		"Envelopes",
		"Savings plans",
		"Christmas",
		"Debts",
		"College",
		"Taxes",
		"Planned costs",
		"Reminders",
		"Receipts",
		"What if",
		"Ask Bob",
		// The foot link: the name, a hidden comma and the second line.
		"Gomez Account and settings",
	]);
	await userEvent.keyboard("{Enter}");
	await expect.poll(() => location.pathname).toBe("/account");
	expect(document.activeElement?.id).toBe("main");
});

// ---------------------------------------------------------------------------------------------------------------
// "This screen is desktop only"

test("phone, admin: Reconcile is the page itself, with no desktop-only card", async () => {
	await page.viewport(390, 844);
	const root = await readyShell("/reconcile", "?as=admin");
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
	expect(texts([...root.querySelectorAll("h1")].filter(shown))).toEqual(["Reconcile"]);
	expect(root.querySelector(".desktop-only")).toBeNull();
	expect(root.textContent).not.toContain("desktop only");
	// The status and the Pull now button are on the page at 390px.
	await expect.element(page.getByRole("button", { name: /^Pull now/ })).toBeVisible();
});

test("desktop, admin: the same page, no card", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/reconcile", "?as=admin");
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
	expect(root.querySelector(".desktop-only")).toBeNull();
	expect(texts([...root.querySelectorAll("h1")].filter(shown))).toEqual(["Reconcile"]);
});

test("member: Reconcile says 'This page is for the admin' on a phone and on a desktop, with no card and no hint of the page", async () => {
	for (const width of [390, 1280]) {
		await page.viewport(width, 900);
		const root = await readyShell("/reconcile", "?as=member");
		await expect
			.element(page.getByRole("heading", { level: 1, name: "This page is for the admin" }))
			.toBeVisible();
		expect(root.querySelector(".desktop-only")).toBeNull();
		expect(root.textContent).not.toContain("desktop only");
		expect(root.textContent).not.toContain("bank pulls");
		root.remove();
	}
});

test("the card shows the page's name and the links it is given", async () => {
	await page.viewport(390, 844);
	const root = mount(
		<DesktopOnly title="Some page" links={[{ path: "/dashboard", label: "Go somewhere" }]}>
			<p>Wide content</p>
		</DesktopOnly>,
	);
	expect(root.querySelector("h1")?.textContent).toBe("Some page");
	expect(root.textContent).toContain("Some page needs a wider screen");
	expect(texts([...root.querySelectorAll(".desktop-only-card a")])).toEqual(["Go somewhere"]);
	expect(root.querySelector(".desktop-only-card")?.getAttribute("aria-labelledby")).toBe(
		root.querySelector(".desktop-only-card h2")?.id,
	);
});

test("a card with no links leaves out the 'pages you can use' words and the list, and shows its note (phone only)", async () => {
	await page.viewport(390, 844);
	const root = mount(
		<DesktopOnly title="Some page" links={[]} note={<p>Something to say</p>}>
			<p>Wide content</p>
		</DesktopOnly>,
	);
	expect(root.querySelector(".desktop-only-card ul")).toBeNull();
	expect(root.querySelector(".desktop-only-card")?.textContent).not.toContain("You can use these pages");
	expect(root.querySelector(".desktop-only-card")?.textContent).toContain("Something to say");
	// The page's own content is not built on a phone.
	expect(root.textContent).not.toContain("Wide content");
	root.remove();
	await page.viewport(1280, 900);
	const wide = mount(
		<DesktopOnly title="Some page" links={[]} note={<p>Something to say</p>}>
			<p>Wide content</p>
		</DesktopOnly>,
	);
	expect(wide.textContent).toContain("Wide content");
	expect(wide.textContent).not.toContain("Something to say");
});

// ---------------------------------------------------------------------------------------------------------------
// No link between the two layouts: the menu is the way

for (const [path, search] of [
	["/spend", "?as=admin"],
	["/spend", "?as=member"],
	["/dashboard", "?as=admin"],
] as const) {
	test(`${path}${search}: no 'Open the dashboard' or 'Open Can I spend this?' link: the menu is the way between pages`, async () => {
		await page.viewport(1280, 900);
		const root = await readyShell(path, search);
		const names = [...root.querySelectorAll("main a")].map((a) => a.textContent);
		expect(names).not.toContain("Open the dashboard");
		expect(names).not.toContain("Open Can I spend this?");
	});
}
