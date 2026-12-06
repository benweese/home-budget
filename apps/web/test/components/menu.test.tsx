import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import { DesktopOnly } from "../../src/components/DesktopOnly.tsx";
import { LayoutLink } from "../../src/components/LayoutLink.tsx";
import { PATHS } from "../../src/paths.ts";
import { matchRoute } from "../../src/route-match.ts";
import { navigate } from "../../src/router.ts";
import { routes } from "../../src/routes.tsx";
import { mount } from "./render.tsx";

afterEach(async () => {
	history.replaceState(null, "", "/");
	navigate("/", { replace: true });
	await page.viewport(414, 800);
});

const shown = (el: Element): boolean =>
	el.checkVisibility({ checkVisibilityCSS: true, contentVisibilityAuto: true });
const visibleNavLinks = (root: HTMLElement) =>
	[...root.querySelectorAll('nav[aria-label="Switch page"] a')].filter(shown);
const texts = (els: readonly Element[]) => els.map((el) => el.textContent);

/** Opens the shell at a path on the mock (the query carries the role and any scenario). */
async function openShell(path: string, search: string): Promise<HTMLElement> {
	history.replaceState(null, "", `${path}${search}`);
	navigate(path, { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByRole("heading", { level: 1 })).toBeVisible();
	return root;
}
/** The shell's "Switch page" menu once the session has been read (the demo login names the person then). */
async function readyShell(path: string, search: string): Promise<HTMLElement> {
	const root = await openShell(path, search);
	await expect.poll(() => root.querySelector(".site-person button") !== null).toBe(true);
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
		"/reconcile",
		"/aliases",
		"/cards",
		"/recurring",
		"/money-movements",
		"/settings",
		"/account",
	]);
	for (const route of listed) {
		expect(matchRoute(routes, route.path)).toBe(route);
		expect(route.navExcluded).toBeUndefined();
	}
	expect(new Set(listed.map((r) => r.nav)).size).toBe(listed.length);
	expect(new Set(routes.map((r) => r.path)).size).toBe(routes.length);
});

test("every route not in the menu is there on purpose, with the reason written down", () => {
	const left = routes.filter((r) => r.nav === undefined);
	expect(left.map((r) => r.path)).toEqual(["/", "/envelopes/:id", "/help", "/emergency", "/gallery"]);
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

test("only the admin is offered Reconcile, Aliases, Cards, Recurring, Money movements and Settings, and Reconcile is the one page that needs a wide screen", () => {
	expect(routes.filter((r) => r.audience !== undefined).map((r) => [r.path, r.audience])).toEqual([
		["/reconcile", "admin"],
		["/aliases", "admin"],
		["/cards", "admin"],
		["/recurring", "admin"],
		["/money-movements", "admin"],
		["/settings", "admin"],
	]);
	expect(routes.filter((r) => r.desktopOnly === true).map((r) => r.path)).toEqual(["/reconcile"]);
});

test("every desktop-only route puts the admin's page inside the desktop-only wrapper", async () => {
	await page.viewport(390, 844);
	for (const route of routes.filter((r) => r.desktopOnly === true)) {
		const root = await openShell(route.path, "?as=admin");
		await expect.poll(() => root.querySelector(".desktop-only .desktop-only-page")).not.toBeNull();
		expect(root.querySelector(".desktop-only-card")).not.toBeNull();
		root.remove();
	}
});

test("every address the app links to is a real route", () => {
	for (const path of Object.values(PATHS)) expect(matchRoute(routes, path)).toBeDefined();
});

// ---------------------------------------------------------------------------------------------------------------
// The menu, per role

test("desktop, admin: the menu lists Dashboard, Can I spend this?, The Lynx Ledger, Envelopes, Reconcile, Aliases, Cards, Recurring and Settings; the page you are on is marked", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=admin");
	await page.getByText("Menu", { exact: true }).click();
	const links = visibleNavLinks(root);
	expect(texts(links)).toEqual([
		"Dashboard",
		"Can I spend this?",
		"The Lynx Ledger",
		"Envelopes",
		"Reconcile",
		"Aliases",
		"Cards",
		"Recurring",
		"Money movements",
		"Settings",
		"Account",
	]);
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
	]);
	expect(links.map((a) => a.getAttribute("href"))).toEqual([
		"/dashboard?as=admin",
		"/spend?as=admin",
		"/ledger?as=admin",
		"/envelopes?as=admin",
		"/reconcile?as=admin",
		"/aliases?as=admin",
		"/cards?as=admin",
		"/recurring?as=admin",
		"/money-movements?as=admin",
		"/settings?as=admin",
		"/account?as=admin",
	]);
});

test("the page you are on is bold and underlined, not only a different colour", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=admin");
	await page.getByText("Menu", { exact: true }).click();
	const [dashboard, spend] = visibleNavLinks(root);
	const here = getComputedStyle(spend ?? root);
	const other = getComputedStyle(dashboard ?? root);
	// Bold and a thick underline say "you are here" without colour; the others are plain weight.
	expect(Number(here.fontWeight)).toBeGreaterThanOrEqual(700);
	expect(here.textDecorationLine).toContain("underline");
	expect(here.textDecorationThickness).toBe("2px");
	expect(Number(other.fontWeight)).toBeLessThan(700);
	expect(other.textDecorationThickness).not.toBe("2px");
});

test("on Reconcile the menu marks Reconcile", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/reconcile", "?as=admin");
	await page.getByText("Menu", { exact: true }).click();
	expect(visibleNavLinks(root).map((a) => a.getAttribute("aria-current"))).toEqual([
		null,
		null,
		null,
		null,
		"page",
		null,
		null,
		null,
		null,
		null,
		null,
	]);
});

test("desktop, member: no Reconcile, Aliases, Cards, Recurring or Settings in the menu, and none anywhere in the navigation", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=member");
	await page.getByText("Menu", { exact: true }).click();
	expect(texts(visibleNavLinks(root))).toEqual([
		"Dashboard",
		"Can I spend this?",
		"The Lynx Ledger",
		"Envelopes",
		"Account",
	]);
	expect(root.querySelector('nav[aria-label="Switch page"]')?.textContent).not.toContain("Reconcile");
	expect(root.querySelector('nav a[href^="/reconcile"]')).toBeNull();
	expect(root.querySelector('nav[aria-label="Switch page"]')?.textContent).not.toContain("Settings");
	expect(root.querySelector('nav a[href^="/settings"]')).toBeNull();
	expect(root.querySelector('nav[aria-label="Switch page"]')?.textContent).not.toContain("Aliases");
	expect(root.querySelector('nav a[href^="/aliases"]')).toBeNull();
	expect(root.querySelector('nav[aria-label="Switch page"]')?.textContent).not.toContain("Cards");
	expect(root.querySelector('nav a[href^="/cards"]')).toBeNull();
	expect(root.querySelector('nav a[href^="/recurring"]')).toBeNull();
	expect(root.querySelector('nav[aria-label="Switch page"]')?.textContent).not.toContain("Money movements");
	expect(root.querySelector('nav a[href^="/money-movements"]')).toBeNull();
});

test("phone, admin: the one Menu leaves out Reconcile (a desktop page) but has Settings (it fits a phone), and a direct visit still gets the card", async () => {
	await page.viewport(390, 844);
	const root = await readyShell("/spend", "?as=admin");
	await page.getByText("Menu", { exact: true }).click();
	expect(texts(visibleNavLinks(root))).toEqual([
		"Dashboard",
		"Can I spend this?",
		"The Lynx Ledger",
		"Envelopes",
		"Aliases",
		"Cards",
		"Recurring",
		"Money movements",
		"Settings",
		"Account",
	]);
	// One list: no second row of the same links.
	expect(root.querySelectorAll('nav[aria-label="Switch page"] a')).toHaveLength(10);
	expect(root.querySelector(".site-nav-row")).toBeNull();
	await page.viewport(1280, 900);
	await expect
		.poll(() => visibleNavLinks(root).map((a) => a.textContent))
		.toEqual([
			"Dashboard",
			"Can I spend this?",
			"The Lynx Ledger",
			"Envelopes",
			"Reconcile",
			"Aliases",
			"Cards",
			"Recurring",
			"Money movements",
			"Settings",
			"Account",
		]);
});

test("a tablet under 56rem is a phone for this: no Reconcile in the Menu, the card on the page", async () => {
	await page.viewport(800, 900);
	const root = await readyShell("/reconcile", "?as=admin");
	await page.getByText("Menu", { exact: true }).click();
	expect(texts(visibleNavLinks(root))).toEqual([
		"Dashboard",
		"Can I spend this?",
		"The Lynx Ledger",
		"Envelopes",
		"Aliases",
		"Cards",
		"Recurring",
		"Money movements",
		"Settings",
		"Account",
	]);
	await expect
		.element(page.getByRole("heading", { level: 2, name: "This screen is desktop only" }))
		.toBeVisible();
});

test("menu entries are 44px tall targets with their written names", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=admin");
	await page.getByText("Menu", { exact: true }).click();
	for (const a of visibleNavLinks(root)) expect(a.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	await expect.element(page.getByRole("link", { name: "Reconcile" })).toBeVisible();
});

test("keyboard: Space opens the menu, Tab walks the ten links, Escape closes it and returns to the button", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=admin");
	const summary = root.querySelector("summary");
	const details = root.querySelector("details");
	summary?.focus();
	await userEvent.keyboard(" ");
	expect(details?.open).toBe(true);
	const walked: (string | null | undefined)[] = [];
	for (let i = 0; i < 10; i++) {
		await userEvent.tab();
		walked.push(document.activeElement?.textContent);
	}
	expect(walked).toEqual([
		"Dashboard",
		"Can I spend this?",
		"The Lynx Ledger",
		"Envelopes",
		"Reconcile",
		"Aliases",
		"Cards",
		"Recurring",
		"Money movements",
		"Settings",
	]);
	await userEvent.keyboard("{Escape}");
	expect(details?.open).toBe(false);
	expect(document.activeElement).toBe(summary);
});

test("keyboard: Enter on Reconcile opens it and the menu closes", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/spend", "?as=admin");
	root.querySelector("summary")?.focus();
	await userEvent.keyboard("{Enter}");
	for (let i = 0; i < 5; i++) await userEvent.tab();
	expect(document.activeElement?.textContent).toBe("Reconcile");
	await userEvent.keyboard("{Enter}");
	await expect.poll(() => location.pathname).toBe("/reconcile");
	expect(root.querySelector("details")?.open).toBe(false);
	expect(document.activeElement?.id).toBe("main");
});

// ---------------------------------------------------------------------------------------------------------------
// "This screen is desktop only"

test("phone, admin: Reconcile shows the card in plain words and the page itself is not there to read", async () => {
	await page.viewport(390, 844);
	const root = await readyShell("/reconcile", "?as=admin");
	await expect
		.element(page.getByRole("heading", { level: 2, name: "This screen is desktop only" }))
		.toBeVisible();
	const h1s = [...root.querySelectorAll("h1")].filter(shown);
	expect(texts(h1s)).toEqual(["Reconcile"]);
	expect(root.textContent).toContain(
		"Reconcile needs a wider screen than this one. Open it on a computer, turn a tablet sideways",
	);
	// The page's own content is display: none, so a screen reader never meets it either.
	const stub = [...root.querySelectorAll(".desktop-only-page *")].filter(shown);
	expect(stub).toEqual([]);
	const links = [...root.querySelectorAll(".desktop-only-card a")];
	expect(texts(links)).toEqual(["Open the dashboard", "Open Can I spend this?"]);
	expect(links.map((a) => a.getAttribute("href"))).toEqual(["/dashboard?as=admin", "/spend?as=admin"]);
	for (const a of links) expect(a.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});

test("phone: the card's link goes to the other page without a reload and focus lands on main", async () => {
	await page.viewport(390, 844);
	await readyShell("/reconcile", "?as=admin");
	await page.getByRole("link", { name: "Open the dashboard" }).click();
	await expect.poll(() => location.pathname).toBe("/dashboard");
	expect(location.search).toBe("?as=admin");
	expect(document.activeElement?.id).toBe("main");
});

test("desktop, admin: the page is shown and the card is not", async () => {
	await page.viewport(1280, 900);
	const root = await readyShell("/reconcile", "?as=admin");
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
	expect(root.querySelector(".desktop-only-card") !== null).toBe(true);
	expect(shown(root.querySelector(".desktop-only-card") ?? root)).toBe(false);
	expect(texts([...root.querySelectorAll("h1")].filter(shown))).toEqual(["Reconcile"]);
});

test("the switch is at 56rem: just under it the card, from it the page", async () => {
	await page.viewport(895, 900);
	const root = await readyShell("/reconcile", "?as=admin");
	expect(shown(root.querySelector(".desktop-only-card") ?? root)).toBe(true);
	await page.viewport(900, 900);
	expect(shown(root.querySelector(".desktop-only-card") ?? root)).toBe(false);
	expect(shown(root.querySelector(".desktop-only-page") ?? root)).toBe(true);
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
// The link between the two layouts

test("Partner's page: the admin gets 'Open the dashboard', keeping the query, and it goes there", async () => {
	await page.viewport(390, 844);
	const root = await readyShell("/spend", "?as=admin");
	const link = page.getByRole("link", { name: "Open the dashboard" });
	await expect.element(link).toHaveAttribute("href", "/dashboard?as=admin");
	expect(root.querySelectorAll(".layout-link")).toHaveLength(1);
	await link.click();
	await expect.poll(() => location.pathname).toBe("/dashboard");
	await expect.element(page.getByRole("link", { name: "Open Can I spend this?" })).toBeVisible();
});

test("Partner's page: a member has no dashboard link at all", async () => {
	await page.viewport(390, 844);
	const root = await readyShell("/spend", "?as=member");
	await expect.element(page.getByRole("button", { name: "Check" })).toBeVisible();
	expect(root.querySelector(".layout-link")).toBeNull();
	expect(root.textContent).not.toContain("Open the dashboard");
});

test("the dashboard: 'Open Can I spend this?' goes back to Partner's page", async () => {
	await page.viewport(1280, 900);
	await readyShell("/dashboard", "?as=admin");
	const link = page.getByRole("link", { name: "Open Can I spend this?" });
	await expect.element(link).toHaveAttribute("href", "/spend?as=admin");
	await link.click();
	await expect.poll(() => location.pathname).toBe("/spend");
	await expect.element(page.getByRole("link", { name: "Open the dashboard" })).toBeVisible();
});

test("the dashboard keeps its link in the error state's absence: no link while it can't load", async () => {
	await page.viewport(390, 844);
	const root = await openShell("/dashboard", "?as=admin&mock=error");
	await expect.element(page.getByText("Couldn't load the page")).toBeVisible();
	expect(root.querySelector(".layout-link")).toBeNull();
});

test("a layout link is a 44px target with its words", () => {
	const root = mount(<LayoutLink href="/spend">Open Can I spend this?</LayoutLink>);
	const a = root.querySelector("a");
	expect(a?.textContent).toBe("Open Can I spend this?");
	expect(a?.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});
