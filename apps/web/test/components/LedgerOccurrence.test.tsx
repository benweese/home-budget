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
		(b) =>
			b.querySelector(".ledger-entry-name") !== null &&
			/−\$/.test(b.textContent) &&
			!/mortgage/i.test(b.textContent),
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

// "Update the recurring amount from now on?" after a date's amount changes (MR-256).
const ruleOf = async (source: DataSource, name: string) => {
	const rows = (await source.recurringSnapshot()).items.filter((i) => i.name === name);
	return rows.toSorted((a, b) => a.schedule.start.localeCompare(b.schedule.start)).at(-1);
};

/**
 * The demo's Recurring page and its Ledger name their items with different ids, so a source that lets the Recurring page list the
 * Ledger's item (by the id the line carries) stands in for the real one, where both read the same rows.
 */
function linked(source: DataSource): DataSource {
	/** The page's id for each Ledger item id, by name. */
	const pageIds = async (): Promise<Map<string, string>> => {
		const ledger = (await source.ledgerSnapshot()).ledger.recurring;
		const page = (await source.recurringSnapshot()).items;
		return new Map(
			ledger.flatMap((l) => {
				const same = page.find((p) => p.name === l.name);
				return same === undefined ? [] : [[l.id, same.id] as const];
			}),
		);
	};
	return {
		...source,
		recurringSnapshot: async () => {
			const snapshot = await source.recurringSnapshot();
			const byPage = new Map([...(await pageIds())].map(([ledgerId, pageId]) => [pageId, ledgerId]));
			return { ...snapshot, items: snapshot.items.map((i) => ({ ...i, id: byPage.get(i.id) ?? i.id })) };
		},
		saveRecurring: async (body) => {
			const pageId = body.id === undefined ? undefined : (await pageIds()).get(body.id);
			const result = await source.saveRecurring(pageId === undefined ? body : { ...body, id: pageId });
			return result;
		},
	};
}

async function openWith(as: "admin" | "member", wrap: (source: DataSource) => DataSource = (s) => s) {
	await page.viewport(1280, 900);
	const source = wrap(createMockDataSource({ as }));
	const root = mount(<LedgerPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Add a transaction" }).first()).toBeVisible();
	return { root, source };
}

test("after a new amount the admin is asked whether to update the recurring amount, with 44px answers and focus on the status", async () => {
	const { root, source } = await openWith("admin", linked);
	const { line, name } = firstBill(root);
	const before = await ruleOf(source, name);
	line.click();
	await page.getByRole("textbox", { name: "Amount" }).fill("987.65");
	await page.getByRole("button", { name: "Save for this date only" }).click();
	await expect.element(page.getByText("Update the recurring amount from now on?")).toBeVisible();
	await expect
		.element(page.getByText(/^This date is now .*987\.65\. The recurring amount is /))
		.toBeVisible();
	const yes = page.getByRole("button", { name: "Yes, update the recurring amount" });
	const no = page.getByRole("button", { name: "No, just this time" });
	await expect.element(yes).toBeVisible();
	await expect.element(no).toBeVisible();
	expect(yes.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	expect(no.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	expect(document.activeElement).toBe(root.querySelector("[data-occurrence-status]"));
	expect(root.querySelector('[role="group"]')?.textContent).toContain("No, just this time");
	// No: the date keeps its own amount, the rule is untouched, and the question is gone.
	await no.click();
	await expect
		.element(page.getByText("Kept for this date only. The recurring amount is unchanged."))
		.toBeVisible();
	expect(page.getByText("Update the recurring amount from now on?").elements()).toHaveLength(0);
	expect((await ruleOf(source, name))?.amountCents).toBe(before?.amountCents);
	expect(document.activeElement).toBe(root.querySelector("[data-occurrence-status]"));
});

test("Yes changes the recurring amount from this date on and says so", async () => {
	const { root, source } = await openWith("admin", linked);
	const { line, name, id } = firstBill(root);
	const before = await ruleOf(source, name);
	line.click();
	await page.getByRole("textbox", { name: "Amount" }).fill("987.65");
	await page.getByRole("button", { name: "Save for this date only" }).click();
	await page.getByRole("button", { name: "Yes, update the recurring amount" }).click();
	await expect.element(page.getByText(/is now \$987\.65 from .*Recurring page/)).toBeVisible();
	const after = await ruleOf(source, name);
	expect(Math.abs(after?.amountCents ?? 0)).toBe(98_765);
	expect(after?.id).not.toBe(before?.id);
	// The date reads the new amount. (The demo's Ledger keeps its own copy of the items, so only the Worker's test can see the
	// date stop reading as changed once the rule says the same.)
	expect(root.querySelector(`[data-entry-id="${CSS.escape(id)}"]`)?.textContent).toContain("987.65");
	expect(page.getByText("Update the recurring amount from now on?").elements()).toHaveLength(0);
});

test("a Member is not asked: only an admin changes the Recurring page", async () => {
	const { root } = await openWith("member");
	firstBill(root).line.click();
	await page.getByRole("textbox", { name: "Amount" }).fill("987.65");
	await page.getByRole("button", { name: "Save for this date only" }).click();
	await expect
		.element(page.getByText(/only\. The recurring item and every other date are unchanged\./))
		.toBeVisible();
	expect(page.getByText("Update the recurring amount from now on?").elements()).toHaveLength(0);
});

test("a refused Yes says so, keeps the date's own amount and leaves the question to try again", async () => {
	const { root } = await openWith("admin");
	await page.viewport(1280, 900);
	root.remove();
	const real = createMockDataSource({ as: "admin" });
	const source: DataSource = {
		...real,
		saveRecurring: () => Promise.resolve({ kind: "stale", message: "That item changed." }),
	};
	const mounted = mount(<LedgerPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Add a transaction" }).first()).toBeVisible();
	const { line, id } = firstBill(mounted);
	line.click();
	await page.getByRole("textbox", { name: "Amount" }).fill("987.65");
	await page.getByRole("button", { name: "Save for this date only" }).click();
	await page.getByRole("button", { name: "Yes, update the recurring amount" }).click();
	await expect.element(page.getByText(/recurring amount was not updated/)).toBeVisible();
	expect(mounted.querySelector(`[data-entry-id="${CSS.escape(id)}"]`)?.textContent).toContain("987.65");
});
