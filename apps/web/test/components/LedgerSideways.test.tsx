import { afterEach, describe, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { mount } from "./render.tsx";

// The Lynx Ledger never scrolls sideways: not at 320px (the WCAG reflow width), not at 402px (the target phone), and not
// at 200%, 300% or the largest (310%) text, on the page as it opens and with each of its panels open (Add a transaction, Danger zone, and the
// admin's Find and fix with its list of lines). Real layout in Chromium; the widest element is named when one sticks out.

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

// 310% is the app's largest text size (the one `npm run app:a11y` and the e2e specs use): a few words and amounts only break there.
const SIZES = ["100%", "200%", "300%", "310%"] as const;
const WIDTHS = [320, 402] as const;

/** The elements of `root` whose right edge is past the screen's, widest reach first, as a short readable list. */
function stickingOut(root: HTMLElement): string {
	const edge = document.documentElement.clientWidth;
	return [...root.querySelectorAll("*")]
		.map((el) => ({ el, right: el.getBoundingClientRect().right }))
		.filter(({ right }) => right > edge + 0.5)
		.sort((a, b) => b.right - a.right)
		.slice(0, 4)
		.map(
			({ el, right }) => `${el.tagName.toLowerCase()}.${el.className} ends at ${String(Math.round(right))}px`,
		)
		.join("; ");
}

function expectNoSidewaysScroll(root: HTMLElement, where: string): void {
	const edge = document.documentElement.clientWidth;
	expect(
		document.documentElement.scrollWidth,
		`${where}: the page is wider than the screen (${stickingOut(root)})`,
	).toBeLessThanOrEqual(edge);
}

async function open(width: number, size: string, scenario?: "red") {
	await page.viewport(width, 844);
	document.documentElement.style.setProperty("font-size", size, "important");
	const root = mount(
		<LedgerPage
			source={createMockDataSource({ as: "admin", ...(scenario === undefined ? {} : { scenario }) })}
		/>,
	);
	// The app's own side gutters (the shell sets them; the bare mount has none).
	root.style.paddingInline = "var(--hb-gutter)";
	await expect.element(page.getByRole("button", { name: "Add a transaction" })).toBeVisible();
	return root;
}

describe.each(WIDTHS)("at %ipx", (width) => {
	test.each(SIZES)("and %s text the Ledger, as it opens, does not scroll sideways", async (size) => {
		const root = await open(width, size);
		expectNoSidewaysScroll(root, `${String(width)}px ${size}`);
	});

	test.each(SIZES)(
		"and %s text the Ledger with a bad day below zero does not scroll sideways",
		async (size) => {
			const root = await open(width, size, "red");
			expectNoSidewaysScroll(root, `${String(width)}px ${size}, red`);
		},
	);

	test.each(SIZES)(
		"and %s text Add a transaction and Danger zone open do not scroll sideways",
		async (size) => {
			const root = await open(width, size);
			await userEvent.click(page.getByRole("button", { name: "Add a transaction" }));
			await expect.element(page.getByRole("heading", { name: /Add a transaction/ })).toBeVisible();
			expectNoSidewaysScroll(root, `${String(width)}px ${size}, Add a transaction`);
			await userEvent.click(page.getByRole("button", { name: /Danger zone/ }));
			expectNoSidewaysScroll(root, `${String(width)}px ${size}, Danger zone`);
		},
	);

	test.each(SIZES)(
		"and %s text Find and fix, with its lines listed, does not scroll sideways",
		async (size) => {
			const root = await open(width, size);
			await userEvent.click(page.getByRole("button", { name: "Find and fix" }));
			await expect.element(page.getByRole("heading", { name: /lines? found/ })).toBeVisible();
			// The lines are the point: each one has its checkbox, its words and its amount.
			expect(root.querySelectorAll(".find-row").length).toBeGreaterThan(3);
			expectNoSidewaysScroll(root, `${String(width)}px ${size}, Find and fix`);
		},
	);

	test.each(["300%", "310%"] as const)(
		"and %s text every day of the next fortnight, one after the other, does not scroll sideways",
		async (size) => {
			const root = await open(width, size);
			// A phone shows one day: walk ahead a day at a time so every kind of day (money in, money out, a day under the cushion)
			// has been on screen at this width and size.
			for (let day = 0; day < 14; day += 1) {
				expectNoSidewaysScroll(root, `${String(width)}px ${size}, day ${String(day)}`);
				await userEvent.click(page.getByRole("button", { name: /^(Tomorrow|Day after)/ }).first());
			}
		},
	);

	test.each(["100%", "200%"] as const)(
		"and %s text each amount in Find and fix stays whole on one line (it only breaks as a last resort at 300%)",
		async (size) => {
			const root = await open(width, size);
			await userEvent.click(page.getByRole("button", { name: "Find and fix" }));
			await expect.element(page.getByRole("heading", { name: /lines? found/ })).toBeVisible();
			for (const amount of root.querySelectorAll(".find-amount")) {
				const range = document.createRange();
				range.selectNodeContents(amount);
				const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
				expect(lines.size, `${amount.textContent} at ${String(width)}px ${size}`).toBe(1);
			}
		},
	);
});
