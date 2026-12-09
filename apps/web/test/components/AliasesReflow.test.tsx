import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { AliasesPage } from "../../src/pages/aliases/AliasesPage.tsx";
import { ALIASES_WORDS as W } from "../../src/pages/aliases/aliases-words.ts";
import { mount } from "./render.tsx";

/**
 * The reflow rule (WCAG 1.4.10, F42): no sideways scrolling at 320 CSS px wide, and 200% and 300% browser zoom of a 402px phone are a
 * viewport 201px and 134px wide. The list comes first and every row's Edit button is whole and reachable at each of them.
 */
const SIZES = [
	{ label: "402px", width: 402, height: 874 },
	{ label: "320px", width: 320, height: 568 },
	{ label: "200% zoom (201px)", width: 201, height: 437 },
	{ label: "300% zoom (134px)", width: 134, height: 291 },
] as const;

const noSideways = (label: string): void => {
	const root = document.documentElement;
	expect(root.scrollWidth, label).toBeLessThanOrEqual(root.clientWidth);
	// Nothing sticks out past the right edge either (a clipped button would not scroll the page).
	for (const el of document.querySelectorAll<HTMLElement>("body *")) {
		if (!el.checkVisibility() || el.closest(".visually-hidden") !== null) continue;
		expect(el.getBoundingClientRect().right, `${label}: ${el.tagName} ${el.className}`).toBeLessThanOrEqual(
			root.clientWidth + 1,
		);
	}
};

const open = async (width: number, height: number) => {
	await page.viewport(width, height);
	const root = mount(<AliasesPage role="admin" source={createMockDataSource({ as: "admin" })} />);
	await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
	return root;
};

for (const { label, width, height } of SIZES) {
	test(`${label}: the list, an open form, the merge picks and the Try fold never scroll sideways, and each row's Edit is whole`, async () => {
		const root = await open(width, height);
		noSideways(`${label} list`);
		// Each row's Edit button keeps its word (not "Ed it") and is a 44px target, wherever the row wraps it.
		for (const edit of page.getByRole("button", { name: /^Edit / }).elements()) {
			const box = edit.getBoundingClientRect();
			expect(box.height, `${label}: ${edit.textContent}`).toBeGreaterThanOrEqual(44);
			expect(box.height, `${label}: ${edit.textContent} is one line`).toBeLessThan(80);
		}
		// Try a bank line: the fold opens, and its field is inside the screen.
		await page.getByText(W.trySummary, { exact: true }).click();
		await expect.element(page.getByRole("textbox", { name: W.tryLabel, exact: true })).toBeVisible();
		noSideways(`${label} try fold open`);
		// The form takes the screen in place of the list.
		await page.getByRole("button", { name: "Edit Graveside Fuel", exact: true }).click();
		await expect.element(page.getByRole("heading", { level: 2, name: W.formEditHeading })).toBeVisible();
		expect(root.querySelector<HTMLElement>(".ali-main")?.hidden).toBe(true);
		noSideways(`${label} form`);
		await page.getByRole("button", { name: W.backToList }).click();
		await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
		// Merge picks: a box on every row.
		await page.getByRole("button", { name: W.mergeStart, exact: true }).click();
		await expect.element(page.getByRole("heading", { level: 3, name: W.mergeBarHeading })).toBeVisible();
		noSideways(`${label} picking`);
	});
}
