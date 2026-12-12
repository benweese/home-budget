import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import { DesktopOnly } from "../../src/components/DesktopOnly.tsx";
import { getDataSource } from "../../src/data/index.ts";
import { PATHS } from "../../src/paths.ts";
import { DEFAULT_NAV_GROUP, matchRoute, NAV_GROUPS } from "../../src/route-match.ts";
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
/** Opens the avatar menu: its button is named "<name>, account menu". */
async function openAccountMenu(root: HTMLElement): Promise<void> {
	const summary = root.querySelector(".site-account-summary");
	expect(summary?.textContent).toContain("account menu");
	if (!(summary instanceof HTMLElement)) throw new Error("no avatar button");
	summary.click();
	await expect.poll(() => root.querySelector(".site-account-menu")?.hasAttribute("open")).toBe(true);
	await expect.poll(() => shown(root.querySelector('nav[aria-label="Account menu"] a') ?? root)).toBe(true);
}
/**
 * The shell's "Switch page" menu once the shell has read the session: the role decides what the menu lists (an admin's
 * Manage group is not there before it), and the avatar button is drawn from the same read, so it is the signal. The demo
 * login's button is NOT: it makes a read of its own, which can answer first, leaving a menu without Manage.
 */
async function readyShell(path: string, search: string): Promise<HTMLElement> {
	const root = await openShell(path, search);
	await expect.poll(() => root.querySelector(".site-person button") !== null).toBe(true);
	// Where the sidebar is the permanent column its avatar menu is drawn from the same read, so it is the signal; a phone's
	// panel is not in the page until the Menu is pressed (its list is read from the session when it opens).
	if (root.querySelector(".site-sidebar") !== null)
		await expect.poll(() => root.querySelector(".site-account-summary") !== null).toBe(true);
	return root;
}

// ---------------------------------------------------------------------------------------------------------------
// The routes table is the one source of the menu

test("every menu entry is a real route, once, with its own words", () => {
	const listed = routes.filter((r) => r.nav !== undefined);
	expect(listed.map((r) => r.path)).toEqual([
		"/dashboard",
		"/spend",
		"/ledger",
		"/envelopes",
		"/plans",
		"/bob",
		"/reconcile",
		"/aliases",
		"/cards",
		"/tags",
		"/recurring",
		"/money-movements",
		"/account",
		"/settings",
	]);
	// Account and Settings live under the avatar, the rest in the page menu.
	expect(listed.filter((r) => r.accountMenu === true).map((r) => r.path)).toEqual(["/account", "/settings"]);
	for (const route of listed) {
		expect(matchRoute(routes, route.path)).toBe(route);
		expect(route.navExcluded).toBeUndefined();
	}
	expect(new Set(listed.map((r) => r.nav)).size).toBe(listed.length);
	expect(new Set(routes.map((r) => r.path)).size).toBe(routes.length);
});

test("every page of the page menu is in one sidebar group: Daily (the default), Manage (the admin's) or Bob", () => {
	const inMenu = routes.filter((r) => r.nav !== undefined && r.accountMenu !== true);
	expect(inMenu.map((r) => [r.path, r.group ?? DEFAULT_NAV_GROUP])).toEqual([
		["/dashboard", "Daily"],
		["/spend", "Daily"],
		["/ledger", "Daily"],
		["/envelopes", "Daily"],
		["/plans", "Daily"],
		["/bob", "Bob"],
		["/reconcile", "Manage"],
		["/aliases", "Manage"],
		["/cards", "Manage"],
		["/tags", "Manage"],
		["/recurring", "Manage"],
		["/money-movements", "Manage"],
	]);
	for (const route of inMenu) expect(NAV_GROUPS).toContain(route.group ?? DEFAULT_NAV_GROUP);
	// Everything in Manage is the admin's; nothing the admin alone may open is in Daily or Bob.
	for (const route of inMenu) {
		expect(route.audience === "admin", route.path).toBe((route.group ?? DEFAULT_NAV_GROUP) === "Manage");
	}
});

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

test("only the admin is offered Reconcile, Aliases, Cards, Tags, Recurring, Money movements and Settings, and every one of them fits a phone", () => {
	expect(routes.filter((r) => r.audience !== undefined).map((r) => [r.path, r.audience])).toEqual([
		["/reconcile", "admin"],
		["/aliases", "admin"],
		["/cards", "admin"],
		["/tags", "admin"],
		["/recurring", "admin"],
		["/money-movements", "admin"],
		["/settings", "admin"],
	]);
	expect(routes.filter((r) => r.desktopOnly === true).map((r) => r.path)).toEqual([]);
});

test("every address the app links to is a real route", () => {
	for (const path of Object.values(PATHS)) expect(matchRoute(routes, path)).toBeDefined();
});

// ---------------------------------------------------------------------------------------------------------------
// The sidebar, per role

const groupNames = (root: ParentNode) =>
	[...root.querySelectorAll('nav[aria-label="Switch page"] summary .sidebar-group-name')].map(
		(el) => el.textContent,
	);

test("desktop, admin: the sidebar has Daily, Manage and Bob, each with its pages in the registry's order; the page you are on is marked", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=admin");
	expect(groupNames(root)).toEqual(["Daily", "Manage", "Bob"]);
	const groups = [...root.querySelectorAll('nav[aria-label="Switch page"] details')];
	expect(groups.map((g) => texts([...g.querySelectorAll("a")]))).toEqual([
		["Dashboard", "Can I spend this?", "The Lynx Ledger", "Envelopes", "Savings plans"],
		["Reconcile", "Aliases", "Cards", "Tags", "Recurring", "Money movements"],
		["Ask Bob"],
	]);
	const links = visibleNavLinks(root);
	expect(links.map((a) => a.getAttribute("aria-current"))).toEqual([
		null,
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
	]);
	expect(links.map((a) => a.getAttribute("href"))).toEqual([
		"/dashboard?as=admin",
		"/spend?as=admin",
		"/ledger?as=admin",
		"/envelopes?as=admin",
		"/plans?as=admin",
		"/reconcile?as=admin",
		"/aliases?as=admin",
		"/cards?as=admin",
		"/tags?as=admin",
		"/recurring?as=admin",
		"/money-movements?as=admin",
		"/bob?as=admin",
	]);
	// No group title is a heading, and no Menu button is on a wide screen.
	expect(root.querySelector('nav[aria-label="Switch page"] :is(h1, h2, h3, h4, h5, h6)')).toBeNull();
	expect(root.querySelector(".site-menu-button")).toBeNull();
});

test("desktop, admin: the shell is ready only when the menu is complete, even if the app's own session read is the slow one", async () => {
	await page.viewport(1280, 900);
	history.replaceState(null, "", "/spend?as=admin");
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
		const root = await readyShell("/spend", "?as=admin");
		expect(groupNames(root), "Manage is in the sidebar").toContain("Manage");
		// The test means nothing if the app's read was never the held one (say, signed-in.ts were renamed).
		expect(held, "the app's own session read was held back").toBeGreaterThan(0);
	} finally {
		source.session = real;
	}
});

test("desktop, admin: on a page under Manage the page is marked with aria-current, and the group is plain while it is open", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/cards", "?as=admin");
	const manage = root.querySelector('nav[aria-label="Switch page"] details:nth-of-type(2)');
	expect(manage?.querySelector("summary")?.textContent).toBe("Manage");
	expect(manage?.querySelector("summary")?.getAttribute("data-here")).toBeNull();
	expect([...(manage?.querySelectorAll("a") ?? [])].map((a) => a.getAttribute("aria-current"))).toEqual([
		null,
		null,
		"page",
		null,
		null,
		null,
	]);
});

test('desktop, admin: the avatar menu lists Account and Settings (and no Log out on the demo), and no "Signed in as" line', async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=admin");
	await openAccountMenu(root);
	const panel = root.querySelector(".site-account-panel");
	expect(panel?.textContent).not.toContain("Signed in as");
	expect(root.querySelector(".site-header")?.textContent).not.toContain("Signed in as");
	const links = [...root.querySelectorAll('nav[aria-label="Account menu"] a')].filter(shown);
	expect(texts(links)).toEqual(["Account", "Settings"]);
	expect(links.map((a) => a.getAttribute("href"))).toEqual(["/account?as=admin", "/settings?as=admin"]);
});

test("the page you are on has a bar, bold words and aria-current, not only a different colour", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=admin");
	const [dashboard, spend] = visibleNavLinks(root);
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

test("on Reconcile the menu marks Reconcile", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/reconcile", "?as=admin");
	expect(
		visibleNavLinks(root)
			.filter((a) => a.getAttribute("aria-current") === "page")
			.map((a) => a.textContent),
	).toEqual(["Reconcile"]);
});

test("desktop, member: no Manage group, no Reconcile and none of the editors, no Settings, anywhere in the navigation; the avatar menu has only Account", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=member");
	expect(texts(visibleNavLinks(root))).toEqual([
		"Dashboard",
		"Can I spend this?",
		"The Lynx Ledger",
		"Envelopes",
		"Savings plans",
		"Ask Bob",
	]);
	expect(groupNames(root)).toEqual(["Daily", "Bob"]);
	await openAccountMenu(root);
	expect(texts([...root.querySelectorAll('nav[aria-label="Account menu"] a')].filter(shown))).toEqual([
		"Account",
	]);
	for (const word of ["Reconcile", "Settings", "Aliases", "Manage"]) {
		expect(root.querySelector('nav[aria-label="Switch page"]')?.textContent).not.toContain(word);
	}
	for (const path of [
		"/reconcile",
		"/settings",
		"/aliases",
		"/cards",
		"/tags",
		"/recurring",
		"/money-movements",
	]) {
		expect(root.querySelector(`nav a[href^="${path}"]`)).toBeNull();
	}
});

test("phone, admin: the Menu panel has the same groups, and Reconcile and Aliases fit a phone", async () => {
	await page.viewport(390, 844);
	const root = await readyShell("/spend", "?as=admin");
	// Closed: the navigation is not in the page at all, and the header has the Menu button.
	expect(root.querySelector('nav[aria-label="Switch page"]')).toBeNull();
	const panel = await openPanel(root);
	await expect.poll(() => groupNames(panel)).toEqual(["Daily", "Manage", "Bob"]);
	expect(texts(visibleNavLinks(root))).toEqual([
		"Dashboard",
		"Can I spend this?",
		"The Lynx Ledger",
		"Envelopes",
		"Savings plans",
		"Reconcile",
		"Aliases",
		"Cards",
		"Tags",
		"Recurring",
		"Money movements",
		"Ask Bob",
	]);
	// One navigation, not a second copy of it.
	expect(root.querySelectorAll('nav[aria-label="Switch page"]')).toHaveLength(1);
	await page.viewport(1280, 900);
	// Widened, the panel closes and the same navigation is the sidebar column, with the same pages.
	await expect.poll(() => root.querySelector("dialog.site-panel")).toBeNull();
	await expect.poll(() => visibleNavLinks(root).length).toBe(12);
	expect(root.querySelectorAll('nav[aria-label="Switch page"]')).toHaveLength(1);
	expect(root.querySelector(".site-menu-button")).toBeNull();
});

test("a tablet under 74rem gets Reconcile in the Menu panel and the page itself", async () => {
	await page.viewport(800, 900);
	const root = await readyShell("/reconcile", "?as=admin");
	await openPanel(root);
	await expect.poll(() => texts(visibleNavLinks(root))).toContain("Reconcile");
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
	expect(root.textContent).not.toContain("desktop only");
});

test("menu entries are 44px tall targets with their written names", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=admin");
	for (const a of visibleNavLinks(root)) expect(a.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	for (const summary of root.querySelectorAll('nav[aria-label="Switch page"] summary'))
		expect(summary.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	await openAccountMenu(root);
	for (const a of root.querySelectorAll('nav[aria-label="Account menu"] a'))
		expect(a.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	expect(root.querySelector(".site-account-summary")?.getBoundingClientRect().height).toBeGreaterThanOrEqual(
		44,
	);
	await expect.element(page.getByRole("link", { name: "Reconcile" })).toBeVisible();
});

test("keyboard, desktop: Tab walks each group's name then its pages, the avatar menu last; Enter on Reconcile opens it", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=admin");
	const first = root.querySelector('nav[aria-label="Switch page"] summary');
	if (!(first instanceof HTMLElement)) throw new Error("no sidebar");
	first.focus();
	const walked: (string | null | undefined)[] = [pageName(document.activeElement?.textContent)];
	for (let i = 0; i < 16; i++) {
		await userEvent.tab();
		walked.push(pageName(document.activeElement?.textContent));
	}
	expect(walked).toEqual([
		"Daily",
		"Dashboard",
		"Can I spend this?",
		"The Lynx Ledger",
		"Envelopes",
		"Savings plans",
		"Manage",
		"Reconcile",
		"Aliases",
		"Cards",
		"Tags",
		"Recurring",
		"Money movements",
		"Bob",
		"Ask Bob",
		// The avatar button: its written name, then the drawn copy hidden from a screen reader.
		"Gomez, account menuGomez",
		// Past the sidebar: the first thing in the page.
		walked.at(-1),
	]);
	const reconcile = [...root.querySelectorAll('nav[aria-label="Switch page"] a')].find(
		(a) => a.textContent === "Reconcile",
	);
	if (!(reconcile instanceof HTMLElement)) throw new Error("no Reconcile");
	reconcile.focus();
	await userEvent.keyboard("{Enter}");
	await expect.poll(() => location.pathname).toBe("/reconcile");
	expect(document.activeElement?.id).toBe("main");
});

test("keyboard, avatar menu: Space opens it, Tab walks Account and Settings, Escape closes it and returns to the button", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=admin");
	const summary = root.querySelector(".site-account-summary");
	const details = root.querySelector(".site-account-menu");
	if (!(summary instanceof HTMLElement) || !(details instanceof HTMLDetailsElement))
		throw new Error("no avatar menu");
	summary.focus();
	await userEvent.keyboard(" ");
	expect(details.open).toBe(true);
	const walked: (string | null | undefined)[] = [];
	for (let i = 0; i < 2; i++) {
		await userEvent.tab();
		walked.push(document.activeElement?.textContent);
	}
	expect(walked).toEqual(["Account", "Settings"]);
	await userEvent.keyboard("{Escape}");
	expect(details.open).toBe(false);
	expect(document.activeElement).toBe(summary);
});

test("keyboard, avatar menu: Enter on Settings opens it and the menu closes", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=admin");
	const summary = root.querySelector(".site-account-summary");
	if (!(summary instanceof HTMLElement)) throw new Error("no avatar menu");
	summary.focus();
	await userEvent.keyboard("{Enter}");
	for (let i = 0; i < 2; i++) await userEvent.tab();
	expect(document.activeElement?.textContent).toBe("Settings");
	await userEvent.keyboard("{Enter}");
	await expect.poll(() => location.pathname).toBe("/settings");
	expect(root.querySelector(".site-account-menu")?.hasAttribute("open")).toBe(false);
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
