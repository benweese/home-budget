import { expect, test, vi } from "vitest";
import { recurringBasis } from "@home-budget/core";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { RecurringPage } from "../../src/pages/recurring/RecurringPage.tsx";
import { RECURRING_WORDS as W } from "../../src/pages/recurring/recurring-words.ts";
import { mount, visibleText } from "./render.tsx";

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
const rows = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".rci-row")];
const rowTitles = (root: HTMLElement): (string | undefined)[] =>
	rows(root).map((r) => r.querySelector("h3")?.textContent);
const rowFor = (root: HTMLElement, name: string): HTMLElement => {
	const found = rows(root).find((r) => r.querySelector("h3")?.textContent === name);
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
	for (const term of [W.amountTerm, W.kindTerm, W.repeatsTerm, W.statusTerm, W.comingTerm]) {
		expect(mortgage.textContent, term).toContain(term);
	}
	expect(mortgage.textContent).toContain("Running");
	expect(mortgage.textContent).toContain("2");
	expect(root.querySelector(".rci-count")?.textContent).toContain("7");
	// The amount follows the money rule: what goes out is red with the minus (and the words still say "Money out").
	const amount = mortgage.querySelector(".rci-facts .hb-money");
	expect(amount?.classList.contains("hb-money--out")).toBe(true);
	expect(amount && visibleText(amount)).toMatch(/^\u2212\$/);
	expect(mortgage.querySelector(".rci-facts dd")?.textContent).toContain("(Money out)");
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
	await expect.element(page.getByText(W.noneShown)).toBeVisible();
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
	expect(root.querySelector(".rci-problem-count svg[aria-hidden=true]")).not.toBeNull();
	const flagged = rows(root).filter((r) => r.querySelector(".rci-problems") !== null);
	expect(flagged.map((r) => r.querySelector("h3")?.textContent).sort()).toEqual([
		"Cobweb refund",
		"Old gym",
		"Raven feed",
	]);
	for (const row of flagged) {
		expect(row.querySelector(".rci-problems svg[aria-hidden=true]")).not.toBeNull();
		expect(row.querySelector(".rci-problems")?.textContent).toContain(W.needsFixing);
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
	const ended = rows(root).filter((r) => r.classList.contains("rci-row-ended"));
	expect(ended).toHaveLength(1);
	expect(ended.at(0)?.textContent).toContain("Ended");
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
	const both = rows(root).filter((r) => r.querySelector("h3")?.textContent === "Crypt insurance");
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
	expect(root.querySelector(".rci-problem-count svg[aria-hidden=true]")).not.toBeNull();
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
