import { afterEach, describe, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { mount } from "./render.tsx";

// The second pair of day buttons under the days (an arrow and the words "Previous day" / "Next day"; on a wide screen
// "Previous 5 days" / "Next 5 days"), so a phone can page days without going back to the top. Real layout in Chromium; the
// CSS text is checked in `ledger-css.test.ts`.

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	window.scrollTo(0, 0);
	await page.viewport(414, 800);
});

async function open() {
	const root = mount(<LedgerPage source={createMockDataSource({ as: "admin" })} />);
	if (window.innerWidth < 960) root.style.paddingInline = "min(1rem, 4vw)";
	await expect.element(page.getByRole("button", { name: "Add a transaction" })).toBeVisible();
	return root;
}

const shown = (el: Element): boolean => getComputedStyle(el).display !== "none";
const shownDays = (root: HTMLElement) =>
	[...root.querySelectorAll(".ledger-day")].filter(shown).map((e) => e.querySelector("h2")?.textContent);
/** The bottom pair's buttons that are drawn (the other group is display: none), left to right. */
const bottomButtons = (root: HTMLElement): HTMLButtonElement[] =>
	[...root.querySelectorAll<HTMLButtonElement>(".ledger-bottom-nav button")].filter(
		(b) => b.offsetParent !== null,
	);
const bottomButton = (root: HTMLElement, words: string): HTMLButtonElement => {
	const found = bottomButtons(root).find((b) => b.textContent.trim() === words);
	if (found === undefined) throw new Error(`no "${words}" button`);
	return found;
};
const pickLimits = (root: HTMLElement) => {
	const input = root.querySelector(".ledger-pick input");
	return { min: input?.getAttribute("min") ?? "", max: input?.getAttribute("max") ?? "" };
};
const goToDay = async (root: HTMLElement, day: string) => {
	await page.getByLabelText("Pick a day").fill(day);
	await userEvent.click(page.getByRole("button", { name: "Show this day" }));
	await vi.waitFor(() => {
		expect(root.querySelector(".ledger-live")?.textContent).not.toBe("");
	});
};

describe("on a phone the pair is Previous day / Next day, under the day", () => {
	test("both are buttons named in words, after the last day, and only the day pair is drawn", async () => {
		const root = await open();
		await expect.element(page.getByRole("button", { name: "Previous day", exact: true })).toBeVisible();
		await expect.element(page.getByRole("button", { name: "Next day", exact: true })).toBeVisible();
		expect(page.getByRole("button", { name: "Previous 5 days" }).elements()).toHaveLength(0);
		expect(page.getByRole("button", { name: "Next 5 days" }).elements()).toHaveLength(0);
		expect(bottomButtons(root).map((b) => b.textContent.trim())).toEqual(["Previous day", "Next day"]);
		// The arrows are drawn, but the words are the name (the icon is hidden from a screen reader).
		for (const b of bottomButtons(root))
			expect(b.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
		const days = root.querySelector(".ledger-days");
		const bar = root.querySelector(".ledger-bottom-nav");
		expect(days !== null && bar !== null && days.compareDocumentPosition(bar)).toBe(
			Node.DOCUMENT_POSITION_FOLLOWING,
		);
	});

	test("the top bar's words still name one button each (the new pair can't make a name ambiguous)", async () => {
		await open();
		for (const name of ["Yesterday", "Today", "Tomorrow"]) {
			expect(page.getByRole("button", { name }).elements()).toHaveLength(1);
		}
		await userEvent.click(page.getByRole("button", { name: "Tomorrow" }));
		for (const name of ["Day before", "Day after"]) {
			await expect.element(page.getByRole("button", { name })).toBeVisible();
			expect(page.getByRole("button", { name }).elements()).toHaveLength(1);
		}
	});

	test("Next day shows the next day, says it, and keeps focus on the button (not the heading at the top)", async () => {
		const root = await open();
		const next = bottomButton(root, "Next day");
		next.scrollIntoView({ block: "center" });
		await userEvent.click(page.getByRole("button", { name: "Next day", exact: true }));
		await vi.waitFor(() => {
			expect(root.querySelector(".ledger-live")?.textContent).toContain("Fri Dec 4");
		});
		expect(shownDays(root)).toEqual(["Fri Dec 4"]);
		expect(document.activeElement).toBe(bottomButton(root, "Next day"));
		await userEvent.click(page.getByRole("button", { name: "Previous day", exact: true }));
		await vi.waitFor(() => {
			expect(shownDays(root)).toEqual(["Thu Dec 3"]);
		});
		expect(document.activeElement).toBe(bottomButton(root, "Previous day"));
		expect(root.querySelector(".ledger-live")?.textContent).toContain("Thu Dec 3");
	});

	test("the button stays where the finger was, even when the new day is taller or shorter", async () => {
		const root = await open();
		const heights: number[] = [];
		const tops: number[] = [];
		for (let i = 0; i < 4; i++) {
			const button = bottomButton(root, "Next day");
			if (i === 0) button.scrollIntoView({ block: "end" });
			const before = button.getBoundingClientRect().top;
			heights.push(root.querySelector(".ledger-days")?.getBoundingClientRect().height ?? 0);
			await userEvent.click(page.getByRole("button", { name: "Next day", exact: true }));
			const moved = i + 1;
			await vi.waitFor(() => {
				expect(root.querySelector(".ledger-live")?.textContent).toContain(String(3 + moved));
			});
			tops.push(bottomButton(root, "Next day").getBoundingClientRect().top - before);
		}
		// Days of different heights were crossed, and the button still did not move on the screen.
		expect(new Set(heights.map(Math.round)).size).toBeGreaterThan(1);
		for (const drift of tops) expect(Math.abs(drift)).toBeLessThan(1.5);
	});

	test("the top bar still puts focus on the day's heading", async () => {
		const root = await open();
		await userEvent.click(page.getByRole("button", { name: "Tomorrow" }));
		await vi.waitFor(() => {
			expect(document.activeElement?.tagName).toBe("H2");
		});
		expect(root.querySelector("h2:focus")?.textContent).toBe("Fri Dec 4");
	});

	test("on the last day Next day says why and does nothing, and stays focusable; Previous day still works", async () => {
		const root = await open();
		const { max } = pickLimits(root);
		await goToDay(root, max);
		const next = bottomButton(root, "Next day");
		expect(next.getAttribute("aria-disabled")).toBe("true");
		expect(next.disabled).toBe(false);
		const reason = root.querySelector(".ledger-bottom-nav .hb-button-reason");
		expect(reason?.textContent).toContain("The ledger ends");
		expect(next.getAttribute("aria-describedby")).toBe(reason?.id);
		const shownBefore = shownDays(root);
		next.focus();
		await userEvent.keyboard("{Enter}");
		expect(shownDays(root)).toEqual(shownBefore);
		expect(document.activeElement).toBe(next);
		expect(bottomButton(root, "Previous day").getAttribute("aria-disabled")).toBeNull();
		await userEvent.click(page.getByRole("button", { name: "Previous day", exact: true }));
		await vi.waitFor(() => {
			expect(shownDays(root)).not.toEqual(shownBefore);
		});
		expect(bottomButton(root, "Next day").getAttribute("aria-disabled")).toBeNull();
	});

	test("on the first day Previous day says why and does nothing", async () => {
		const root = await open();
		const { min } = pickLimits(root);
		await goToDay(root, min);
		const previous = bottomButton(root, "Previous day");
		expect(previous.getAttribute("aria-disabled")).toBe("true");
		expect(root.querySelector(".ledger-bottom-nav .hb-button-reason")?.textContent).toContain(
			"The ledger starts",
		);
		const shownBefore = shownDays(root);
		// (A press, not the test tool's click, which waits for a button that is enabled.)
		previous.click();
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(shownDays(root)).toEqual(shownBefore);
		expect(bottomButton(root, "Next day").getAttribute("aria-disabled")).toBeNull();
	});

	test("pressing pushes the last day's button out at the end: focus stays on it and its reason shows", async () => {
		const root = await open();
		const { max } = pickLimits(root);
		const last = new Date(`${max}T12:00:00Z`);
		last.setUTCDate(last.getUTCDate() - 1);
		await goToDay(root, last.toISOString().slice(0, 10));
		await userEvent.click(page.getByRole("button", { name: "Next day", exact: true }));
		await vi.waitFor(() => {
			expect(bottomButton(root, "Next day").getAttribute("aria-disabled")).toBe("true");
		});
		expect(document.activeElement).toBe(bottomButton(root, "Next day"));
	});
});

describe("each button is easy to hit and the pair never runs off the screen", () => {
	test.each([
		["402px", 402, "100%"],
		["320px", 320, "100%"],
		["390px at 200% text", 390, "200%"],
		["320px at 300% text", 320, "300%"],
	])(
		"at %s: 44px tall or more, inside the screen, no sideways scroll, words whole",
		async (_name, width, size) => {
			await page.viewport(width, 844);
			document.documentElement.style.setProperty("font-size", size, "important");
			const root = await open();
			const buttons = bottomButtons(root);
			expect(buttons).toHaveLength(2);
			const bar = root.querySelector(".ledger-bottom-nav")?.getBoundingClientRect();
			for (const b of buttons) {
				const r = b.getBoundingClientRect();
				expect(r.height).toBeGreaterThanOrEqual(44);
				expect(r.left).toBeGreaterThanOrEqual(-0.5);
				expect(r.right).toBeLessThanOrEqual(width + 0.5);
				expect(r.left).toBeGreaterThanOrEqual((bar?.left ?? 0) - 0.5);
				expect(r.right).toBeLessThanOrEqual((bar?.right ?? width) + 0.5);
				// One line of words (a tall button would be a word broken across lines) unless the text is large.
				expect(b.scrollWidth).toBeLessThanOrEqual(b.clientWidth + 1);
			}
			const [a, b] = buttons.map((x) => x.getBoundingClientRect());
			if (a === undefined || b === undefined) throw new Error("no buttons");
			// Side by side in two equal columns, or (when too tight) one over the other at full width.
			if (Math.abs(a.top - b.top) < 1) {
				expect(a.right).toBeLessThanOrEqual(b.left);
				expect(Math.abs(a.width - b.width)).toBeLessThan(1);
			} else {
				expect(b.top).toBeGreaterThanOrEqual(a.bottom - 0.5);
				expect(Math.abs(a.left - b.left)).toBeLessThan(1);
				expect(Math.abs(a.width - b.width)).toBeLessThan(1);
			}
			// The bar itself never scrolls sideways. (At 300% on 320px the page's "Lowest day ahead" day, kept whole on one line,
			// is wider than the screen: that is not this bar's, so the page's own width is only held at the other sizes.)
			const barBox = root.querySelector(".ledger-bottom-nav");
			expect(barBox?.scrollWidth ?? 0).toBeLessThanOrEqual((barBox?.clientWidth ?? 0) + 1);
			if (size !== "300%") {
				expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
					document.documentElement.clientWidth,
				);
			}
		},
	);

	test("with the reason showing the pair still stays inside the screen at 320px and 300% text", async () => {
		await page.viewport(320, 844);
		document.documentElement.style.setProperty("font-size", "300%", "important");
		const root = await open();
		await goToDay(root, pickLimits(root).max);
		for (const b of bottomButtons(root)) {
			expect(b.getBoundingClientRect().right).toBeLessThanOrEqual(320.5);
		}
		const reason = root.querySelector(".ledger-bottom-nav .hb-button-reason")?.getBoundingClientRect();
		expect(reason?.right).toBeLessThanOrEqual(320.5);
		const barBox = root.querySelector(".ledger-bottom-nav");
		expect(barBox?.scrollWidth ?? 0).toBeLessThanOrEqual((barBox?.clientWidth ?? 0) + 1);
	});
});

describe("on a wide screen the pair moves the five days on show", () => {
	test("Previous 5 days / Next 5 days are drawn, the one-day pair is not, and the top bar's names stay single", async () => {
		await page.viewport(1280, 900);
		const root = await open();
		await vi.waitFor(() => {
			expect(shownDays(root).length).toBe(5);
		});
		expect(bottomButtons(root).map((b) => b.textContent.trim())).toEqual(["Previous 5 days", "Next 5 days"]);
		expect(page.getByRole("button", { name: "Previous day" }).elements()).toHaveLength(0);
		for (const name of ["Last week", "Next week", "Back to today"]) {
			expect(page.getByRole("button", { name }).elements()).toHaveLength(1);
		}
	});

	test("Next 5 days shows the next five days, keeps focus on the button, and says the day in focus", async () => {
		await page.viewport(1280, 900);
		const root = await open();
		await vi.waitFor(() => {
			expect(shownDays(root).length).toBe(5);
		});
		await userEvent.click(page.getByRole("button", { name: "Next 5 days", exact: true }));
		await vi.waitFor(() => {
			expect(shownDays(root)).toEqual(["Sun Dec 6", "Mon Dec 7", "Tue Dec 8", "Wed Dec 9", "Thu Dec 10"]);
		});
		expect(document.activeElement).toBe(bottomButton(root, "Next 5 days"));
		expect(root.querySelector(".ledger-live")?.textContent).toContain("Tue Dec 8");
		await userEvent.click(page.getByRole("button", { name: "Previous 5 days", exact: true }));
		await vi.waitFor(() => {
			expect(shownDays(root)).toEqual(["Tue Dec 1", "Wed Dec 2", "Thu Dec 3", "Fri Dec 4", "Sat Dec 5"]);
		});
		expect(document.activeElement).toBe(bottomButton(root, "Previous 5 days"));
	});

	test("at the ends the button says why, as the top bar's does", async () => {
		await page.viewport(1280, 900);
		const root = await open();
		await vi.waitFor(() => {
			expect(shownDays(root).length).toBe(5);
		});
		await goToDay(root, pickLimits(root).max);
		const next = bottomButton(root, "Next 5 days");
		expect(next.getAttribute("aria-disabled")).toBe("true");
		expect(root.querySelector(".ledger-bottom-nav .hb-button-reason")?.textContent).toContain(
			"The ledger ends",
		);
		await goToDay(root, pickLimits(root).min);
		const previous = bottomButton(root, "Previous 5 days");
		expect(previous.getAttribute("aria-disabled")).toBe("true");
		expect(root.querySelector(".ledger-bottom-nav .hb-button-reason")?.textContent).toContain(
			"The ledger starts",
		);
	});

	test("both buttons are 44px tall, side by side and inside the screen", async () => {
		await page.viewport(1280, 900);
		const root = await open();
		await vi.waitFor(() => {
			expect(shownDays(root).length).toBe(5);
		});
		const [a, b] = bottomButtons(root).map((x) => x.getBoundingClientRect());
		if (a === undefined || b === undefined) throw new Error("no buttons");
		expect(a.height).toBeGreaterThanOrEqual(44);
		expect(Math.abs(a.top - b.top)).toBeLessThan(1);
		expect(a.right).toBeLessThanOrEqual(b.left);
		expect(b.right).toBeLessThanOrEqual(1280);
	});
});
