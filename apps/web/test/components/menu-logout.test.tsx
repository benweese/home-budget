import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import type { DataSource } from "../../src/data/data-source.ts";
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

const menuLinks = (root: HTMLElement) =>
	[...root.querySelectorAll('nav[aria-label="Account menu"] a')].map((a) => ({
		text: a.textContent,
		href: a.getAttribute("href"),
	}));
/** The avatar button, once the shell has drawn it. */
const openAvatarMenu = async (root: HTMLElement): Promise<void> => {
	await expect.poll(() => root.querySelector(".site-account-summary") !== null).toBe(true);
	const summary = root.querySelector(".site-account-summary");
	if (!(summary instanceof HTMLElement)) throw new Error("no avatar button");
	summary.click();
};

test("the real app's avatar menu ends with Log out, a plain link to the address the session carries", async () => {
	control.signOutUrl = "/example/log-out";
	const root = mount(<App />);
	await openAvatarMenu(root);
	expect(root.querySelector(".site-header")?.textContent).not.toContain("Signed in as");
	await expect.poll(() => menuLinks(root).at(-1)).toEqual({ text: "Log out", href: "/example/log-out" });
	// A member: Account and Log out (Settings is the admin's). The page menu holds none of them.
	expect(menuLinks(root).map((l) => l.text)).toEqual(["Account", "Log out"]);
	// The Dashboard link may carry the count of open flags (", 7 flags" for a screen reader, then the digits).
	const pageMenu = [...root.querySelectorAll('nav[aria-label="Switch page"] a')].map((a) =>
		a.textContent.replace(/, \d+ flags?\d+$/, ""),
	);
	expect(pageMenu).toEqual([
		"Dashboard",
		"Can I spend this?",
		"The Lynx Ledger",
		"Envelopes",
		"Savings plans",
		"Ask Bob",
	]);
	// The Account page, where the Account entry points, is marked as the current page.
	expect(root.querySelector('nav a[aria-current="page"]')?.textContent).toBe("Account");
});

test("no sign-out address (a local setup): no Log out in the avatar menu, and the page says it isn't available", async () => {
	control.signOutUrl = undefined;
	const root = mount(<App />);
	await openAvatarMenu(root);
	expect(root.querySelector(".site-header")?.textContent).not.toContain("Signed in as");
	await expect.poll(() => menuLinks(root).length).toBe(1);
	expect(menuLinks(root).map((l) => l.text)).not.toContain("Log out");
	await expect.element(page.getByText("Logging out isn't available in this setup.")).toBeVisible();
});

test("the session can't be read (a login with no person here): the avatar menu still has Log out, from the fallback address", async () => {
	control.failing = true;
	control.fallback = "/example/fallback-log-out";
	history.replaceState(null, "", "/spend");
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByText("Couldn't load your name. Some links may be missing.")).toBeVisible();
	await expect.poll(() => root.querySelector(".site-account-summary")?.textContent).toBe("Account");
	await page.getByText("Account", { exact: true }).first().click();
	await expect
		.poll(() => menuLinks(root).at(-1))
		.toEqual({ text: "Log out", href: "/example/fallback-log-out" });
});

test("the session can't be read and there is no fallback (the demo, a local setup): no Log out", async () => {
	control.failing = true;
	history.replaceState(null, "", "/spend");
	navigate("/spend", { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByText("Couldn't load your name. Some links may be missing.")).toBeVisible();
	await expect.poll(() => root.querySelector(".site-account-summary") !== null).toBe(true);
	expect(menuLinks(root).map((l) => l.text)).not.toContain("Log out");
});
