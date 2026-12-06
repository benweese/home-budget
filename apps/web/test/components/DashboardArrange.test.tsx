import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ARRANGE_WORDS } from "@home-budget/core";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { DashboardPage } from "../../src/pages/dashboard/DashboardPage.tsx";
import { mount } from "./render.tsx";

// Customizing the dashboard: a bar to drag by, Move up / Move down buttons, Shift and an arrow, a width, Hide and Add, what a card shows, a way back; one layout per screen.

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
	expect([...root.querySelectorAll(".dash-arrange-hint")].map((p) => p.textContent)).toEqual([
		ARRANGE_WORDS.editing.wide,
		ARRANGE_WORDS.hint,
	]);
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

test("the Owed card's bar and buttons use the name the card shows: Owed to the lender in Settings", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	expect(barOf(root, "owed-to-family").getAttribute("aria-label")).toMatch(/^Owed to Uncle Fester, \d of 8$/);
	await expect.element(page.getByRole("button", { name: "Move up, Owed to Uncle Fester" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Hide Owed to Uncle Fester" })).toBeVisible();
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
	await page.getByRole("button", { name: /^Move down, Envelopes this week$/ }).click();
	await expect.element(page.getByText("Envelopes this week is already last.").first()).toBeVisible();
});

test("dragging a card by its bar onto another card puts it there and saves it for the next visit", async () => {
	const { root, source } = await open();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	const before = cardsOf(root);
	// The drag's own events with one shared data store: the same path a mouse takes, without depending on how fast a busy
	// machine runs the browser's native drag (the Ledger's real-mouse drag test covers that part).
	const transfer = new DataTransfer();
	const fire = (el: HTMLElement, type: string) =>
		el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
	const from = barOf(root, "add-charge");
	const to = barOf(root, "tiles");
	fire(from, "dragstart");
	fire(to, "dragover");
	fire(to, "drop");
	fire(from, "dragend");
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

test("Back to the usual layout is off until something has moved, then puts every card back", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	const usual = cardsOf(root);
	expect(
		page.getByRole("button", { name: ARRANGE_WORDS.reset }).element().getAttribute("aria-disabled"),
	).toBe("true");
	await expect.element(page.getByText("Already the usual layout.")).toBeVisible();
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

test("on a phone the card the phone starts without has no bar, and is offered under Hidden cards", async () => {
	const { root } = await open(414);
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	expect(root.querySelector('[data-arrange-bar="savings"]')).not.toBeNull();
	expect(root.querySelector('[data-arrange-bar="owed-to-family"]')).toBeNull();
	expect(barOf(root, "savings").getAttribute("aria-label")).toMatch(/^Savings, \d of 7$/);
	await expect.element(page.getByRole("heading", { name: "Hidden cards" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Add Owed to family" })).toBeVisible();
	// The words say which layout this is, and there is no width on a phone.
	expect(root.textContent).toContain(ARRANGE_WORDS.editing.phone);
	expect(page.getByLabelText("Width of Savings").elements()).toHaveLength(0);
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

const rectOf = (root: HTMLElement, id: string): DOMRect => {
	const card = root.querySelector(`.dash-w--${id}`);
	if (card === null) throw new Error(`no ${id}`);
	return card.getBoundingClientRect();
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

test("on a wide screen the cards sit in three columns: a full row for the long ones, a third each for three short ones", async () => {
	const { root } = await open();
	const grid = root.querySelector(".dash-grid-widgets")?.getBoundingClientRect();
	if (grid === undefined) throw new Error("no grid");
	const verdict = rectOf(root, "verdict");
	expect(Math.abs(verdict.width - grid.width)).toBeLessThan(2);
	const row = ["savings", "owed-to-family", "add-charge"].map((id) => rectOf(root, id));
	// Same row, equal thirds (less the two gaps), each starting where the last one ended plus a gap.
	expect(new Set(row.map((r) => Math.round(r.top))).size).toBe(1);
	expect(Math.abs((row[0]?.width ?? 0) - (row[1]?.width ?? 1))).toBeLessThan(2);
	expect(Math.abs((row[1]?.width ?? 0) - (row[2]?.width ?? 1))).toBeLessThan(2);
	expect((row[0]?.width ?? 0) * 3).toBeLessThan(grid.width);
	expect(rectOf(root, "chart").top).toBeGreaterThan(row[0]?.bottom ?? Infinity);
});

test("a card's width select puts it across one, two or three columns, saves it and says so", async () => {
	const { root, source } = await open();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	const grid = root.querySelector(".dash-grid-widgets")?.getBoundingClientRect();
	if (grid === undefined) throw new Error("no grid");
	const select = page.getByLabelText("Width of Savings");
	await userEvent.selectOptions(select, "3");
	await vi.waitFor(() => {
		expect(Math.abs(rectOf(root, "savings").width - grid.width)).toBeLessThan(2);
	});
	await expect.element(page.getByText("Savings is now 3 columns wide.").first()).toBeVisible();
	await userEvent.selectOptions(select, "2");
	await vi.waitFor(() => {
		const width = rectOf(root, "savings").width;
		expect(width).toBeGreaterThan(grid.width / 2);
		expect(width).toBeLessThan(grid.width * 0.8);
	});
	await settle();
	expect(
		(await source.dashboardSnapshot()).dashboardLayout?.wide?.find((e) => e.id === "savings")?.span,
	).toBe(2);
	// The chart can't be narrower than two: its select has no 1-column choice.
	const options = [...page.getByLabelText("Width of Balance chart").element().querySelectorAll("option")];
	expect(options.map((o) => o.value)).toEqual(["2", "3"]);
});

test("Hide takes the card off the page and sends focus to its Add button; Add puts it back at the end with focus on its bar", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await page.getByRole("button", { name: "Hide Savings" }).click();
	await vi.waitFor(() => {
		expect(root.querySelector(".dash-w--savings")).toBeNull();
	});
	await expect
		.element(page.getByText("Hid Savings. Add puts it back, under Hidden cards.").first())
		.toBeVisible();
	await vi.waitFor(() => {
		expect(document.activeElement?.getAttribute("aria-label")).toBe("Add Savings");
	});
	expect(cardsOf(root)).not.toContain("savings");
	await page.getByRole("button", { name: "Add Savings" }).click();
	await vi.waitFor(() => {
		expect(cardsOf(root).at(-1)).toBe("savings");
	});
	await expect.element(page.getByText("Added Savings. It is now 8 of 8.").first()).toBeVisible();
	await vi.waitFor(() => {
		expect(document.activeElement?.getAttribute("aria-label")).toBe("Move up, Savings");
	});
	await expect.element(page.getByText("No hidden cards.")).toBeVisible();
});

test("the last card left can't be hidden, and the bar says so", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	for (const id of cardsOf(root).slice(1)) {
		const title = barOf(root, id).getAttribute("aria-label")?.split(",")[0];
		await page.getByRole("button", { name: `Hide ${title ?? ""}` }).click();
		await vi.waitFor(() => {
			expect(root.querySelector(`.dash-w--${id}`)).toBeNull();
		});
	}
	await page.getByRole("button", { name: "Hide Verdict" }).click();
	await expect.element(page.getByText("Verdict is the last card, so it stays.").first()).toBeVisible();
	// Only the verdict is left of the cards that move (the needs-a-note line takes a card of its own once Bank status is hidden).
	expect(cardsOf(root).filter((id) => id !== "needs-note")).toEqual(["verdict"]);
});

test("At a glance's settings choose its tiles, and the last tile stays", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await page.getByText("Settings, At a glance").click();
	expect(root.querySelectorAll(".dash-tile")).toHaveLength(4);
	await page.getByRole("checkbox", { name: "Scariest day" }).click();
	await vi.waitFor(() => {
		expect(root.querySelectorAll(".dash-tile")).toHaveLength(3);
	});
	await expect.element(page.getByText("At a glance now shows 3 tiles.").first()).toBeVisible();
	for (const label of ["Checking today", "Next payday"])
		await page.getByRole("checkbox", { name: label }).click();
	await vi.waitFor(() => {
		expect(root.querySelectorAll(".dash-tile")).toHaveLength(1);
	});
	await page.getByRole("checkbox", { name: "Mortgage" }).click();
	await expect.element(page.getByText("At a glance needs at least one tile.").first()).toBeVisible();
	expect(root.querySelectorAll(".dash-tile")).toHaveLength(1);
	expect((page.getByRole("checkbox", { name: "Mortgage" }).element() as HTMLInputElement).checked).toBe(true);
});

test("the chart's settings choose how many days it covers", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await expect.element(page.getByRole("heading", { name: "Checking balance, next 90 days" })).toBeVisible();
	await page.getByText("Settings, Balance chart").click();
	await userEvent.selectOptions(page.getByLabelText("Days the balance chart covers"), "30");
	await expect.element(page.getByRole("heading", { name: "Checking balance, next 30 days" })).toBeVisible();
	expect(root.querySelector(".dash-w--chart")).not.toBeNull();
	// A card with nothing to set has no Settings.
	expect(page.getByText("Settings, Savings").elements()).toHaveLength(0);
});

test("the phone and the wide screen keep their own layouts for the same person", async () => {
	await page.viewport(414, 1000);
	const source = createMockDataSource({ as: "admin" });
	let root = mount(<DashboardPage source={source} />);
	await expect.element(page.getByRole("button", { name: ARRANGE_WORDS.open })).toBeVisible();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await page.getByRole("button", { name: "Hide Savings" }).click();
	await vi.waitFor(() => {
		expect(root.querySelector(".dash-w--savings")).toBeNull();
	});
	await page.getByRole("button", { name: "Add Owed to family" }).click();
	await vi.waitFor(() => {
		expect(root.querySelector(".dash-w--owed-to-family")).not.toBeNull();
	});
	await settle();
	root.remove();
	// On a wide screen: Savings is there, and nothing was changed.
	await page.viewport(1280, 3200);
	root = mount(<DashboardPage source={source} />);
	await expect.element(page.getByRole("button", { name: ARRANGE_WORDS.open })).toBeVisible();
	expect(root.querySelector(".dash-w--savings")).not.toBeNull();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	expect(
		page.getByRole("button", { name: ARRANGE_WORDS.reset }).element().getAttribute("aria-disabled"),
	).toBe("true");
});

test("customizing doesn't change what is on a card, and a hidden card's numbers aren't in the page", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await page.getByRole("button", { name: "Hide Savings" }).click();
	await vi.waitFor(() => {
		expect(root.textContent).not.toContain("$8,400.00");
	});
	await page.getByRole("button", { name: ARRANGE_WORDS.done }).click();
	expect(root.querySelector(".dash-w--savings")).toBeNull();
	expect(root.querySelector("[data-hidden-card]")).toBeNull();
});
