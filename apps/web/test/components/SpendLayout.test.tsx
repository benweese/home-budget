import { afterEach, describe, expect, test } from "vitest";
import { page } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { SpendPage } from "../../src/pages/spend/SpendPage.tsx";
import { mount } from "./render.tsx";

// Can I spend this? at desktop widths: the slim Next payday strip and the two equal columns, measured in Chromium.
// (The CSS text is in `spend-css.test.ts`; the one-width 1280px order and edges test is in `SpendPage.test.tsx`.)

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

async function open(options: MockOptions = {}) {
	const root = mount(<SpendPage source={createMockDataSource(options)} />);
	await expect.element(page.getByRole("button", { name: "Check" })).toBeVisible();
	return root;
}

const rect = (root: HTMLElement, selector: string): DOMRect => {
	const el = root.querySelector(selector);
	if (el === null) throw new Error(`no ${selector}`);
	return el.getBoundingClientRect();
};
const middle = (r: DOMRect): number => (r.top + r.bottom) / 2;
const px = (value: string): number => Number.parseFloat(value);

describe("the Next payday strip", () => {
	// 960px is exactly 60rem, where the strip starts; 1280 and 1440 are the desktop widths the page is checked at.
	test.each([960, 1280, 1440])(
		"at %ipx: the heading and the day share one line, a token gap apart, and the strip is a slim one-line card",
		async (width) => {
			await page.viewport(width, 900);
			const root = await open();
			const strip = rect(root, ".spend-payday");
			const heading = rect(root, ".spend-payday h2");
			const day = rect(root, ".spend-payday .hb-amount");
			expect(getComputedStyle(root.querySelector(".spend-payday") ?? root).display).toBe("flex");
			// Side by side, on the same line, with the strip's own column gap between them.
			expect(day.left).toBeGreaterThan(heading.right);
			const gap = px(getComputedStyle(root.querySelector(".spend-payday") ?? root).columnGap);
			expect(gap).toBeGreaterThan(0);
			expect(Math.abs(day.left - heading.right - gap)).toBeLessThan(1);
			expect(Math.abs(middle(day) - middle(heading))).toBeLessThan(6);
			// Slim: the card's words are ONE line high, the heading's (a stacked heading and day would be both added).
			const style = getComputedStyle(root.querySelector(".spend-payday") ?? root);
			const inner =
				strip.height -
				px(style.paddingTop) -
				px(style.paddingBottom) -
				px(style.borderTopWidth) -
				px(style.borderBottomWidth);
			expect(inner).toBeLessThanOrEqual(heading.height + 1);
			expect(inner).toBeLessThan(heading.height + day.height);
			// The heading carries no bottom margin here (it is not a stack), so the line is not pushed up.
			expect(px(getComputedStyle(root.querySelector(".spend-payday h2") ?? root).marginBottom)).toBe(0);
		},
	);

	test.each([960, 1280, 1440])(
		"at %ipx: Checking today is on the same line as the payday, after it, and the strip stays one line high",
		async (width) => {
			await page.viewport(width, 900);
			const root = await open();
			const heading = rect(root, ".spend-payday h2");
			const day = rect(root, ".spend-payday .hb-amount");
			const checking = rect(root, ".spend-payday .spend-checking");
			expect(checking.left).toBeGreaterThan(day.right);
			expect(Math.abs(middle(checking) - middle(heading))).toBeLessThan(6);
		},
	);

	test.each([1280, 1440])(
		"at %ipx: the strip and the Envelopes card share the page's two edges, and the strip is the shorter",
		async (width) => {
			await page.viewport(width, 900);
			const root = await open();
			const strip = rect(root, ".spend-payday");
			const envelopes = rect(root, ".spend-envelopes-card");
			expect(Math.round(strip.left)).toBe(Math.round(envelopes.left));
			expect(Math.round(strip.right)).toBe(Math.round(envelopes.right));
			expect(strip.height).toBeLessThan(envelopes.height);
			expect(envelopes.top).toBeGreaterThanOrEqual(strip.bottom - 1);
		},
	);

	test("at 1280px with no payday set up the strip still reads on one line", async () => {
		await page.viewport(1280, 900);
		const root = await open({ scenario: "empty" });
		const heading = rect(root, ".spend-payday h2");
		const words = [...root.querySelectorAll(".spend-payday p")].find(
			(p) => p.textContent === "Not set up yet.",
		);
		expect(words).toBeDefined();
		expect(words?.getBoundingClientRect().left).toBeGreaterThan(heading.right);
	});

	test("at 390px (a phone) the strip is not a strip: the heading, then the day under it, on the card's left edge", async () => {
		await page.viewport(390, 844);
		const root = await open();
		const strip = root.querySelector(".spend-payday");
		expect(getComputedStyle(strip ?? root).display).not.toBe("flex");
		const heading = rect(root, ".spend-payday h2");
		const day = rect(root, ".spend-payday .hb-amount");
		expect(day.top).toBeGreaterThanOrEqual(heading.bottom - 1);
		expect(Math.round(day.left)).toBe(Math.round(heading.left));
	});

	test("at 960px and 200% text the strip wraps instead of overflowing: the day drops under the heading, inside the card", async () => {
		await page.viewport(960, 900);
		document.documentElement.style.setProperty("font-size", "200%", "important");
		const root = await open();
		const strip = rect(root, ".spend-payday");
		const heading = rect(root, ".spend-payday h2");
		const day = rect(root, ".spend-payday .hb-amount");
		expect(day.right).toBeLessThanOrEqual(strip.right + 0.5);
		expect(heading.right).toBeLessThanOrEqual(strip.right + 0.5);
		expect(day.bottom).toBeLessThanOrEqual(strip.bottom + 0.5);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	});
});

describe("the two equal columns, from 60rem to 64rem where they are narrowest", () => {
	// The columns stop being narrow at 64rem (the shell's three-column width); 60rem to 64rem is 960 to 1024px.
	test.each([960, 1024])(
		"at %ipx and 200% text: the form and the side column stay equal, and the Check form and answer card fit their column",
		async (width) => {
			await page.viewport(width, 900);
			document.documentElement.style.setProperty("font-size", "200%", "important");
			const root = await open({ scenario: "stale" });
			await page.getByLabelText("Amount").fill("40");
			await page.getByLabelText("What is it?").fill("shoes");
			await page.getByRole("button", { name: "Check" }).click();
			await expect.element(page.getByRole("link", { name: "Text Gomez" })).toBeVisible();
			const form = rect(root, ".spend-form:not(.spend-move)");
			const move = rect(root, ".spend-move");
			const answer = rect(root, ".spend-result");
			// Two equal columns, side by side, the left one starting where the strip and Envelopes start.
			expect(Math.abs(form.width - move.width)).toBeLessThan(2);
			expect(form.right).toBeLessThanOrEqual(move.left);
			expect(Math.round(form.left)).toBe(Math.round(rect(root, ".spend-envelopes-card").left));
			expect(Math.round(move.right)).toBe(Math.round(rect(root, ".spend-envelopes-card").right));
			// The answer card sits in the form's column, as wide as it, under it.
			expect(answer.left).toBeGreaterThanOrEqual(form.left - 0.5);
			expect(answer.right).toBeLessThanOrEqual(form.right + 0.5);
			// Every field and button in both cards stays inside its card, and nothing makes the page scroll sideways.
			for (const card of [".spend-form:not(.spend-move)", ".spend-result", ".spend-move"]) {
				const box = rect(root, card);
				for (const el of root.querySelectorAll(`${card} input, ${card} select, ${card} button, ${card} a`)) {
					const r = el.getBoundingClientRect();
					if (r.width === 0) continue;
					expect(r.left, `${card} ${el.tagName}`).toBeGreaterThanOrEqual(box.left - 0.5);
					expect(r.right, `${card} ${el.tagName}`).toBeLessThanOrEqual(box.right + 0.5);
				}
			}
			expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		},
	);
});
