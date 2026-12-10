import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { TagsPage } from "../../src/pages/tags/TagsPage.tsx";
import { TAGS_WORDS as W } from "../../src/pages/tags/tags-words.ts";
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

const open = async (width: number, height: number, tags: "list" | "problems" = "list") => {
	await page.viewport(width, height);
	const root = mount(<TagsPage role="admin" source={createMockDataSource({ as: "admin", tags })} />);
	await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
	return root;
};

for (const { label, width, height } of SIZES) {
	test(`${label}: the list, the words from notes, an open form with its Archive question and the error summary never scroll sideways, and each row's Edit is whole`, async () => {
		const root = await open(width, height, "list");
		noSideways(`${label} list`);
		// Each row's Edit and each unknown word's Add keep their words and are 44px targets, wherever the row wraps them.
		const edits = page.getByRole("button", { name: /^Edit / }).elements();
		expect(edits.length).toBeGreaterThan(2);
		for (const edit of edits) {
			const box = edit.getBoundingClientRect();
			expect(box.height, `${label}: ${edit.textContent}`).toBeGreaterThanOrEqual(44);
			expect(box.width, `${label}: ${edit.textContent}`).toBeGreaterThanOrEqual(44);
			expect(edit.textContent).toBe(W.edit);
		}
		for (const add of page.getByRole("button", { name: /^Add to the tag list/ }).elements()) {
			expect(add.getBoundingClientRect().height, `${label}: ${add.textContent}`).toBeGreaterThanOrEqual(44);
			expect(add.textContent).toBe(W.unlistedAdd);
		}
		// A form with every mistake: the summary, the fields and their messages stay inside the screen.
		await page.getByRole("button", { name: W.add }).click();
		await expect.element(page.getByRole("heading", { level: 2, name: W.formAddHeading })).toBeVisible();
		expect(root.querySelector<HTMLElement>(".tg-main")?.hidden).toBe(true);
		await page.getByRole("button", { name: /^Save tag/ }).click();
		await expect.element(page.getByRole("group", { name: /There is a problem/ })).toBeVisible();
		noSideways(`${label} form with mistakes`);
		await page.getByRole("button", { name: W.back }).click();
		await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
		// A change form with its Archive question.
		await page.getByRole("button", { name: W.editLabel("#bill"), exact: true }).click();
		await expect.element(page.getByRole("heading", { level: 2, name: W.formEditHeading })).toBeVisible();
		await page.getByRole("button", { name: W.archiveLabel("#bill"), exact: true }).click();
		await expect.element(page.getByRole("group", { name: W.archiveGroup("#bill") })).toBeVisible();
		noSideways(`${label} archive question`);
	});

	test(`${label}: the rows that need fixing with their reasons never scroll sideways`, async () => {
		await open(width, height, "problems");
		noSideways(`${label} problems`);
		await page.getByRole("button", { name: W.showProblems }).click();
		noSideways(`${label} problems shown`);
	});
}
