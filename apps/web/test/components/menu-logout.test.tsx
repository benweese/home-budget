import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import type { DataSource } from "../../src/data/data-source.ts";
import { navigate } from "../../src/router.ts";
import { mount, unmountAll } from "./render.tsx";

// The whole shell as the REAL app (not the demo): a source whose session may carry Access's Log out address.
const control = vi.hoisted(() => ({ signOutUrl: undefined as string | undefined }));
vi.mock("../../src/data/index.ts", async () => {
	const { createMockDataSource: make } = await import("../../src/data/mock-data-source.ts");
	const source = make({ as: "member" });
	return {
		MOCK_MODE: false,
		getDataSource: (): Promise<DataSource> =>
			Promise.resolve({
				...source,
				session: async () => ({
					...(await source.session()),
					...(control.signOutUrl === undefined ? {} : { signOutUrl: control.signOutUrl }),
				}),
			}),
	};
});

beforeEach(async () => {
	await page.viewport(1280, 900);
	history.replaceState(null, "", "/account");
	navigate("/account", { replace: true });
});
afterEach(() => {
	unmountAll();
	history.replaceState(null, "", "/");
	navigate("/", { replace: true });
});

const menuLinks = (root: HTMLElement) =>
	[...root.querySelectorAll('nav[aria-label="Switch page"] .site-nav-list a')].map((a) => ({
		text: a.textContent,
		href: a.getAttribute("href"),
	}));

test("the real app's Menu ends with Log out, a plain link to the address the session carries", async () => {
	control.signOutUrl = "/example/log-out";
	const root = mount(<App />);
	await expect.element(page.getByText("Signed in as").first()).toBeVisible();
	await page.getByText("Menu", { exact: true }).click();
	await expect.poll(() => menuLinks(root).at(-1)).toEqual({ text: "Log out", href: "/example/log-out" });
	expect(menuLinks(root).map((l) => l.text)).toEqual([
		"Dashboard",
		"Can I spend this?",
		"The Lynx Ledger",
		"Account",
		"Log out",
	]);
	// The Account page, where the Menu's Account entry points, is marked as the current page.
	expect(root.querySelector('nav a[aria-current="page"]')?.textContent).toBe("Account");
});

test("no sign-out address (a local setup): no Log out in the Menu, and the page says it isn't available", async () => {
	control.signOutUrl = undefined;
	const root = mount(<App />);
	await expect.element(page.getByText("Signed in as").first()).toBeVisible();
	await page.getByText("Menu", { exact: true }).click();
	await expect.poll(() => menuLinks(root).length).toBe(4);
	expect(menuLinks(root).map((l) => l.text)).not.toContain("Log out");
});
