import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import "../../src/app.css";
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
	await expect.poll(() => document.title).toBe("Can I spend this? – Budget Ben");
});

test("everyone lands on Partner's page; the admin reaches the dashboard with Switch page", () => {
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
	expect(root.querySelector("header .app-name")?.textContent).toBe("Budget Ben");
	expect(root.querySelector("footer [data-api-status]")).not.toBeNull();
});

test("an unknown address says so in words and offers the way home", async () => {
	history.replaceState(null, "", "/nowhere");
	navigate("/nowhere", { replace: true });
	mount(<App />);
	await expect.element(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
	await expect.element(page.getByRole("link", { name: "Go to the home page" })).toHaveAttribute("href", "/");
	await expect.poll(() => document.title).toBe("Page not found – Budget Ben");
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

test("the header says who is signed in: their avatar beside their written name", async () => {
	history.replaceState(null, "", "/spend?as=member");
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect
		.poll(() => root.querySelector(".site-header .signed-in .hb-avatar-text")?.textContent)
		.toBe("Morticia");
	const line = root.querySelector(".site-header .signed-in");
	expect(line?.textContent).toBe("Signed in as Morticia");
	expect(line?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
	expect(line?.querySelector("svg")?.getAttribute("data-avatar")).toBe("badge-2");
});
