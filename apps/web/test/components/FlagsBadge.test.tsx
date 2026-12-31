import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import { navigate } from "../../src/router.ts";
import { mount } from "./render.tsx";

// The count of things to do (open flags and due reminders) on the Dashboard link of the sidebar: read once by the shell after sign-in, so every page shows it, and
// moved by an answer on any page.

afterEach(async () => {
	history.replaceState(null, "", "/");
	navigate("/", { replace: true });
	await page.viewport(414, 800);
});

async function openShell(path: string, search: string): Promise<HTMLElement> {
	await page.viewport(1280, 900);
	history.replaceState(null, "", `${path}${search}`);
	navigate(path, { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByRole("heading", { level: 1 })).toBeVisible();
	await expect.poll(() => root.querySelector(".sidebar-foot-link") !== null).toBe(true);
	return root;
}

const dashboardLink = (root: HTMLElement) =>
	[...root.querySelectorAll('nav[aria-label="Switch page"] a')].find((a) =>
		a.textContent.startsWith("Dashboard"),
	);
const badgeOf = (root: HTMLElement) => dashboardLink(root)?.querySelector(".sidebar-badge");
const wordsOf = (root: HTMLElement) => dashboardLink(root)?.querySelector(".visually-hidden")?.textContent;

test("a page that is not the dashboard shows the count on the Dashboard link: the number drawn, the words for a screen reader", async () => {
	const root = await openShell("/spend", "?as=admin");
	await expect.poll(() => badgeOf(root)?.textContent).toMatch(/^\d+$/);
	const count = Number(badgeOf(root)?.textContent);
	expect(count).toBeGreaterThan(1);
	expect(wordsOf(root)).toBe(`, ${String(count)} to do`);
	expect(badgeOf(root)?.getAttribute("aria-hidden")).toBe("true");
	// The link's name starts with its visible word and says how many.
	expect(dashboardLink(root)?.textContent).toBe(`Dashboard, ${String(count)} to do${String(count)}`);
});

test("the member sees it too", async () => {
	const root = await openShell("/spend", "?as=member");
	await expect.poll(() => badgeOf(root)?.textContent).toMatch(/^\d+$/);
});

test("an answer on the dashboard moves the number at once, and the badge stays put", async () => {
	const root = await openShell("/dashboard", "?as=admin");
	await expect.poll(() => badgeOf(root)?.textContent).toMatch(/^\d+$/);
	const before = Number(badgeOf(root)?.textContent);
	const right = badgeOf(root)?.getBoundingClientRect().right;
	await page
		.getByRole("button", { name: /^It's fine: / })
		.first()
		.click();
	await expect.poll(() => Number(badgeOf(root)?.textContent)).toBe(before - 1);
	expect(wordsOf(root)).toBe(`, ${String(before - 1)} to do`);
	expect(badgeOf(root)?.getBoundingClientRect().right).toBe(right);
	await page
		.getByRole("button", { name: /^Remind me in a week: / })
		.first()
		.click();
	await expect.poll(() => Number(badgeOf(root)?.textContent)).toBe(before - 2);
	await page.getByRole("button", { name: /^Undo/ }).first().click();
	await expect.poll(() => Number(badgeOf(root)?.textContent)).toBe(before - 1);
});

test("flags that can't be read leave no badge and no error in the sidebar", async () => {
	const root = await openShell("/spend", "?as=admin&mock=error");
	// Give the shell's read time to fail.
	await new Promise((resolve) => setTimeout(resolve, 300));
	expect(badgeOf(root)).toBeNull();
	expect(dashboardLink(root)?.textContent).toBe("Dashboard");
	expect(root.querySelector('nav[aria-label="Switch page"] [role="alert"]')).toBeNull();
});
