import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { HubPage } from "../../src/pages/hub/HubPage.tsx";
import type { HubLink } from "../../src/route-match.ts";
import { mount } from "./render.tsx";

const row = (label: string, more: Partial<HubLink> = {}): HubLink => ({
	path: `/${label.toLowerCase()}`,
	label,
	about: `About ${label}.`,
	desktopOnly: false,
	...more,
});

const names = (root: HTMLElement): string[] =>
	[...root.querySelectorAll(".acct-link")].map((link) => link.textContent);

test("a heading and one link per row, each described by its line", async () => {
	mount(<HubPage title="Goals" rows={[row("Debts")]} />);
	await expect.element(page.getByRole("heading", { level: 1, name: "Goals" })).toBeVisible();
	const link = page.getByRole("link", { name: "Debts", exact: true });
	// The link keeps the address's query (AppLink), so only the path is compared.
	await expect.element(link).toBeVisible();
	expect(link.element().getAttribute("href")).toMatch(/^\/debts(\?|$)/);
	await expect.element(link).toHaveAccessibleDescription("About Debts.");
});

test("a row that needs a wide screen is left out on a phone and shown on a wide screen", async () => {
	const rows = [row("Recap"), row("Taxes", { desktopOnly: true })];
	await page.viewport(414, 800);
	const root = mount(<HubPage title="Reports" rows={rows} />);
	await expect.poll(() => names(root)).toEqual(["Recap"]);
	await page.viewport(1280, 900);
	await expect.poll(() => names(root)).toEqual(["Recap", "Taxes"]);
	await page.viewport(414, 800);
});

test("a row's count is drawn up to 99, then 99+, and said in words either way", async () => {
	const badge = (count: number) => ({ count, words: `${String(count)} due` });
	const root = mount(
		<HubPage title="Bills" rows={[row("Few", { badge: badge(99) }), row("Many", { badge: badge(100) })]} />,
	);
	expect([...root.querySelectorAll(".acct-link-badge")].map((b) => b.textContent)).toEqual(["99", "99+"]);
	await expect.element(page.getByRole("link", { name: /^Many ?, 100 due$/ })).toBeVisible();
});
