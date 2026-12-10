import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { TAG_PICKER_WORDS } from "../../src/components/TagPicker.tsx";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { mount } from "./render.tsx";

/**
 * The reflow rule (WCAG 1.4.10, F42) for the Ledger's tag picker: no sideways scrolling at 320 CSS px wide, and 200% and 300% browser
 * zoom of a 402px phone are a viewport 201px and 134px wide. One test for each width: every box stays whole and a 44px target.
 */
const SIZES = [
	{ label: "402px", width: 402, height: 874 },
	{ label: "320px", width: 320, height: 568 },
	{ label: "200% zoom (201px)", width: 201, height: 437 },
	{ label: "300% zoom (134px)", width: 134, height: 291 },
] as const;

afterEach(async () => {
	await page.viewport(414, 800);
});

for (const { label, width, height } of SIZES) {
	test(`${label}: the add form with its Tags group, a tag ticked and a refusal showing never scrolls sideways, and every box is whole and 44px`, async () => {
		await page.viewport(width, height);
		mount(<LedgerPage source={createMockDataSource({ as: "admin" })} />);
		await expect.element(page.getByRole("button", { name: "Add a transaction" })).toBeVisible();
		await userEvent.click(page.getByRole("button", { name: "Add a transaction" }));
		const group = page.getByRole("group", { name: TAG_PICKER_WORDS.legend, exact: true });
		await expect.element(group).toBeVisible();
		await page.getByLabelText("What is it?").fill("x".repeat(97));
		await group.getByRole("checkbox", { name: "Bill", exact: true }).click();
		await expect.element(page.getByText(/^There isn't room for #bill/)).toBeVisible();
		await page.getByLabelText("What is it?").fill("Dinner #gift");
		const root = document.documentElement;
		expect(root.scrollWidth, label).toBeLessThanOrEqual(root.clientWidth);
		for (const el of document.querySelectorAll<HTMLElement>(".hb-tagpick, .hb-tagpick *")) {
			if (!el.checkVisibility() || el.closest(".visually-hidden") !== null) continue;
			const rect = el.getBoundingClientRect();
			expect(rect.right, `${label}: ${el.tagName} ${el.className}`).toBeLessThanOrEqual(root.clientWidth + 1);
			expect(rect.left, `${label}: ${el.tagName} ${el.className}`).toBeGreaterThanOrEqual(-1);
		}
		for (const checkbox of group.getByRole("checkbox").elements()) {
			const pill = checkbox.closest("label");
			const words = `${label}: ${pill?.textContent ?? ""}`;
			const rect = pill?.getBoundingClientRect();
			expect(rect?.height ?? 0, words).toBeGreaterThanOrEqual(44);
			expect(rect?.width ?? 0, words).toBeGreaterThanOrEqual(44);
		}
	});
}
