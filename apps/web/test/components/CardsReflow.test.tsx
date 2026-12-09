import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { CardsPage } from "../../src/pages/cards/CardsPage.tsx";
import { CARDS_WORDS as W } from "../../src/pages/cards/cards-words.ts";
import { mount } from "./render.tsx";

/**
 * The reflow rule (WCAG 1.4.10, F42): no sideways scrolling at 320 CSS px wide, and 200% and 300% browser zoom of a 402px phone are a
 * viewport 201px and 134px wide (a real layout at that width, so the rem media queries switch as they do for a person who zooms). The
 * list comes first and every row's Edit button is whole and reachable at each of them.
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

const open = async (width: number, height: number, cards: "list" | "problems" = "list") => {
	await page.viewport(width, height);
	const root = mount(<CardsPage role="admin" source={createMockDataSource({ as: "admin", cards })} />);
	await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
	return root;
};

for (const { label, width, height } of SIZES) {
	test(`${label}: the list, the rows that need fixing, an open form with its End box and Remove question, and the look-up never scroll sideways, and each row's Edit is whole`, async () => {
		const root = await open(width, height, "problems");
		noSideways(`${label} list`);
		// Each row's Edit button keeps its word (not "Ed it") and is a 44px target, wherever the row wraps it.
		const edits = page.getByRole("button", { name: /^Edit / }).elements();
		expect(edits.length).toBeGreaterThan(2);
		for (const edit of edits) {
			const box = edit.getBoundingClientRect();
			expect(box.height, `${label}: ${edit.textContent}`).toBeGreaterThanOrEqual(44);
			expect(box.width, `${label}: ${edit.textContent}`).toBeGreaterThanOrEqual(44);
			expect(edit.textContent).toBe(W.edit);
		}
		// The look-up: its field is inside the screen.
		await expect.element(page.getByRole("textbox", { name: W.lookLabel, exact: true })).toBeVisible();
		// The form takes the screen in place of the list, with End and Remove under it.
		await page.getByRole("button", { name: /^Edit Card ending 1031/ }).click();
		await expect.element(page.getByRole("heading", { level: 2, name: W.formEditHeading })).toBeVisible();
		expect(root.querySelector<HTMLElement>(".crd-main")?.hidden).toBe(true);
		noSideways(`${label} form`);
		await page.getByRole("button", { name: /^End Card ending 1031/ }).click();
		await expect.element(page.getByLabelText(W.endDayLabel, { exact: true })).toBeVisible();
		noSideways(`${label} End box`);
		await page.getByRole("button", { name: W.endCancel }).click();
		await page.getByRole("button", { name: /^Remove Card ending 1031/ }).click();
		await expect.element(page.getByRole("button", { name: W.noKeep })).toBeVisible();
		noSideways(`${label} Remove question`);
		await page.getByRole("button", { name: W.back }).click();
		await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
		// Two mistakes at once: the summary and each field's words.
		await page.getByRole("button", { name: W.add }).click();
		await page.getByRole("button", { name: /^Save card/ }).click();
		await expect.element(page.getByRole("group", { name: /^There is a problem/ })).toBeVisible();
		noSideways(`${label} mistakes`);
	});
}

test("402px: the first rows and their key facts are on the first screen, above the look-up", async () => {
	const root = await open(402, 874);
	const first = root.querySelector(".hb-row")?.getBoundingClientRect();
	expect(first?.bottom ?? 9999).toBeLessThan(874);
	const look = root.querySelector(".crd-look")?.getBoundingClientRect();
	expect(look?.top ?? 0).toBeGreaterThan(first?.bottom ?? 0);
});
