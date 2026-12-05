import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ARRANGE_WORDS } from "@home-budget/core";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { DashboardPage } from "../../src/pages/dashboard/DashboardPage.tsx";
import { mount } from "./render.tsx";

// Rearranging the dashboard's cards: a bar to drag by, Move up / Move down buttons, Shift and an arrow, a way back.

afterEach(async () => {
	await page.viewport(414, 800);
});

async function open(width = 1280) {
	await page.viewport(width, width > 800 ? 3200 : 1000);
	const source = createMockDataSource({ as: "admin" });
	const root = mount(<DashboardPage source={source} />);
	await expect.element(page.getByRole("button", { name: ARRANGE_WORDS.open })).toBeVisible();
	return { root, source };
}

/** The ids of the cards in the order they are drawn. */
const cardsOf = (root: HTMLElement): string[] =>
	[...root.querySelectorAll<HTMLElement>(".dash-grid-widgets > .dash-w")].map(
		(w) =>
			[...w.classList]
				.find(
					(c) =>
						c.startsWith("dash-w--") && !["dash-w--arranging", "dash-w--held", "dash-w--drop"].includes(c),
				)
				?.slice(8) ?? "",
	);
const barOf = (root: HTMLElement, id: string): HTMLElement => {
	const bar = root.querySelector<HTMLElement>(`[data-arrange-bar="${id}"]`);
	if (bar === null) throw new Error(`no bar for ${id}`);
	return bar;
};

test("nothing is draggable and no bars show until the switch is on", async () => {
	const { root } = await open();
	expect(root.querySelector("[data-arrange-bar]")).toBeNull();
	expect(root.querySelector(".dash-arrange-hint")).toBeNull();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await expect.element(page.getByRole("button", { name: ARRANGE_WORDS.done })).toBeVisible();
	expect(root.querySelector(".dash-arrange-hint")?.textContent).toBe(ARRANGE_WORDS.hint);
	// A bar for every card that moves (all eight on a wide screen), each draggable.
	expect(root.querySelectorAll("[data-arrange-bar]")).toHaveLength(8);
	expect(barOf(root, "savings").draggable).toBe(true);
	// Done takes them away again.
	await page.getByRole("button", { name: ARRANGE_WORDS.done }).click();
	expect(root.querySelector("[data-arrange-bar]")).toBeNull();
});

test("the bar names the card and where it sits, and its buttons are named for the card", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	const bar = barOf(root, "savings");
	expect(bar.getAttribute("role")).toBe("group");
	expect(bar.getAttribute("aria-label")).toMatch(/^Savings, \d of 8$/);
	await expect.element(page.getByRole("button", { name: "Move up, Savings" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Move down, Savings" })).toBeVisible();
});

test("Move up and Move down move the card, say so, and keep focus on the button", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	const before = cardsOf(root);
	await page.getByRole("button", { name: "Move up, Balance chart" }).click();
	await vi.waitFor(() => {
		expect(cardsOf(root).indexOf("chart")).toBe(before.indexOf("chart") - 1);
	});
	await expect
		.element(page.getByText(/^Moved Balance chart up\. It is now \d of 8\.$/).first())
		.toBeVisible();
	await vi.waitFor(() => {
		expect(document.activeElement?.getAttribute("aria-label")).toBe("Move up, Balance chart");
	});
	await page.getByRole("button", { name: "Move down, Balance chart" }).click();
	await vi.waitFor(() => {
		expect(cardsOf(root)).toEqual(before);
	});
	await vi.waitFor(() => {
		expect(document.activeElement?.getAttribute("aria-label")).toBe("Move down, Balance chart");
	});
});

test("Shift with the up or down arrow on a button moves the card too, once however long it is held", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	const before = cardsOf(root);
	const button = page.getByRole("button", { name: "Move up, Balance chart" });
	await button.click();
	await vi.waitFor(() => {
		expect(cardsOf(root).indexOf("chart")).toBe(before.indexOf("chart") - 1);
	});
	await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");
	await vi.waitFor(() => {
		expect(cardsOf(root)).toEqual(before);
	});
	// Focus stays on the button that had it, not the one for the direction pressed.
	await vi.waitFor(() => {
		expect(document.activeElement?.getAttribute("aria-label")).toBe("Move up, Balance chart");
	});
	// A key held down repeats: only the first press counts.
	const target = barOf(root, "chart").querySelector("button");
	target?.dispatchEvent(
		new KeyboardEvent("keydown", {
			key: "ArrowUp",
			shiftKey: true,
			repeat: true,
			bubbles: true,
			cancelable: true,
		}),
	);
	await new Promise((r) => setTimeout(r, 50));
	expect(cardsOf(root)).toEqual(before);
});

test("the first card can't go up and the last can't go down: it says so", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	const cards = cardsOf(root);
	const first = cards.at(0);
	if (first === undefined) throw new Error("no cards");
	await page.getByRole("button", { name: /^Move up, Verdict$/ }).click();
	await expect.element(page.getByText("Verdict is already first.").first()).toBeVisible();
	expect(cardsOf(root)).toEqual(cards);
	await page.getByRole("button", { name: /^Move down, Add a charge$/ }).click();
	await expect.element(page.getByText("Add a charge is already last.").first()).toBeVisible();
});

test("dragging a card by its bar onto another card puts it there and saves it for the next visit", async () => {
	const { root, source } = await open();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	const before = cardsOf(root);
	await userEvent.dragAndDrop(barOf(root, "add-charge"), barOf(root, "tiles"));
	await vi.waitFor(() => {
		expect(cardsOf(root).indexOf("add-charge")).toBe(before.indexOf("tiles"));
	});
	await expect.element(page.getByText(/^Moved Add a charge up\./).first()).toBeVisible();
	// A second visit finds the same order.
	root.remove();
	const again = mount(<DashboardPage source={source} />);
	await expect.element(page.getByRole("button", { name: ARRANGE_WORDS.open })).toBeVisible();
	expect(cardsOf(again).indexOf("add-charge")).toBe(before.indexOf("tiles"));
});

test("a card shows an outline while another is held over it, and loses it when the drag ends", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	const bar = barOf(root, "tiles");
	const slot = bar.closest<HTMLElement>(".dash-w");
	const over = barOf(root, "chart").closest<HTMLElement>(".dash-w");
	if (slot === null || over === null) throw new Error("no cards");
	const transfer = new DataTransfer();
	bar.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: transfer }));
	await vi.waitFor(() => {
		expect(slot.classList.contains("dash-w--held")).toBe(true);
	});
	over.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer }));
	await vi.waitFor(() => {
		expect(over.classList.contains("dash-w--drop")).toBe(true);
	});
	// Over itself it takes nothing.
	const own = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer });
	slot.dispatchEvent(own);
	expect(own.defaultPrevented).toBe(false);
	bar.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: transfer }));
	await vi.waitFor(() => {
		expect(slot.classList.contains("dash-w--held")).toBe(false);
		expect(over.classList.contains("dash-w--drop")).toBe(false);
	});
});

test("Back to the usual order is off until something has moved, then puts every card back", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	const usual = cardsOf(root);
	expect(
		page.getByRole("button", { name: ARRANGE_WORDS.reset }).element().getAttribute("aria-disabled"),
	).toBe("true");
	await expect.element(page.getByText("Already in the usual order.")).toBeVisible();
	await page.getByRole("button", { name: "Move up, Balance chart" }).click();
	await vi.waitFor(() => {
		expect(cardsOf(root)).not.toEqual(usual);
	});
	await page.getByRole("button", { name: ARRANGE_WORDS.reset }).click();
	await vi.waitFor(() => {
		expect(cardsOf(root)).toEqual(usual);
	});
	await expect.element(page.getByText(ARRANGE_WORDS.resetDone).first()).toBeVisible();
});

test("on a phone the cards that only show on a wide screen get no bar", async () => {
	const { root } = await open(414);
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	expect(root.querySelector('[data-arrange-bar="savings"]')).not.toBeNull();
	expect(root.querySelector('[data-arrange-bar="owed-to-family"]')).toBeNull();
	expect(barOf(root, "savings").getAttribute("aria-label")).toMatch(/^Savings, \d of 7$/);
});

test("at the largest text on a phone nothing sticks out sideways, bars and all", async () => {
	await page.viewport(390, 844);
	document.documentElement.style.fontSize = "310%";
	try {
		const { root } = await open(390);
		await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
		await new Promise((r) => setTimeout(r, 200));
		const out = [...root.querySelectorAll("*")]
			.map((el) => ({ el, right: el.getBoundingClientRect().right, width: el.getBoundingClientRect().width }))
			.filter(({ right, width }) => right > window.innerWidth + 1 && width > 0)
			.map(({ el }) => `${el.tagName}.${el.className}`);
		expect(out).toEqual([]);
	} finally {
		document.documentElement.style.removeProperty("font-size");
	}
});
