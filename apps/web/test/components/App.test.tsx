import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import "../../src/app.css";
import { SiteChrome } from "../../src/components/SiteChrome.tsx";
import { App } from "../../src/App.tsx";
import { MENU_TAB_ID, menuOpen } from "../../src/menu-panel.ts";
import { navigate } from "../../src/router.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { DataSource } from "../../src/data/data-source.ts";
import { Landing, SpendRoute, landingByRole } from "../../src/routes.tsx";
import { mount } from "./render.tsx";

afterEach(async () => {
	history.replaceState(null, "", "/");
	await page.viewport(414, 800);
});

test("/ sends a member to Partner's page, replacing the entry and keeping the mock switches", async () => {
	history.replaceState(null, "", "/?as=member");
	navigate("/", { replace: true });
	mount(<App />);
	await expect.element(page.getByRole("button", { name: "Check" })).toBeVisible();
	expect(location.pathname).toBe("/spend");
	expect(location.search).toBe("?as=member");
	await expect.element(page.getByRole("heading", { level: 1, name: "Can I spend this?" })).toBeVisible();
	await expect.poll(() => document.title).toBe("Can I spend this? – Budget Bob");
});

test("everyone lands on Partner's page; the admin reaches the dashboard from the Menu", () => {
	expect(landingByRole).toEqual({ member: "/spend", admin: "/spend" });
});

test("/ sends the admin to Partner's page too, replacing the entry and keeping the query", async () => {
	history.replaceState(null, "", "/?as=admin");
	mount(<Landing load={() => Promise.resolve(createMockDataSource({ as: "admin" }))} />);
	await expect.poll(() => location.pathname).toBe("/spend");
	expect(location.search).toBe("?as=admin");
});

test("the shell has the skip link, the app name, one main, a footer and the connection line", async () => {
	history.replaceState(null, "", "/spend");
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByRole("link", { name: "Skip to main content" })).toBeInTheDocument();
	expect(root.querySelectorAll("main").length).toBe(1);
	expect(root.querySelector("header .app-name")?.textContent).toBe("Budget Bob");
	expect(root.querySelector("footer [data-api-status]")).not.toBeNull();
});

test("the header shows the brand mark before the name: decoration only, so no alt text and hidden from a screen reader", async () => {
	history.replaceState(null, "", "/spend");
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByRole("link", { name: "Skip to main content" })).toBeInTheDocument();
	const brand = root.querySelector("header .site-brand");
	const mark = brand?.querySelector("img");
	expect(mark?.getAttribute("src")).toBe("/icons/budget-bob-icon-192.png");
	expect(mark?.getAttribute("alt")).toBe("");
	expect(mark?.getAttribute("aria-hidden")).toBe("true");
	expect(brand?.firstElementChild).toBe(mark);
	expect(brand?.querySelector(".app-name")?.textContent).toBe("Budget Bob");
});

test("an unknown address says so in words and offers the way home", async () => {
	history.replaceState(null, "", "/nowhere");
	navigate("/nowhere", { replace: true });
	mount(<App />);
	await expect.element(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
	await expect.element(page.getByRole("link", { name: "Go to the home page" })).toHaveAttribute("href", "/");
	await expect.poll(() => document.title).toBe("Page not found – Budget Bob");
});

test("navigate switches the page without a reload, and Back goes to the last path", async () => {
	history.replaceState(null, "", "/nowhere");
	navigate("/nowhere", { replace: true });
	mount(<App />);
	await expect.element(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
	navigate("/gallery");
	await expect.element(page.getByRole("heading", { level: 1, name: "Component gallery" })).toBeVisible();
	expect(location.pathname).toBe("/gallery");
	// The page it goes to is the whole gallery (tens of thousands of nodes): about 13s on a CI runner, so more with coverage.
}, 60_000);

/** A loader that fails `times` times (the chunk didn't download), then works. */
const flaky = (times: number) => {
	const load = vi.fn<() => Promise<DataSource>>();
	for (let i = 0; i < times; i++) load.mockRejectedValueOnce(new Error("chunk failed"));
	load.mockResolvedValue(createMockDataSource());
	return load;
};

test("Partner's page route: if the data source can't load it says so, with Try again, and recovers", async () => {
	const load = flaky(1);
	mount(<SpendRoute load={load} />);
	await expect.element(page.getByText("Couldn't load the page")).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 1, name: "Can I spend this?" })).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(page.getByRole("button", { name: "Check" })).toBeVisible();
	expect(load).toHaveBeenCalledTimes(2);
});

test("Partner's page route: Try again keeps focus (on the status box) while it loads", async () => {
	const load = flaky(2);
	mount(<SpendRoute load={load} />);
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
	await expect.poll(() => document.activeElement?.classList.contains("load-status")).toBe(true);
});

test("the landing page says so too when it can't tell who is using the app, and Try again works", async () => {
	history.replaceState(null, "", "/");
	const load = flaky(1);
	mount(<Landing load={load} />);
	await expect.element(page.getByText("Couldn't tell who is using the app")).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.poll(() => location.pathname).toBe("/spend");
});

test("the demo header says who is logged in: a button with the written name first and the avatar after it", async () => {
	history.replaceState(null, "", "/spend?as=member");
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect
		.poll(() => root.querySelector(".site-header .site-person button .hb-avatar-text")?.textContent)
		.toBe("Logged in as Morticia");
	const button = root.querySelector(".site-header .site-person button");
	expect(button?.textContent).toBe("Logged in as Morticia");
	expect(button?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
	expect(button?.querySelector("svg")?.getAttribute("data-avatar")).toBe("badge-2");
	// In the demo this button is the whole login: no "Signed in as" line anywhere in the header.
	expect(root.querySelector(".site-header")?.textContent).not.toContain("Signed in as");
});

test("the header's order on a phone: the brand and app name, then the demo login (no Menu button: it is a tab in the bottom bar); the sidebar is not in the page until the Menu is pressed", async () => {
	await page.viewport(390, 844);
	history.replaceState(null, "", "/spend?as=member");
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect.poll(() => root.querySelector(".site-header .site-person button") !== null).toBe(true);
	expect([...root.querySelectorAll(".site-header > *")].map((el) => el.className)).toEqual([
		"site-brand",
		"site-person",
	]);
	expect(root.querySelector("#tab-bar-menu")).not.toBeNull();
	expect(root.querySelector(".site-header button.tab-bar-tab, .site-header [aria-haspopup]")).toBeNull();
	expect(root.querySelector(".site-sidebar")).toBeNull();
	expect(root.querySelector("nav[aria-label='Switch page']")).toBeNull();
});

test("the header's order on a wide screen: the brand and the login in the sidebar's column, then the sidebar, then the page", async () => {
	await page.viewport(1280, 900);
	history.replaceState(null, "", "/spend?as=member");
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect.poll(() => root.querySelector(".sidebar-foot-link") !== null).toBe(true);
	expect([...root.querySelectorAll(".site-header > *")].map((el) => el.className)).toEqual([
		"site-brand",
		"site-person",
	]);
	expect([...root.querySelectorAll(".site-chrome > *")].map((el) => el.className)).toEqual([
		"site-header",
		"site-sidebar",
	]);
	expect(root.querySelector(".tab-bar")).toBeNull();
	// The Account link is the last thing in the sidebar.
	expect(root.querySelector(".site-sidebar")?.lastElementChild?.className).toBe("sidebar-foot");
});

test("on the real app (no demo) there is no login button: the foot link draws the avatar and the name, with no 'Signed in as' line", async () => {
	await page.viewport(1280, 900);
	const root = mount(
		<SiteChrome
			links={[{ path: "/spend", label: "Can I spend this?", current: true, desktopOnly: false }]}
			known
			person={{ id: "morticia", name: "Morticia", avatar: "badge-2" }}
			failed={false}
			demo={false}
		/>,
	);
	expect(root.querySelector(".site-header")?.textContent).not.toContain("Signed in as");
	expect(root.querySelector(".site-person")).toBeNull();
	expect(root.querySelector("nav[aria-label='Switch page'] a")?.textContent).toBe("Can I spend this?");
	// The foot link: the avatar (decoration), the name, a hidden comma and the second line, in one link to the Account page.
	const link = root.querySelector(".sidebar-foot-link");
	expect(link?.tagName).toBe("A");
	expect(link?.getAttribute("href")).toMatch(/^\/account/);
	expect(link?.textContent).toBe("Morticia Account and settings");
	expect(link?.querySelector(".sidebar-foot-name")?.textContent).toBe("Morticia");
	expect(link?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
	expect(link?.querySelector("svg")?.getAttribute("data-avatar")).toBe("badge-2");
});

test("when the name can't be read the slot says so quietly, in the demo and on the real app; the foot is a plain Account link", async () => {
	await page.viewport(1280, 900);
	for (const demo of [false, true]) {
		const root = mount(<SiteChrome links={[]} known={false} person={undefined} failed demo={demo} />);
		expect(root.querySelector(".site-person-note")?.textContent).toBe(
			"Couldn't load your name. Some links may be missing.",
		);
		expect(root.querySelector(".sidebar-foot-link")?.textContent).toBe("Account");
		expect(root.querySelector(".sidebar-foot-link")?.tagName).toBe("A");
	}
});

test("while the session is still loading the header has no empty person box and the foot has no link (no empty row on a phone, nothing that changes under a finger)", async () => {
	await page.viewport(1280, 900);
	const root = mount(<SiteChrome links={[]} known={false} person={undefined} failed={false} demo={false} />);
	expect(root.querySelector(".site-person")).toBeNull();
	expect(root.querySelector(".sidebar-foot")).toBeNull();
	expect([...root.querySelectorAll(".site-header > *")].map((el) => el.className)).toEqual(["site-brand"]);
});

test("a login with no name on file (the session is known, the person is not) still gets the foot link, as plain Account", async () => {
	await page.viewport(1280, 900);
	const root = mount(<SiteChrome links={[]} known person={undefined} failed={false} demo={false} />);
	expect(root.querySelector(".sidebar-foot-link")?.textContent).toBe("Account");
	expect(root.querySelector(".site-person")).toBeNull();
});

test("a panel that closes with no Menu tab in the page (the bar left when the page went wide) puts focus on the page's main, never on the body", async () => {
	await page.viewport(414, 800);
	await expect.poll(() => document.documentElement.clientWidth).toBeLessThan(500);
	const root = mount(
		<>
			<SiteChrome links={[]} known person={undefined} failed={false} demo={false} />
			<main id="main" tabIndex={-1}>
				The page
			</main>
		</>,
	);
	expect(document.getElementById(MENU_TAB_ID)).toBeNull();
	// The phone layout has been measured (the panel, not the sidebar, is in the page) before the panel is opened.
	await expect.poll(() => root.querySelector("dialog.site-panel") !== null).toBe(true);
	// Pressed until it takes: a screen still settling to the phone's width can close the panel once (the page "went wide").
	await expect
		.poll(() => {
			menuOpen.value = true;
			return root.querySelector("dialog.site-panel")?.hasAttribute("open");
		})
		.toBe(true);
	await userEvent.keyboard("{Escape}");
	await expect.poll(() => root.querySelector("dialog.site-panel")?.hasAttribute("open")).toBe(false);
	await expect.poll(() => document.activeElement?.id).toBe("main");
});
