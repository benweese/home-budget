import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import { AppLink } from "../../src/components/AppLink.tsx";
import { Icon } from "../../src/components/Icon.tsx";
import { LinkButton } from "../../src/components/LinkButton.tsx";
import { SiteNav } from "../../src/components/SiteNav.tsx";
import { ReconcilePage } from "../../src/pages/reconcile/ReconcilePage.tsx";
import { navigate } from "../../src/router.ts";
import { DashboardRoute, ReconcileRoute } from "../../src/routes.tsx";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { DataSource } from "../../src/data/data-source.ts";
import { mount } from "./render.tsx";

afterEach(async () => {
	history.replaceState(null, "", "/");
	navigate("/", { replace: true });
	await page.viewport(414, 800);
});

const links = [
	{ path: "/dashboard", label: "Dashboard", current: true, desktopOnly: false },
	{ path: "/spend", label: "Can I spend this?", current: false, desktopOnly: false },
];

const visibleLinks = (root: HTMLElement) =>
	[...root.querySelectorAll("nav a")].filter((a) =>
		a.checkVisibility({ checkVisibilityCSS: true, contentVisibilityAuto: true }),
	);

// ---------------------------------------------------------------------------------------------------------------
// Switch page

test("phone width: a compact row of plain links, the current one marked, no menu", async () => {
	await page.viewport(390, 844);
	const root = mount(<SiteNav links={links} />);
	await expect.element(page.getByRole("navigation", { name: "Switch page" })).toBeVisible();
	expect(visibleLinks(root).map((a) => a.textContent)).toEqual(["Dashboard", "Can I spend this?"]);
	expect(visibleLinks(root).map((a) => a.getAttribute("aria-current"))).toEqual(["page", null]);
	expect(getComputedStyle(root.querySelector("details") ?? root).display).toBe("none");
	for (const a of visibleLinks(root)) expect(a.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});

test("desktop width: a menu button that opens the same links, and the row is gone", async () => {
	await page.viewport(1280, 900);
	const root = mount(<SiteNav links={links} />);
	expect(visibleLinks(root)).toEqual([]);
	const summary = page.getByText("Switch page", { exact: true });
	await expect.element(summary).toBeVisible();
	await summary.click();
	expect(visibleLinks(root).map((a) => a.textContent)).toEqual(["Dashboard", "Can I spend this?"]);
	expect(visibleLinks(root).map((a) => a.getAttribute("aria-current"))).toEqual(["page", null]);
	expect(summary.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});

test("desktop menu: the keyboard opens it, Escape closes it and returns to the button", async () => {
	await page.viewport(1280, 900);
	const root = mount(<SiteNav links={links} />);
	const details = root.querySelector("details");
	const summary = root.querySelector("summary");
	summary?.focus();
	await userEvent.keyboard("{Enter}");
	expect(details?.open).toBe(true);
	await userEvent.tab();
	expect(document.activeElement?.textContent).toBe("Dashboard");
	await userEvent.keyboard("{Escape}");
	expect(details?.open).toBe(false);
	expect(document.activeElement).toBe(summary);
});

test("desktop menu: tabbing out of it closes it", async () => {
	await page.viewport(1280, 900);
	const root = mount(
		<>
			<SiteNav links={links} />
			<button type="button">After</button>
		</>,
	);
	const details = root.querySelector("details");
	root.querySelector("summary")?.focus();
	await userEvent.keyboard("{Enter}");
	await userEvent.tab();
	await userEvent.tab();
	await userEvent.tab();
	expect(document.activeElement?.textContent).toBe("After");
	expect(details?.open).toBe(false);
});

test("no links, no navigation", () => {
	const root = mount(<SiteNav links={[]} />);
	expect(root.querySelector("nav")).toBeNull();
});

test("the shell lists the registry's pages (Dashboard, Can I spend this? and The Lynx Ledger), not Reconcile or the gallery", async () => {
	await page.viewport(390, 844);
	history.replaceState(null, "", "/spend?as=admin");
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByRole("navigation", { name: "Switch page" })).toBeVisible();
	expect(visibleLinks(root).map((a) => a.textContent)).toEqual([
		"Dashboard",
		"Can I spend this?",
		"The Lynx Ledger",
	]);
	expect(visibleLinks(root).map((a) => a.getAttribute("href"))).toEqual([
		"/dashboard?as=admin",
		"/spend?as=admin",
		"/ledger?as=admin",
	]);
	expect(visibleLinks(root).map((a) => a.getAttribute("aria-current"))).toEqual([null, "page", null]);
});

test("Switch page: a click changes the page without a reload, keeps the query, and focus lands on main", async () => {
	await page.viewport(390, 844);
	history.replaceState(null, "", "/spend");
	navigate("/spend", { replace: true });
	const marker = vi.fn();
	window.addEventListener("beforeunload", marker);
	mount(<App />);
	await page.getByRole("link", { name: "Dashboard" }).click();
	await expect.poll(() => location.pathname).toBe("/dashboard");
	await expect.poll(() => document.title).toBe("Dashboard – Budget Ben");
	expect(document.activeElement?.id).toBe("main");
	await expect.element(page.getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
	expect(marker).not.toHaveBeenCalled();
	window.removeEventListener("beforeunload", marker);
});

// ---------------------------------------------------------------------------------------------------------------
// AppLink and LinkButton

test("a link with a modifier key or a middle click is left to the browser (new tab)", () => {
	const root = mount(<AppLink href="/dashboard">Go</AppLink>);
	const a = root.querySelector("a");
	// Records whether the app's handler took the click, then stops the browser from really following the link.
	const handled: boolean[] = [];
	root.addEventListener("click", (event) => {
		handled.push(event.defaultPrevented);
		event.preventDefault();
	});
	for (const init of [
		{ ctrlKey: true },
		{ metaKey: true },
		{ shiftKey: true },
		{ altKey: true },
		{ button: 1 },
	]) {
		a?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
	}
	a?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
	expect(handled).toEqual([false, false, false, false, false, true]);
});

test("an internal LinkButton is a link that looks like a button and navigates in the app", async () => {
	history.replaceState(null, "", "/x?as=admin");
	const root = mount(
		<LinkButton href="/dashboard" internal>
			Go
		</LinkButton>,
	);
	const a = root.querySelector("a");
	expect(a?.classList.contains("hb-link-button")).toBe(true);
	expect(a?.getAttribute("href")).toBe("/dashboard?as=admin");
	await page.getByRole("link", { name: "Go" }).click();
	expect(location.pathname).toBe("/dashboard");
});

test("an ordinary LinkButton stays a plain link", () => {
	const root = mount(<LinkButton href="sms:?&body=Hello">Text</LinkButton>);
	expect(root.querySelector("a")?.getAttribute("href")).toBe("sms:?&body=Hello");
});

test("the lock icon is decorative, like the others", () => {
	const root = mount(<Icon name="lock" />);
	expect(root.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
	expect(root.querySelector("path")?.getAttribute("d")).toContain("M6 11h12");
});

// ---------------------------------------------------------------------------------------------------------------
// The routes

const flaky = (times: number) => {
	const load = vi.fn<() => Promise<DataSource>>();
	for (let i = 0; i < times; i++) load.mockRejectedValueOnce(new Error("chunk failed"));
	load.mockResolvedValue(createMockDataSource({ as: "admin" }));
	return load;
};

test("the dashboard route: if the data source can't load it says so, with Try again, and recovers", async () => {
	const load = flaky(1);
	mount(<DashboardRoute load={load} />);
	await expect.element(page.getByText("Couldn't load the page")).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(page.getByRole("button", { name: "Add charge" })).toBeVisible();
	expect(load).toHaveBeenCalledTimes(2);
});

test("the dashboard route: Try again keeps focus (on the status box) while it loads", async () => {
	const load = flaky(2);
	mount(<DashboardRoute load={load} />);
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
	await expect.poll(() => document.activeElement?.classList.contains("load-status")).toBe(true);
});

test("/reconcile: the admin gets the page in the shell", async () => {
	await page.viewport(1280, 900);
	mount(<ReconcileRoute load={() => Promise.resolve(createMockDataSource({ as: "admin" }))} />);
	await expect.element(page.getByRole("heading", { level: 1, name: "Reconcile" })).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
	await expect
		.element(page.getByRole("link", { name: "Back to the dashboard" }))
		.toHaveAttribute("href", "/dashboard");
});

test("/reconcile: anyone else gets a plain 'This page is for the admin', none of the page's data", async () => {
	const root = mount(<ReconcileRoute load={() => Promise.resolve(createMockDataSource())} />);
	await expect
		.element(page.getByRole("heading", { level: 1, name: "This page is for the admin" }))
		.toBeVisible();
	expect(root.textContent).not.toContain("Last run");
	expect(root.textContent).not.toContain("bank pulls");
});

test("/reconcile: loading and a failed session read say so, with Try again", async () => {
	await page.viewport(1280, 900);
	const load = flaky(1);
	mount(<ReconcileRoute load={load} />);
	await expect.element(page.getByText("Couldn't load the page")).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
});

/** A promise the test settles itself. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
	let resolve: (value: T) => void = () => undefined;
	const promise = new Promise<T>((r) => {
		resolve = r;
	});
	return { promise, resolve };
}

test("/reconcile on a phone: the desktop-only card is there while the role is still being read, never a Loading… line, with no links yet", async () => {
	await page.viewport(390, 844);
	const { promise, resolve: answer } = deferred<DataSource>();
	const source = createMockDataSource({ as: "admin" });
	const read = vi.spyOn(source, "reconcileSnapshot");
	const root = mount(<ReconcileRoute load={() => promise} />);
	await expect
		.element(page.getByRole("heading", { level: 2, name: "This screen is desktop only" }))
		.toBeVisible();
	const shown = (el: Element | null) => el?.checkVisibility({ checkVisibilityCSS: true }) === true;
	expect(root.querySelector(".load-status")).toBeNull();
	expect(root.textContent).not.toContain("Loading");
	expect([...root.querySelectorAll("h1")].filter((h) => shown(h)).map((h) => h.textContent)).toEqual([
		"Reconcile",
	]);
	// The admin's pages are not offered until the role is known (they are the admin's).
	expect(root.querySelectorAll(".desktop-only-card a")).toHaveLength(0);
	expect(root.querySelector(".desktop-only-card")?.textContent).not.toContain("You can use these pages");
	// The admin's session arrives: still the card, now with its links, and the page itself is never built or read.
	answer(source);
	await expect.element(page.getByRole("link", { name: "Open the dashboard" })).toBeVisible();
	await expect
		.element(page.getByRole("heading", { level: 2, name: "This screen is desktop only" }))
		.toBeVisible();
	expect(root.querySelector(".rec")).toBeNull();
	expect(root.querySelector(".desktop-only-page")?.childElementCount).toBe(0);
	expect(read).not.toHaveBeenCalled();
});

test("/reconcile on a phone when the role can't be read: the card says so and has its own Try again", async () => {
	await page.viewport(390, 844);
	const load = flaky(1);
	const root = mount(<ReconcileRoute load={load} />);
	await expect.element(page.getByText("Couldn't load the page")).toBeVisible();
	const retry = page.getByRole("button", { name: "Try again" });
	await expect.element(retry).toBeVisible();
	expect(root.querySelector(".desktop-only-card button")).not.toBeNull();
	expect(root.querySelectorAll(".desktop-only-card a")).toHaveLength(0);
	await retry.click();
	// The admin's card, with its links.
	await expect.element(page.getByRole("link", { name: "Open the dashboard" })).toBeVisible();
	expect(root.querySelector(".rec")).toBeNull();
});

test("/reconcile: the page is built when the screen is widened to 56rem, and not before", async () => {
	await page.viewport(800, 900);
	const root = mount(<ReconcileRoute load={() => Promise.resolve(createMockDataSource({ as: "admin" }))} />);
	await expect.element(page.getByRole("link", { name: "Open the dashboard" })).toBeVisible();
	expect(root.querySelector(".rec")).toBeNull();
	await page.viewport(1000, 900);
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
	await page.viewport(800, 900);
	await expect.poll(() => root.querySelector(".rec")).toBeNull();
});

test("/reconcile on a phone, for someone else: the card gives way to 'This page is for the admin', and the page's data is never read", async () => {
	await page.viewport(390, 844);
	const { promise, resolve: answer } = deferred<DataSource>();
	const source = createMockDataSource();
	const read = vi.spyOn(source, "reconcileSnapshot");
	const root = mount(<ReconcileRoute load={() => promise} />);
	await expect
		.element(page.getByRole("heading", { level: 2, name: "This screen is desktop only" }))
		.toBeVisible();
	answer(source);
	await expect
		.element(page.getByRole("heading", { level: 1, name: "This page is for the admin" }))
		.toBeVisible();
	expect(root.textContent).not.toContain("This screen is desktop only");
	expect(read).not.toHaveBeenCalled();
});

test("/reconcile on a wide screen while loading: the page's heading and Loading…, not the card", async () => {
	await page.viewport(1280, 900);
	const root = mount(<ReconcileRoute load={() => new Promise<DataSource>(() => undefined)} />);
	await expect.element(page.getByText("Loading…")).toBeVisible();
	const shown = (el: Element | null) => el?.checkVisibility({ checkVisibilityCSS: true }) === true;
	expect(shown(root.querySelector(".desktop-only-card"))).toBe(false);
	expect([...root.querySelectorAll("h1")].filter((h) => shown(h)).map((h) => h.textContent)).toEqual([
		"Reconcile",
	]);
});

test("the Reconcile page's links keep the query (the mock switches) and don't reload", async () => {
	history.replaceState(null, "", "/reconcile?as=admin&mock=stale");
	const root = mount(<ReconcilePage role="admin" source={createMockDataSource({ as: "admin" })} />);
	const back = page.getByRole("link", { name: "Back to the dashboard" });
	await expect.element(back).toHaveAttribute("href", "/dashboard?as=admin&mock=stale");
	await back.click();
	expect(location.pathname).toBe("/dashboard");
	expect(location.search).toBe("?as=admin&mock=stale");
	root.remove();
	history.replaceState(null, "", "/reconcile?mock=stale");
	mount(<ReconcilePage role="member" source={createMockDataSource()} />);
	await expect
		.element(page.getByRole("link", { name: "Open Can I spend this?" }))
		.toHaveAttribute("href", "/spend?mock=stale");
});

test("the Reconcile page component renders per role", () => {
	const admin = mount(<ReconcilePage role="admin" source={createMockDataSource({ as: "admin" })} />);
	expect(admin.querySelector("h1")?.textContent).toBe("Reconcile");
	const member = mount(<ReconcilePage role="member" source={createMockDataSource()} />);
	expect(member.querySelector("h1")?.textContent).toBe("This page is for the admin");
});
