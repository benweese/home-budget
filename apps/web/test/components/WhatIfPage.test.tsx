import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { DataSourceError, type DataSource, type Role } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { WhatIfPage } from "../../src/pages/what-if/WhatIfPage.tsx";
import { WHAT_IF_WORDS as W } from "../../src/pages/what-if/what-if-words.ts";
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
	expect(table?.textContent).toContain("About 6 weeks.");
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
