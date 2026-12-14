import { afterEach, expect, test } from "vitest";
import { page } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { mount } from "./render.tsx";

// Edit this one, Skip this one and Put it back on a planned date of a recurring item (MR-251, MR-252): every state of the panel.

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

/** The planned lines of recurring items on the days on show. */
const planned = (root: HTMLElement): HTMLElement[] => [
	...root.querySelectorAll<HTMLElement>('button[data-entry-id^="recurring:"]'),
];
/** The first planned bill (money out) on show, and its own words. */
const firstBill = (root: HTMLElement) => {
	const line = planned(root).find(
		(b) => b.querySelector(".ledger-entry-name") !== null && /−\$/.test(b.textContent),
	);
	if (line === undefined) throw new Error("no planned bill on show");
	return {
		line,
		id: line.dataset.entryId ?? "",
		name: line.querySelector(".ledger-entry-name")?.textContent ?? "",
	};
};
const panel = (root: HTMLElement): HTMLElement | null => root.querySelector(".ledger-occurrence");
const status = (root: HTMLElement): string =>
	root.querySelector("[data-occurrence-status]")?.textContent ?? "";

test("a planned date is a button named for what it does, and opens a panel that says it changes only this date", async () => {
	const root = await open();
	const { line, name } = firstBill(root);
	expect(line.textContent).toContain("Edit this one: ");
	expect(panel(root)).toBeNull();
	line.click();
	await expect.element(page.getByRole("heading", { name: `Edit this one: ${name}` })).toBeVisible();
	await expect.element(page.getByText(/^Changes only this date\./)).toBeVisible();
	await expect.element(page.getByRole("textbox", { name: "Amount" })).toBeVisible();
	await expect.element(page.getByRole("textbox", { name: "What is it?" })).toBeVisible();
	await expect.element(page.getByLabelText("Which day?")).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Save for this date only" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Skip this one" })).toBeVisible();
	// Nothing to put back yet, and focus is in the first field.
	expect(page.getByRole("button", { name: "Put it back to the schedule" }).elements()).toHaveLength(0);
	expect(document.activeElement).toBe(page.getByRole("textbox", { name: "Amount" }).element());
	expect(line.getAttribute("aria-expanded")).toBe("true");
});

test("saving a new amount changes that date alone, says so, and offers Put it back", async () => {
	const root = await open();
	const { line, id, name } = firstBill(root);
	line.click();
	await page.getByRole("textbox", { name: "Amount" }).fill("987.65");
	await page.getByRole("button", { name: "Save for this date only" }).click();
	await expect
		.element(page.getByText(/only\. The recurring item and every other date are unchanged\./))
		.toBeVisible();
	expect(status(root)).toContain(`Changed ${name} for`);
	// The line reads the new amount and what the schedule says; the panel is down to its status line.
	const changed = root.querySelector(`[data-entry-id="${CSS.escape(id)}"]`);
	expect(changed?.textContent).toContain("987.65");
	expect(changed?.textContent).toContain("Changed for this date only. Usually");
	expect(root.querySelector(".ledger-occurrence form")).toBeNull();
	// Every other date of the item is as before.
	const others = planned(root).filter(
		(b) => b.dataset.entryId !== id && b.querySelector(".ledger-entry-name")?.textContent === name,
	);
	for (const other of others) expect(other.textContent).not.toContain("Changed for this date only");
	// Focus is on the status line.
	expect(document.activeElement).toBe(root.querySelector("[data-occurrence-status]"));
	// Put it back (the notice's own button) undoes it.
	await page.getByRole("button", { name: "Put it back", exact: true }).click();
	await expect.element(page.getByText(/is back on .*, as the schedule says\./)).toBeVisible();
	expect(root.querySelector(`[data-entry-id="${CSS.escape(id)}"]`)?.textContent).not.toContain("987.65");
});

test("a mistake sits on its field and in one summary, and focus goes to the first bad field", async () => {
	const root = await open();
	firstBill(root).line.click();
	await page.getByRole("textbox", { name: "Amount" }).fill("lots");
	await page.getByRole("textbox", { name: "What is it?" }).fill("");
	await page.getByRole("button", { name: "Save for this date only" }).click();
	await expect
		.element(page.getByText("Nothing was saved. Fix the 2 marked fields and try again."))
		.toBeVisible();
	await expect.element(page.getByText("Enter an amount in dollars and cents, like 12.50.")).toBeVisible();
	await expect.element(page.getByText("Say what it is.")).toBeVisible();
	expect(document.activeElement).toBe(page.getByRole("textbox", { name: "Amount" }).element());
	// Typing takes the mistakes away.
	await page.getByRole("textbox", { name: "Amount" }).fill("12");
	expect(status(root)).toBe("");
});

test("typing what the schedule says already is said in words and saves nothing", async () => {
	const root = await open();
	firstBill(root).line.click();
	await page.getByRole("button", { name: "Save for this date only" }).click();
	await expect
		.element(page.getByText("That is what the schedule says already, so nothing was saved."))
		.toBeVisible();
	expect(panel(root)?.querySelector("form")).not.toBeNull();
});

test("Skip this one takes the date out of the day, lists it as skipped, and Put it back brings it back", async () => {
	const root = await open();
	const { id, name, line } = firstBill(root);
	line.click();
	await page.getByRole("button", { name: "Skip this one" }).click();
	await expect
		.element(page.getByText(/only\. Later dates still come\. Put it back any time\./))
		.toBeVisible();
	expect(root.querySelector(`button[data-entry-id="${CSS.escape(id)}"]`)).toBeNull();
	const skipped = root.querySelector<HTMLElement>(".ledger-skipped-line");
	expect(skipped?.textContent).toContain(name);
	expect(skipped?.textContent).toContain("only. The rest of the schedule is unchanged.");
	// The skipped line's own button is named for what it puts back.
	const button = page.getByRole("button", { name: `Put it back: ${name}, `, exact: false }).first();
	await expect.element(button).toBeVisible();
	await button.click();
	await expect.element(page.getByText(/is back on .*, as the schedule says\./)).toBeVisible();
	expect(root.querySelector(`button[data-entry-id="${CSS.escape(id)}"]`)).not.toBeNull();
	expect(root.querySelector(".ledger-skipped-line")).toBeNull();
});

test("Close shuts the panel and puts focus back on the line", async () => {
	const root = await open();
	const { id, line } = firstBill(root);
	line.click();
	await page.getByRole("button", { name: "Close" }).click();
	expect(panel(root)).toBeNull();
	expect(document.activeElement).toBe(root.querySelector(`button[data-entry-id="${CSS.escape(id)}"]`));
});

test("a planned date opens in the place of an open transaction's form, and an Add shuts it", async () => {
	const root = await open();
	firstBill(root).line.click();
	await expect.element(page.getByRole("heading", { name: /^Edit this one: / })).toBeVisible();
	await page.getByRole("button", { name: "Add a transaction" }).first().click();
	expect(panel(root)).toBeNull();
	await expect.element(page.getByRole("heading", { name: "Add a transaction" })).toBeVisible();
});

test("a server that can't be reached says nothing was changed, and the form stays", async () => {
	const root = await open((source) => ({
		...source,
		editOccurrence: () => Promise.reject(new DataSourceError("")),
		skipOccurrence: () => Promise.reject(new DataSourceError("")),
	}));
	firstBill(root).line.click();
	await page.getByRole("textbox", { name: "Amount" }).fill("5.55");
	await page.getByRole("button", { name: "Save for this date only" }).click();
	await expect
		.element(page.getByText("Couldn't reach the server, so nothing was changed. Try again."))
		.toBeVisible();
	expect(panel(root)?.querySelector("form")).not.toBeNull();
	await page.getByRole("button", { name: "Skip this one" }).click();
	await expect
		.element(page.getByText("Couldn't reach the server, so nothing was changed. Try again."))
		.toBeVisible();
});

test("a date that has gone (the page is behind) says so in words and reads again", async () => {
	const root = await open((source) => ({
		...source,
		skipOccurrence: () =>
			Promise.resolve({
				ok: false,
				kind: "gone",
				message: "That planned line isn't on the Ledger any more.",
			}),
	}));
	firstBill(root).line.click();
	await page.getByRole("button", { name: "Skip this one" }).click();
	await expect.element(page.getByText("That planned line isn't on the Ledger any more.")).toBeVisible();
	expect(panel(root)?.querySelector("form")).toBeNull();
});

test("on a phone at 320px with the panel open nothing scrolls sideways, and the buttons are 44px tall", async () => {
	const root = await open((s) => s, 320);
	const bill = planned(root).find((b) => /−\$/.test(b.textContent));
	if (bill === undefined) {
		// A phone shows one day: go to a day that has a planned bill.
		await page.getByRole("button", { name: /^Next/ }).first().click();
	}
	const line = planned(root).find((b) => /−\$/.test(b.textContent));
	if (line === undefined) throw new Error("no planned bill");
	line.click();
	await expect.element(page.getByRole("button", { name: "Save for this date only" })).toBeVisible();
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	for (const name of ["Save for this date only", "Skip this one", "Close"]) {
		const box = page.getByRole("button", { name }).element().getBoundingClientRect();
		expect(box.height).toBeGreaterThanOrEqual(44);
	}
});
