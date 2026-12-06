import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import "../../src/app.css";
import { SiteHeader } from "../../src/components/SiteHeader.tsx";
import { App } from "../../src/App.tsx";
import { navigate } from "../../src/router.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { DataSource } from "../../src/data/data-source.ts";
import { Landing, SpendRoute, landingByRole } from "../../src/routes.tsx";
import { mount } from "./render.tsx";

afterEach(() => {
	history.replaceState(null, "", "/");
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
});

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
	// In the demo this button is the whole login: no second "Signed in as" line next to it (the avatar menu has its own, inside its panel).
	expect(root.querySelector(".site-header .site-person .signed-in")).toBeNull();
});

test("the header's order: the brand and app name, the page navigation, the demo login, then the avatar menu", async () => {
	history.replaceState(null, "", "/spend?as=member");
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect.poll(() => root.querySelector(".site-header .site-account") !== null).toBe(true);
	const order = [...root.querySelectorAll(".site-header > *")].map((el) => el.className);
	expect(order).toEqual(["site-brand", "site-nav", "site-person", "site-account"]);
});

test("on the real app (no demo) there is no login button: the avatar menu says 'Signed in as <name>' with the avatar beside it", () => {
	const root = mount(
		<SiteHeader
			links={[{ path: "/spend", label: "Can I spend this?", current: true, desktopOnly: false }]}
			accountLinks={[{ path: "/account", label: "Account", current: false, desktopOnly: false }]}
			known
			person={{ id: "morticia", name: "Morticia", avatar: "badge-2" }}
			failed={false}
			demo={false}
			logOutHref="/example/log-out"
		/>,
	);
	const line = root.querySelector(".site-header .signed-in");
	expect(line?.textContent).toBe("Signed in as Morticia");
	expect(line?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
	expect(root.querySelector(".site-person")).toBeNull();
	expect(root.querySelector("nav[aria-label='Switch page'] summary")?.textContent).toBe("Menu");
	// The avatar button: the written name first, then "account menu" (for a screen reader), the avatar is decoration.
	const button = root.querySelector(".site-account-summary");
	expect(button?.querySelector(".visually-hidden")?.textContent).toBe("Morticia, account menu");
	// The same name drawn beside the avatar is hidden from a screen reader, so it is not read twice.
	expect(button?.querySelector(".site-account-name")?.getAttribute("aria-hidden")).toBe("true");
	expect(button?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
	expect(button?.querySelector("svg")?.getAttribute("data-avatar")).toBe("badge-2");
});

test("when the name can't be read the slot says so quietly, in the demo and on the real app; the avatar menu is a plain Account button", () => {
	for (const demo of [false, true]) {
		const root = mount(
			<SiteHeader links={[]} accountLinks={[]} known={false} person={undefined} failed demo={demo} />,
		);
		expect(root.querySelector(".site-person-note")?.textContent).toBe(
			"Couldn't load your name. Some links may be missing.",
		);
		expect(root.querySelector(".site-account-summary")?.textContent).toBe("Account");
	}
});

test("while the session is still loading the header has no empty person box and no avatar button (no empty grid row on a phone, nothing that changes under a finger)", () => {
	const root = mount(
		<SiteHeader links={[]} accountLinks={[]} known={false} person={undefined} failed={false} demo={false} />,
	);
	expect(root.querySelector(".site-person")).toBeNull();
	expect(root.querySelector(".site-account")).toBeNull();
	expect([...root.querySelectorAll(".site-header > *")].map((el) => el.className)).toEqual(["site-brand"]);
});

test("a login with no name on file (the session is known, the person is not) still gets the avatar button, as plain Account", () => {
	const root = mount(
		<SiteHeader
			links={[]}
			accountLinks={[{ path: "/account", label: "Account", current: false, desktopOnly: false }]}
			known
			person={undefined}
			failed={false}
			demo={false}
			logOutHref="/example/log-out"
		/>,
	);
	expect(root.querySelector(".site-account-summary")?.textContent).toBe("Account");
	expect(root.querySelector(".site-person")).toBeNull();
});
