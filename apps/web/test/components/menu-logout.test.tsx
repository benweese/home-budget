import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import type { DataSource } from "../../src/data/data-source.ts";
import { loadOtherPages } from "../../src/lazy-page.tsx";
import { navigate } from "../../src/router.ts";
import { mount, unmountAll } from "./render.tsx";

// The whole shell as the REAL app (not the demo): a source whose session may carry Access's Log out address.
const control = vi.hoisted(() => ({
	signOutUrl: undefined as string | undefined,
	failing: false,
	fallback: undefined as string | undefined,
}));
vi.mock("../../src/data/index.ts", async () => {
	const { createMockDataSource: make } = await import("../../src/data/mock-data-source.ts");
	const source = make({ as: "member" });
	return {
		MOCK_MODE: false,
		signOutFallback: (): Promise<string | undefined> => Promise.resolve(control.fallback),
		getDataSource: (): Promise<DataSource> =>
			control.failing
				? Promise.reject(new Error("no person for this login"))
				: Promise.resolve({
						...source,
						session: async () => ({
							...(await source.session()),
							...(control.signOutUrl === undefined ? {} : { signOutUrl: control.signOutUrl }),
						}),
					}),
	};
});

// Account is in the second file, and the "Your account" heading shows while that file is still loading: fetch it
// first, so the waits below are not also timing the download.
beforeAll(async () => {
	await loadOtherPages();
});
beforeEach(async () => {
	control.failing = false;
	control.fallback = undefined;
	await page.viewport(1280, 900);
	history.replaceState(null, "", "/account");
	navigate("/account", { replace: true });
});
afterEach(() => {
	unmountAll();
	history.replaceState(null, "", "/");
	navigate("/", { replace: true });
});

/** The links of the Account page's own Log out area, once the page has drawn its heading. */
const logOut = (root: HTMLElement) =>
	root.querySelector<HTMLAnchorElement>('.acct a[href="/example/log-out"]');

test("the real app's Account page ends with Log out, a plain link to the address the session carries, and the sidebar has none", async () => {
	control.signOutUrl = "/example/log-out";
	const root = mount(<App />);
	await expect.element(page.getByRole("heading", { level: 1, name: "Your account" })).toBeVisible();
	await expect.poll(() => logOut(root) !== null).toBe(true);
	expect(root.querySelector(".site-header")?.textContent).not.toContain("Signed in as");
	// A real link that leaves the app, the last link of the page.
	const links = [...root.querySelectorAll(".acct a")];
	expect(links.at(-1)).toBe(logOut(root));
	expect(logOut(root)?.textContent).toBe("Log out");
	// The sidebar holds the six pages and the foot's Account link: no Log out anywhere in it, and no Account menu.
	expect(root.querySelector(".site-sidebar")?.textContent).not.toContain("Log out");
	expect(root.querySelector('nav[aria-label="Account menu"]')).toBeNull();
	// The Dashboard link may carry the count of open flags (", 7 flags" for a screen reader, then the digits).
	const pageMenu = [...root.querySelectorAll('nav[aria-label="Switch page"] a')].map((a) =>
		a.textContent.replace(/, \d+ flags?\d+$/, ""),
	);
	expect(pageMenu).toEqual([
		"Can I spend this?",
		"Dashboard",
		"The Lynx Ledger",
		"Envelopes",
		"Bills and dates",
		"Goals",
		"Reports",
		"Ask Bob",
	]);
	// A member: no Manage list. The foot's link to this page is the current page.
	expect(root.querySelector(".acct-links h2")?.textContent).toBe("Settings and help");
	expect(root.querySelector(".sidebar-foot-link")?.getAttribute("aria-current")).toBe("page");
});

test("no sign-out address (a local setup): no Log out on the Account page, and the page says it isn't available", async () => {
	control.signOutUrl = undefined;
	const root = mount(<App />);
	await expect.element(page.getByText("Logging out isn't available in this setup.")).toBeVisible();
	expect(root.textContent).not.toContain("Log out");
});

test("the session can't be read (a login with no person here): the Account page still offers Log out, from the fallback address", async () => {
	control.failing = true;
	control.fallback = "/example/fallback-log-out";
	const root = mount(<App />);
	await expect.element(page.getByText("Couldn't load your account")).toBeVisible();
	await expect
		.poll(() => root.querySelector('.route-note a[href="/example/fallback-log-out"]')?.textContent)
		.toBe("Log out");
	// The foot is a plain Account link meanwhile.
	await expect.poll(() => root.querySelector(".sidebar-foot-link")?.textContent).toBe("Account");
});

test("the session can't be read and there is no fallback (the demo, a local setup): no Log out", async () => {
	control.failing = true;
	const root = mount(<App />);
	await expect.element(page.getByText("Couldn't load your account")).toBeVisible();
	await expect.poll(() => root.querySelector(".sidebar-foot-link") !== null).toBe(true);
	expect(root.textContent).not.toContain("Log out");
});
