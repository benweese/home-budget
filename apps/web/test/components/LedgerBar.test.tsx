import { afterEach, describe, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { mount, unmountAll } from "./render.tsx";

// The Lynx Ledger's week bar (Last week, the range, Next week, Back to today, and the day picker with its Show button):
// from 60rem every part sits on ONE bottom edge, the bottom of the date box. These are real layout measurements in
// Chromium (the CSS text is checked in `ledger-css.test.ts`).

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

async function open(scenario?: "red") {
	const root = mount(
		<LedgerPage
			source={createMockDataSource({ as: "admin", ...(scenario === undefined ? {} : { scenario }) })}
		/>,
	);
	// The app's own side gutters (the shell sets them; the bare mount has none), so a phone's bar is as wide as it is for real.
	if (window.innerWidth < 960) root.style.paddingInline = "min(1rem, 4vw)";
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

/** The narrow bar's three buttons, left to right as drawn. */
const narrowButtons = (root: HTMLElement): DOMRect[] =>
	[...root.querySelectorAll(".ledger-nav-narrow button")].map((b) => b.getBoundingClientRect());
const stopsInside = (width: number, ...parts: DOMRect[]) => {
	for (const r of parts) {
		expect(r.left).toBeGreaterThanOrEqual(-0.5);
		expect(r.right).toBeLessThanOrEqual(width + 0.5);
	}
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
};
/** Moves off today, so the buttons read Day before / Today / Day after (the longest words they ever carry). */
async function goToTomorrow() {
	await userEvent.click(page.getByRole("button", { name: "Tomorrow" }));
	await expect.element(page.getByRole("button", { name: "Day before" })).toBeVisible();
}

describe("on a phone the day buttons stay in ONE row of three equal columns", () => {
	// 375 and 390 are the iPhones' common widths, 430 the big one, 414 the test default.
	test.each([360, 375, 390, 414, 430])(
		"at %ipx: Yesterday / Today / Tomorrow, then Day before / Today / Day after, never one under the others",
		async (width) => {
			await page.viewport(width, 844);
			const root = await open();
			for (const move of [false, true]) {
				if (move) await goToTomorrow();
				const [before, today, after] = narrowButtons(root);
				if (before === undefined || today === undefined || after === undefined) throw new Error("no buttons");
				expect(Math.abs(before.top - today.top)).toBeLessThan(0.5);
				expect(Math.abs(today.top - after.top)).toBeLessThan(0.5);
				expect(before.right).toBeLessThanOrEqual(today.left);
				expect(today.right).toBeLessThanOrEqual(after.left);
				expect(Math.abs(before.width - today.width)).toBeLessThan(1);
				expect(Math.abs(today.width - after.width)).toBeLessThan(1);
				expect(before.height).toBeGreaterThanOrEqual(44);
				expect(Math.abs(before.height - today.height)).toBeLessThan(1);
				expect(Math.abs(today.height - after.height)).toBeLessThan(1);
				stopsInside(width, before, today, after);
			}
		},
	);

	test("at 390px the three buttons use the whole bar's width", async () => {
		await page.viewport(390, 844);
		const root = await open();
		const [before, , after] = narrowButtons(root);
		const nav = rect(root, ".ledger-nav");
		expect(Math.abs((before?.left ?? 0) - nav.left)).toBeLessThan(1);
		expect(Math.abs((after?.right ?? 0) - nav.right)).toBeLessThan(1);
	});

	test.each([
		["320px", 320, "100%"],
		["390px at 150% text", 390, "150%"],
		["430px at 200% text", 430, "200%"],
	])(
		"at %s (too tight for three): the buttons stack, one full-width button each, and no word is broken in two",
		async (_name, width, size) => {
			await page.viewport(width, 844);
			document.documentElement.style.setProperty("font-size", size, "important");
			const root = await open();
			await goToTomorrow();
			const buttons = narrowButtons(root);
			expect(buttons).toHaveLength(3);
			const nav = rect(root, ".ledger-nav");
			buttons.forEach((r, i) => {
				expect(Math.abs(r.left - nav.left), `button ${String(i)} left`).toBeLessThan(1);
				expect(Math.abs(r.right - nav.right), `button ${String(i)} right`).toBeLessThan(1);
				const above = buttons[i - 1];
				if (above !== undefined)
					expect(r.top, `button ${String(i)} is under the one before`).toBeGreaterThan(above.bottom - 0.5);
			});
			// Each label is on one line: a tall button here would be a word broken across lines.
			const first = buttons[0];
			for (const r of buttons) expect(Math.abs(r.height - (first?.height ?? 0))).toBeLessThan(1);
			stopsInside(width, ...buttons);
		},
	);
});

describe("on a phone the day picker's button is level with its date box", () => {
	test.each([375, 390, 430])(
		"at %ipx: the label is above, and Show this day sits on the date box's row",
		async (width) => {
			await page.viewport(width, 844);
			const root = await open();
			const label = rect(root, ".ledger-pick label");
			const input = rect(root, ".ledger-pick input");
			const show = rect(root, ".ledger-pick button");
			expect(label.bottom).toBeLessThanOrEqual(input.top + 0.5);
			expect(Math.abs(show.top - input.top)).toBeLessThan(0.5);
			expect(Math.abs(show.bottom - input.bottom)).toBeLessThan(0.5);
			expect(input.right).toBeLessThanOrEqual(show.left);
			expect(show.height).toBeGreaterThanOrEqual(44);
			stopsInside(width, input, show);
		},
	);

	test("at 390px with no error, the picker ends at the box: the empty error line adds no space", async () => {
		await page.viewport(390, 844);
		const root = await open();
		const form = rect(root, ".ledger-pick");
		expect(Math.abs(form.bottom - rect(root, ".ledger-pick input").bottom)).toBeLessThan(1);
	});

	test("at 390px a bad day keeps the button level with the box, and the error is under both", async () => {
		await page.viewport(390, 844);
		const root = await open();
		await page.getByLabelText("Pick a day").fill("2030-01-01");
		await userEvent.click(page.getByRole("button", { name: "Show this day" }));
		await expect.element(page.getByText(/^Pick a day from /)).toBeVisible();
		const input = rect(root, ".ledger-pick input");
		const show = rect(root, ".ledger-pick button");
		const error = rect(root, ".ledger-pick .hb-error-text");
		expect(Math.abs(show.top - input.top)).toBeLessThan(0.5);
		expect(Math.abs(show.bottom - input.bottom)).toBeLessThan(0.5);
		expect(error.top).toBeGreaterThanOrEqual(Math.max(input.bottom, show.bottom) - 0.5);
		expect(error.left).toBeLessThanOrEqual(input.left + 1);
	});

	test.each([
		["320px at 150% text", 320, "150%"],
		["390px at 200% text", 390, "200%"],
	])(
		"at %s (too tight to share a row): the button drops under the box, same left and right edges",
		async (_name, width, size) => {
			await page.viewport(width, 844);
			document.documentElement.style.setProperty("font-size", size, "important");
			const root = await open();
			const input = rect(root, ".ledger-pick input");
			const show = rect(root, ".ledger-pick button");
			expect(show.top).toBeGreaterThan(input.bottom);
			expect(Math.abs(show.left - input.left)).toBeLessThan(1);
			expect(Math.abs(show.right - input.right)).toBeLessThan(1);
			stopsInside(width, input, show);
		},
	);
});

describe("on a phone 'Lowest day ahead' puts its label on its own line, then the amount and the day", () => {
	/** The three parts of the line, as drawn. */
	const parts = (root: HTMLElement) => ({
		label: rect(root, ".ledger-lowest-label"),
		amount: rect(root, ".ledger-lowest-amount"),
		day: rect(root, ".ledger-lowest-day"),
	});

	test.each([320, 390, 430])("at %ipx: label first, the amount and the day under it", async (width) => {
		await page.viewport(width, 844);
		const root = await open();
		const { label, amount, day } = parts(root);
		expect(amount.top).toBeGreaterThanOrEqual(label.bottom - 0.5);
		expect(day.top).toBeGreaterThanOrEqual(label.bottom - 0.5);
		expect(root.querySelector(".ledger-lowest")?.textContent).toBe("Lowest day ahead: $364.95 on Mon Dec 14");
	});

	test("at 390px the amount and the day share the second line", async () => {
		await page.viewport(390, 844);
		const root = await open();
		const { amount, day } = parts(root);
		expect(Math.abs(amount.top - day.top)).toBeLessThan(1);
	});

	test("at 320px and 200% text the line breaks between the amount and the day, never inside either", async () => {
		await page.viewport(320, 844);
		document.documentElement.style.setProperty("font-size", "200%", "important");
		const root = await open();
		const { label, amount, day } = parts(root);
		const line = Number.parseFloat(getComputedStyle(root.querySelector(".ledger-lowest") ?? root).lineHeight);
		expect(amount.height).toBeLessThan(line * 1.5);
		expect(day.height).toBeLessThan(line * 1.5);
		expect(amount.top).toBeGreaterThanOrEqual(label.bottom - 0.5);
		expect(day.top).toBeGreaterThanOrEqual(amount.top);
	});

	test("at 390px a negative lowest day keeps its minus and its day whole, under the label", async () => {
		await page.viewport(390, 844);
		const root = await open("red");
		const { label, amount, day } = parts(root);
		expect(root.querySelector(".ledger-lowest-amount")?.textContent).toMatch(/^\u2212minus \$/);
		expect(amount.top).toBeGreaterThanOrEqual(label.bottom - 0.5);
		expect(Math.abs(amount.top - day.top)).toBeLessThan(1);
	});

	test.each(["300%", "310%"])(
		"at 320px and %s text the amount and the day wrap inside the card, never past the screen (a good and a negative day)",
		async (size) => {
			for (const scenario of [undefined, "red"] as const) {
				await page.viewport(320, 844);
				document.documentElement.style.setProperty("font-size", size, "important");
				const root = await open(scenario);
				const card = rect(root, ".ledger-checking");
				const lineBox = rect(root, ".ledger-lowest");
				const line = root.querySelector(".ledger-lowest");
				if (line === null) throw new Error("no lowest line");
				const range = document.createRange();
				range.selectNodeContents(line);
				for (const box of [
					...range.getClientRects(),
					rect(root, ".ledger-lowest-amount"),
					rect(root, ".ledger-lowest-day"),
				]) {
					expect(box.right, `${size} ${scenario ?? "good"}`).toBeLessThanOrEqual(lineBox.right + 0.5);
					expect(box.left).toBeGreaterThanOrEqual(lineBox.left - 0.5);
				}
				expect(card.right).toBeLessThanOrEqual(document.documentElement.clientWidth + 0.5);
				expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
					document.documentElement.clientWidth + 1,
				);
				// Wrapped, not squeezed: the words are all still there.
				// Wrapped inside their own box, not squeezed or clipped: each part's words fit its box, and are all still there.
				for (const part of root.querySelectorAll(".ledger-lowest-part")) {
					expect(part.scrollWidth).toBeLessThanOrEqual(part.clientWidth + 1);
					expect(part.getBoundingClientRect().height).toBeGreaterThan(0);
				}
				expect(line.textContent).toContain("Lowest day ahead:");
				unmountAll();
			}
		},
	);

	test.each([960, 1280])("at %ipx (not a phone) it stays one line, as it was", async (width) => {
		await page.viewport(width, 900);
		const root = await open();
		const { label, amount, day } = parts(root);
		expect(Math.abs(amount.top - label.top)).toBeLessThan(1);
		expect(Math.abs(day.top - label.top)).toBeLessThan(1);
	});
});
