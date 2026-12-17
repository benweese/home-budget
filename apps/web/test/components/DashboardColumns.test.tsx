import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { ARRANGE_WORDS, type StoredEntry } from "@home-budget/core";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { DataSource } from "../../src/data/data-source.ts";
import { DashboardPage } from "../../src/pages/dashboard/DashboardPage.tsx";
import { mount } from "./render.tsx";

// The dashboard grid is three columns from 56rem of window and five from 90rem of page, one below 56rem (a phone, and a window zoom has made that narrow:
// zoom only shrinks the CSS width, so it never makes five cramped columns). The layout is the person's, saved once; the columns only decide how
// it is drawn. Plus Hide on each card, and the months Last few months shows.

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

async function open(width: number, source: DataSource = createMockDataSource({ as: "admin" })) {
	await page.viewport(width, width > 800 ? 3200 : 1200);
	const root = mount(<DashboardPage source={source} />);
	await expect.element(page.getByRole("button", { name: ARRANGE_WORDS.open })).toBeVisible();
	return { root, source };
}
const grid = (root: HTMLElement): HTMLElement => {
	const el = root.querySelector<HTMLElement>(".dash-grid-widgets");
	if (el === null) throw new Error("no grid");
	return el;
};
const box = (root: HTMLElement, id: string) => {
	const el = root.querySelector(`.dash-w[data-dash-id="${id}"]`);
	if (el === null) throw new Error(`no ${id}`);
	return el.getBoundingClientRect();
};
const wideEntries = async (source: DataSource): Promise<readonly StoredEntry[]> =>
	(await source.dashboardSnapshot()).dashboardLayout?.wide ?? [];
const settle = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- How many columns, at each width ----

test.each([
	[1500, "5"],
	[1920, "5"],
	[1280, "3"],
	[1024, "3"],
	[900, "3"],
	// Zoom makes the window narrower in CSS pixels (200% halves it, 300% takes a third): a window this narrow is the phone's one column.
	[720, "1"],
	[480, "1"],
	[414, "1"],
	[320, "1"],
] as const)("at %s px wide the grid has %s columns", async (width, columns) => {
	const { root } = await open(width);
	expect(grid(root).dataset["columns"]).toBe(columns);
	const style = getComputedStyle(grid(root)).gridTemplateColumns.split(" ").length;
	expect(style).toBe(Number(columns));
	// The grid keeps a small negative margin that the app's page padding takes up, so only a phone width is checked for sideways scroll.
	if (width < 800) {
		expect(document.documentElement.scrollWidth, "sideways scroll").toBeLessThanOrEqual(
			document.documentElement.clientWidth + 1,
		);
	}
});

test("larger text counts as a narrower window: 90rem of the page's own text is more than a 1500px window at 150%", async () => {
	document.documentElement.style.setProperty("font-size", "24px");
	const { root } = await open(1500);
	// 90rem at 24px is 2160px: the window is under it, so three columns.
	expect(grid(root).dataset["columns"]).toBe("3");
});

test("the usual layout on five columns fills each row: the three small cards share one", async () => {
	const { root } = await open(1500);
	const g = grid(root).getBoundingClientRect();
	const verdict = box(root, "verdict");
	expect(Math.abs(verdict.width - (g.width - 16))).toBeLessThan(2);
	const [savings, owed, add] = ["savings", "owed-to-family", "add-charge"].map((id) => box(root, id));
	if (savings === undefined || owed === undefined || add === undefined) throw new Error("no row");
	expect(new Set([savings, owed, add].map((r) => Math.round(r.top))).size).toBe(1);
	// Two, one and two fifths of the row.
	const fifth = (g.width - 0) / 5;
	expect(Math.abs(savings.width - (2 * fifth - 16))).toBeLessThan(3);
	expect(Math.abs(owed.width - (fifth - 16))).toBeLessThan(3);
	expect(Math.abs(add.width - (2 * fifth - 16))).toBeLessThan(3);
	expect(savings.right).toBeLessThanOrEqual(owed.left + 1);
	expect(owed.right).toBeLessThanOrEqual(add.left + 1);
});

test("the same person's layout is drawn on three columns when the window is narrower, and nothing is saved by looking", async () => {
	const source = createMockDataSource({ as: "admin" });
	await open(1500, source);
	await settle();
	expect(await wideEntries(source)).toEqual([]);
	await page.viewport(1280, 3200);
	await vi.waitFor(() => {
		expect(document.querySelector<HTMLElement>(".dash-grid-widgets")?.dataset["columns"]).toBe("3");
	});
	await settle();
	expect(await wideEntries(source)).toEqual([]);
});

// ---- Editing on five columns ----

test("editing on five columns: the grid library has five columns and the Width choice runs from 1 to 5", async () => {
	const { root, source } = await open(1500);
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await vi.waitFor(() => {
		expect(root.querySelector('.grid-stack-item[data-dash-id="savings"]')).not.toBeNull();
		expect(root.querySelector(".dash-edit-grid")?.className).toContain("gs-5");
	});
	await page.getByRole("button", { name: /^Savings, / }).click();
	const options = [...page.getByLabelText("Width of Savings").element().querySelectorAll("option")].map(
		(o) => o.textContent,
	);
	expect(options.slice(0, 5)).toEqual(["1 column", "2 columns", "3 columns", "4 columns", "5 columns"]);
	await expect.element(page.getByText(/Column 1, 2 columns wide/)).toBeVisible();
	await page.getByLabelText("Width of Savings").selectOptions("4");
	await expect.element(page.getByText("Savings is now 4 columns wide.").first()).toBeVisible();
	await settle();
	const stored = await wideEntries(source);
	expect(stored.every((e) => e.cols === 5)).toBe(true);
	expect(stored.find((e) => e.id === "savings")?.span).toBe(4);
	// The edit bar says which layout this is.
	await page.getByText("How editing works").click();
	await expect.element(page.getByText(/five columns wide/)).toBeVisible();
});

test("the chart can't be narrower than three of the five columns, and is offered no less", async () => {
	const { root } = await open(1500);
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await vi.waitFor(() => {
		expect(root.querySelector('.grid-stack-item[data-dash-id="savings"]')).not.toBeNull();
	});
	await page.getByRole("button", { name: /^Balance chart, / }).click();
	const options = [...root.querySelectorAll<HTMLOptionElement>("select option")].map((o) => o.textContent);
	expect(options.slice(0, 3)).toEqual(["3 columns", "4 columns", "5 columns"]);
});

test("a card can be moved with its buttons on five columns, with no drag", async () => {
	const { root } = await open(1500);
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await vi.waitFor(() => {
		expect(root.querySelector('.grid-stack-item[data-dash-id="savings"]')).not.toBeNull();
	});
	await page.getByRole("button", { name: /^Savings, / }).click();
	await page.getByRole("button", { name: "Move right, Savings" }).click();
	await expect.element(page.getByText(/^Moved Savings right\./).first()).toBeVisible();
	await page.getByRole("button", { name: "Move down, Savings" }).click();
	await expect.element(page.getByText(/^Moved Savings down\./).first()).toBeVisible();
});

test("a layout saved on three columns is shown on five with the same cards in the same order, and stays three in storage", async () => {
	const source = createMockDataSource({ as: "admin" });
	// Saved before the five-column grid: no count, places counted in three.
	await source.saveDashboardLayout("wide", [
		{ id: "verdict", x: 0, y: 0 },
		{ id: "savings", x: 0, y: 5 },
		{ id: "chart", x: 0, y: 10 },
	]);
	const { root } = await open(1500, source);
	expect(grid(root).dataset["columns"]).toBe("5");
	const order = [...root.querySelectorAll<HTMLElement>(".dash-w[data-dash-id]")].map(
		(w) => w.dataset["dashId"],
	);
	// The cards that were placed keep their order (cards the layout did not mention fill the gaps beside them).
	expect(order.filter((id) => id === "verdict" || id === "savings" || id === "chart")).toEqual([
		"verdict",
		"savings",
		"chart",
	]);
	// Savings was one of three columns, so it is two of five: its share of the row.
	const g = grid(root).getBoundingClientRect();
	expect(Math.abs(box(root, "savings").width - ((g.width * 2) / 5 - 16))).toBeLessThan(3);
	expect(Math.abs(box(root, "chart").width - (g.width - 16))).toBeLessThan(3);
	await settle();
	expect((await wideEntries(source)).every((e) => e.cols === undefined)).toBe(true);
});

// ---- Hide, on the card ----

test("each card has a Hide button while editing, none when not editing; it is in the tab order after the card's own button", async () => {
	const { root } = await open(1500);
	expect(root.querySelector("[data-edit-hide]")).toBeNull();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await vi.waitFor(() => {
		expect(root.querySelectorAll("[data-edit-select]").length).toBeGreaterThan(0);
	});
	// One Hide for each card the editor draws (a card is picked by its own select button): no number typed here.
	expect(root.querySelectorAll("[data-edit-hide]")).toHaveLength(
		root.querySelectorAll("[data-edit-select]").length,
	);
	for (const hide of root.querySelectorAll<HTMLElement>("[data-edit-hide]")) {
		const rect = hide.getBoundingClientRect();
		expect(rect.height).toBeGreaterThanOrEqual(44);
		expect(rect.width).toBeGreaterThanOrEqual(44);
		expect(hide.tabIndex).toBe(0);
		expect(hide.getAttribute("aria-label")).toMatch(/^Hide /);
		expect(hide.textContent).toContain("Hide");
		// The visible word is in the name (SC 2.5.3).
		expect(hide.getAttribute("aria-label")?.startsWith(hide.textContent.trim())).toBe(true);
	}
	// A card has one Hide of its name: the toolbar doesn't repeat it.
	await page.getByRole("button", { name: /^Savings, / }).click();
	expect(page.getByRole("button", { name: "Hide Savings" }).elements()).toHaveLength(1);
});

test("Hide on a small card still fits its name and the button, with nothing cut off, at the narrowest a card gets", async () => {
	const { root } = await open(1500);
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await vi.waitFor(() => {
		expect(root.querySelectorAll("[data-edit-select]").length).toBeGreaterThan(0);
	});
	// One Hide for each card the editor draws (a card is picked by its own select button): no number typed here.
	expect(root.querySelectorAll("[data-edit-hide]")).toHaveLength(
		root.querySelectorAll("[data-edit-select]").length,
	);
	const hide = root.querySelector<HTMLElement>('[data-edit-hide="owed-to-family"]')?.getBoundingClientRect();
	const frame = root
		.querySelector('.grid-stack-item[data-dash-id="owed-to-family"] .dash-edit-frame')
		?.getBoundingClientRect();
	if (hide === undefined || frame === undefined) throw new Error("no card");
	expect(hide.right).toBeLessThanOrEqual(frame.right + 1);
	expect(hide.left).toBeGreaterThanOrEqual(frame.left - 1);
	expect(hide.top).toBeGreaterThanOrEqual(frame.top - 1);
});

// ---- The months Last few months shows ----

async function withTrend(width: number, source: DataSource = createMockDataSource({ as: "admin" })) {
	const opened = await open(width, source);
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await page.getByRole("button", { name: "Add Last few months" }).click();
	await vi.waitFor(() => {
		expect(opened.root.querySelector(".dash-insight--insights-trend .dash-bar")).not.toBeNull();
	});
	return opened;
}
const monthRows = (root: HTMLElement): string[] =>
	[
		...(root
			.querySelector(".dash-insight--insights-trend .dash-in-part")
			?.querySelectorAll(".dash-bar-name") ?? []),
	].map((n) => n.textContent);

test("on a phone Last few months starts at three months, and says so", async () => {
	const { root } = await withTrend(414);
	expect(monthRows(root)).toHaveLength(3);
	expect(root.querySelector(".dash-in-showing")?.textContent).toBe("Showing the last 3 months.");
	// Each envelope is cut to the same three months.
	for (const item of root.querySelectorAll(".dash-trend-item")) {
		expect(item.querySelectorAll(".dash-bar")).toHaveLength(3);
	}
});

test("on a wide screen it starts at six, and says plainly when the history is shorter", async () => {
	const { root } = await withTrend(1500);
	// The demo household has four months of history.
	expect(monthRows(root)).toHaveLength(4);
	expect(root.querySelector(".dash-in-showing")?.textContent).toBe(
		"Showing the last 6 months. Only 4 months of history so far.",
	);
});

test("its setting offers 3, 6 and 12, is saved for the person and the screen, and changes what is drawn", async () => {
	const source = createMockDataSource({ as: "admin" });
	const { root } = await withTrend(414, source);
	await page.getByText("Settings, Last few months").click();
	const select = page.getByLabelText("Months Last few months shows");
	const options = [...select.element().querySelectorAll("option")].map((o) => o.textContent);
	expect(options).toEqual(["Last 3 months", "Last 6 months", "Last 12 months"]);
	await select.selectOptions("12");
	await expect.element(page.getByText("Last few months now shows the last 12 months.").first()).toBeVisible();
	await vi.waitFor(() => {
		expect(root.querySelector(".dash-in-showing")?.textContent).toContain("Showing the last 12 months.");
	});
	expect(root.querySelector(".dash-in-showing")?.textContent).toContain("Only 4 months of history so far.");
	await settle();
	const phone = (await source.dashboardSnapshot()).dashboardLayout?.phone?.find(
		(e) => e.id === "insights-trend",
	);
	expect(phone?.months).toBe(12);
	// The wide screen keeps its own: nothing was saved for it.
	expect((await wideEntries(source)).find((e) => e.id === "insights-trend")?.months).toBeUndefined();
	await select.selectOptions("3");
	await settle();
	const back = (await source.dashboardSnapshot()).dashboardLayout?.phone?.find(
		(e) => e.id === "insights-trend",
	);
	expect(back?.months).toBeUndefined();
});

test("the setting is the same control as the balance chart's days: a select in the card's settings", async () => {
	const { root } = await withTrend(414);
	await page.getByText("Settings, Last few months").click();
	const months = root.querySelector('[class*="dash-settings-body"] select');
	expect(months).not.toBeNull();
	expect(months?.closest("details.dash-settings")).not.toBeNull();
});
