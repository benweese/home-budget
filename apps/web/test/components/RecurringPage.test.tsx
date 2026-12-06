import { expect, test, vi } from "vitest";
import {
	recurringBasis,
	recurringBlankForm,
	recurringPage,
	recurringSummary,
	type RecurringSnapshot,
} from "@home-budget/core";
import { recurringSnapshot } from "@home-budget/mocks";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { RecurringPage, RecurringView, type RecurringUi } from "../../src/pages/recurring/RecurringPage.tsx";
import { recurringList } from "../../src/pages/recurring/recurring-list.ts";
import { RECURRING_WORDS as W } from "../../src/pages/recurring/recurring-words.ts";
import { mount, spokenText, unmountAll, visibleText } from "./render.tsx";

/** The page as the admin, in a mock state. `wrap` changes what the source does. */
async function open(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	await page.viewport(390, 844);
	const mock = createMockDataSource({ as: "admin", ...options });
	const source = wrap(mock);
	const root = mount(<RecurringPage role="admin" source={source} />);
	return { root, source, mock };
}
const ready = async (): Promise<void> => {
	await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
};
const statusBox = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".rci-notice-box");
	if (found === null) throw new Error("no status box");
	return found;
};
const rows = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".hb-row")];
const rowTitles = (root: HTMLElement): (string | undefined)[] =>
	rows(root).map((r) => r.querySelector("h4")?.textContent);
const rowFor = (root: HTMLElement, name: string): HTMLElement => {
	const found = rows(root).find((r) => r.querySelector("h4")?.textContent === name);
	if (found === undefined) throw new Error(`no row for ${name}`);
	return found;
};
const field = (name: string) => page.getByRole("textbox", { name, exact: true });
const choice = (name: string) => page.getByRole("combobox", { name, exact: true });
const dateField = (name: string): HTMLInputElement => {
	const el = page.getByLabelText(name, { exact: true }).element();
	if (!(el instanceof HTMLInputElement)) throw new Error(`${name} is not an input`);
	return el;
};
const typed = (name: string): HTMLInputElement => {
	const el = field(name).element();
	if (!(el instanceof HTMLInputElement)) throw new Error(`${name} is not a text field`);
	return el;
};
const chosen = (name: string): HTMLSelectElement => {
	const el = choice(name).element();
	if (!(el instanceof HTMLSelectElement)) throw new Error(`${name} is not a select`);
	return el;
};
const addButton = () => page.getByRole("button", { name: W.add, exact: true });
const saveButton = () => page.getByRole("button", { name: /^Save item|^Saving item/ });
const openAdd = async (): Promise<void> => {
	await addButton().click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.formAddHeading })).toBeVisible();
};
const fillGood = async (name = "Cobweb dusting"): Promise<void> => {
	await field(W.nameLabel).fill(name);
	await field(W.amountLabel).fill("45.00");
	await choice(W.dayLabel).selectOptions("12");
};
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

// ---------------------------------------------------------------------------------------------------------------
// Loading, error, not for you

test("loading: a status says Loading… and none of the page's cards are there", async () => {
	const { root } = await open({ scenario: "loading" });
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(root.querySelector("h2")).toBeNull();
	expect(root.querySelector("[role=status]")).not.toBeNull();
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
});

test("error: says it couldn't load, with Try again that reads it again", async () => {
	let calls = 0;
	await open({}, (source) => ({
		...source,
		recurringSnapshot: () => {
			calls += 1;
			return calls === 1
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.recurringSnapshot();
		},
	}));
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await ready();
	expect(calls).toBe(2);
});

test("a Member sees 'This page is for the admin' and the page never asks for its data", async () => {
	await page.viewport(390, 844);
	const source = createMockDataSource();
	const read = vi.spyOn(source, "recurringSnapshot");
	const root = mount(<RecurringPage role="member" source={source} />);
	await expect.element(page.getByRole("heading", { level: 1, name: W.forAdminTitle })).toBeVisible();
	expect(read).not.toHaveBeenCalled();
	expect(root.querySelector(".rec")).toBeNull();
	expect(root.querySelectorAll("button, input, select")).toHaveLength(0);
	expect(root.querySelectorAll("a")).toHaveLength(0);
});

test("opening the page doesn't move focus: it stays where it was until a press asks for it", async () => {
	const { root } = await open();
	await ready();
	await flush();
	expect(document.activeElement).toBe(document.body);
	expect(root.contains(document.activeElement)).toBe(false);
});

// ---------------------------------------------------------------------------------------------------------------
// The list

test("list: the heading, the intro, the count, and each item with every fact in words, running first", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
	await expect.element(page.getByText(W.intro)).toBeVisible();
	expect(rows(root)).toHaveLength(7);
	const mortgage = rowFor(root, "Mortgage set-aside");
	// A compact row: the name, the amount and the next day, the status in words, and what it repeats as.
	for (const words of ["Next Dec 4, tomorrow", "Running", "Fixed bill", "Every 2 weeks on Friday"]) {
		expect(mortgage.textContent, words).toContain(words);
	}
	expect(mortgage.textContent).toContain("2 entries dated today or later are tied to it.");
	// The amount follows the money rule: what goes out is red with the minus, and a screen reader hears "minus".
	const amount = mortgage.querySelector(".hb-money");
	expect(amount?.classList.contains("hb-money--out")).toBe(true);
	expect(amount && visibleText(amount)).toBe("\u2212$725.00");
	expect(amount && spokenText(amount)).toBe("minus $725.00");
	expect(root.querySelector(".hb-list-count")?.textContent).toContain("7");
	// Grouped by type, each group with its heading, count and month's share.
	expect([...root.querySelectorAll(".rci-group-title")].map((h) => h.textContent)).toEqual([
		"Money out",
		"Money in",
		"Transfers",
	]);
	expect([...root.querySelectorAll(".rci-group-facts")].map((p) => p.textContent)).toEqual([
		"4 items.About $1,932.89 a month out.",
		"2 items.About $8,166.67 a month in.",
		"1 item.About $43.33 a month out.",
	]);
	// Inside a group the soonest next day comes first.
	expect(rowTitles(root)).toEqual([
		"Mortgage set-aside",
		"Thing's manicure",
		"Electric (Fester's light bulbs)",
		"Crypt insurance",
		"Gomez's dividends",
		"Morticia's gallery",
		"Pugsley's allowance",
	]);
	// Opening a row's form has every fact in words, as a summary list.
	await page.getByRole("button", { name: W.editLabel("Mortgage set-aside"), exact: true }).click();
	const saved = root.querySelector(".rci-saved");
	for (const term of [W.amountTerm, W.kindTerm, W.repeatsTerm, W.statusTerm, W.comingTerm]) {
		expect(saved?.textContent, term).toContain(term);
	}
	const savedAmount = saved?.querySelector(".hb-money");
	expect(savedAmount?.classList.contains("hb-money--out")).toBe(true);
	expect(saved?.textContent).toContain("(Money out)");
	// No item says ENVELOPE: that kind is never offered.
	expect(root.textContent).not.toMatch(/envelope placeholder/i);
});

test("each row's buttons name the item, so a list of buttons can be told apart", async () => {
	await open();
	await ready();
	for (const label of [
		W.editLabel("Crypt insurance"),
		W.endLabelFor("Crypt insurance"),
		W.removeLabel("Crypt insurance"),
	]) {
		await expect.element(page.getByRole("button", { name: label, exact: true })).toBeVisible();
	}
});

test("empty: says there are no items yet and how to add one", async () => {
	const { root } = await open({ recurring: "empty" });
	await ready();
	await expect.element(page.getByText(W.emptyTitle)).toBeVisible();
	await expect.element(page.getByText(W.emptyBody)).toBeVisible();
	expect(rows(root)).toHaveLength(0);
	await expect.element(addButton()).toBeVisible();
});

test("the filter narrows the list as it is typed; a filter that finds nothing says so, with a way back", async () => {
	const { root } = await open();
	await ready();
	await field(W.filterLabel).fill("electric");
	await expect.poll(() => rowTitles(root)).toEqual(["Electric (Fester's light bulbs)"]);
	await field(W.filterLabel).fill("zzzz");
	await expect.element(page.getByText(W.noneShown)).toBeVisible();
	expect(rows(root)).toHaveLength(0);
	await page.getByRole("button", { name: W.clearFilter }).click();
	await expect.poll(() => rows(root).length).toBe(7);
	expect(typed(W.filterLabel).value).toBe("");
});

test("the Kind filter shows one kind, the subscriptions line totals the running ones, and Clear the filter resets both", async () => {
	const { root } = await open({ recurring: "kinds" });
	await ready();
	await expect
		.element(page.getByText("2 subscriptions cost about $24.24 a month ($290.88 a year)."))
		.toBeVisible();
	expect(chosen(W.kindFilterLabel).value).toBe("");
	await choice(W.kindFilterLabel).selectOptions("subscription");
	await expect.poll(() => rowTitles(root).sort()).toEqual(["Cobweb TV", "Spider times"]);
	await expect.element(page.getByText("Showing 2 of 12.")).toBeVisible();
	await choice(W.kindFilterLabel).selectOptions("other");
	await expect.poll(() => rowTitles(root)).toEqual(["Cousin Itt's tip jar"]);
	// The totals cover the whole table, not what the filter shows.
	await expect.element(page.getByText(/^2 subscriptions cost about/)).toBeVisible();
	await choice(W.kindFilterLabel).selectOptions("flex");
	await field(W.filterLabel).fill("zzzz");
	await expect.element(page.getByText(W.noneShownBoth)).toBeVisible();
	await page.getByRole("button", { name: W.clearFilter }).click();
	await expect.poll(() => rows(root).length).toBe(12);
	expect(chosen(W.kindFilterLabel).value).toBe("");
	expect(typed(W.filterLabel).value).toBe("");
});

test("one bill that falls twice a month, once on each payday, is listed twice and is not flagged as a duplicate", async () => {
	const { root } = await open({ recurring: "kinds" });
	await ready();
	await field(W.filterLabel).fill("hearse");
	await expect.poll(() => rowTitles(root)).toEqual(["Hearse payment", "Hearse payment"]);
	expect(root.querySelector(".rci-problem-count")).toBeNull();
	expect(root.textContent).not.toContain("runs at the same time");
});

test("a list with no subscriptions has no subscriptions line", async () => {
	const { root } = await open();
	await ready();
	expect(root.querySelector(".rci-subscriptions")).toBeNull();
});

test("the kind picker in the form offers Subscription and Other", async () => {
	await open();
	await ready();
	await openAdd();
	const labels = [...chosen(W.kindLabel).options].map((o) => o.textContent);
	expect(labels).toEqual([
		"Fixed bill",
		"Variable bill",
		"Flex spending",
		"Subscription",
		"Transfer",
		"Income",
		"Other",
	]);
});

test("problem rows: the count says how many need fixing, each row says why in words with an icon", async () => {
	const { root } = await open({ recurring: "problems" });
	await ready();
	expect(rows(root)).toHaveLength(10);
	expect(root.querySelector(".hb-list-problem svg[aria-hidden=true]")).not.toBeNull();
	const flagged = rows(root).filter((r) => r.querySelector(".rci-problems") !== null);
	expect(flagged.map((r) => r.querySelector("h4")?.textContent).sort()).toEqual([
		"Cobweb refund",
		"Old gym",
		"Raven feed",
	]);
	for (const row of flagged) {
		expect(row.querySelector(".hb-chip svg[aria-hidden=true]")).not.toBeNull();
		expect(row.querySelector(".hb-row-chips")?.textContent).toContain(W.needsFixing);
		for (const li of row.querySelectorAll(".rci-problems li")) {
			expect(li.textContent).toMatch(/^[A-Z].*\.$/);
		}
	}
});

test("ended items are hidden until 'Show ended items' is ticked, and a new rule's old row is among them", async () => {
	const { root } = await open({ recurring: "history" });
	await ready();
	expect(rows(root)).toHaveLength(7);
	expect(rowTitles(root).filter((t) => t === "Electric (Fester's light bulbs)")).toHaveLength(1);
	await page.getByRole("checkbox", { name: W.showEnded }).click();
	await expect.poll(() => rows(root).length).toBe(8);
	// Ended items are their own group, last, with no month's share.
	const groups = [...root.querySelectorAll<HTMLElement>(".rci-group")];
	const endedGroup = groups.at(-1);
	expect(endedGroup?.querySelector(".rci-group-title")?.textContent).toBe("Ended");
	expect(endedGroup?.querySelector(".rci-group-facts")?.textContent).toBe("1 item.");
	expect(endedGroup?.querySelector("h4")?.textContent).toBe("Electric (Fester's light bulbs)");
	expect(endedGroup?.textContent).toContain("Ended Oct 31, 2026");
	// The day it ended is said once: in the status chip, not again on the line under the name.
	expect((endedGroup?.textContent ?? "").split("Ended Oct 31, 2026")).toHaveLength(2);
});

test("a list with no ended items offers no 'Show ended items' box", async () => {
	await open();
	await ready();
	await expect.element(page.getByRole("checkbox", { name: W.showEnded })).not.toBeInTheDocument();
});

// ---------------------------------------------------------------------------------------------------------------
// The form

test("Add an item opens the form with focus on the Name, every field labelled, and no Envelope kind offered", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await expect.poll(() => document.activeElement).toBe(field(W.nameLabel).element());
	for (const label of [W.nameLabel, W.amountLabel, W.everyLabel])
		await expect.element(field(label)).toBeVisible();
	for (const label of [W.kindLabel, W.paycheckLabel, W.unitLabel, W.dayLabel, W.shiftLabel]) {
		await expect.element(choice(label)).toBeVisible();
	}
	await expect.element(page.getByRole("radio", { name: "Money out" })).toBeChecked();
	const kinds = [...choice(W.kindLabel).element().querySelectorAll("option")].map((o) => o.textContent);
	expect(kinds).toEqual([
		"Fixed bill",
		"Variable bill",
		"Flex spending",
		"Subscription",
		"Transfer",
		"Income",
		"Other",
	]);
	expect(dateField(W.startLabel).value).toBe("2026-12-03");
	expect(root.querySelector("form[aria-labelledby]")).not.toBeNull();
});

test("choosing weeks swaps the day of the month for a day of the week", async () => {
	await open();
	await ready();
	await openAdd();
	await expect.element(choice(W.dayLabel)).toBeVisible();
	await choice(W.unitLabel).selectOptions("week");
	await expect.element(choice(W.weekdayLabel)).toBeVisible();
	await expect.element(choice(W.dayLabel)).not.toBeInTheDocument();
});

test("saving a blank form says what is wrong on the field itself (aria-invalid, linked, icon and words), with focus on the first", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "saveRecurring");
	await ready();
	await openAdd();
	await saveButton().click();
	// Three mistakes: "There is a problem" at the top of the form takes focus, with a link to each field.
	const summary = page.getByRole("group", { name: /There is a problem/ });
	await expect.poll(() => document.activeElement).toBe(summary.element());
	await page.getByRole("link", { name: /Enter a name/ }).click();
	await expect.poll(() => document.activeElement).toBe(field(W.nameLabel).element());
	for (const label of [W.nameLabel, W.amountLabel]) {
		const input = field(label).element();
		expect(input.getAttribute("aria-invalid"), label).toBe("true");
		const described = (input.getAttribute("aria-describedby") ?? "")
			.split(" ")
			.map((id) => document.getElementById(id));
		expect(
			described.some(
				(el) =>
					el !== null && el.querySelector("svg[aria-hidden=true]") !== null && el.textContent.length > 10,
			),
			label,
		).toBe(true);
	}
	expect(choice(W.dayLabel).element().getAttribute("aria-invalid")).toBe("true");
	expect(send).not.toHaveBeenCalled();
	await field(W.nameLabel).fill("Cobweb dusting");
	await expect.poll(() => field(W.nameLabel).element().getAttribute("aria-invalid")).toBeNull();
	expect(field(W.amountLabel).element().getAttribute("aria-invalid")).toBe("true");
	await choice(W.dayLabel).selectOptions("12");
	// One mistake left: no summary, focus goes to the field itself.
	await saveButton().click();
	await expect.poll(() => document.activeElement).toBe(field(W.amountLabel).element());
	expect(statusBox(root).textContent).toBe("");
});

test("a good form says what saving does, and shows when the rule falls (five days, the first live)", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await fillGood();
	await expect.element(page.getByText(W.planHeading + ".")).toBeVisible();
	expect(root.querySelector(".rci-plan")?.textContent).toContain("A new item that starts Dec 3, 2026.");
	await expect.element(page.getByRole("heading", { level: 3, name: W.previewHeading })).toBeVisible();
	await expect.poll(() => root.querySelectorAll(".rci-preview-line").length).toBe(5);
	expect(root.querySelector(".rci-preview-summary")?.getAttribute("aria-live")).toBe("polite");
	expect(root.querySelector(".rci-preview-line")?.textContent).toContain("Dec 12");
	// Each day's amount is drawn by the money rule: red with the minus for money out, green with none for money in.
	const previewAmount = root.querySelector(".rci-preview-line .rci-amount .hb-money");
	expect(
		previewAmount?.classList.contains("hb-money--out") || previewAmount?.classList.contains("hb-money--in"),
	).toBe(true);
	// Typing again moves the days.
	await choice(W.dayLabel).selectOptions("20");
	await expect.poll(() => root.querySelector(".rci-preview-line")?.textContent).toContain("Dec 20");
});

test("saving a good form: 'Saved <name>.' in the status box with focus, the form closes and the new item is listed", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "saveRecurring");
	await ready();
	await openAdd();
	await fillGood();
	await saveButton().click();
	await expect.element(page.getByText("Saved Cobweb dusting.")).toBeVisible();
	expect(document.activeElement).toBe(statusBox(root));
	expect(statusBox(root).querySelector(".hb-banner--good svg[aria-hidden=true]")).not.toBeNull();
	expect(root.querySelector("form[aria-labelledby]")).toBeNull();
	expect(rowTitles(root)).toContain("Cobweb dusting");
	expect(send).toHaveBeenCalledTimes(1);
	expect(send.mock.calls.at(0)?.at(0)).toMatchObject({
		name: "Cobweb dusting",
		amountCents: -4_500,
		kind: "fixed",
		schedule: { unit: "month", every: 1, day: 12, start: "2026-12-03" },
	});
	expect(statusBox(root).textContent).toContain(W.savedCreated("Dec 3, 2026"));
});

test("Enter in a field saves, like pressing Save item", async () => {
	const { source } = await open();
	const send = vi.spyOn(source, "saveRecurring");
	await ready();
	await openAdd();
	await fillGood();
	await field(W.everyLabel).click();
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByText("Saved Cobweb dusting.")).toBeVisible();
	expect(send).toHaveBeenCalledTimes(1);
});

test("saving on its way: the button says so and ignores presses, the box says 'Saving…', and it writes once", async () => {
	let release: () => void = () => {};
	const { root, source } = await open({}, (s) => ({
		...s,
		saveRecurring: async (body) => {
			await new Promise<void>((resolve) => {
				release = resolve;
			});
			return s.saveRecurring(body);
		},
	}));
	const send = vi.spyOn(source, "saveRecurring");
	await ready();
	await openAdd();
	await fillGood();
	await saveButton().click();
	await expect.element(page.getByRole("button", { name: W.savingLabel })).toBeVisible();
	expect(statusBox(root).textContent).toContain(W.workingSave);
	await page.getByRole("button", { name: W.savingLabel }).click({ force: true });
	release();
	await expect.element(page.getByText("Saved Cobweb dusting.")).toBeVisible();
	expect(send).toHaveBeenCalledTimes(1);
});

test("a refusal from the server shows its words on the field it names, says nothing was saved, and puts focus on it", async () => {
	const { root } = await open({}, (s) => ({
		...s,
		saveRecurring: () =>
			Promise.resolve({
				kind: "refused",
				errors: { amount: "Server words for the amount." },
				first: "amount",
			}),
	}));
	await ready();
	await openAdd();
	await fillGood();
	await saveButton().click();
	await expect.element(page.getByText("Server words for the amount.")).toBeVisible();
	await expect.element(page.getByText(W.refusedTitle)).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(field(W.amountLabel).element());
	expect(root.querySelector("form[aria-labelledby]")).not.toBeNull();
});

test("a failed save says nothing changed, keeps the form and what was typed, and a retry sends the same request id", async () => {
	let drop = true;
	const ids: string[] = [];
	await open({}, (s) => ({
		...s,
		saveRecurring: (body) => {
			ids.push(body.requestId);
			if (drop) {
				drop = false;
				return Promise.reject(new Error("offline"));
			}
			return s.saveRecurring(body);
		},
	}));
	await ready();
	await openAdd();
	await fillGood();
	await saveButton().click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	await expect.element(page.getByText(W.unreachable)).toBeVisible();
	expect(typed(W.nameLabel).value).toBe("Cobweb dusting");
	await saveButton().click();
	await expect.element(page.getByText("Saved Cobweb dusting.")).toBeVisible();
	expect(ids).toHaveLength(2);
	expect(ids[1]).toBe(ids[0]);
});

test("Cancel closes the form without sending anything and puts focus back on Add an item", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "saveRecurring");
	await ready();
	await openAdd();
	await fillGood();
	await page.getByRole("button", { name: W.cancel, exact: true }).click();
	expect(root.querySelector("form[aria-labelledby]")).toBeNull();
	expect(document.activeElement).toBe(addButton().element());
	expect(send).not.toHaveBeenCalled();
});

// ---------------------------------------------------------------------------------------------------------------
// Changing an item

test("Edit on a running item opens the form with its values, asks for the day a new rule starts, and Cancel returns focus to its Edit button", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: W.editLabel("Crypt insurance"), exact: true }).click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.formEditHeading })).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(field(W.nameLabel).element());
	expect(typed(W.nameLabel).value).toBe("Crypt insurance");
	expect(typed(W.amountLabel).value).toBe("98.00");
	expect(chosen(W.dayLabel).value).toBe("last");
	expect(dateField(W.effectiveLabel).value).toBe("2026-12-03");
	await expect.element(page.getByLabelText(W.startLabel, { exact: true })).not.toBeInTheDocument();
	await page.getByRole("button", { name: W.cancel, exact: true }).click();
	expect(document.activeElement).toBe(
		page.getByRole("button", { name: W.editLabel("Crypt insurance"), exact: true }).element(),
	);
	expect(root.querySelector("form[aria-labelledby]")).toBeNull();
});

test("a new name alone is changed where it is: the plan says so and the row keeps its entries", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: W.editLabel("Thing's manicure"), exact: true }).click();
	await field(W.nameLabel).fill("Thing's nails");
	await expect.poll(() => root.querySelector(".rci-plan")?.textContent ?? "").toContain("where it is");
	await saveButton().click();
	await expect.element(page.getByText("Saved Thing's nails.")).toBeVisible();
	expect(statusBox(root).textContent).toContain(W.savedEdited);
	expect(rowFor(root, "Thing's nails").textContent).toContain("1");
});

test("a new amount on a running item ends the old row the day before and starts a new one, said before and after saving", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: W.editLabel("Crypt insurance"), exact: true }).click();
	await field(W.amountLabel).fill("120.00");
	await page.getByLabelText(W.effectiveLabel, { exact: true }).fill("2026-12-10");
	await expect.poll(() => root.querySelector(".rci-plan")?.textContent ?? "").toContain("Dec 9, 2026");
	await saveButton().click();
	await expect.element(page.getByText("Saved Crypt insurance.")).toBeVisible();
	expect(statusBox(root).textContent).toContain(W.savedChanged("Dec 9, 2026"));
	// Both rows are listed: the old one runs through the day before, the new one starts that day.
	const both = rows(root).filter((r) => r.querySelector("h4")?.textContent === "Crypt insurance");
	expect(both.map((r) => r.textContent.includes("Runs through Dec 9, 2026"))).toContain(true);
	expect(both.map((r) => r.textContent.includes("Starts Dec 10, 2026"))).toContain(true);
});

test("a change that leaves entries already placed says they stay where they are, before pressing Save", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: W.editLabel("Mortgage set-aside"), exact: true }).click();
	await field(W.amountLabel).fill("800.00");
	await expect.element(page.getByText(W.warningsTitle)).toBeVisible();
	expect(root.querySelector(".hb-banner--info")?.textContent).toContain("2");
});

test("an item that has not begun is changed with its Starts day, not a new rule's day", async () => {
	const { root } = await open({}, (s) => s);
	await ready();
	await openAdd();
	await fillGood("Hearse wash");
	await page.getByLabelText(W.startLabel, { exact: true }).fill("2027-01-15");
	await saveButton().click();
	await expect.element(page.getByText("Saved Hearse wash.")).toBeVisible();
	expect(rowFor(root, "Hearse wash").textContent).toContain("Starts");
	await page.getByRole("button", { name: W.editLabel("Hearse wash"), exact: true }).click();
	expect(dateField(W.startLabel).value).toBe("2027-01-15");
	await expect.element(page.getByLabelText(W.effectiveLabel, { exact: true })).not.toBeInTheDocument();
});

test("saving an item someone else changed says it changed first, closes the form and shows what is there now", async () => {
	const { root, mock } = await open();
	await ready();
	await page.getByRole("button", { name: W.editLabel("Crypt insurance"), exact: true }).click();
	await field(W.nameLabel).fill("Crypt cover");
	const row = (await mock.recurringSnapshot()).items.find((i) => i.id === "recurring-005");
	if (row === undefined) throw new Error("no row");
	await mock.saveRecurring({
		requestId: "other-0001",
		id: "recurring-005",
		basis: recurringBasis(row),
		name: "Crypt policy",
		amountCents: row.amountCents,
		kind: row.kind,
		schedule: row.schedule,
	});
	await saveButton().click();
	await expect.element(page.getByText(W.staleNoticeTitle)).toBeVisible();
	expect(document.activeElement).toBe(statusBox(root));
	expect(root.querySelector("form[aria-labelledby]")).toBeNull();
});

// ---------------------------------------------------------------------------------------------------------------
// End

test("End opens a labelled day box with focus on the day; Cancel puts focus back on End and sends nothing", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "endRecurring");
	await ready();
	await page.getByRole("button", { name: W.endLabelFor("Crypt insurance"), exact: true }).click();
	const box = root.querySelector("[role=group][aria-label='End Crypt insurance']");
	expect(box).not.toBeNull();
	await expect.poll(() => document.activeElement).toBe(dateField(W.endDayLabel));
	await page.getByRole("button", { name: W.endCancel, exact: true }).click();
	expect(root.querySelector("[role=group][aria-label='End Crypt insurance']")).toBeNull();
	expect(document.activeElement).toBe(
		page.getByRole("button", { name: W.endLabelFor("Crypt insurance"), exact: true }).element(),
	);
	expect(send).not.toHaveBeenCalled();
});

test("End on a good day ends the item: the box closes, the status says so and takes focus, and the row says when it ends", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "endRecurring");
	await ready();
	await page.getByRole("button", { name: W.endLabelFor("Crypt insurance"), exact: true }).click();
	await page.getByLabelText(W.endDayLabel, { exact: true }).fill("2026-12-31");
	await page.getByRole("button", { name: W.endItLabel("Crypt insurance"), exact: true }).click();
	await expect.element(page.getByText(W.ended("Crypt insurance", "Dec 31, 2026"))).toBeVisible();
	expect(document.activeElement).toBe(statusBox(root));
	expect(send).toHaveBeenCalledTimes(1);
	expect(rowFor(root, "Crypt insurance").textContent).toContain("Runs through Dec 31, 2026");
});

test("End on a day before the item starts says so beside the day and sends nothing", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "endRecurring");
	await ready();
	await page.getByRole("button", { name: W.endLabelFor("Crypt insurance"), exact: true }).click();
	await page.getByLabelText(W.endDayLabel, { exact: true }).fill("2025-06-30");
	await expect.poll(() => dateField(W.endDayLabel).getAttribute("aria-invalid")).toBe("true");
	await page.getByRole("button", { name: W.endItLabel("Crypt insurance"), exact: true }).click();
	expect(send).not.toHaveBeenCalled();
	expect(root.querySelector("[role=group][aria-label='End Crypt insurance']")).not.toBeNull();
});

test("an End whose connection fails says nothing changed and keeps the box open", async () => {
	const { root } = await open({}, (s) => ({
		...s,
		endRecurring: () => Promise.reject(new Error("offline")),
	}));
	await ready();
	await page.getByRole("button", { name: W.endLabelFor("Crypt insurance"), exact: true }).click();
	await page.getByLabelText(W.endDayLabel, { exact: true }).fill("2026-12-31");
	await page.getByRole("button", { name: W.endItLabel("Crypt insurance"), exact: true }).click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	expect(root.querySelector("[role=group][aria-label='End Crypt insurance']")).not.toBeNull();
});

/** Ends Crypt insurance on Dec 31 through the page, then opens its End box again (it now has a last day to clear). */
async function endCryptThenReopen(): Promise<void> {
	await page.getByRole("button", { name: W.endLabelFor("Crypt insurance"), exact: true }).click();
	await page.getByLabelText(W.endDayLabel, { exact: true }).fill("2026-12-31");
	await page.getByRole("button", { name: W.endItLabel("Crypt insurance"), exact: true }).click();
	await expect.element(page.getByText(W.ended("Crypt insurance", "Dec 31, 2026"))).toBeVisible();
	await page.getByRole("button", { name: W.endLabelFor("Crypt insurance"), exact: true }).click();
}
const noEnd = () => page.getByRole("button", { name: W.noEndLabel("Crypt insurance"), exact: true });

test("No end is not offered for an item that has no last day", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: W.endLabelFor("Crypt insurance"), exact: true }).click();
	expect(root.querySelector("[role=group][aria-label='End Crypt insurance']")).not.toBeNull();
	expect(root.textContent).not.toContain(W.noEndHint);
	await expect.element(noEnd()).not.toBeInTheDocument();
});

test("No end takes the last day away: the box closes, the status says so and takes focus, and the row runs on", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "endRecurring");
	await ready();
	await endCryptThenReopen();
	await expect.element(noEnd()).toBeVisible();
	expect(noEnd().element().getAttribute("aria-disabled")).toBeNull();
	await expect.element(page.getByText(W.noEndHint)).toBeVisible();
	expect(noEnd().element().getAttribute("aria-describedby")).toContain(
		root.querySelector(".rci-confirm p.rci-muted")?.id ?? "none",
	);
	await noEnd().click();
	await expect.element(page.getByText(W.cleared("Crypt insurance"))).toBeVisible();
	expect(document.activeElement).toBe(statusBox(root));
	expect(send).toHaveBeenLastCalledWith("recurring-005", expect.any(String), expect.any(String), null);
	expect(root.querySelector("[role=group][aria-label='End Crypt insurance']")).toBeNull();
	expect(rowFor(root, "Crypt insurance").textContent).not.toContain("Runs through");
});

test("No end for a row a new rule took over from says why beside the button, and a press sends nothing", async () => {
	const { root, source } = await open({ recurring: "history" });
	const send = vi.spyOn(source, "endRecurring");
	await ready();
	await page.getByRole("checkbox", { name: W.showEnded }).click();
	const old = rows(root).find((r) => r.textContent.includes("Ended Oct 31, 2026"));
	const endButton = old?.querySelector<HTMLElement>("button[aria-label^='End ']");
	if (endButton === undefined || endButton === null) throw new Error("no End button on the ended row");
	await userEvent.click(endButton);
	const button = page.getByRole("button", { name: /^No end for / });
	await expect.element(button).toBeVisible();
	expect(button.element().getAttribute("aria-disabled")).toBe("true");
	const reasonId = button.element().getAttribute("aria-describedby")?.split(" ") ?? [];
	const reasons = reasonId.map((id) => document.getElementById(id)?.textContent ?? "");
	expect(reasons.join(" ")).toContain("Without a last day it would run at the same time as another item");
	// An aria-disabled button stays pressable by the browser; the page just ignores the press.
	const pressed = button.element();
	if (!(pressed instanceof HTMLButtonElement)) throw new Error("not a button");
	pressed.click();
	expect(send).not.toHaveBeenCalled();
	expect(root.querySelector("[role=group][aria-label^='End ']")).not.toBeNull();
});

test("a No end whose connection fails says nothing changed and keeps the box open", async () => {
	const { root } = await open({}, (s) => ({
		...s,
		endRecurring: (id, requestId, basis, on) =>
			on === null ? Promise.reject(new Error("offline")) : s.endRecurring(id, requestId, basis, on),
	}));
	await ready();
	await endCryptThenReopen();
	await noEnd().click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	expect(root.querySelector("[role=group][aria-label='End Crypt insurance']")).not.toBeNull();
});

test("a No end that the server refuses, finds stale or gone says so in the status", async () => {
	for (const [kind, title] of [
		["refused", W.endRefusedTitle],
		["stale", W.staleNoticeTitle],
		["gone", W.goneTitle],
	] as const) {
		const { root } = await open({}, (s) => ({
			...s,
			endRecurring: (id, requestId, basis, on) =>
				on === null
					? Promise.resolve({ kind, message: "Server words." })
					: s.endRecurring(id, requestId, basis, on),
		}));
		await ready();
		await endCryptThenReopen();
		await noEnd().click();
		await expect.element(page.getByText(title)).toBeVisible();
		expect(statusBox(root).textContent).toContain("Server words.");
		root.remove();
	}
});

// ---------------------------------------------------------------------------------------------------------------
// Remove

test("Remove asks first, with focus on 'No, keep it'; keeping goes back to Remove and removes nothing", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "removeRecurring");
	await ready();
	await page.getByRole("button", { name: W.removeLabel("Crypt insurance"), exact: true }).click();
	await expect.element(page.getByText(W.removeQuestion("Crypt insurance"))).toBeVisible();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: W.noKeep }).element());
	await page.getByRole("button", { name: W.noKeep }).click();
	expect(document.activeElement).toBe(
		page.getByRole("button", { name: W.removeLabel("Crypt insurance"), exact: true }).element(),
	);
	expect(send).not.toHaveBeenCalled();
	expect(rows(root)).toHaveLength(7);
});

test("'Yes, remove it' archives the item: the list loses it, the status box says so and takes focus, and the row is kept in the history", async () => {
	const { root, mock } = await open();
	await ready();
	await page.getByRole("button", { name: W.removeLabel("Crypt insurance"), exact: true }).click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await expect.element(page.getByText(W.removed("Crypt insurance"))).toBeVisible();
	expect(document.activeElement).toBe(statusBox(root));
	expect(statusBox(root).textContent).toContain(W.removedBody);
	expect(rowTitles(root)).not.toContain("Crypt insurance");
	expect(mock.archivedRecurring().map((r) => r.name)).toEqual(["Crypt insurance"]);
});

test("a removal that fails says nothing changed, keeps the item and puts focus back on its Remove button", async () => {
	const { root } = await open({}, (s) => ({
		...s,
		removeRecurring: () => Promise.reject(new Error("offline")),
	}));
	await ready();
	await page.getByRole("button", { name: W.removeLabel("Crypt insurance"), exact: true }).click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	expect(rowTitles(root)).toContain("Crypt insurance");
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: W.removeLabel("Crypt insurance"), exact: true }).element());
});

test("an item that is already gone says so in the server's words, and the list is read again", async () => {
	const { root } = await open({}, (s) => ({
		...s,
		removeRecurring: () =>
			Promise.resolve({ kind: "gone", message: "That item is already gone. The list has been read again." }),
	}));
	await ready();
	await page.getByRole("button", { name: W.removeLabel("Crypt insurance"), exact: true }).click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await expect.element(page.getByText(W.goneTitle)).toBeVisible();
	await expect
		.element(page.getByText("That item is already gone. The list has been read again."))
		.toBeVisible();
	expect(document.activeElement).toBe(statusBox(root));
});

test("an item that changed first says so when removing, and stays listed", async () => {
	const { root } = await open({}, (s) => ({
		...s,
		removeRecurring: () => Promise.resolve({ kind: "stale", message: "That item changed first." }),
	}));
	await ready();
	await page.getByRole("button", { name: W.removeLabel("Crypt insurance"), exact: true }).click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await expect.element(page.getByText(W.staleNoticeTitle)).toBeVisible();
	expect(rowTitles(root)).toContain("Crypt insurance");
});

test("when the list can't be read again after a save, the rows stay with a 'may be out of date' banner and Try again reads it", async () => {
	let reads = 0;
	const { root } = await open({}, (s) => ({
		...s,
		recurringSnapshot: () => (++reads === 2 ? Promise.reject(new Error("down")) : s.recurringSnapshot()),
	}));
	await ready();
	await openAdd();
	await fillGood();
	await saveButton().click();
	await expect.element(page.getByText(W.staleTitle)).toBeVisible();
	expect(rows(root)).toHaveLength(7);
	await page.getByRole("button", { name: W.tryAgain }).click();
	await expect.poll(() => rows(root).length).toBe(8);
	expect(root.textContent).not.toContain(W.staleTitle);
});

// ---------------------------------------------------------------------------------------------------------------
// Accessibility rules

const STATES: [string, MockOptions, (page: HTMLElement) => Promise<void>][] = [
	["the list", {}, () => Promise.resolve()],
	["no items", { recurring: "empty" }, () => Promise.resolve()],
	["problem rows", { recurring: "problems" }, () => Promise.resolve()],
	[
		"ended items shown",
		{ recurring: "history" },
		async () => {
			await page.getByRole("checkbox", { name: W.showEnded }).click();
		},
	],
	[
		"the add form",
		{},
		async () => {
			await addButton().click();
			await fillGood();
		},
	],
	[
		"the change form",
		{},
		async () => {
			await page.getByRole("button", { name: W.editLabel("Mortgage set-aside"), exact: true }).click();
			await field(W.amountLabel).fill("800.00");
		},
	],
	[
		"the End box",
		{},
		async () => {
			await page.getByRole("button", { name: W.endLabelFor("Crypt insurance"), exact: true }).click();
			await page.getByLabelText(W.endDayLabel, { exact: true }).fill("2025-06-30");
		},
	],
	[
		"the End box with No end",
		{},
		async () => {
			await endCryptThenReopen();
		},
	],
	[
		"a remove question",
		{},
		async () => {
			await page.getByRole("button", { name: W.removeLabel("Crypt insurance"), exact: true }).click();
		},
	],
];

test("every control is at least 44px by 44px at a phone and a desktop width, in every state", async () => {
	for (const [width, height] of [
		[390, 844],
		[1280, 900],
	] as const) {
		for (const [name, options, steps] of STATES) {
			await page.viewport(width, height);
			const root = mount(
				<RecurringPage role="admin" source={createMockDataSource({ as: "admin", ...options })} />,
			);
			await ready();
			await steps(root);
			await flush();
			const controls = root.querySelectorAll("button, input:not([type=checkbox]):not([type=radio]), select");
			expect(controls.length, name).toBeGreaterThan(0);
			for (const el of controls) {
				const box = el.getBoundingClientRect();
				const label = `${name} at ${String(width)}: ${el.tagName}: ${el.textContent}`;
				expect(box.height, label).toBeGreaterThanOrEqual(44);
				expect(box.width, label).toBeGreaterThanOrEqual(44);
			}
			for (const el of root.querySelectorAll("input[type=checkbox], input[type=radio]")) {
				const box = el.getBoundingClientRect();
				expect(box.height, `${name}: choice`).toBeGreaterThanOrEqual(44);
				expect(box.width, `${name}: choice`).toBeGreaterThanOrEqual(44);
			}
			root.remove();
		}
	}
});

test("native controls with visible labels: no div buttons, every control has a label, no animation or transition anywhere", async () => {
	for (const [name, options, steps] of STATES) {
		await page.viewport(390, 844);
		const root = mount(
			<RecurringPage role="admin" source={createMockDataSource({ as: "admin", ...options })} />,
		);
		await ready();
		await steps(root);
		await flush();
		expect(root.querySelectorAll("[role=button], [onclick]"), name).toHaveLength(0);
		for (const input of root.querySelectorAll("input, select")) {
			expect(
				root.querySelector(`label[for="${input.id}"]`)?.textContent || input.closest("label")?.textContent,
				name,
			).toBeTruthy();
			expect(input.getAttribute("aria-label"), name).toBeNull();
		}
		for (const el of root.querySelectorAll("*")) {
			const style = getComputedStyle(el);
			expect(style.animationName, name).toBe("none");
			expect(Number.parseFloat(style.transitionDuration), name).toBe(0);
		}
		const levels = [...document.querySelectorAll("h1, h2, h3, h4")].map((h) => Number(h.tagName.slice(1)));
		for (const [i, level] of levels.entries()) {
			if (i > 0)
				expect(level - (levels.at(i - 1) ?? 0), `${name}: ${levels.join(",")}`).toBeLessThanOrEqual(1);
		}
		root.remove();
	}
});

test("a phone needs no sideways scrolling, also at 200% text, with the form open", async () => {
	for (const fontSize of ["16px", "32px"]) {
		document.documentElement.style.fontSize = fontSize;
		try {
			for (const [name, options, steps] of STATES) {
				await page.viewport(390, 844);
				const root = mount(
					<RecurringPage role="admin" source={createMockDataSource({ as: "admin", ...options })} />,
				);
				await ready();
				await steps(root);
				await flush();
				expect(document.documentElement.scrollWidth, `${name} at ${fontSize}`).toBeLessThanOrEqual(
					document.documentElement.clientWidth,
				);
				root.remove();
			}
		} finally {
			document.documentElement.style.fontSize = "";
		}
	}
});

test("words before colour: a problem, a notice and a preview each have words, and problems and notices an icon", async () => {
	const { root } = await open({ recurring: "problems" });
	await ready();
	expect(root.querySelector(".hb-list-problem svg[aria-hidden=true]")).not.toBeNull();
	await openAdd();
	await fillGood();
	await expect.poll(() => root.querySelectorAll(".rci-preview-line").length).toBeGreaterThan(0);
	for (const line of root.querySelectorAll(".rci-preview-line")) {
		expect(line.textContent.length).toBeGreaterThan(5);
	}
	await saveButton().click();
	await expect.element(page.getByText("Saved Cobweb dusting.")).toBeVisible();
	expect(statusBox(root).querySelector("svg[aria-hidden=true]")).not.toBeNull();
});

test("the data is not touched on the mock when the form is only looked at: opening, typing and cancelling write nothing", async () => {
	const { source } = await open();
	await ready();
	await openAdd();
	await fillGood();
	await page.getByRole("button", { name: W.cancel, exact: true }).click();
	const after = await source.recurringSnapshot();
	expect(after.items).toHaveLength(7);
	expect(after.items.map((i) => i.name)).not.toContain("Cobweb dusting");
});

// ---------------------------------------------------------------------------------------------------------------
// The shared list kit on this page: groups by type, the toolbar, the table from 56rem, the panel beside it

const wide = async (options: MockOptions = {}) => {
	const made = await open(options);
	await page.viewport(1280, 900);
	await ready();
	await expect.poll(() => made.root.querySelector(".hb-table")).not.toBeNull();
	return made;
};
const rect = (el: Element | null | undefined): DOMRect => el?.getBoundingClientRect() ?? new DOMRect();
const showRadio = (name: string) => page.getByRole("radio", { name, exact: true });

test("the toolbar is Find, then Show (All, Needs fixing, and Ended only when something has ended), then the one Add button", async () => {
	const { root } = await open();
	await ready();
	const controls = [...root.querySelectorAll<HTMLElement>(".hb-toolbar input, .hb-toolbar button")].map(
		(el) => `${el.getAttribute("type") ?? ""}:${el.getAttribute("value") ?? el.textContent}`,
	);
	expect(controls).toEqual(["text:", "radio:all", "radio:fixing", `button:${W.add}`]);
	await expect.element(showRadio(W.showAll)).toBeChecked();
	expect(page.getByRole("button", { name: W.add }).elements()).toHaveLength(1);
	unmountAll();
	const history = await open({ recurring: "history" });
	await ready();
	expect(history.root.querySelectorAll(".hb-toolbar input[type=radio]")).toHaveLength(3);
	await expect.element(showRadio(W.showEndedChoice)).toBeVisible();
});

test("Show: Needs fixing narrows the rows, keeps the whole-table counts, and 'Show the ones that need fixing' does the same and focuses Show", async () => {
	const { root } = await open({ recurring: "problems" });
	await ready();
	await page.getByRole("button", { name: W.showProblems }).click();
	await expect.poll(() => rows(root).length).toBe(3);
	await expect.poll(() => document.activeElement).toBe(showRadio(W.showFixing).element());
	expect(root.querySelector(".hb-list-count")?.textContent).toContain("Showing 2 of 9.");
	expect(root.querySelector(".hb-list-count")?.textContent).toContain("3 need fixing.");
	// The button is gone once the rows are narrowed.
	expect(page.getByRole("button", { name: W.showProblems }).elements()).toHaveLength(0);
	await showRadio(W.showAll).click();
	await expect.poll(() => rows(root).length).toBe(10);
});

test("Show: Needs fixing with nothing to fix says so and offers Show all, which focuses Show", async () => {
	const { root } = await open();
	await ready();
	await showRadio(W.showFixing).click();
	await expect.element(page.getByText(W.noneFixing)).toBeVisible();
	expect(rows(root)).toHaveLength(0);
	await page.getByRole("button", { name: W.showAllButton }).click();
	await expect.poll(() => rows(root).length).toBe(7);
	await expect.poll(() => document.activeElement).toBe(showRadio(W.showAll).element());
});

test("Show: Ended lists only the ended group, with 'Show ended items' ticked for it", async () => {
	const { root } = await open({ recurring: "history" });
	await ready();
	await showRadio(W.showEndedChoice).click();
	await expect.poll(() => rows(root).length).toBe(1);
	expect([...root.querySelectorAll(".rci-group-title")].map((h) => h.textContent)).toEqual(["Ended"]);
	await expect.element(page.getByRole("checkbox", { name: W.showEnded })).toBeChecked();
	await page.getByRole("checkbox", { name: W.showEnded }).click();
	await expect.element(showRadio(W.showAll)).toBeChecked();
});

test("a search that finds nothing says 'No match' with a Clear button that empties the search and focuses Find", async () => {
	const { root } = await open();
	await ready();
	await field(W.filterLabel).fill("zzzz");
	await expect.element(page.getByText(W.noneShown)).toBeVisible();
	expect(rows(root)).toHaveLength(0);
	expect(root.querySelector(".rci-group")).toBeNull();
	await page.getByRole("button", { name: W.clearFilter }).click();
	await expect.poll(() => rows(root).length).toBe(7);
	await expect.poll(() => document.activeElement).toBe(field(W.filterLabel).element());
});

test("empty: says what the page is for and why it is empty, has the page's one Add button, and none while the form is open", async () => {
	const { root } = await open({ recurring: "empty" });
	await ready();
	await expect.element(page.getByRole("heading", { level: 3, name: W.emptyTitle })).toBeVisible();
	await expect.element(page.getByText(W.emptyBody)).toBeVisible();
	expect(root.querySelector(".hb-toolbar")).toBeNull();
	expect(page.getByRole("button", { name: W.add }).elements()).toHaveLength(1);
	await addButton().click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.formAddHeading })).toBeVisible();
	expect(page.getByRole("button", { name: W.add }).elements()).toHaveLength(0);
});

test("each group says its count and what it comes to in a month, whole-table, and a search narrows only the rows", async () => {
	const { root } = await open();
	await ready();
	await field(W.filterLabel).fill("crypt");
	await expect.poll(() => rows(root).length).toBe(1);
	const facts = [...root.querySelectorAll(".rci-group-facts")].map((p) => p.textContent);
	expect(facts).toEqual(["4 items.Showing 1 of 4.About $1,932.89 a month out."]);
});

test("from 56rem each group is a real table: a caption, column headers, the Name as each row's header; and no compact list", async () => {
	const { root } = await wide();
	await expect.element(page.getByRole("table", { name: W.groupCaption("Money out") })).toBeVisible();
	expect(root.querySelector(".hb-rows")).toBeNull();
	expect(root.querySelectorAll(".hb-table")).toHaveLength(3);
	const headers = page
		.getByRole("columnheader")
		.elements()
		.slice(0, 6)
		.map((el) => el.textContent);
	expect(headers).toEqual([
		W.nameTerm,
		W.amountTerm,
		W.repeatsTerm,
		W.nextTerm,
		W.statusTerm,
		W.actionsHeader,
	]);
	const insurance = page.getByRole("row", { name: /^Crypt insurance/ }).element();
	expect(insurance.querySelector("th")?.textContent).toBe("Crypt insurance");
	const cells = [...insurance.querySelectorAll("td")].map((td) => td.textContent.trim());
	const amount = insurance.querySelector("td .hb-money");
	expect(amount?.classList.contains("hb-money--out")).toBe(true);
	expect(amount && visibleText(amount)).toBe("\u2212$98.00");
	expect(cells.at(0)).toContain("(Money out)");
	expect(cells.at(1)).toContain("On the last day of every month");
	expect(cells.at(2)).toBe("Dec 31, in 4 weeks");
	expect(cells.at(3)).toContain("Running");
	await expect
		.element(page.getByRole("button", { name: W.editLabel("Crypt insurance"), exact: true }))
		.toBeVisible();
	// The group heading is a level-3 heading under the list's level 2.
	expect([...root.querySelectorAll("h3")].map((h) => h.textContent)).toEqual([
		"Money out",
		"Money in",
		"Transfers",
	]);
});

test("from 56rem Edit opens the form in a panel beside the list: the table stays, focus is on the panel's heading, Cancel returns to that row's Edit", async () => {
	const { root } = await wide();
	await page.getByRole("button", { name: W.editLabel("Crypt insurance"), exact: true }).click();
	const heading = page.getByRole("heading", { level: 3, name: W.formEditHeading });
	await expect.element(heading).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(heading.element());
	const panel = root.querySelector(".hb-panel");
	expect(panel).not.toBeNull();
	expect(rect(panel).left).toBeGreaterThan(rect(root.querySelector(".hb-table")).right - 1);
	expect(root.querySelectorAll("tbody tr")).toHaveLength(7);
	expect(root.querySelector("[role=dialog], dialog")).toBeNull();
	expect(typed(W.nameLabel).value).toBe("Crypt insurance");
	// The form's "when it falls" panel sits under the form in the same panel.
	expect(panel?.querySelector(".rci-preview")).not.toBeNull();
	expect(page.getByRole("row", { name: /^Crypt insurance/ }).element().textContent).toContain(W.editingNow);
	// What the row says now, as a summary list under a fold.
	const saved = root.querySelector(".rci-saved");
	expect(saved?.hasAttribute("open")).toBe(false);
	await page.getByText(W.savedNow).click();
	expect([...(saved?.querySelectorAll("dt") ?? [])].map((dt) => dt.textContent)).toEqual([
		W.nameTerm,
		W.amountTerm,
		W.kindTerm,
		W.repeatsTerm,
		W.statusTerm,
		W.comingTerm,
	]);
	await page.getByRole("button", { name: W.cancel }).click();
	await expect.poll(() => root.querySelector(".hb-panel")).toBeNull();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: W.editLabel("Crypt insurance"), exact: true }).element());
});

test("from 56rem Add an item opens the panel with focus on its heading, and Cancel returns focus to Add", async () => {
	const { root } = await wide();
	await addButton().click();
	const heading = page.getByRole("heading", { level: 3, name: W.formAddHeading });
	await expect.poll(() => document.activeElement).toBe(heading.element());
	await fillGood();
	await expect.poll(() => root.querySelectorAll(".hb-panel .rci-preview-line").length).toBeGreaterThan(0);
	await page.getByRole("button", { name: W.cancel }).click();
	await expect.poll(() => document.activeElement).toBe(addButton().element());
});

test("in the panel, mistakes show 'There is a problem' with focus on it, and each link goes to its field", async () => {
	const { root } = await wide();
	await addButton().click();
	await saveButton().click();
	await expect.poll(() => document.activeElement?.classList.contains("hb-error-summary")).toBe(true);
	expect(root.querySelector(".hb-panel .hb-error-summary")).not.toBeNull();
	const links = page
		.getByRole("link")
		.elements()
		.filter((el) => el.closest(".hb-error-summary") !== null);
	expect(links.length).toBeGreaterThanOrEqual(2);
	await page.getByRole("link", { name: /Enter a name/ }).click();
	await expect.poll(() => document.activeElement).toBe(field(W.nameLabel).element());
});

test("from 56rem Remove asks under its row, with focus on 'No, keep it', and the row's own Remove stays", async () => {
	const { root } = await wide();
	await page.getByRole("button", { name: W.removeLabel("Crypt insurance"), exact: true }).click();
	const keep = page.getByRole("button", { name: W.noKeep });
	await expect.element(keep).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(keep.element());
	const extra = root.querySelector("tr.hb-table-extra");
	expect(extra?.previousElementSibling?.querySelector("th")?.textContent).toBe("Crypt insurance");
	await keep.click();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: W.removeLabel("Crypt insurance"), exact: true }).element());
});

test("the End box opens under the row on a wide screen too, and Cancel returns to that row's End", async () => {
	const { root } = await wide();
	await page.getByRole("button", { name: W.endLabelFor("Crypt insurance"), exact: true }).click();
	await expect.poll(() => document.activeElement).toBe(dateField(W.endDayLabel));
	expect(root.querySelector("tr.hb-table-extra .rci-confirm")).not.toBeNull();
	await page.getByRole("button", { name: W.endCancel }).click();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: W.endLabelFor("Crypt insurance"), exact: true }).element());
});

test("the form follows the width: an open form moves from the panel into the page on a phone and keeps what was typed", async () => {
	const { root } = await wide();
	await addButton().click();
	await field(W.nameLabel).fill("Cobweb dusting");
	await page.viewport(390, 844);
	await expect.poll(() => root.querySelector(".hb-panel")).toBeNull();
	await expect.poll(() => root.querySelector(".hb-rows")).not.toBeNull();
	expect(root.querySelector(".rci-list-card > .rci-editor")).not.toBeNull();
	expect(typed(W.nameLabel).value).toBe("Cobweb dusting");
	expect(root.querySelector(".hb-table")).toBeNull();
});

test("a phone shows compact rows, one rendering only: no table, rows are level-4 headings under each group's level-3 heading", async () => {
	const { root } = await open();
	await ready();
	expect(root.querySelector(".hb-table")).toBeNull();
	expect(root.querySelectorAll(".hb-rows")).toHaveLength(3);
	expect(root.querySelectorAll("h3.hb-row-title")).toHaveLength(0);
	expect(root.querySelectorAll("h4.hb-row-title")).toHaveLength(7);
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
});

// A table and its panel never scroll the page sideways at the widths where the wide layout starts.
test("the wide layout needs no sideways scrolling, with the panel open, at the widths it starts", async () => {
	for (const width of [896, 1000, 1119, 1120, 1280]) {
		const { root } = await open({ recurring: "problems" });
		await page.viewport(width, 900);
		await ready();
		await expect.poll(() => root.querySelector(".hb-table")).not.toBeNull();
		await addButton().click();
		await expect.element(page.getByRole("heading", { level: 3, name: W.formAddHeading })).toBeVisible();
		expect(document.documentElement.scrollWidth, String(width)).toBeLessThanOrEqual(
			document.documentElement.clientWidth,
		);
		// A table wider than its own scroll region would be clipped there without moving the page: check each one too.
		const regions = [...root.querySelectorAll<HTMLElement>(".hb-table-wrap")];
		expect(regions.length).toBeGreaterThan(0);
		for (const region of regions) {
			expect(region.scrollWidth, `${String(width)} table region`).toBeLessThanOrEqual(region.clientWidth);
		}
		unmountAll();
	}
});

// The same-name problem offers Edit and End on the problem itself (never a silent merge). Drawn from the plain view, with two
// items of one name that run at the same time.
test("a same-name problem offers 'Edit this one' and 'End this one' for that row, which do what the row's own buttons do", async () => {
	await page.viewport(390, 844);
	const base = recurringSnapshot("list");
	const original = base.items.find((i) => i.name === "Crypt insurance");
	if (original === undefined) throw new Error("no Crypt insurance");
	const snapshot: RecurringSnapshot = {
		...base,
		items: [...base.items, { ...original, id: "recurring-twin", amountCents: -9_900 }],
	};
	const pressed: string[] = [];
	const pageView = recurringPage(snapshot, {});
	const ui: RecurringUi = {
		filter: "",
		kind: "",
		showEnded: false,
		show: "all",
		editing: undefined,
		form: recurringBlankForm(snapshot.today),
		errors: {},
		startedEdit: false,
		warnings: [],
		plan: undefined,
		preview: undefined,
		saving: false,
		ending: undefined,
		endCheck: undefined,
		clearCheck: undefined,
		endingNow: undefined,
		confirmingRemove: undefined,
		removing: undefined,
		notice: undefined,
		stale: false,
		onFilter: () => {},
		onKind: () => {},
		onShowEnded: () => {},
		onShow: () => {},
		onShowProblems: () => {},
		onClearSearch: () => {},
		onShowAll: () => {},
		onGoToField: () => {},
		onAdd: () => {},
		onEdit: (id) => pressed.push(`edit:${id}`),
		onField: () => {},
		onSave: () => {},
		onCancel: () => {},
		onEnd: (id) => pressed.push(`end:${id}`),
		onEndDay: () => {},
		onConfirmEnd: () => {},
		onClearEnd: () => {},
		onCancelEnd: () => {},
		onAskRemove: () => {},
		onCancelRemove: () => {},
		onRemove: () => {},
		onRefresh: () => {},
	};
	mount(
		<RecurringView
			state="ready"
			message=""
			view={pageView}
			list={recurringList(pageView, recurringSummary(snapshot), "all", snapshot.items.length)}
			ui={ui}
			focus={{ id: "status", seq: 0 }}
			onRetry={() => {}}
		/>,
	);
	await expect.element(page.getByText(W.sameNameHint).first()).toBeVisible();
	// Twins have one name, so each button also says the amount and the schedule, and no two buttons share a name.
	const detailOf = (id: string): string => {
		const row = pageView.rows.find((r) => r.id === id);
		if (row === undefined) throw new Error(`no row ${id}`);
		return `${row.amountText}, ${row.scheduleText}`;
	};
	const editOf = (id: string) =>
		page.getByRole("button", { name: W.sameNameEditLabel("Crypt insurance", detailOf(id)), exact: true });
	const endOf = (id: string) =>
		page.getByRole("button", { name: W.sameNameEndLabel("Crypt insurance", detailOf(id)), exact: true });
	expect(detailOf(original.id)).not.toBe(detailOf("recurring-twin"));
	for (const id of [original.id, "recurring-twin"]) {
		expect(editOf(id).elements()).toHaveLength(1);
		expect(endOf(id).elements()).toHaveLength(1);
	}
	await editOf("recurring-twin").click();
	await endOf(original.id).click();
	expect(pressed).toHaveLength(2);
	expect(pressed).toEqual(["edit:recurring-twin", `end:${original.id}`]);
	// A row with another kind of problem offers no such buttons.
	unmountAll();
	const { root } = await open({ recurring: "problems" });
	await ready();
	expect(root.textContent).not.toContain(W.sameNameEdit);
});

// ---------------------------------------------------------------------------------------------------------------
// The review pass: counts, "nothing needs fixing", Show after Add, focus across the width, no-match words, twins, transfers

test("Show: Needs fixing when ended items are hidden and nothing is searched says 'Nothing needs fixing.' and counts against the open items", async () => {
	const { root } = await open({ recurring: "history" });
	await ready();
	expect(root.querySelector(".hb-list-count")?.textContent).toContain("7 items.");
	await showRadio(W.showFixing).click();
	await expect.element(page.getByText(W.noneFixing, { exact: true })).toBeVisible();
	expect(page.getByText(W.noneFixingMatching).elements()).toHaveLength(0);
	expect(root.querySelector(".hb-list-count")?.textContent).toContain("Showing 0 of 7.");
	await expect.element(page.getByRole("button", { name: W.showAllButton, exact: true })).toBeVisible();
	expect(page.getByRole("button", { name: W.showAllMatching }).elements()).toHaveLength(0);
	// Words that leave out some open items do make it "that match".
	await field(W.filterLabel).fill("crypt");
	await expect.element(page.getByText(W.noneFixingMatching)).toBeVisible();
	// Show: Ended counts against the ended items.
	await field(W.filterLabel).fill("");
	await showRadio(W.showEndedChoice).click();
	await expect.element(page.getByText("Showing 1 of 1 ended item.")).toBeVisible();
});

test("a new item added under Show: Needs fixing is seen: Show goes back to All and focus goes to the status", async () => {
	const { root } = await open();
	await ready();
	await showRadio(W.showFixing).click();
	await expect.element(page.getByText(W.noneFixing)).toBeVisible();
	await openAdd();
	await fillGood();
	await saveButton().click();
	await expect.poll(() => rows(root).length).toBe(8);
	await expect.element(showRadio(W.showAll)).toBeChecked();
	expect(rowTitles(root)).toContain("Cobweb dusting");
	await expect.poll(() => document.activeElement).toBe(statusBox(root));
});

test("a search with the Show only kind alone says it is the kind; with words too, both", async () => {
	await open();
	await ready();
	await choice(W.kindFilterLabel).selectOptions("subscription");
	await expect.element(page.getByText(W.noneShownKind)).toBeVisible();
	await field(W.filterLabel).fill("crypt");
	await expect.element(page.getByText(W.noneShownBoth)).toBeVisible();
	await choice(W.kindFilterLabel).selectOptions("");
	await field(W.filterLabel).fill("zzzz");
	await expect.element(page.getByText(W.noneShown, { exact: true })).toBeVisible();
});

// Crossing 56rem swaps the table and the compact rows (and the panel and the page): what had focus is rebuilt, and focus
// goes back to the same place.
test("crossing the width keeps focus on the row's Edit, End or Remove button", async () => {
	for (const name of ["Edit", "End", "Remove"] as const) {
		const label = { Edit: W.editLabel, End: W.endLabelFor, Remove: W.removeLabel }[name]("Crypt insurance");
		const { root } = await open();
		await ready();
		const phoneButton = page.getByRole("button", { name: label, exact: true });
		phoneButton.element().focus();
		expect(document.activeElement).toBe(phoneButton.element());
		await page.viewport(1280, 900);
		await expect.poll(() => root.querySelector(".hb-table")).not.toBeNull();
		await expect
			.poll(() => document.activeElement)
			.toBe(page.getByRole("button", { name: label, exact: true }).element());
		expect(root.querySelector(".hb-table")?.contains(document.activeElement)).toBe(true);
		await page.viewport(390, 844);
		await expect.poll(() => root.querySelector(".hb-rows")).not.toBeNull();
		await expect
			.poll(() => document.activeElement)
			.toBe(page.getByRole("button", { name: label, exact: true }).element());
		unmountAll();
	}
});

test("crossing the width keeps focus on 'No, keep it' and on the End box's day", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: W.removeLabel("Crypt insurance"), exact: true }).click();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: W.noKeep }).element());
	await page.viewport(1280, 900);
	await expect.poll(() => root.querySelector(".hb-table")).not.toBeNull();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: W.noKeep }).element());
	await page.getByRole("button", { name: W.noKeep }).click();
	await page.getByRole("button", { name: W.endLabelFor("Crypt insurance"), exact: true }).click();
	await expect.poll(() => document.activeElement).toBe(dateField(W.endDayLabel));
	await page.viewport(390, 844);
	await expect.poll(() => root.querySelector(".hb-rows")).not.toBeNull();
	await expect.poll(() => document.activeElement).toBe(dateField(W.endDayLabel));
});

test("crossing the width keeps focus on the same form field, and on the Save button's form, not on the page", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	field(W.amountLabel).element().focus();
	await page.viewport(1280, 900);
	await expect.poll(() => root.querySelector(".hb-panel")).not.toBeNull();
	await expect.poll(() => document.activeElement).toBe(field(W.amountLabel).element());
	saveButton().element().focus();
	await page.viewport(390, 844);
	await expect.poll(() => root.querySelector(".hb-panel")).toBeNull();
	await expect.poll(() => document.activeElement).toBe(field(W.nameLabel).element());
});

test("crossing the width leaves focus alone when it was nowhere on the page", async () => {
	const { root } = await open();
	await ready();
	if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
	await page.viewport(1280, 900);
	await expect.poll(() => root.querySelector(".hb-table")).not.toBeNull();
	expect(document.activeElement).toBe(document.body);
});

test("a transfers group that goes both ways says what goes out and what comes in, each its own way", async () => {
	const base = recurringSnapshot("list");
	const allowance = base.items.find((i) => i.kind === "transfer");
	if (allowance === undefined) throw new Error("no transfer");
	const snapshot: RecurringSnapshot = {
		...base,
		items: [
			...base.items,
			{ ...allowance, id: "recurring-back", name: "Pocket money back", amountCents: 2_500 },
		],
	};
	const { root } = await open({}, (s) => ({ ...s, recurringSnapshot: () => Promise.resolve(snapshot) }));
	await ready();
	const transfers = [...root.querySelectorAll<HTMLElement>(".rci-group")].find(
		(g) => g.querySelector(".rci-group-title")?.textContent === "Transfers",
	);
	expect(transfers?.querySelector(".rci-group-facts")?.textContent).toBe(
		"2 items.About $43.33 a month out and $108.33 a month in.",
	);
});
