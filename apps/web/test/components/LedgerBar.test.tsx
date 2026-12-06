import { afterEach, describe, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { mount } from "./render.tsx";

// The Lynx Ledger's week bar (Last week, the range, Next week, Back to today, and the day picker with its Show button):
// from 60rem every part sits on ONE bottom edge, the bottom of the date box. These are real layout measurements in
// Chromium (the CSS text is checked in `ledger-css.test.ts`).

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

async function open() {
	const root = mount(<LedgerPage source={createMockDataSource({ as: "admin" })} />);
	await expect.element(page.getByRole("button", { name: "Add a transaction" })).toBeVisible();
	return root;
}

const rect = (root: HTMLElement, selector: string): DOMRect => {
	const el = root.querySelector(selector);
	if (el === null) throw new Error(`no ${selector}`);
	return el.getBoundingClientRect();
};
/** One of the wide bar's buttons, by its words. */
const wideButton = (root: HTMLElement, words: string): DOMRect => {
	const el = [...root.querySelectorAll(".ledger-nav-wide button")].find((b) => b.textContent.includes(words));
	if (el === undefined) throw new Error(`no "${words}" button`);
	return el.getBoundingClientRect();
};
/** The bottom edges of every part of the wide bar, as the person sees them. */
const bottoms = (root: HTMLElement) => ({
	lastWeek: wideButton(root, "Last week").bottom,
	nextWeek: wideButton(root, "Next week").bottom,
	today: wideButton(root, "Back to today").bottom,
	show: rect(root, ".ledger-pick button").bottom,
	date: rect(root, ".ledger-pick input").bottom,
});
const middle = (r: DOMRect): number => (r.top + r.bottom) / 2;

describe("from 60rem the week bar sits on one bottom edge", () => {
	// 960px is exactly 60rem (where the bar changes), 1280 and 1440 are the desktop widths the page is checked at.
	test.each([960, 1280, 1440])(
		"at %ipx: the week buttons, Back to today and Show this day end where the date box ends",
		async (width) => {
			await page.viewport(width, 900);
			const root = await open();
			const edge = rect(root, ".ledger-pick input").bottom;
			for (const [part, bottom] of Object.entries(bottoms(root))) {
				expect(
					Math.abs(bottom - edge),
					`${part} is ${String(bottom - edge)}px off the date box's bottom edge`,
				).toBeLessThan(0.5);
			}
		},
	);

	test.each([960, 1280, 1440])(
		"at %ipx: the range sits level with the buttons, and the buttons sit in the date box's row, not up beside its label",
		async (width) => {
			await page.viewport(width, 900);
			const root = await open();
			const buttons = wideButton(root, "Last week");
			expect(Math.abs(middle(rect(root, ".ledger-range")) - middle(buttons))).toBeLessThan(1);
			// The date box has its label above it, so it is the tallest part: the bar's top is the label's, and the buttons start below it.
			const label = rect(root, ".ledger-pick label");
			expect(label.top).toBeLessThan(buttons.top);
			expect(buttons.top).toBeGreaterThanOrEqual(rect(root, ".ledger-pick input").top - 0.5);
		},
	);

	test("at 1280px: Back to today (unavailable on today, drawn quietly) is the same box as the other buttons", async () => {
		await page.viewport(1280, 900);
		const root = await open();
		const today = wideButton(root, "Back to today");
		const last = wideButton(root, "Last week");
		expect(today.height).toBe(last.height);
		expect(root.querySelector(".ledger-nav-wide button[aria-disabled='true']")?.textContent).toContain(
			"Back to today",
		);
	});

	test("at 1280px: a bad day on the picker keeps the whole bar on ONE edge, the field's, error line included", async () => {
		await page.viewport(1280, 900);
		const root = await open();
		await page.getByLabelText("Pick a day").fill("2030-01-01");
		await userEvent.click(page.getByRole("button", { name: "Show this day" }));
		await expect.element(page.getByText(/^Pick a day from /)).toBeVisible();
		const edge = rect(root, ".ledger-pick .hb-field").bottom;
		// The error is a line under the date box, so the shared edge moves down to its bottom for every part together.
		expect(edge).toBeGreaterThan(rect(root, ".ledger-pick input").bottom + 8);
		const { date, ...parts } = bottoms(root);
		expect(date).toBeLessThan(edge);
		for (const [part, bottom] of Object.entries(parts)) {
			expect(
				Math.abs(bottom - edge),
				`${part} is ${String(bottom - edge)}px off the shared edge`,
			).toBeLessThan(0.5);
		}
	});

	test("at 1280px and 200% text: nothing runs off the screen sideways, and Show this day still ends where the date box does", async () => {
		await page.viewport(1280, 900);
		document.documentElement.style.setProperty("font-size", "200%", "important");
		const root = await open();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		for (const part of [".ledger-nav", ".ledger-pick", ".ledger-pick button", ".ledger-pick input"]) {
			expect(rect(root, part).right, part).toBeLessThanOrEqual(document.documentElement.clientWidth + 0.5);
		}
		expect(
			Math.abs(rect(root, ".ledger-pick button").bottom - rect(root, ".ledger-pick input").bottom),
		).toBeLessThan(0.5);
	});
});

describe("on a phone the bar is the narrow one", () => {
	test("at 390px: only the narrow buttons show, in one row, and the picker is under or beside them inside the screen", async () => {
		await page.viewport(390, 844);
		const root = await open();
		const wideShown = getComputedStyle(root.querySelector(".ledger-nav-wide") ?? root).display;
		expect(wideShown).toBe("none");
		const narrow = [...root.querySelectorAll(".ledger-nav-narrow button")].map((b) =>
			b.getBoundingClientRect(),
		);
		expect(narrow.map((r) => r.width > 0)).toEqual([true, true, true]);
		expect(new Set(narrow.map((r) => Math.round(r.top))).size).toBe(1);
		for (const r of [...narrow, rect(root, ".ledger-pick input"), rect(root, ".ledger-pick button")]) {
			expect(r.left).toBeGreaterThanOrEqual(0);
			expect(r.right).toBeLessThanOrEqual(390.5);
		}
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	});
});
