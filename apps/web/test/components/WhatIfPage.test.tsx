import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { DataSourceError, type DataSource, type Role } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { WhatIfPage } from "../../src/pages/what-if/WhatIfPage.tsx";
import { WHAT_IF_WORDS as W } from "../../src/pages/what-if/what-if-words.ts";
import {
	whatIfCuts,
	parseIsoDate,
	type ForecastRecurring,
	type Schedule,
	type WhatIfScenario,
} from "@home-budget/core";
import { whatIfStates } from "../../src/gallery-what-if.tsx";
import { WaysToCut, type WhatIfUi } from "../../src/pages/what-if/WhatIfPage.tsx";
import { blankDraft, type CutsState } from "../../src/pages/what-if/what-if-controller.ts";
import { mount, unmountAll, visibleText } from "./render.tsx";

async function open(
	options: MockOptions = {},
	{
		as = "member",
		wrap = (s: DataSource) => s,
		width = 402,
	}: { as?: Role; wrap?: (s: DataSource) => DataSource; width?: number } = {},
) {
	await page.viewport(width, 874);
	const root = mount(<WhatIfPage source={wrap(createMockDataSource({ ...options, as }))} />);
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
	await expect.poll(() => root.querySelector(".whatif-body") !== null).toBe(true);
	return root;
}

const kind = () => page.getByRole("combobox", { name: W.kindLabel, exact: true });
const add = () => page.getByRole("button", { name: W.add, exact: true });
const status = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>("[role=status].whatif-status");
	if (found === null) throw new Error("no status box");
	return found;
};

test("first visit: one heading, the plain note, no changes, the form and a result that says nothing is changed", async () => {
	const root = await open();
	expect(root.querySelectorAll("h1")).toHaveLength(1);
	await expect.element(page.getByText(W.intro)).toBeVisible();
	await expect.element(page.getByText(W.noChanges)).toBeVisible();
	await expect.element(kind()).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: W.changesTitle })).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: W.formTitle })).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: W.resultTitle })).toBeVisible();
	expect(visibleText(root)).toContain("Nothing is changed yet.");
	// The status box is in the page before it has words.
	expect(status(root).textContent).toBe("");
	// The chart is a named picture, and its numbers are behind a native fold.
	expect(root.querySelector("svg.whatif-chart")?.getAttribute("role")).toBe("img");
	expect(root.querySelector("details.whatif-numbers")).not.toBeNull();
	expect(root.querySelectorAll(".whatif-table tbody tr")).toHaveLength(90);
});

test("loading, then an error with Try again that works", async () => {
	let fail = true;
	await page.viewport(402, 874);
	const base = createMockDataSource({ as: "member" });
	const source: DataSource = {
		...base,
		partnerSnapshot: () => (fail ? Promise.reject(new DataSourceError("down")) : base.partnerSnapshot()),
	};
	const root = mount(<WhatIfPage source={source} />);
	await expect.element(page.getByText(W.loadError)).toBeVisible();
	fail = false;
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.poll(() => root.querySelector(".whatif-body") !== null).toBe(true);
});

test("skipping a bill lists it with what it does, and Remove takes it off with focus on the status", async () => {
	const root = await open();
	await page.getByRole("combobox", { name: W.billLabel }).selectOptions("crypt-insurance");
	await page.getByRole("radio", { name: W.whichAll }).click();
	await add().click();
	await expect
		.element(page.getByText("Skip Crypt insurance every time (3 in the next 90 days)").first())
		.toBeVisible();
	expect(status(root).textContent).toContain("Added: Skip Crypt insurance every time");
	expect(root.ownerDocument.activeElement).toBe(status(root));
	expect(visibleText(root)).toContain("$294.00 more over the 90 days.");
	expect(visibleText(root)).toContain("With these changes you would be better off.");
	await page
		.getByRole("button", { name: "Remove Skip Crypt insurance every time (3 in the next 90 days)" })
		.click();
	await expect.element(page.getByText(W.noChanges)).toBeVisible();
	expect(status(root).textContent).toContain("Removed: Skip Crypt insurance");
	expect(root.ownerDocument.activeElement).toBe(status(root));
	expect(visibleText(root)).toContain("Nothing is changed yet.");
});

test("a raise: the percent field says its mistake, then the change moves the end of the line", async () => {
	const root = await open();
	await kind().selectOptions("raise");
	await add().click();
	const percent = page.getByRole("textbox", { name: W.percentLabel });
	await expect.element(page.getByText("Enter a percent, like 5 or 2.5.")).toBeVisible();
	expect(percent.element().getAttribute("aria-invalid")).toBe("true");
	expect(root.ownerDocument.activeElement).toBe(percent.element());
	await percent.fill("5");
	await add().click();
	expect(visibleText(root)).toContain("A 5% raise for everyone's pay, from Thu, Dec 3");
	expect(visibleText(root)).toContain("$1,302.50 more over the 90 days.");
	expect(visibleText(root)).toContain("$21,571.40 instead of $20,268.90");
});

test("a job loss for one person: worse off, the facts side by side and the runway", async () => {
	const root = await open({}, { as: "admin" });
	await kind().selectOptions("job-loss");
	await page.getByRole("combobox", { name: W.personLabel }).selectOptions("morticia");
	await add().click();
	expect(visibleText(root)).toContain("Morticia's income stops on Thu, Dec 3");
	expect(visibleText(root)).toContain("With these changes you would be worse off.");
	const table = root.querySelector<HTMLTableElement>("table.whatif-facts");
	expect(table?.querySelectorAll("thead th").length).toBe(3);
	// The runway follows the scenario: Gomez's dividends still arrive, so the money does not run out.
	expect(table?.textContent).toContain(W.runway);
	expect(table?.textContent).toContain("No end: what comes in covers what goes out.");
	expect(table?.textContent).toContain("None");
});

test("a change that does nothing says why, with words and an icon", async () => {
	const root = await open();
	await kind().selectOptions("one-off");
	await page.getByRole("textbox", { name: W.nameLabel }).fill("Gift");
	await page.getByRole("textbox", { name: W.amountLabel }).fill("1");
	await page.getByLabelText(W.onLabel).fill("2027-03-03");
	await add().click();
	expect(visibleText(root)).toContain("Nothing to change: that day is after the 90 days.");
});

test("an expense that sends the account below zero says the day and the days", async () => {
	const root = await open();
	await kind().selectOptions("one-off");
	await page.getByRole("textbox", { name: W.nameLabel }).fill("Roof");
	await page.getByRole("textbox", { name: W.amountLabel }).fill("9000");
	await page.getByLabelText(W.onLabel).fill("2026-12-05");
	await add().click();
	expect(visibleText(root)).toContain("You would go below zero on Sat, Dec 5. You don't today.");
	expect(root.querySelector("table.whatif-facts")?.textContent).toContain("Sat, Dec 5");
});

test("the form is native controls with visible labels, and a date field cannot go back before today", async () => {
	const root = await open();
	await kind().selectOptions("move-bill");
	const to = root.querySelector<HTMLInputElement>('input[type="date"]');
	expect(to?.type).toBe("date");
	expect(to?.min).toBe("2026-12-03");
	for (const control of root.querySelectorAll("input, select, textarea")) {
		const id = control.getAttribute("id");
		expect(id !== null && root.querySelector(`label[for="${id}"]`) !== null).toBe(true);
	}
});

test("every button is at least 44px tall, on a phone", async () => {
	const root = await open();
	await page.getByRole("combobox", { name: W.billLabel }).selectOptions("crypt-insurance");
	await add().click();
	for (const button of root.querySelectorAll("button")) {
		expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	}
	for (const control of root.querySelectorAll("select, input[type=text], input[type=date]")) {
		expect(control.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	}
});

test("nothing scrolls sideways at 320px, with the numbers open", async () => {
	const root = await open({}, { width: 320 });
	root.querySelector("details")?.setAttribute("open", "");
	expect(root.ownerDocument.documentElement.scrollWidth).toBeLessThanOrEqual(320);
});

test("both roles can use it, and it is the same page", async () => {
	for (const as of ["member", "admin"] as const) {
		unmountAll();
		const root = await open({}, { as });
		await expect.element(kind()).toBeVisible();
		expect(root.querySelectorAll("h1")).toHaveLength(1);
	}
});

test("a household with no paychecks says so for a raise", async () => {
	const root = await open({ scenario: "empty" });
	await kind().selectOptions("raise");
	await page.getByRole("textbox", { name: W.percentLabel }).fill("5");
	await add().click();
	expect(visibleText(root)).toContain("Nothing to change: no paycheck falls on or after");
});

test("a household with no bills says so, and Add keeps its reason instead of going grey", async () => {
	const wrap = (source: DataSource): DataSource => ({
		...source,
		partnerSnapshot: async () => {
			const snapshot = await source.partnerSnapshot();
			return {
				...snapshot,
				ledger: {
					...snapshot.ledger,
					recurring: snapshot.ledger.recurring.filter((r) => r.paycheck !== undefined),
				},
			};
		},
	});
	const root = await open({}, { wrap });
	expect(visibleText(root)).toContain(W.noBills);
	expect(root.querySelectorAll("select")).toHaveLength(1);
	const button = add().element();
	expect(button.getAttribute("aria-disabled")).toBe("true");
	root.querySelector<HTMLButtonElement>("button[type=submit]")?.click();
	expect(root.querySelector("[role=status].whatif-status")?.textContent).toBe("");
	await kind().selectOptions("job-loss");
	expect(add().element().getAttribute("aria-disabled")).toBeNull();
});

test("all income stops: the runway row reads no end now and weeks with the change", async () => {
	const root = await open({}, { as: "admin" });
	await kind().selectOptions("income-stops");
	await add().click();
	expect(visibleText(root)).toContain("All income stops on Thu, Dec 3");
	const table = root.querySelector<HTMLTableElement>("table.whatif-facts");
	const row = [...(table?.querySelectorAll("tbody tr") ?? [])].find((r) => r.textContent.includes(W.runway));
	expect(row?.querySelectorAll("td").item(0).textContent).toBe("No end: what comes in covers what goes out.");
	expect(row?.querySelectorAll("td").item(1).textContent).toBe("About 6 weeks.");
});

// ---------------------------------------------------------------------------------------------------------------
// Opening from Ask Bob's link

test("a link's changes are on the list when the page opens, removable, with a status that says nothing is saved", async () => {
	history.replaceState(null, "", "/what-if?raise=5&loss=morticia&junk=1");
	try {
		const root = await open({}, { as: "admin" });
		expect(visibleText(root)).toContain("A 5% raise for everyone's pay, from Thu, Dec 3");
		expect(visibleText(root)).toContain("Morticia's income stops on Thu, Dec 3");
		expect(status(root).textContent).toBe(W.loadedFromLink(2));
		await page.getByRole("button", { name: "Remove Morticia's income stops on Thu, Dec 3" }).click();
		const labels = [
			...root.querySelectorAll(".whatif-items .whatif-item:not(.whatif-cut) .whatif-item-label"),
		].map((l) => l.textContent);
		expect(labels).toEqual(["A 5% raise for everyone's pay, from Thu, Dec 3"]);
	} finally {
		history.replaceState(null, "", "/");
	}
});

test("a link full of garbage opens an ordinary empty page", async () => {
	history.replaceState(null, "", `/what-if?raise=%zz&loss=<b>&skip=${"a".repeat(500)}&stop=2020-13-45`);
	try {
		const root = await open({}, { as: "admin" });
		await expect.element(page.getByText(W.noChanges)).toBeVisible();
		expect(status(root).textContent).toBe("");
	} finally {
		history.replaceState(null, "", "/");
	}
});

// ---------------------------------------------------------------------------------------------------------------
// Ways to cut

test("the page lists ways to cut for what is on the list, and Add to what if puts one on it with focus on the status", async () => {
	const root = await open({}, { as: "admin" });
	await kind().selectOptions("income-stops");
	await add().click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.cutsTitle })).toBeVisible();
	const button = page.getByRole("button", { name: /^Add to what if: / }).first();
	await expect.element(button).toBeVisible();
	const before = root.querySelectorAll(".whatif-items .whatif-item").length;
	await button.click();
	expect(root.querySelectorAll(".whatif-items .whatif-item").length).toBeGreaterThan(before);
	expect(status(root).textContent).toContain("Added: Cut ");
	expect(root.ownerDocument.activeElement).toBe(status(root));
});

const d = parseIsoDate;
const today = d("2026-12-03");
const monthly = (day: number): Schedule => ({
	unit: "month",
	every: 1,
	day,
	start: d("2026-01-01"),
	shift: "none",
});
const item = (
	id: string,
	name: string,
	amountCents: number,
	day: number,
	over: Partial<ForecastRecurring> = {},
): ForecastRecurring => ({ id, name, amountCents, schedule: monthly(day), ...over });
const household = [
	item("pay", "Gomez paycheck", 150_000, 1, { paycheck: "paycheck", ownerId: "gomez", kind: "income" }),
	item("lair", "Lair upkeep", -90_000, 10, { kind: "fixed" }),
	item("gym", "Gym", -4_000, 8, { kind: "subscription" }),
	item("mort", "Mortgage", -100_000, 3, { kind: "fixed" }),
];
const people = [{ id: "gomez", name: "Gomez" }];
const cutsFor = (
	openingCents: number,
	recurring = household,
	scenarios: WhatIfScenario[] = [],
): CutsState => ({
	kind: "ready",
	cuts: whatIfCuts(
		{ forecast: { today, openingCents, entries: [], recurring, envelopes: [], moves: [] }, people },
		scenarios,
	),
});
const noUi = (over: Partial<WhatIfUi> = {}): WhatIfUi => ({
	draft: blankDraft("skip-bill", today),
	errors: {},
	status: "",
	focus: { id: "none", seq: 0 },
	onKind: () => {},
	onSet: () => {},
	onAdd: () => {},
	onRemove: () => {},
	onClear: () => {},
	onAddCut: () => {},
	onAddChosen: () => {},
	...over,
});

test("ways to cut, the gap closed: the smallest set, the button for it and one for each cut", async () => {
	const state = cutsFor(150_000);
	if (state.kind !== "ready") throw new Error("no cuts");
	expect(state.cuts.state).toBe("closed");
	const picked: string[] = [];
	let all = 0;
	const root = mount(
		<WaysToCut
			state={state}
			ui={noUi({
				onAddCut: (id) => {
					picked.push(id);
				},
				onAddChosen: () => {
					all += 1;
				},
			})}
		/>,
	);
	await expect.element(page.getByRole("heading", { level: 2, name: W.cutsTitle })).toBeVisible();
	expect(visibleText(root)).toContain("You would be short by");
	expect(visibleText(root)).toContain("The smallest set I found is");
	await page.getByRole("button", { name: W.addChosen(state.cuts.chosen.length), exact: true }).click();
	expect(all).toBe(1);
	await page.getByRole("button", { name: "Add to what if: Gym", exact: true }).click();
	expect(picked).toEqual(["item:gym"]);
	// Each row says what it is, what it saves and the runway; the group is in words.
	expect(visibleText(root)).toContain("Lair upkeep (Big bill)");
	expect(visibleText(root)).toContain("Gym (Subscription)");
	expect(visibleText(root)).toContain(
		"saves $120.00 over the 90 days, about $40.00 a month: the money would last about 16 weeks.",
	);
	// The mortgage is never offered.
	expect(visibleText(root)).not.toContain("Mortgage");
	// The buttons' names start with the visible words (label in name).
	for (const b of root.querySelectorAll("button")) {
		const visible = b.textContent.trim();
		const name = b.getAttribute("aria-label") ?? visible;
		expect(name.startsWith(visible)).toBe(true);
		expect(b.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	}
});

test("ways to cut, the gap not closable: it says so plainly and still lists what helps", async () => {
	const state = cutsFor(10_000);
	if (state.kind !== "ready") throw new Error("no cuts");
	expect(state.cuts.state).toBe("not-closable");
	const root = mount(<WaysToCut state={state} ui={noUi()} />);
	expect(visibleText(root)).toContain("you would still be short by");
	expect(root.querySelector(".hb-banner--bad")).not.toBeNull();
	await expect.element(page.getByRole("button", { name: /^Add (this cut|these \d+ cuts)$/ })).toBeVisible();
});

test("ways to cut, no shortfall: nothing has to be cut, the cuts are still there and no set button", async () => {
	const state = cutsFor(2_000_000);
	if (state.kind !== "ready") throw new Error("no cuts");
	expect(state.cuts.state).toBe("no-shortfall");
	const root = mount(<WaysToCut state={state} ui={noUi()} />);
	expect(visibleText(root)).toContain("Nothing has to be cut");
	expect(root.querySelector(".hb-banner--info")).not.toBeNull();
	expect(page.getByRole("button", { name: /^Add (this cut|these)/ }).elements()).toHaveLength(0);
	await expect.element(page.getByRole("button", { name: "Add to what if: Gym", exact: true })).toBeVisible();
});

test("ways to cut, nothing to cut: says what is never cut, with no buttons", async () => {
	const state = cutsFor(
		0,
		household.filter((r) => r.id === "pay" || r.id === "mort"),
	);
	if (state.kind !== "ready") throw new Error("no cuts");
	expect(state.cuts.state).toBe("nothing");
	const root = mount(<WaysToCut state={state} ui={noUi()} />);
	await expect.element(page.getByText(W.cutsNothingTitle)).toBeVisible();
	expect(visibleText(root)).toContain("not the mortgage, Escrow, a loan or savings");
	expect(root.querySelectorAll("button")).toHaveLength(0);
});

test("ways to cut, the error: says so and the rest of the page is not touched", async () => {
	const root = mount(<WaysToCut state={{ kind: "error" }} ui={noUi()} />);
	await expect.element(page.getByText(W.cutsErrorTitle)).toBeVisible();
	expect(visibleText(root)).toContain(W.cutsErrorBody);
	expect(root.querySelectorAll("button")).toHaveLength(0);
});

test("ways to cut, still loading: only the plain note", () => {
	const root = mount(<WaysToCut state={{ kind: "loading" }} ui={noUi()} />);
	expect(visibleText(root)).toContain(W.cutsIntro);
	expect(root.querySelectorAll("button")).toHaveLength(0);
});

test("every state in the gallery draws the cuts section", () => {
	const states = whatIfStates();
	const titles = states.map((s) => s.title);
	expect(titles).toContain("What if: nothing to cut");
	expect(titles).toContain("What if: the ways to cut could not be worked out");
	for (const s of states) {
		const root = mount(s.node);
		expect(root.querySelector("h2")?.textContent).not.toBeUndefined();
		expect(visibleText(root)).toContain(W.cutsTitle);
		unmountAll();
	}
});

test("a link's changes are read once: removing one, leaving the page and coming back does not bring it back", async () => {
	history.replaceState(null, "", "/what-if?raise=5&loss=morticia&as=member&mock=full");
	try {
		const root = await open();
		await expect.poll(() => status(root).textContent).toContain(W.loadedFromLink(2));
		// The page has read the link: the address keeps the switches and loses the changes.
		expect(location.pathname).toBe("/what-if");
		expect(location.search).toBe("?as=member&mock=full");
		const remove = page.getByRole("button", { name: /^Remove / }).first();
		await remove.click();
		await expect.poll(() => status(root).textContent).toContain("Removed:");
		unmountAll();
		// Away and back: a new page reads the address, which has no changes in it.
		const back = await open();
		expect(visibleText(back)).toContain(W.noChanges);
		expect(location.search).toBe("?as=member&mock=full");
	} finally {
		history.replaceState(null, "", "/");
	}
});
