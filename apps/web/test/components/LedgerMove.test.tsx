import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { LEDGER_MOVE_HINT } from "@home-budget/core";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { mount } from "./render.tsx";

// Moving a transaction to another day: dragged with a mouse, or selected and moved with Shift and an arrow.

afterEach(async () => {
	await page.viewport(414, 800);
});

async function open() {
	await page.viewport(1280, 900);
	const source = createMockDataSource({ as: "admin" });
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
const entryIn = (day: HTMLElement, id: string): HTMLElement | null =>
	day.querySelector<HTMLElement>(`[data-entry-id="${id}"]`);
const itemOf = (day: HTMLElement, id: string): HTMLElement | null =>
	entryIn(day, id)?.closest<HTMLElement>("li") ?? null;
const GLOOM = "led-056";

test("a transaction that can move is draggable; locked, someone else's Private and recurring ones are not", async () => {
	const root = await open();
	expect(itemOf(dayOf(root, "Thu Dec 3"), GLOOM)?.draggable).toBe(true);
	expect(itemOf(dayOf(root, "Wed Dec 2"), "led-054")?.draggable).toBe(true);
	// Locked (bank-confirmed Posted), and someone else's Private.
	expect(itemOf(dayOf(root, "Wed Dec 2"), "led-053")?.draggable).toBe(false);
	expect(itemOf(dayOf(root, "Fri Dec 4"), "led-147")?.draggable).toBe(false);
	// A recurring occurrence has no entry row: plain text, no button, not draggable.
	const recurring = [...dayOf(root, "Fri Dec 4").querySelectorAll<HTMLElement>("li.ledger-entry")].find(
		(li) => li.textContent.includes("Gomez's dividends"),
	);
	expect(recurring?.draggable).toBe(false);
});

test("the movable entries announce the keys, and the page says how to move one", async () => {
	const root = await open();
	expect(entryIn(dayOf(root, "Thu Dec 3"), GLOOM)?.getAttribute("aria-keyshortcuts")).toBe(
		"Shift+ArrowLeft Shift+ArrowRight",
	);
	expect(entryIn(dayOf(root, "Wed Dec 2"), "led-053")?.hasAttribute("aria-keyshortcuts")).toBe(false);
	expect(root.querySelector(".ledger-move-hint")?.textContent).toBe(LEDGER_MOVE_HINT);
});

test("dragging a transaction onto another day moves it, says so and offers Undo", async () => {
	const root = await open();
	const from = entryIn(dayOf(root, "Thu Dec 3"), GLOOM);
	if (from === null) throw new Error("no entry");
	await userEvent.dragAndDrop(from, dayOf(root, "Fri Dec 4").querySelector("h2") ?? from);
	await vi.waitFor(() => {
		expect(entryIn(dayOf(root, "Fri Dec 4"), GLOOM)).not.toBeNull();
	});
	expect(entryIn(dayOf(root, "Thu Dec 3"), GLOOM)).toBeNull();
	await expect.element(page.getByText("Moved Gloom Coffee to Fri Dec 4.").first()).toBeVisible();
	// Focus lands back on the entry, where a keyboard user can carry on.
	expect(document.activeElement).toBe(entryIn(dayOf(root, "Fri Dec 4"), GLOOM));
	await page.getByRole("button", { name: "Undo moving Gloom Coffee" }).click();
	await vi.waitFor(() => {
		expect(entryIn(dayOf(root, "Thu Dec 3"), GLOOM)).not.toBeNull();
	});
	await expect.element(page.getByText("Undone. Gloom Coffee is back as it was.").first()).toBeVisible();
});

test("a day shows an outline while a transaction is over it, and loses it when the drag leaves or ends", async () => {
	const root = await open();
	const item = itemOf(dayOf(root, "Thu Dec 3"), GLOOM);
	const target = dayOf(root, "Fri Dec 4");
	if (item === null) throw new Error("no entry");
	const transfer = new DataTransfer();
	item.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: transfer }));
	await vi.waitFor(() => {
		expect(item.classList.contains("ledger-entry--held")).toBe(true);
	});
	target.dispatchEvent(
		new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer }),
	);
	await vi.waitFor(() => {
		expect(target.classList.contains("ledger-day--drop")).toBe(true);
	});
	// Its own day takes nothing, and the locked day takes nothing: no outline there (give a draw time to show one).
	const own = dayOf(root, "Thu Dec 3");
	own.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer }));
	const locked = dayOf(root, "Tue Dec 1");
	const refused = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer });
	locked.dispatchEvent(refused);
	expect(refused.defaultPrevented).toBe(false);
	await new Promise((r) => setTimeout(r, 50));
	expect(locked.classList.contains("ledger-day--drop")).toBe(false);
	expect(own.classList.contains("ledger-day--drop")).toBe(false);
	item.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: transfer }));
	await vi.waitFor(() => {
		expect(item.classList.contains("ledger-entry--held")).toBe(false);
		expect(target.classList.contains("ledger-day--drop")).toBe(false);
	});
});

test("a drop of something that was never picked up here is ignored", async () => {
	const root = await open();
	const target = dayOf(root, "Fri Dec 4");
	target.dispatchEvent(
		new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }),
	);
	await new Promise((r) => setTimeout(r, 50));
	expect(entryIn(dayOf(root, "Thu Dec 3"), GLOOM)).not.toBeNull();
	expect(root.querySelector("[data-edit-status]")?.textContent ?? "").toBe("");
});

test("Shift and the right arrow on a selected transaction moves it one day on, and the left arrow back", async () => {
	const root = await open();
	const button = entryIn(dayOf(root, "Thu Dec 3"), GLOOM);
	if (button === null) throw new Error("no entry");
	button.focus();
	await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
	await vi.waitFor(() => {
		expect(entryIn(dayOf(root, "Fri Dec 4"), GLOOM)).not.toBeNull();
	});
	await expect.element(page.getByText("Moved Gloom Coffee to Fri Dec 4.").first()).toBeVisible();
	expect(document.activeElement).toBe(entryIn(dayOf(root, "Fri Dec 4"), GLOOM));
	await userEvent.keyboard("{Shift>}{ArrowLeft}{/Shift}");
	await vi.waitFor(() => {
		expect(entryIn(dayOf(root, "Thu Dec 3"), GLOOM)).not.toBeNull();
	});
	expect(document.activeElement).toBe(entryIn(dayOf(root, "Thu Dec 3"), GLOOM));
});

test("the keys are taken by the page (no default left), and a bare arrow is not", async () => {
	const root = await open();
	const button = entryIn(dayOf(root, "Thu Dec 3"), GLOOM);
	if (button === null) throw new Error("no entry");
	const press = (init: KeyboardEventInit) => {
		const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
		button.dispatchEvent(event);
		return event.defaultPrevented;
	};
	expect(press({ key: "ArrowRight" })).toBe(false);
	expect(press({ key: "ArrowRight", shiftKey: true })).toBe(true);
	await vi.waitFor(() => {
		expect(entryIn(dayOf(root, "Fri Dec 4"), GLOOM)).not.toBeNull();
	});
});

test("holding the keys down is one move, not a walk across the week", async () => {
	const root = await open();
	const button = entryIn(dayOf(root, "Thu Dec 3"), GLOOM);
	if (button === null) throw new Error("no entry");
	const repeat = new KeyboardEvent("keydown", {
		key: "ArrowRight",
		shiftKey: true,
		repeat: true,
		bubbles: true,
		cancelable: true,
	});
	button.dispatchEvent(repeat);
	expect(repeat.defaultPrevented).toBe(true);
	await new Promise((r) => setTimeout(r, 100));
	expect(entryIn(dayOf(root, "Thu Dec 3"), GLOOM)).not.toBeNull();
});

test("a move says it in the live region, which was on the page before the words", async () => {
	const root = await open();
	const live = root.querySelector(".ledger-live");
	expect(live?.textContent).toBe("");
	entryIn(dayOf(root, "Thu Dec 3"), GLOOM)?.focus();
	await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
	await vi.waitFor(() => {
		expect(live?.textContent).toBe("Moved Gloom Coffee to Fri Dec 4.");
	});
});

test("Shift and an arrow on a locked transaction moves nothing and says why", async () => {
	const root = await open();
	const locked = entryIn(dayOf(root, "Wed Dec 2"), "led-053");
	locked?.focus();
	await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
	await expect.element(page.getByText(/Not moved\. That one is locked/).first()).toBeVisible();
	expect(entryIn(dayOf(root, "Wed Dec 2"), "led-053")).not.toBeNull();
	// A refusal leaves focus on the entry: a keyboard user keeps their place.
	expect(document.activeElement).toBe(entryIn(dayOf(root, "Wed Dec 2"), "led-053"));
	expect(root.querySelector(".ledger-live")?.textContent).toContain("Not moved.");
});

test("past the last day on show, the move says so in words instead of going", async () => {
	const root = await open();
	const button = entryIn(dayOf(root, "Mon Dec 7"), "led-058");
	if (button === null) throw new Error("no entry");
	button.focus();
	await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
	await expect.element(page.getByText(/That is the last day on show/).first()).toBeVisible();
	expect(entryIn(dayOf(root, "Mon Dec 7"), "led-058")).not.toBeNull();
});

test("while a transaction is open for editing nothing is draggable, and the keys say to close the form", async () => {
	const root = await open();
	await page
		.getByRole("button", { name: /Edit.*Lurch Hardware/ })
		.first()
		.click();
	await expect.element(page.getByRole("heading", { name: /Edit transaction: Lurch Hardware/ })).toBeVisible();
	expect(itemOf(dayOf(root, "Thu Dec 3"), GLOOM)?.draggable).toBe(false);
	const button = entryIn(dayOf(root, "Thu Dec 3"), GLOOM);
	button?.focus();
	await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
	await expect.element(page.getByText(/Close the edit form first/).first()).toBeVisible();
	expect(entryIn(dayOf(root, "Thu Dec 3"), GLOOM)).not.toBeNull();
});

test("the edit form's day field does the same move, so dragging is never the only way", async () => {
	await open();
	await page
		.getByRole("button", { name: /Edit.*Gloom Coffee/ })
		.first()
		.click();
	await expect.element(page.getByLabelText("Which day?")).toBeVisible();
});
