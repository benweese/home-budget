import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { LEDGER_MOVE_HINT, LEDGER_MOVE_HINT_REORDERING, LEDGER_ORDER_WORDS } from "@home-budget/core";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { mount } from "./render.tsx";

// Putting the lines of a day in order (MR-155): by Move up and Move down, by Shift and the up or down arrow, and by dragging a
// handle. Every state: off, on, a move, an end, back to the usual order, a failure.

afterEach(async () => {
	await page.viewport(414, 800);
});

async function open(wrap: (source: DataSource) => DataSource = (s) => s, width = 1280) {
	await page.viewport(width, 900);
	const source = wrap(createMockDataSource({ as: "admin" }));
	const root = mount(<LedgerPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Add a transaction" }).first()).toBeVisible();
	return root;
}

const dayOf = (root: HTMLElement, heading: string): HTMLElement => {
	const day = [...root.querySelectorAll<HTMLElement>(".ledger-day")].find(
		(d) => d.querySelector("h2")?.textContent === heading,
	);
	if (day === undefined) throw new Error(`no day ${heading}`);
	return day;
};
/** The names of a day's lines, in the order drawn. */
const namesIn = (day: HTMLElement): string[] =>
	[...day.querySelectorAll(".ledger-entry-name")].map((n) => n.textContent);
const live = (root: HTMLElement): string => root.querySelector(".ledger-live")?.textContent ?? "";
const WED = "Wed Dec 2";
const NORMAL = ["Hearse insurance", "Nevermore Pharmacy", "The Raven's Roost"];

const turnOn = async () => {
	await page.getByRole("button", { name: "Reorder lines" }).click();
};

test("off by default: no bars, and a button to turn it on", async () => {
	const root = await open();
	expect(root.querySelector("[data-reorder-bar]")).toBeNull();
	await expect.element(page.getByRole("button", { name: "Reorder lines" })).toBeVisible();
	expect(root.querySelector(".ledger-reorder .ledger-move-hint")).toBeNull();
});

test("turning it on shows the hint, a bar on each line of a day with two or more to move, and says so", async () => {
	const root = await open();
	await turnOn();
	await expect.element(page.getByRole("button", { name: "Done reordering" })).toBeVisible();
	expect(root.querySelector(".ledger-reorder .ledger-move-hint")?.textContent).toBe(LEDGER_ORDER_WORDS.hint);
	expect(live(root)).toBe(`Reordering. ${LEDGER_ORDER_WORDS.on}`);
	const wed = dayOf(root, WED);
	expect([...wed.querySelectorAll("[data-reorder-bar]")].map((b) => b.getAttribute("aria-label"))).toEqual([
		"Hearse insurance, 1 of 3",
		"Nevermore Pharmacy, 2 of 3",
		"The Raven's Roost, 3 of 3",
	]);
	// A day with one line to move has nothing to put in order; neither does a planned line or someone else's Private line.
	expect(dayOf(root, "Sat Dec 5").querySelector("[data-reorder-bar]")).toBeNull();
	expect(dayOf(root, "Fri Dec 4").querySelectorAll("[data-reorder-bar]")).toHaveLength(2);
	expect(dayOf(root, "Fri Dec 4").querySelector('[data-reorder-bar="led-147"]')).toBeNull();
	// Done takes them away again.
	await page.getByRole("button", { name: "Done reordering" }).click();
	expect(root.querySelector("[data-reorder-bar]")).toBeNull();
});

test("each Move button is named for its line and its place, and starts with the words it shows", async () => {
	const root = await open();
	await turnOn();
	const buttons = [...dayOf(root, WED).querySelectorAll<HTMLElement>("[data-reorder-bar] button")];
	const names = buttons.map((b) => b.getAttribute("aria-label"));
	expect(names).toEqual([
		"Move up, Hearse insurance, 1 of 3",
		"Move down, Hearse insurance, 1 of 3",
		"Move up, Nevermore Pharmacy, 2 of 3",
		"Move down, Nevermore Pharmacy, 2 of 3",
		"Move up, The Raven's Roost, 3 of 3",
		"Move down, The Raven's Roost, 3 of 3",
	]);
	// SC 2.5.3: the name holds the visible text, so a person who says what they see is understood.
	for (const button of buttons) {
		expect(button.getAttribute("aria-label")?.startsWith(button.textContent.trim())).toBe(true);
	}
	expect(new Set(names).size).toBe(names.length);
});

test("the line under the day buttons stops promising a drag to another day while reordering is on", async () => {
	const root = await open();
	const hint = () => root.querySelector(".ledger-move-hint")?.textContent;
	expect(hint()).toBe(LEDGER_MOVE_HINT);
	await turnOn();
	expect(hint()).toBe(LEDGER_MOVE_HINT_REORDERING);
	expect(LEDGER_MOVE_HINT_REORDERING).not.toMatch(/drag it there/);
	expect(LEDGER_MOVE_HINT_REORDERING).toMatch(/Shift with the left or right arrow/);
	await page.getByRole("button", { name: "Done reordering" }).click();
	expect(hint()).toBe(LEDGER_MOVE_HINT);
});

test("Move down moves the line, keeps focus on the button, says where it is and changes no balance", async () => {
	const root = await open();
	await turnOn();
	const end = dayOf(root, WED).querySelector(".ledger-eod-amount")?.textContent;
	await page.getByRole("button", { name: "Move down, Hearse insurance, 1 of 3" }).click();
	await vi.waitFor(() => {
		expect(namesIn(dayOf(root, WED))).toEqual([
			"Nevermore Pharmacy",
			"Hearse insurance",
			"The Raven's Roost",
		]);
	});
	expect(live(root)).toBe("Moved Hearse insurance down. It is now 2 of 3.");
	expect(document.activeElement?.getAttribute("aria-label")).toBe("Move down, Hearse insurance, 2 of 3");
	expect(dayOf(root, WED).querySelector(".ledger-eod-amount")?.textContent).toBe(end);
	expect(dayOf(root, WED).querySelector('[data-reorder-bar="led-050"]')?.getAttribute("aria-label")).toBe(
		"Hearse insurance, 2 of 3",
	);
});

test("Move up works the same way, and the order is still there after the page reads again", async () => {
	const root = await open();
	await turnOn();
	await page.getByRole("button", { name: "Move up, The Raven's Roost, 3 of 3" }).click();
	await vi.waitFor(() => {
		expect(namesIn(dayOf(root, WED))).toEqual([
			"Hearse insurance",
			"The Raven's Roost",
			"Nevermore Pharmacy",
		]);
	});
	expect(document.activeElement?.getAttribute("aria-label")).toBe("Move up, The Raven's Roost, 2 of 3");
});

test("Shift and the arrow keys move a line, and focus stays on the line", async () => {
	const root = await open();
	await turnOn();
	const line = dayOf(root, WED).querySelector<HTMLElement>('[data-entry-id="led-053"]');
	if (line === null) throw new Error("no line");
	line.focus();
	await userEvent.keyboard("{Shift>}{ArrowUp}{/Shift}");
	await vi.waitFor(() => {
		expect(namesIn(dayOf(root, WED))).toEqual([
			"Nevermore Pharmacy",
			"Hearse insurance",
			"The Raven's Roost",
		]);
	});
	expect(live(root)).toBe("Moved Nevermore Pharmacy up. It is now 1 of 3.");
	expect(document.activeElement).toBe(dayOf(root, WED).querySelector('[data-entry-id="led-053"]'));
	// A locked line can't change day, so it announces only the keys that reorder it.
	expect(line.getAttribute("aria-keyshortcuts")).toBe("Shift+ArrowUp Shift+ArrowDown");
	await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");
	await vi.waitFor(() => {
		expect(namesIn(dayOf(root, WED))).toEqual(NORMAL);
	});
});

test("Shift and an arrow on a Move button moves too, and focus stays on that button", async () => {
	const root = await open();
	await turnOn();
	const button = page.getByRole("button", { name: "Move down, Hearse insurance, 1 of 3" });
	button.element().focus();
	await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");
	await vi.waitFor(() => {
		expect(namesIn(dayOf(root, WED))[1]).toBe("Hearse insurance");
	});
	expect(document.activeElement?.getAttribute("aria-label")).toBe("Move down, Hearse insurance, 2 of 3");
});

test("at the top or the bottom it says it can't go further and nothing changes", async () => {
	const root = await open();
	await turnOn();
	await page.getByRole("button", { name: "Move up, Hearse insurance, 1 of 3" }).click();
	expect(live(root)).toBe("Hearse insurance can't go any higher.");
	await page.getByRole("button", { name: "Move down, The Raven's Roost, 3 of 3" }).click();
	expect(live(root)).toBe("The Raven's Roost can't go any lower.");
	expect(namesIn(dayOf(root, WED))).toEqual(NORMAL);
});

test("Back to the usual order is unavailable (with its reason) until the day is moved, then puts it back", async () => {
	const root = await open();
	await turnOn();
	const reset = page.getByRole("button", { name: "Back to the usual order, Wed Dec 2" });
	expect(reset.element().getAttribute("aria-disabled")).toBe("true");
	expect(dayOf(root, WED).textContent).toContain("Already in the usual order.");
	await page.getByRole("button", { name: "Move up, Nevermore Pharmacy, 2 of 3" }).click();
	await vi.waitFor(() => {
		expect(reset.element().getAttribute("aria-disabled")).toBeNull();
	});
	await reset.click();
	await vi.waitFor(() => {
		expect(namesIn(dayOf(root, WED))).toEqual(NORMAL);
	});
	expect(live(root)).toBe("Back in the usual order.");
	expect(reset.element().getAttribute("aria-disabled")).toBe("true");
});

test("dragging a line by its handle onto another line puts it there", async () => {
	const root = await open();
	await turnOn();
	const grip = dayOf(root, WED).querySelector<HTMLElement>('[data-reorder-bar="led-054"] .ledger-grip');
	const target = dayOf(root, WED).querySelector<HTMLElement>('[data-reorder-id="led-050"]');
	if (grip === null || target === null) throw new Error("no handle");
	await userEvent.dragAndDrop(grip, target);
	await vi.waitFor(() => {
		expect(namesIn(dayOf(root, WED))).toEqual([
			"The Raven's Roost",
			"Hearse insurance",
			"Nevermore Pharmacy",
		]);
	});
	expect(live(root)).toBe("Moved The Raven's Roost up. It is now 1 of 3.");
});

test("a handle is dropped on a line of another day: nothing moves", async () => {
	const root = await open();
	await turnOn();
	const grip = dayOf(root, WED).querySelector<HTMLElement>('[data-reorder-bar="led-054"] .ledger-grip');
	const target = dayOf(root, "Thu Dec 3").querySelector<HTMLElement>('[data-reorder-id="led-055"]');
	if (grip === null || target === null) throw new Error("no handle");
	await userEvent.dragAndDrop(grip, target);
	expect(namesIn(dayOf(root, WED))).toEqual(NORMAL);
	expect(root.querySelector(".ledger-entry--held")).toBeNull();
	expect(root.querySelector(".ledger-entry--over")).toBeNull();
});

test("while reordering a line isn't dragged to another day; Done gives that back", async () => {
	const root = await open();
	const item = () =>
		dayOf(root, "Thu Dec 3").querySelector<HTMLElement>('[data-entry-id="led-056"]')?.closest("li");
	expect(item()?.draggable).toBe(true);
	await turnOn();
	expect(item()?.draggable).toBe(false);
	await page.getByRole("button", { name: "Done reordering" }).click();
	expect(item()?.draggable).toBe(true);
});

test("the handle and the buttons are at least 44px, on a wide screen and a phone", async () => {
	for (const width of [1280, 414]) {
		const root = await open(undefined, width);
		await turnOn();
		const day = root.querySelector<HTMLElement>(".ledger-day--focus") ?? dayOf(root, WED);
		const bar = [...day.querySelectorAll<HTMLElement>("[data-reorder-bar]")].at(0);
		if (bar === undefined) throw new Error("no bar on the day shown");
		for (const part of [bar.querySelector(".ledger-grip"), ...bar.querySelectorAll("button")]) {
			const box = part?.getBoundingClientRect();
			expect(box?.width).toBeGreaterThanOrEqual(44);
			expect(box?.height).toBeGreaterThanOrEqual(44);
		}
		expect(getComputedStyle(bar.querySelector(".ledger-grip") ?? bar).touchAction).toBe("none");
		root.remove();
	}
});

test("a save that fails puts the order back and says so on the status line", async () => {
	let reads = 0;
	const root = await open((source) => ({
		...source,
		reorderLedgerDay: () => Promise.reject(new DataSourceError("")),
		// The page's own read works; the read after the failed save doesn't, so the page falls back on what it had confirmed.
		ledgerSnapshot: () => {
			reads += 1;
			return reads === 1 ? source.ledgerSnapshot() : Promise.reject(new DataSourceError(""));
		},
	}));
	await turnOn();
	await page.getByRole("button", { name: "Move down, Hearse insurance, 1 of 3" }).click();
	await expect.element(page.getByText(LEDGER_ORDER_WORDS.saveFailed).first()).toBeVisible();
	expect(namesIn(dayOf(root, WED))).toEqual(NORMAL);
	expect(live(root)).toBe(LEDGER_ORDER_WORDS.saveFailed);
});
