import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import "../../src/app.css";
import { App } from "../../src/App.tsx";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { DashboardPage } from "../../src/pages/dashboard/DashboardPage.tsx";
import { SpendPage } from "../../src/pages/spend/SpendPage.tsx";
import { navigate } from "../../src/router.ts";
import { mount } from "./render.tsx";
import { openPanel } from "./sidebar-helpers.ts";

afterEach(async () => {
	history.replaceState(null, "", "/");
	navigate("/", { replace: true });
	await page.viewport(414, 800);
});

const links = (root: HTMLElement) =>
	[...root.querySelectorAll("nav[aria-label='Help and emergency'] a")].map((a) => [
		a.textContent,
		new URL(a.getAttribute("href") ?? "", location.href).pathname,
	]);

for (const scenario of [undefined, "error", "loading", "stale"] as const) {
	const options: MockOptions = scenario === undefined ? {} : { scenario };
	test(`Partner's page (${scenario ?? "ordinary"}) ends with Help and Emergency links, even when it can't load`, async () => {
		const root = mount(<SpendPage source={createMockDataSource(options)} />);
		await expect.element(page.getByRole("navigation", { name: "Help and emergency" })).toBeVisible();
		expect(links(root)).toEqual([
			["Help", "/help"],
			["Emergency", "/emergency"],
		]);
	});

	test(`the dashboard (${scenario ?? "ordinary"}) ends with Help and Emergency links, for either role`, async () => {
		for (const as of ["admin", "member"] as const) {
			const root = mount(<DashboardPage source={createMockDataSource({ ...options, as })} />);
			await expect.element(page.getByRole("navigation", { name: "Help and emergency" }).last()).toBeVisible();
			expect(links(root).slice(-2)).toEqual([
				["Help", "/help"],
				["Emergency", "/emergency"],
			]);
		}
	});
}

test("the links are 44px targets", async () => {
	const root = mount(<SpendPage source={createMockDataSource()} />);
	await expect.element(page.getByRole("navigation", { name: "Help and emergency" })).toBeVisible();
	for (const a of root.querySelectorAll("nav[aria-label='Help and emergency'] a"))
		expect(a.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});

test("in the app: Help from Partner's page opens Help with the admin's name, and Emergency from there (no Back link: the menu is the way between pages)", async () => {
	await page.viewport(390, 844);
	history.replaceState(null, "", "/spend");
	navigate("/spend", { replace: true });
	mount(<App />);
	await page.getByRole("link", { name: "Help", exact: true }).click();
	await expect.element(page.getByRole("heading", { level: 1, name: "Help" })).toBeVisible();
	await expect.poll(() => document.title).toBe("Help – Budget Bob");
	expect(location.pathname).toBe("/help");
	await expect.element(page.getByRole("link", { name: "Text Gomez" }).first()).toBeVisible();
	await page.getByRole("navigation", { name: "More help" }).getByRole("link", { name: "Emergency" }).click();
	await expect.element(page.getByRole("heading", { level: 1, name: "Emergency" })).toBeVisible();
	await expect.poll(() => document.title).toBe("Emergency – Budget Bob");
	expect(document.body.textContent).not.toContain("Back to");
});

test("Help and Emergency stay out of the Switch page menu", async () => {
	await page.viewport(390, 844);
	history.replaceState(null, "", "/help");
	navigate("/help", { replace: true });
	const root = mount(<App />);
	await expect.element(page.getByRole("heading", { level: 1, name: "Help" })).toBeVisible();
	const nav = (await openPanel(root)).querySelector("nav[aria-label='Switch page']");
	// One flat list (the Menu panel's): only the everyday pages (Account and what it leads to are behind the foot link).
	// The Dashboard link may carry the count of open flags (", 7 flags" for a screen reader, then the digits).
	expect(
		[...(nav?.querySelectorAll("a") ?? [])].map((a) => a.textContent.replace(/, \d+ flags?\d+$/, "")),
	).toEqual([
		"Can I spend this?",
		"Dashboard",
		"The Lynx Ledger",
		"Bill calendar",
		"Envelopes",
		"Savings plans",
		"Christmas",
		"Debts",
		"College",
		"Planned costs",
		"Reminders",
		"Receipts",
		"What if",
		"Ask Bob",
	]);
});
