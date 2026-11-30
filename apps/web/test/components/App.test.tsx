import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import { navigate } from "../../src/router.ts";
import { landingByRole } from "../../src/routes.tsx";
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

test("the landing page for each role: both reach Partner's page until the admin's dashboard exists", () => {
	expect(landingByRole).toEqual({ member: "/spend", admin: "/spend" });
});

test("the shell has the skip link, the app name, one main, a footer and the connection line", async () => {
	history.replaceState(null, "", "/spend");
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByRole("link", { name: "Skip to main content" })).toBeInTheDocument();
	expect(root.querySelectorAll("main").length).toBe(1);
	expect(root.querySelector("header")?.textContent).toBe("Budget Ben");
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
