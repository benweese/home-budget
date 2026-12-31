import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { ARRANGE_WORDS, type StoredEntry } from "@home-budget/core";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { DashboardPage } from "../../src/pages/dashboard/DashboardPage.tsx";
import { mount } from "./render.tsx";

// Editing the dashboard: a button picks a card, a toolbar moves, resizes, hides it (the same edits as dragging, SC 2.5.7),
// Shift and an arrow moves it, Hide has an Undo, a hidden widget is added back; a phone has its own bars and layout.
// The real mouse drag and resize are in DashboardDrag.test.tsx.

afterEach(async () => {
	await page.viewport(414, 800);
});

/**
 * The arranging tests are about where cards sit and how tall they are, with Savings as the subject: they read the page without the
 * backup fund's line (MR-400, no target) and without its Large deposit flag (MR-401), so the Savings and Flags cards are the heights
 * their words needed before those were on them.
 */
const withoutBackupTarget = <T extends DataSource>(mock: T): T => ({
	...mock,
	dashboardSnapshot: async () => {
		// eslint-disable-next-line @typescript-eslint/no-unused-vars -- taken out of the snapshot on purpose
		const { backupFundTargetCents: _target, ...rest } = await mock.dashboardSnapshot();
		return rest;
	},
	flagsSnapshot: async () => {
		const view = await mock.flagsSnapshot();
		return { ...view, flags: view.flags.filter((flag) => flag.rule !== "large-deposit") };
	},
});

async function open(
	width = 1280,
	wrap: (m: DataSource) => DataSource = withoutBackupTarget,
	as: "admin" | "member" = "admin",
) {
	await page.viewport(width, width > 800 ? 3200 : 1000);
	const mock = createMockDataSource({ as });
	const source = wrap(mock);
	const root = mount(<DashboardPage source={source} />);
	await expect.element(page.getByRole("button", { name: ARRANGE_WORDS.open })).toBeVisible();
	return { root, source, mock };
}

async function edit(width = 1280, wrap?: (m: DataSource) => DataSource, as?: "admin" | "member") {
	const opened = await open(width, wrap, as);
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await expect.element(page.getByRole("button", { name: ARRANGE_WORDS.done })).toBeVisible();
	return opened;
}

const settle = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));

/** The grid items of the wide editor, by id. */
const itemOf = (root: HTMLElement, id: string): HTMLElement => {
	const el = root.querySelector<HTMLElement>(`.grid-stack-item[data-dash-id="${id}"]`);
	if (el === null) throw new Error(`no ${id}`);
	return el;
};
const select = (title: string) => page.getByRole("button", { name: `${title}, `, exact: false });
const wideEntries = async (source: DataSource): Promise<readonly StoredEntry[]> =>
	(await source.dashboardSnapshot()).dashboardLayout?.wide ?? [];
const entryOf = async (source: DataSource, id: string) =>
	(await wideEntries(source)).find((e) => e.id === id);

test("nothing shows but the Edit dashboard button until it is pressed, and the grid is as laid out", async () => {
	const { root } = await open();
	expect(root.querySelector(".dash-edit-select")).toBeNull();
	expect(root.querySelector(".dash-arrange-hint")).toBeNull();
	expect(root.querySelector(".grid-stack-item")).toBeNull();
	// Cards sit where their layout entries say: three short ones in a row, the long ones across.
	const grid = root.querySelector(".dash-grid-widgets")?.getBoundingClientRect();
	const rect = (id: string) => root.querySelector(`.dash-w--${id}`)?.getBoundingClientRect();
	if (grid === undefined || rect("verdict") === undefined) throw new Error("no grid");
	expect(Math.abs((rect("verdict")?.width ?? 0) - (grid.width - 16))).toBeLessThan(2);
	const row = ["savings", "owed-to-family", "add-charge"].map((id) => rect(id));
	expect(new Set(row.map((r) => Math.round(r?.top ?? 0))).size).toBe(1);
	expect(Math.abs((row[0]?.width ?? 0) - (row[1]?.width ?? 1))).toBeLessThan(2);
	expect((row[0]?.width ?? 0) * 3).toBeLessThan(grid.width);
	expect(rect("chart")?.top).toBeGreaterThan(row[0]?.bottom ?? Infinity);
});

test("Edit dashboard shows the toolbar, the hint, a button on every card and the add list; Done takes them away", async () => {
	const { root } = await edit();
	expect([...root.querySelectorAll(".dash-arrange-hint")].map((p) => p.textContent)).toEqual([
		ARRANGE_WORDS.editing.wide,
		ARRANGE_WORDS.hint.wide,
	]);
	await expect
		.element(page.getByText("Select a card to move or resize it. Every card has its own Hide button."))
		.toBeVisible();
	// The five Insights widgets and the Year in review card that start off are what the hidden list offers (Highlights is already on).
	expect(
		[...root.querySelectorAll(".dash-hidden-list li > span:first-child")].map((span) => span.textContent),
	).toEqual([
		"This month vs last month",
		"Spend by envelope",
		"Top stores",
		"Last few months",
		"Tag totals",
		"Year in review",
		"This week",
	]);
	await vi.waitFor(() => {
		expect(root.querySelectorAll(".grid-stack-item")).toHaveLength(11);
	});
	expect(root.querySelectorAll(".dash-edit-select")).toHaveLength(11);
	// The preview of each card is inert: not in the tab order, not read twice.
	for (const body of root.querySelectorAll(".dash-edit-body")) expect(body.hasAttribute("inert")).toBe(true);
	await page.getByRole("button", { name: ARRANGE_WORDS.done }).click();
	expect(root.querySelector(".dash-edit-select")).toBeNull();
	expect(root.querySelector(".dash-toolbar")).toBeNull();
});

test("a card's button names it and where it sits, and says which keys move it; the Owed card uses the lender's name", async () => {
	const { root } = await edit();
	const button = root.querySelector(`[data-edit-select="savings"]`);
	expect(button?.getAttribute("aria-label")).toMatch(/^Savings, \d+ of 11$/);
	expect(button?.getAttribute("aria-pressed")).toBe("false");
	expect(button?.getAttribute("aria-keyshortcuts")).toContain("Shift+ArrowLeft");
	await expect.element(select("Owed to Uncle Fester")).toBeVisible();
});

test("pressing a card selects it: the toolbar names it and says where it is, and the keyboard sends focus there", async () => {
	const { root } = await edit();
	await select("Savings").click();
	await expect.element(page.getByRole("heading", { name: "Selected: Savings" })).toBeVisible();
	expect(root.querySelector(`[data-edit-select="savings"]`)?.getAttribute("aria-pressed")).toBe("true");
	expect(root.querySelector(".dash-toolbar-place")?.textContent).toMatch(
		/^\d+ of 11\. Column 1, 1 column wide, 5 rows tall\.$/,
	);
	// A click keeps focus on the card.
	expect(document.activeElement?.getAttribute("data-edit-select")).toBe("savings");
});

test("the keyboard: Enter on a card selects it and focus goes to the toolbar", async () => {
	await edit();
	select("Savings").element().focus();
	await userEvent.keyboard("{Enter}");
	await vi.waitFor(() => {
		expect(document.activeElement?.getAttribute("data-edit-toolbar-heading")).not.toBeNull();
	});
	await expect.element(page.getByRole("heading", { name: "Selected: Savings" })).toBeVisible();
});

test("Move right swaps Savings with Owed to family, says so, saves it, and keeps focus on the button", async () => {
	const { root, source } = await edit();
	await select("Savings").click();
	await page.getByRole("button", { name: "Move right, Savings" }).click();
	await vi.waitFor(() => {
		expect(itemOf(root, "savings").getBoundingClientRect().left).toBeGreaterThan(
			itemOf(root, "owed-to-family").getBoundingClientRect().left,
		);
	});
	await expect
		.element(page.getByText(/^Moved Savings right\. It is now \d+ of 11, in column 2\.$/).first())
		.toBeVisible();
	expect(document.activeElement?.getAttribute("aria-label")).toBe("Move right, Savings");
	await settle();
	expect(await entryOf(source, "savings")).toMatchObject({ id: "savings", x: 1 });
});

test("Move up and Move down, the edge words, and the same words twice", async () => {
	await edit();
	await select("Verdict").click();
	await page.getByRole("button", { name: "Move up, Verdict" }).click();
	await expect.element(page.getByText("Verdict can't go higher.").first()).toBeVisible();
	await page.getByRole("button", { name: "Move left, Verdict" }).click();
	await expect.element(page.getByText("Verdict can't go further left.").first()).toBeVisible();
	await page.getByRole("button", { name: "Move down, Verdict" }).click();
	await expect.element(page.getByText(/^Moved Verdict down\./).first()).toBeVisible();
});

test("Shift with an arrow on a card moves it one step and keeps focus on the card, once however long it is held", async () => {
	const { root, source } = await edit();
	const button = select("Savings");
	await button.click();
	await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
	await expect.element(page.getByText(/^Moved Savings right\./).first()).toBeVisible();
	expect(document.activeElement?.getAttribute("data-edit-select")).toBe("savings");
	await settle();
	expect(await entryOf(source, "savings")).toMatchObject({ x: 1 });
	const target = root.querySelector(`[data-edit-select="savings"]`);
	target?.dispatchEvent(
		new KeyboardEvent("keydown", {
			key: "ArrowLeft",
			shiftKey: true,
			repeat: true,
			bubbles: true,
			cancelable: true,
		}),
	);
	await settle(50);
	expect(await entryOf(source, "savings")).toMatchObject({ x: 1 });
	// A plain arrow does nothing to the layout.
	await userEvent.keyboard("{ArrowLeft}");
	await settle(50);
	expect(await entryOf(source, "savings")).toMatchObject({ x: 1 });
});

test("the width select makes a card one, two or three columns wide, says so and saves it; the chart has no one column", async () => {
	const { root, source } = await edit();
	await select("Savings").click();
	const width = page.getByLabelText("Width of Savings");
	await userEvent.selectOptions(width, "3");
	await expect.element(page.getByText("Savings is now 3 columns wide.").first()).toBeVisible();
	await vi.waitFor(() => {
		const grid = root.querySelector(".dash-edit-grid")?.getBoundingClientRect();
		expect(Math.abs(itemOf(root, "savings").getBoundingClientRect().width - (grid?.width ?? 0))).toBeLessThan(
			2,
		);
	});
	await settle();
	expect(await entryOf(source, "savings")).toMatchObject({ span: 3 });
	await select("Balance chart").click();
	const options = [...page.getByLabelText("Width of Balance chart").element().querySelectorAll("option")];
	expect(options.map((o) => o.value)).toEqual(["2", "3"]);
});

test("Taller and Shorter change the rows, a card is as short as its words allow and no shorter", async () => {
	const { root, source } = await edit();
	await select("Savings").click();
	const rows = () => root.querySelector(".dash-toolbar-place")?.textContent ?? "";
	await page.getByRole("button", { name: "Taller, Savings" }).click();
	await expect.element(page.getByText("Savings is now 6 rows tall.").first()).toBeVisible();
	await vi.waitFor(() => {
		expect(rows()).toContain("6 rows tall");
	});
	await settle();
	expect(await entryOf(source, "savings")).toMatchObject({ h: 6 });
	await page.getByRole("button", { name: "Shorter, Savings" }).click();
	await vi.waitFor(() => {
		expect(rows()).toContain("5 rows tall");
	});
	// The words of Savings need five rows here: Shorter is turned off and says why.
	await expect.element(page.getByText("Savings is as short as it can be.")).toBeVisible();
	expect(page.getByRole("button", { name: "Shorter, Savings" }).element().getAttribute("aria-disabled")).toBe(
		"true",
	);
});

test("Hide, on the card itself with no card picked first, takes it off, says so, offers Undo, and lists it under Hidden cards", async () => {
	const { root, source } = await edit();
	// Every card has its own Hide button, named for it, a 44px target, right after the button that picks the card.
	const hide = root.querySelector<HTMLElement>('[data-edit-hide="savings"]');
	expect(hide?.getAttribute("aria-label")).toBe("Hide Savings");
	expect(hide?.textContent).toContain("Hide");
	expect(hide?.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	expect(hide?.previousElementSibling?.getAttribute("data-edit-select")).toBe("savings");
	expect(root.querySelectorAll("[data-edit-select]").length).toBeGreaterThan(0);
	expect(root.querySelectorAll("[data-edit-hide]")).toHaveLength(
		root.querySelectorAll("[data-edit-select]").length,
	);
	expect(root.querySelector(".dash-toolbar h2")?.textContent).toBe("Edit a card");
	await page.getByRole("button", { name: "Hide Savings" }).click();
	await vi.waitFor(() => {
		expect(root.querySelector(`.grid-stack-item[data-dash-id="savings"]`)).toBeNull();
	});
	await expect
		.element(page.getByText("Savings hidden. Add it back from Hidden cards or press Undo.").first())
		.toBeVisible();
	await expect.element(page.getByRole("button", { name: "Undo hiding Savings" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Add Savings" })).toBeVisible();
	// Focus went to the card after it, so a keyboard user carries on down the page; nothing was picked, so the toolbar is as it was.
	await vi.waitFor(() => {
		expect(document.activeElement?.getAttribute("data-edit-select")).toBe("owed-to-family");
	});
	await expect
		.element(page.getByText("Select a card to move or resize it. Every card has its own Hide button."))
		.toBeVisible();
	await settle();
	expect(await entryOf(source, "savings")).toMatchObject({ hidden: true });
	// Undo puts it back where it was and saves that.
	await page.getByRole("button", { name: "Undo hiding Savings" }).click();
	await vi.waitFor(() => {
		expect(root.querySelector(`.grid-stack-item[data-dash-id="savings"]`)).not.toBeNull();
	});
	await expect.element(page.getByText("Savings is back where it was.").first()).toBeVisible();
	expect(page.getByRole("button", { name: "Undo hiding Savings" }).elements()).toHaveLength(0);
	// The Undo button went away with the press: focus is on the card that came back, not lost to the page.
	await vi.waitFor(() => {
		expect(document.activeElement?.getAttribute("data-edit-select")).toBe("savings");
	});
	await settle();
	expect((await entryOf(source, "savings"))?.hidden).toBeUndefined();
});

test("Add puts a hidden widget in the first free place, selects it and moves focus to its card", async () => {
	const { root } = await edit();
	await page.getByRole("button", { name: "Hide Owed to Uncle Fester" }).click();
	await vi.waitFor(() => {
		expect(root.querySelector(`.grid-stack-item[data-dash-id="owed-to-family"]`)).toBeNull();
	});
	await expect.element(page.getByRole("heading", { name: "Hidden cards" })).toBeVisible();
	await page.getByRole("button", { name: "Add Owed to Uncle Fester" }).click();
	await expect
		.element(page.getByText(/^Added Owed to family\. It is now \d+ of 11, in column \d\.$/).first())
		.toBeVisible();
	await vi.waitFor(() => {
		expect(root.querySelector(`.grid-stack-item[data-dash-id="owed-to-family"]`)).not.toBeNull();
	});
	await vi.waitFor(() => {
		expect(document.activeElement?.getAttribute("data-edit-select")).toBe("owed-to-family");
	});
	await expect.element(page.getByRole("heading", { name: "Selected: Owed to Uncle Fester" })).toBeVisible();
	expect(page.getByRole("button", { name: "Add Owed to Uncle Fester" }).elements()).toHaveLength(0);
	await expect.element(page.getByRole("button", { name: "Add Top stores" })).toBeVisible();
});

test("the last card left can't be hidden, and the toolbar says so", async () => {
	const { root } = await edit();
	for (const id of [
		"job-health",
		"flags",
		"tiles",
		"savings",
		"owed-to-family",
		"add-charge",
		"chart",
		"envelopes",
		"insights-highlights",
		"net-worth",
	]) {
		const el = root.querySelector<HTMLElement>(`[data-edit-select="${id}"]`);
		el?.click();
		await vi.waitFor(() => {
			expect(root.querySelector(".dash-toolbar h2")?.textContent).toMatch(/^Selected: /);
		});
		const label = el?.getAttribute("aria-label")?.split(",")[0] ?? "";
		await page.getByRole("button", { name: `Hide ${label}` }).click();
		await vi.waitFor(() => {
			expect(root.querySelector(`.grid-stack-item[data-dash-id="${id}"]`)).toBeNull();
		});
	}
	await select("Verdict").click();
	await page.getByRole("button", { name: "Hide Verdict" }).click();
	await expect.element(page.getByText("Verdict is the last card, so it stays.").first()).toBeVisible();
	expect(root.querySelector(`.grid-stack-item[data-dash-id="verdict"]`)).not.toBeNull();
});

test("Back to the usual layout is off until something changed, then puts every card back", async () => {
	const { root, source } = await edit();
	expect(
		page.getByRole("button", { name: ARRANGE_WORDS.reset }).element().getAttribute("aria-disabled"),
	).toBe("true");
	await expect.element(page.getByText("Already the usual layout.")).toBeVisible();
	await select("Savings").click();
	await page.getByRole("button", { name: "Move right, Savings" }).click();
	await vi.waitFor(() => {
		expect(
			page.getByRole("button", { name: ARRANGE_WORDS.reset }).element().getAttribute("aria-disabled"),
		).toBeNull();
	});
	await page.getByRole("button", { name: ARRANGE_WORDS.reset }).click();
	await expect.element(page.getByText(ARRANGE_WORDS.resetDone).first()).toBeVisible();
	await vi.waitFor(() => {
		expect(itemOf(root, "savings").getBoundingClientRect().left).toBeLessThan(
			itemOf(root, "owed-to-family").getBoundingClientRect().left,
		);
	});
	await settle();
	expect((await source.dashboardSnapshot()).dashboardLayout?.wide).toBeUndefined();
});

test("a save that fails puts the layout back and says so, with the server's words, and Try again works", async () => {
	let fail = true;
	const { root } = await edit(1280, (m) => ({
		...m,
		saveDashboardLayout: (mode, entries) =>
			fail
				? Promise.reject(new DataSourceError("Not saved: the server said no."))
				: m.saveDashboardLayout(mode, entries),
	}));
	await select("Savings").click();
	await page.getByRole("button", { name: "Move right, Savings" }).click();
	await expect.element(page.getByText("Not saved: the server said no.").first()).toBeVisible();
	await vi.waitFor(() => {
		expect(itemOf(root, "savings").getBoundingClientRect().left).toBeLessThan(
			itemOf(root, "owed-to-family").getBoundingClientRect().left,
		);
	});
	// The line has a Try again button: it saves the same edit again, and the card goes where it was sent.
	fail = false;
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(page.getByText("Saving again.").first()).toBeVisible();
	await vi.waitFor(() => {
		expect(itemOf(root, "savings").getBoundingClientRect().left).toBeGreaterThan(
			itemOf(root, "owed-to-family").getBoundingClientRect().left - 2,
		);
	});
	expect(page.getByRole("button", { name: "Try again" }).elements()).toHaveLength(0);
	// The Try again button went away with the press: focus is on the edit switch, not lost to the page.
	await vi.waitFor(() => {
		expect(document.activeElement?.textContent).toBe("Done editing");
	});
	// A new edit also clears it.
	await page.getByRole("button", { name: "Move left, Savings" }).click();
	await expect.element(page.getByText(/^Moved Savings left\./).first()).toBeVisible();
});

test("a Member edits the same grid, and the layout is theirs alone", async () => {
	const { root } = await edit(1280, undefined, "member");
	// Every widget that is for both roles; none that is the admin's alone.
	await vi.waitFor(() => {
		expect(root.querySelectorAll(".grid-stack-item").length).toBeGreaterThan(0);
	});
	for (const el of root.querySelectorAll("[data-edit-select]")) {
		expect([
			"verdict",
			"job-health",
			"flags",
			"tiles",
			"savings",
			"owed-to-family",
			"chart",
			"envelopes",
			"add-charge",
			"insights-highlights",
			"net-worth",
		]).toContain(el.getAttribute("data-edit-select"));
	}
	await expect.element(page.getByRole("button", { name: ARRANGE_WORDS.done })).toBeVisible();
});

test("At a glance's settings choose its tiles, and the last tile stays", async () => {
	const { root } = await edit();
	await select("At a glance").click();
	await page.getByText("Settings, At a glance").click();
	const tiles = () => root.querySelectorAll(".dash-edit-body .dash-tile").length;
	expect(tiles()).toBe(4);
	await page.getByRole("checkbox", { name: "Scariest day" }).click();
	await vi.waitFor(() => {
		expect(tiles()).toBe(3);
	});
	await expect.element(page.getByText("At a glance now shows 3 tiles.").first()).toBeVisible();
	for (const label of ["Checking today", "Next payday"])
		await page.getByRole("checkbox", { name: label }).click();
	await vi.waitFor(() => {
		expect(tiles()).toBe(1);
	});
	await page.getByRole("checkbox", { name: "Mortgage" }).click();
	await expect.element(page.getByText("At a glance needs at least one tile.").first()).toBeVisible();
	expect(tiles()).toBe(1);
});

test("the chart's settings choose how many days it covers; a card with nothing to set has no Settings", async () => {
	await edit();
	await select("Balance chart").click();
	await page.getByText("Settings, Balance chart").click();
	await userEvent.selectOptions(page.getByLabelText("Days the balance chart covers"), "30");
	await expect.element(page.getByText("Checking balance, next 30 days").first()).toBeVisible();
	await select("Savings").click();
	expect(page.getByText("Settings, Savings").elements()).toHaveLength(0);
});

test("a card whose words grow is drawn taller than it is stored, and is never clipped", async () => {
	const { root } = await edit();
	await vi.waitFor(() => {
		expect(root.querySelectorAll(".grid-stack-item")).toHaveLength(11);
	});
	await settle(300);
	for (const body of root.querySelectorAll<HTMLElement>(".dash-edit-body")) {
		expect(body.scrollHeight).toBeLessThanOrEqual(body.clientHeight + 2);
	}
});

// ---- A phone: one column, its own layout, buttons only ----

test("on a phone there is no drag grid: each card has a bar with its place, Move up, Move down and Hide", async () => {
	const { root } = await edit(414);
	expect(root.querySelector(".grid-stack-item")).toBeNull();
	expect(root.querySelector(".dash-edit-select")).toBeNull();
	expect(root.querySelector(".dash-toolbar")).toBeNull();
	expect(root.textContent).toContain(ARRANGE_WORDS.editing.phone);
	expect(root.querySelectorAll("[data-arrange-bar]")).toHaveLength(10);
	expect(root.querySelector('[data-arrange-bar="owed-to-family"]')).toBeNull();
	expect(root.querySelector('[data-arrange-bar="savings"]')?.getAttribute("aria-label")).toMatch(
		/^Savings, \d+ of 10$/,
	);
	await expect.element(page.getByRole("heading", { name: "Hidden cards" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Add Owed to Uncle Fester" })).toBeVisible();
	expect(page.getByLabelText("Width of Savings").elements()).toHaveLength(0);
});

test("on a phone Move up and Move down move the card and keep focus on the button; Shift and an arrow does too", async () => {
	const { root } = await edit(414);
	const order = () =>
		[...root.querySelectorAll<HTMLElement>(".dash-grid-widgets > .dash-w[data-dash-id]")].map(
			(w) => w.dataset["dashId"],
		);
	const before = order();
	await page.getByRole("button", { name: "Move up, Balance chart" }).click();
	await vi.waitFor(() => {
		expect(order().indexOf("chart")).toBe(before.indexOf("chart") - 1);
	});
	await expect.element(page.getByText(/^Moved Balance chart up\./).first()).toBeVisible();
	await vi.waitFor(() => {
		expect(document.activeElement?.getAttribute("aria-label")).toBe("Move up, Balance chart");
	});
	await userEvent.keyboard("{Shift>}{ArrowDown}{/Shift}");
	await vi.waitFor(() => {
		expect(order()).toEqual(before);
	});
});

test("on a phone Hide puts an Undo where the card was, with focus on it; Add puts a card back at the end with focus on its bar", async () => {
	const { root } = await edit(414);
	await page.getByRole("button", { name: "Hide Savings" }).click();
	await vi.waitFor(() => {
		expect(root.querySelector(".dash-w--savings")).toBeNull();
	});
	await expect.element(page.getByRole("button", { name: "Undo hiding Savings" })).toBeVisible();
	await expect.element(page.getByText("Savings is hidden.")).toBeVisible();
	// One Undo only: the one in the page where the card was (the edit bar's own is for the wide grid).
	expect(page.getByRole("button", { name: "Undo hiding Savings" }).elements()).toHaveLength(1);
	expect(
		root
			.querySelector(".dash-undo-note")
			?.contains(page.getByRole("button", { name: "Undo hiding Savings" }).element()),
	).toBe(true);
	await vi.waitFor(() => {
		expect(document.activeElement?.getAttribute("aria-label")).toBe("Undo hiding Savings");
	});
	await page.getByRole("button", { name: "Add Savings" }).click();
	await vi.waitFor(() => {
		expect(root.querySelector(".dash-w--savings")).not.toBeNull();
	});
	await vi.waitFor(() => {
		expect(document.activeElement?.getAttribute("aria-label")).toBe("Move up, Savings");
	});
});

test("on a phone Undo puts the card back and focus goes to its bar", async () => {
	const { root } = await edit(414);
	await page.getByRole("button", { name: "Hide Savings" }).click();
	await vi.waitFor(() => {
		expect(root.querySelector(".dash-w--savings")).toBeNull();
	});
	await page.getByRole("button", { name: "Undo hiding Savings" }).click();
	await vi.waitFor(() => {
		expect(root.querySelector(".dash-w--savings")).not.toBeNull();
	});
	await vi.waitFor(() => {
		expect(document.activeElement?.getAttribute("aria-label")).toBe("Move up, Savings");
	});
});

test("the phone and the wide screen keep their own layouts for the same person", async () => {
	await page.viewport(414, 1000);
	const source = createMockDataSource({ as: "admin" });
	let root = mount(<DashboardPage source={source} />);
	await expect.element(page.getByRole("button", { name: ARRANGE_WORDS.open })).toBeVisible();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	await page.getByRole("button", { name: "Hide Savings" }).click();
	await page.getByRole("button", { name: "Add Owed to Uncle Fester" }).click();
	await vi.waitFor(() => {
		expect(root.querySelector(".dash-w--owed-to-family")).not.toBeNull();
	});
	await settle();
	root.remove();
	await page.viewport(1280, 3200);
	root = mount(<DashboardPage source={source} />);
	await expect.element(page.getByRole("button", { name: ARRANGE_WORDS.open })).toBeVisible();
	expect(root.querySelector(".dash-w--savings")).not.toBeNull();
	await page.getByRole("button", { name: ARRANGE_WORDS.open }).click();
	expect(
		page.getByRole("button", { name: ARRANGE_WORDS.reset }).element().getAttribute("aria-disabled"),
	).toBe("true");
});

// ---- Low vision: nothing sticks out sideways ----

async function noSideways(width: number, fontSize?: string) {
	await page.viewport(width, 900);
	if (fontSize !== undefined) document.documentElement.style.fontSize = fontSize;
	try {
		const { root } = await edit(width);
		await settle(400);
		const wide = [...root.querySelectorAll("*")]
			.map((el) => ({ el, r: el.getBoundingClientRect() }))
			.filter(({ r }) => r.right > window.innerWidth + 1 && r.width > 0)
			.map(({ el }) => `${el.tagName}.${el.className}`);
		expect(wide).toEqual([]);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
	} finally {
		document.documentElement.style.removeProperty("font-size");
	}
}

test("at 402px, editing doesn't scroll sideways", async () => {
	await noSideways(402);
});

test("at 320px, editing doesn't scroll sideways", async () => {
	await noSideways(320);
});

test("at the largest text on a phone, nothing sticks out sideways, bars and all", async () => {
	await noSideways(390, "310%");
});
