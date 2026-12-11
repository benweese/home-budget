import { cardsSnapshot } from "@home-budget/mocks";
import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { CardsPage } from "../../src/pages/cards/CardsPage.tsx";
import { CARDS_WORDS as W } from "../../src/pages/cards/cards-words.ts";
import { mount, unmountAll } from "./render.tsx";
import { besideAt } from "./split-widths.ts";

/** The page as the admin, in a mock state. `wrap` changes what the source does. */
async function open(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	await page.viewport(390, 844);
	const source = wrap(createMockDataSource({ as: "admin", ...options }));
	const root = mount(<CardsPage role="admin" source={source} />);
	return { root, source };
}
const ready = async (): Promise<void> => {
	await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
};
const statusBox = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".crd-notice-box");
	if (found === null) throw new Error("no status box");
	return found;
};
const rows = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".hb-row")];
const rowTitles = (root: HTMLElement): (string | undefined)[] =>
	rows(root).map((r) => r.querySelector(".hb-row-title")?.textContent);
const countText = (root: HTMLElement): string | undefined =>
	root.querySelector(".hb-list-count span")?.textContent;
const rect = (el: Element | null | undefined): DOMRect => el?.getBoundingClientRect() ?? new DOMRect();
/** The open form's heading: where focus lands when a form opens (beside the list and in place of it alike). */
const formHeading = (): Element | null => document.querySelector("[data-crd-focus='form-heading']");
const showRadio = (name: string) => page.getByRole("radio", { name, exact: true });
const focusedRadio = (): string | null => {
	const el = document.activeElement;
	return el instanceof HTMLInputElement && el.type === "radio" ? `${el.value}:${String(el.checked)}` : null;
};
const field = (name: string) => page.getByRole("textbox", { name, exact: true });
const dayField = (name: string) => page.getByLabelText(name, { exact: true });
const addButton = () => page.getByRole("button", { name: W.add });
const saveButton = () => page.getByRole("button", { name: /^Save card|^Saving card/ });
const openAdd = async (): Promise<void> => {
	await addButton().click();
	// On a phone the form takes the screen in place of the list: its heading is a level 2.
	await expect.element(page.getByRole("heading", { level: 2, name: W.formAddHeading })).toBeVisible();
};
/** The days each card of the usual table covers, as the row says them (a button's name ends with them). */
const DAYS = new Map([
	["1313", "Every day, no first or last day"],
	["1031", "From Oct 1, 2026, still in use"],
	["0666", "Through Sep 30, 2026"],
]);
const button = (verb: string, card: string) =>
	page.getByRole("button", { name: `${verb} Card ending ${card}, ${DAYS.get(card) ?? ""}`, exact: true });
/** Opens the change form of a card (End and Remove are in it). */
const editCard = async (card: string): Promise<void> => {
	await button("Edit", card).click();
	await expect.element(page.getByRole("heading", { name: W.formEditHeading })).toBeVisible();
};
/** The page at 1280 wide: a table with the form beside it. */
const wide = async (options: MockOptions = {}, wrap?: (source: DataSource) => DataSource) => {
	const made = await open(options, wrap);
	await page.viewport(1400, 900);
	await ready();
	await expect.poll(() => made.root.querySelector(".hb-table")).not.toBeNull();
	return made;
};
const lookBox = () => field(W.lookLabel);
const lookResult = (root: HTMLElement): string => root.querySelector(".crd-look-result")?.textContent ?? "";
const chosen = (name: string): HTMLSelectElement => {
	const el = page.getByRole("combobox", { name }).element();
	if (!(el instanceof HTMLSelectElement)) throw new Error(`${name} is not a select`);
	return el;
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
		cardsSnapshot: () => {
			calls += 1;
			return calls === 1
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.cardsSnapshot();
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
	const read = vi.spyOn(source, "cardsSnapshot");
	const root = mount(<CardsPage role="member" source={source} />);
	await expect.element(page.getByRole("heading", { level: 1, name: W.forAdminTitle })).toBeVisible();
	expect(read).not.toHaveBeenCalled();
	expect(root.querySelector(".crd")).toBeNull();
	expect(root.querySelectorAll("button, input, select")).toHaveLength(0);
	expect(root.querySelectorAll("a")).toHaveLength(0);
});

// ---------------------------------------------------------------------------------------------------------------
// The list

test("opening the page doesn't move focus: it stays where it was until a press asks for it", async () => {
	const { root } = await open();
	await ready();
	await flush();
	expect(document.activeElement).toBe(document.body);
	expect(root.contains(document.activeElement)).toBe(false);
});

test("list: the heading, the intro, the count, and each card in use with its owner, days and status in words", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByRole("heading", { level: 1, name: "Cards" })).toBeVisible();
	await expect.element(page.getByText(W.intro)).toBeVisible();
	expect(countText(root)).toBe("2 cards.");
	expect(rowTitles(root)).toEqual(["Card ending 1031", "Card ending 1313"]);
	// One compact row per card: the title, then Owner · Status · Days. Notes, End and Remove are in the form Edit opens.
	expect(rows(root).at(0)?.querySelector(".hb-row-facts")?.textContent).toBe(
		"Morticia \u00b7 In use \u00b7 From Oct 1, 2026, still in use",
	);
	expect(rows(root).at(1)?.querySelector(".hb-row-facts")?.textContent).toBe(
		"Gomez \u00b7 In use \u00b7 Every day, no first or last day",
	);
	expect(root.textContent).not.toContain("The replacement for 0666.");
});

test("the ended card is hidden, said so, and shown when asked", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByText("1 ended card is hidden.")).toBeVisible();
	await page.getByRole("checkbox", { name: W.showEnded }).click();
	await expect
		.poll(() => rowTitles(root))
		.toEqual(["Card ending 1031", "Card ending 1313", "Card ending 0666"]);
	expect(rows(root).at(2)?.textContent).toContain("Ended Sep 30, 2026");
	await expect.element(page.getByText("Showing the 1 ended card.")).toBeVisible();
});

test("each row has one Edit button that names the card and its days, so a list of buttons can be told apart; End and Remove are in the form Edit opens", async () => {
	const { root } = await open();
	await ready();
	await expect.element(button("Edit", "1313")).toBeVisible();
	await expect.element(button("Edit", "1031")).toBeVisible();
	for (const row of rows(root)) {
		expect(row.querySelectorAll("button")).toHaveLength(1);
		expect(row.querySelector("button")?.textContent).toBe(W.edit);
	}
	expect(page.getByRole("button", { name: /^(End|Remove) / }).elements()).toHaveLength(0);
	const names = [...root.querySelectorAll(".hb-row button")].map((b) => b.getAttribute("aria-label"));
	expect(new Set(names).size).toBe(names.length);
});

test("empty: says there are no cards yet and how to add one", async () => {
	const { root } = await open({ cards: "empty" });
	await ready();
	await expect.element(page.getByRole("heading", { level: 3, name: W.emptyTitle })).toBeVisible();
	expect(countText(root)).toBe("No cards yet.");
	expect(rows(root)).toHaveLength(0);
	await expect.element(addButton()).toBeVisible();
});

test("the filter narrows the list as it is typed; a filter that finds nothing says so, with a way back", async () => {
	const { root } = await open();
	await ready();
	await field(W.filterLabel).fill("gomez");
	await expect.poll(() => rowTitles(root)).toEqual(["Card ending 1313"]);
	expect(countText(root)).toBe("Showing 1 of 2.");
	await field(W.filterLabel).fill("zzzz");
	await expect.element(page.getByText(W.noneShown)).toBeVisible();
	await page.getByRole("button", { name: W.clearFilter }).click();
	await expect.poll(() => rows(root).length).toBe(2);
	await expect.poll(() => document.activeElement).toBe(field(W.filterLabel).element());
});

test("problem rows: the count says how many need fixing, each row has a Needs fixing chip with an icon and says why in words", async () => {
	const { root } = await open({ cards: "problems" });
	await ready();
	expect(root.querySelector(".hb-list-problem")?.textContent).toContain("4 need fixing.");
	expect(root.querySelector(".hb-list-problem svg[aria-hidden=true]")).not.toBeNull();
	const text = root.textContent;
	expect(text).toContain("The card has to be exactly 4 digits, so reconcile ignores this row.");
	// The ended row with a last day before its first is listed too, because it has a problem.
	expect(text).toContain("The last day is before the first day, so reconcile ignores this row.");
	expect(text).toContain("Its days overlap another row for this card");
	const fixing = rows(root).filter((row) => row.querySelector(".crd-problems") !== null);
	expect(fixing).toHaveLength(4);
	for (const row of fixing) {
		expect(row.querySelector(".hb-chip--caution svg[aria-hidden=true]")).not.toBeNull();
		expect(row.querySelector(".hb-chip--caution")?.textContent).toBe(W.needsFixing);
	}
	// A search never hides the whole-list count.
	await field(W.filterLabel).fill("1031");
	expect(root.querySelector(".hb-list-problem")?.textContent).toContain("4 need fixing.");
});

// ---------------------------------------------------------------------------------------------------------------
// The form

test("Add a card opens the form with focus on its heading, every field labelled and the owner dropdown offering the people", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	expect(document.activeElement).toBe(formHeading());
	await expect.element(field(W.notesLabel)).toBeVisible();
	await expect.element(dayField(W.fromLabel)).toBeVisible();
	await expect.element(dayField(W.toLabel)).toBeVisible();
	const owner = page.getByRole("combobox", { name: W.ownerLabel });
	expect([...owner.element().querySelectorAll("option")].map((o) => o.textContent)).toEqual([
		"Pick a person",
		"Gomez",
		"Morticia",
	]);
	await expect.element(page.getByRole("button", { name: W.cancel })).toBeVisible();
	expect(root.querySelector("form[aria-labelledby]")).not.toBeNull();
});

test("saving a blank form says what is wrong on the field itself (aria-invalid, linked, icon and words), with focus on the summary of the mistakes", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "saveCard");
	await ready();
	await openAdd();
	await saveButton().click();
	// Two mistakes: "There is a problem" takes focus, with a link to each field.
	const summary = page.getByRole("group", { name: /^There is a problem/ });
	await expect.element(summary).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(summary.element());
	for (const el of [
		field(W.last4Label).element(),
		page.getByRole("combobox", { name: W.ownerLabel }).element(),
	]) {
		expect(el.getAttribute("aria-invalid")).toBe("true");
		const described = (el.getAttribute("aria-describedby") ?? "")
			.split(" ")
			.map((id) => document.getElementById(id));
		expect(
			described.some(
				(d) => d !== null && d.querySelector("svg[aria-hidden=true]") !== null && d.textContent.length > 10,
			),
		).toBe(true);
	}
	// Each mistake is on its field and in the summary's link.
	await expect.element(page.getByText("Enter the last 4 digits of the card.").last()).toBeVisible();
	await expect.element(page.getByText("Pick who the card belongs to.").last()).toBeVisible();
	expect(send).not.toHaveBeenCalled();
	// A link in the summary goes to its field.
	await page.getByRole("link", { name: "Pick who the card belongs to." }).click();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("combobox", { name: W.ownerLabel }).element());
	await field(W.last4Label).fill("2468");
	await expect.poll(() => field(W.last4Label).element().getAttribute("aria-invalid")).toBeNull();
	// One mistake left: no summary, and focus goes to that field.
	await saveButton().click();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("combobox", { name: W.ownerLabel }).element());
	expect(page.getByRole("group", { name: /^There is a problem/ }).elements()).toHaveLength(0);
	expect(statusBox(root).textContent).toBe("");
});

test("a card that isn't four digits, a last day before the first and a note that is too long are said on their fields", async () => {
	await open();
	await ready();
	await openAdd();
	await field(W.last4Label).fill("12");
	await page.getByRole("combobox", { name: W.ownerLabel }).selectOptions("gomez");
	await dayField(W.fromLabel).fill("2026-12-10");
	await dayField(W.toLabel).fill("2026-12-01");
	await field(W.notesLabel).fill("n".repeat(250));
	await saveButton().click();
	await expect.element(page.getByText(/^Use exactly 4 digits/).last()).toBeVisible();
	await expect.element(page.getByText("The last day can't be before the first day.").first()).toBeVisible();
	await expect.element(page.getByText(/^Keep the notes to 200/).first()).toBeVisible();
});

test("a card whose days overlap another row for it is said on the card field, naming that row's days", async () => {
	await open();
	await ready();
	await openAdd();
	await field(W.last4Label).fill("1313");
	await page.getByRole("combobox", { name: W.ownerLabel }).selectOptions("morticia");
	await saveButton().click();
	await expect.element(page.getByText(/^This card already has a row for some of these days/)).toBeVisible();
	expect(document.activeElement).toBe(field(W.last4Label).element());
});

test("saving a good form: 'Saved Card ending …' in the status box with focus, the form closes and the new row is listed", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "saveCard");
	await ready();
	await openAdd();
	await field(W.last4Label).fill("2468");
	await page.getByRole("combobox", { name: W.ownerLabel }).selectOptions("gomez");
	await dayField(W.fromLabel).fill("2026-12-10");
	await field(W.notesLabel).fill("Spare card");
	await saveButton().click();
	await expect.element(page.getByText("Saved Card ending 2468.")).toBeVisible();
	expect(document.activeElement).toBe(statusBox(root));
	expect(statusBox(root).querySelector(".hb-banner--good svg[aria-hidden=true]")).not.toBeNull();
	expect(root.querySelector(".crd-editor")).toBeNull();
	expect(countText(root)).toBe("3 cards.");
	expect(rowTitles(root)).toContain("Card ending 2468");
	expect(send).toHaveBeenCalledTimes(1);
	expect(send.mock.calls.at(0)?.at(0)).toMatchObject({
		last4: "2468",
		owner: "gomez",
		from: "2026-12-10",
		notes: "Spare card",
	});
	const row = rows(root).find((r) => r.querySelector("h3")?.textContent === "Card ending 2468");
	expect(row?.textContent).toContain("Starts Dec 10, 2026");
});

test("Enter in a field saves, like pressing Save card", async () => {
	await open();
	await ready();
	await openAdd();
	await field(W.last4Label).fill("2468");
	await page.getByRole("combobox", { name: W.ownerLabel }).selectOptions("gomez");
	await field(W.notesLabel).click();
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByText("Saved Card ending 2468.")).toBeVisible();
});

test("saving on its way: the button says so and ignores presses, the box says 'Saving…', and it writes once", async () => {
	let release: () => void = () => undefined;
	const { root, source } = await open({}, (s) => ({
		...s,
		saveCard: (body) =>
			new Promise((resolve) => {
				release = () => {
					resolve(s.saveCard(body));
				};
			}),
	}));
	const send = vi.spyOn(source, "saveCard");
	await ready();
	await openAdd();
	await field(W.last4Label).fill("2468");
	await page.getByRole("combobox", { name: W.ownerLabel }).selectOptions("gomez");
	await saveButton().click();
	await expect.element(page.getByRole("button", { name: W.savingLabel })).toBeVisible();
	expect(page.getByRole("button", { name: W.savingLabel }).element().getAttribute("aria-disabled")).toBe(
		"true",
	);
	expect(statusBox(root).textContent).toBe(W.workingSave);
	// "Saving…" is a plain line, not a notice with a tone.
	expect(statusBox(root).querySelector(".hb-banner")).toBeNull();
	root.querySelector<HTMLButtonElement>(".crd-form button[aria-disabled=true]")?.click();
	root.querySelector<HTMLFormElement>("form.crd-form")?.requestSubmit();
	expect(send).toHaveBeenCalledTimes(1);
	release();
	await expect.element(page.getByText("Saved Card ending 2468.")).toBeVisible();
});

test("a refusal from the server shows its words on the field it names, says nothing was saved, and puts focus there", async () => {
	const { root } = await open({}, (s) => ({
		...s,
		saveCard: () =>
			Promise.resolve({ kind: "refused", errors: { notes: "Server words for the notes." }, first: "notes" }),
	}));
	await ready();
	await openAdd();
	await field(W.last4Label).fill("2468");
	await page.getByRole("combobox", { name: W.ownerLabel }).selectOptions("gomez");
	await saveButton().click();
	await expect.element(page.getByText("Server words for the notes.")).toBeVisible();
	await expect.element(page.getByText(W.refusedTitle)).toBeVisible();
	expect(document.activeElement).toBe(field(W.notesLabel).element());
	expect(root.querySelector(".crd-editor")).not.toBeNull();
});

test("a failed save says nothing changed in the status box, keeps the form and what was typed, and a retry sends the same request id", async () => {
	const ids: string[] = [];
	let fail = true;
	const { root } = await open({}, (s) => ({
		...s,
		saveCard: (body) => {
			ids.push(body.requestId);
			if (fail) {
				fail = false;
				return Promise.reject(new Error("lost"));
			}
			return s.saveCard(body);
		},
	}));
	await ready();
	await openAdd();
	await field(W.last4Label).fill("2468");
	await page.getByRole("combobox", { name: W.ownerLabel }).selectOptions("gomez");
	await saveButton().click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	expect(statusBox(root).textContent).toContain(W.unreachable);
	expect(field(W.last4Label).element()).toHaveProperty("value", "2468");
	await saveButton().click();
	await expect.element(page.getByText("Saved Card ending 2468.")).toBeVisible();
	expect(ids).toHaveLength(2);
	expect(ids[0]).toBe(ids[1]);
});

test("Cancel closes the form without sending anything and puts focus back on Add a card", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "saveCard");
	await ready();
	await openAdd();
	await field(W.last4Label).fill("2468");
	await page.getByRole("button", { name: W.cancel }).click();
	expect(root.querySelector(".crd-editor")).toBeNull();
	expect(document.activeElement).toBe(addButton().element());
	expect(send).not.toHaveBeenCalled();
});

test("Edit opens the form with the row's values and the heads-up about placed entries; saving replaces the row, and Cancel returns focus to its Edit button", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "saveCard");
	await ready();
	await button("Edit", "1031").click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.formEditHeading })).toBeVisible();
	expect(document.activeElement).toBe(formHeading());
	expect(field(W.last4Label).element()).toHaveProperty("value", "1031");
	expect(chosen(W.ownerLabel).value).toBe("morticia");
	expect(dayField(W.fromLabel).element()).toHaveProperty("value", "2026-10-01");
	await expect.element(page.getByText(/^Entries already placed keep the owner they have/)).toBeVisible();
	await page.getByRole("button", { name: W.cancel }).click();
	expect(document.activeElement).toBe(button("Edit", "1031").element());
	await button("Edit", "1031").click();
	await field(W.notesLabel).fill("Changed note");
	await saveButton().click();
	await expect.element(page.getByText("Saved Card ending 1031.")).toBeVisible();
	expect(statusBox(root).textContent).toContain("Entries already placed keep the owner they have");
	expect(send.mock.calls.at(0)?.at(0)).toMatchObject({ id: "card-3", notes: "Changed note" });
	// Notes are in the form (and the table), not in a compact row.
	await button("Edit", "1031").click();
	expect(field(W.notesLabel).element()).toHaveProperty("value", "Changed note");
});

test("saving a row that changed meanwhile says so, closes the form and reads the list again", async () => {
	const { root, source } = await open();
	await ready();
	await button("Edit", "1313").click();
	await expect.element(page.getByRole("heading", { name: W.formEditHeading })).toBeVisible();
	const before = (await source.cardsSnapshot()).cards.find((c) => c.id === "card-1");
	if (before === undefined) throw new Error("no row");
	const { cardBasis } = await import("@home-budget/core");
	await source.saveCard({
		requestId: "someone-else-0001",
		id: "card-1",
		basis: cardBasis(before),
		last4: before.last4,
		owner: before.owner,
		notes: "Someone else",
	});
	await field(W.notesLabel).fill("Mine");
	await saveButton().click();
	await expect.element(page.getByText(W.staleNoticeTitle)).toBeVisible();
	expect(statusBox(root).textContent).toContain("changed since you opened it");
	expect(root.querySelector(".crd-editor")).toBeNull();
	await button("Edit", "1313").click();
	expect(field(W.notesLabel).element()).toHaveProperty("value", "Someone else");
});

test("when the list can't be read again after a save, the rows stay with a 'may be out of date' banner and Try again reads it", async () => {
	let reads = 0;
	const { root } = await open({}, (s) => ({
		...s,
		cardsSnapshot: () => (++reads === 2 ? Promise.reject(new Error("down")) : s.cardsSnapshot()),
	}));
	await ready();
	await openAdd();
	await field(W.last4Label).fill("2468");
	await page.getByRole("combobox", { name: W.ownerLabel }).selectOptions("gomez");
	await saveButton().click();
	await expect.element(page.getByText(W.staleTitle)).toBeVisible();
	expect(rows(root)).toHaveLength(2);
	await page.getByRole("button", { name: W.tryAgain }).click();
	await expect.poll(() => rows(root).length).toBe(3);
	expect(root.textContent).not.toContain(W.staleTitle);
});

// ---------------------------------------------------------------------------------------------------------------
// End

test("End is in the form's 'End or remove this card' section: it opens a box with the day (today for a card in use) and focus on it, and Cancel returns focus to End", async () => {
	const { root } = await open();
	await ready();
	await editCard("1313");
	await expect.element(page.getByRole("heading", { name: W.moreHeading })).toBeVisible();
	await button("End", "1313").click();
	await expect.element(dayField(W.endDayLabel)).toBeVisible();
	expect(document.activeElement).toBe(dayField(W.endDayLabel).element());
	expect(dayField(W.endDayLabel).element()).toHaveProperty("value", "2026-12-03");
	expect(root.querySelector(".crd-more [role=group]")?.getAttribute("aria-label")).toBe(
		"End Card ending 1313",
	);
	// The change form stays open under the End box.
	expect(formHeading()).not.toBeNull();
	// A card without a last day has no "No last day" button.
	expect(page.getByRole("button", { name: W.endClear }).elements()).toHaveLength(0);
	await page.getByRole("button", { name: W.endCancel }).click();
	expect(document.activeElement).toBe(button("End", "1313").element());
	expect(root.querySelector(".crd-more [role=group]")).toBeNull();
});

test("ending a card on a day: the status box says what it now covers and the day a replacement can start, the form closes, and the row changes", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "endCard");
	await ready();
	await editCard("1313");
	await button("End", "1313").click();
	await dayField(W.endDayLabel).fill("2026-12-31");
	await page.getByRole("button", { name: W.endConfirm }).click();
	await expect
		.element(page.getByText("Ended Card ending 1313. It now covers: Through Dec 31, 2026."))
		.toBeVisible();
	expect(statusBox(root).textContent).toContain(
		"A replacement card can start on Jan 1, 2027, the day after.",
	);
	expect(document.activeElement).toBe(statusBox(root));
	expect(send).toHaveBeenCalledTimes(1);
	expect(send.mock.calls.at(0)?.at(1)).toMatchObject({ on: "2026-12-31" });
	expect(root.querySelector(".crd-editor")).toBeNull();
	expect(
		rows(root).find((r) => r.querySelector("h3")?.textContent === "Card ending 1313")?.textContent,
	).toContain("In use through Dec 31, 2026");
});

test("a day before the card starts is said on the day, in core's words, and sends nothing", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "endCard");
	await ready();
	await editCard("1031");
	await button("End", "1031").click();
	await dayField(W.endDayLabel).fill("2026-09-01");
	await page.getByRole("button", { name: W.endConfirm }).click();
	await expect.element(page.getByText("It can't end before it starts (Oct 1, 2026).")).toBeVisible();
	expect(dayField(W.endDayLabel).element().getAttribute("aria-invalid")).toBe("true");
	expect(document.activeElement).toBe(dayField(W.endDayLabel).element());
	expect(root.querySelector(".crd-more [role=group]")).not.toBeNull();
	expect(send).not.toHaveBeenCalled();
});

test("an empty day is asked for, and a card with a last day offers No last day, which clears it", async () => {
	const { root, source } = await open({}, (s) => s);
	await ready();
	await page.getByRole("checkbox", { name: W.showEnded }).click();
	await editCard("0666");
	await button("End", "0666").click();
	expect(dayField(W.endDayLabel).element()).toHaveProperty("value", "2026-09-30");
	await dayField(W.endDayLabel).fill("");
	await page.getByRole("button", { name: W.endConfirm }).click();
	await expect.element(page.getByText(W.endNeedsDay)).toBeVisible();
	await page.getByRole("button", { name: W.endClear }).click();
	await expect.element(page.getByText(W.cleared("Card ending 0666"))).toBeVisible();
	expect((await source.cardsSnapshot()).cards.find((c) => c.id === "card-2")?.to).toBeUndefined();
	expect(
		rows(root).find((r) => r.querySelector("h3")?.textContent === "Card ending 0666")?.textContent,
	).toContain("In use");
});

test("an End that fails says nothing changed and keeps the form and the box", async () => {
	const { root } = await open({}, (s) => ({ ...s, endCard: () => Promise.reject(new Error("lost")) }));
	await ready();
	await editCard("1313");
	await button("End", "1313").click();
	await page.getByRole("button", { name: W.endConfirm }).click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	expect(statusBox(root).textContent).toContain(W.unreachable);
	expect(root.querySelector(".crd-more [role=group]")).not.toBeNull();
	expect(formHeading()).not.toBeNull();
});

test("Cancel closes the form with its End box open, and the next Edit starts with the box shut", async () => {
	const { root } = await open();
	await ready();
	await editCard("1313");
	await button("End", "1313").click();
	await page.getByRole("button", { name: W.cancel, exact: true }).first().click();
	expect(root.querySelector(".crd-editor")).toBeNull();
	await expect.poll(() => document.activeElement).toBe(button("Edit", "1313").element());
	await editCard("1313");
	expect(root.querySelector(".crd-more [role=group]")).toBeNull();
});

// ---------------------------------------------------------------------------------------------------------------
// Remove

test("Remove is in the form of the card: it asks first, with focus on 'No, keep it'; keeping goes back to Remove, keeps the form and removes nothing", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "removeCard");
	await ready();
	await editCard("1031");
	await button("Remove", "1031").click();
	const group = root.querySelector(".crd-more [role=group]");
	expect(group?.getAttribute("aria-label")).toBe("Remove Card ending 1031?");
	await expect.element(page.getByText(/kept in the history, not deleted/)).toBeVisible();
	await expect.element(page.getByRole("button", { name: W.yesRemove })).toBeVisible();
	expect(document.activeElement?.textContent).toBe(W.noKeep);
	await page.getByRole("button", { name: W.noKeep }).click();
	expect(document.activeElement).toBe(button("Remove", "1031").element());
	expect(root.querySelector(".crd-more [role=group]")).toBeNull();
	expect(formHeading()).not.toBeNull();
	expect(send).not.toHaveBeenCalled();
	await page.getByRole("button", { name: W.cancel, exact: true }).first().click();
	expect(rows(root)).toHaveLength(2);
});

test("'Yes, remove it' archives the row: the list loses it, the form closes, the status box says placed entries keep their owner and takes focus", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "removeCard");
	await ready();
	await editCard("1031");
	await button("Remove", "1031").click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await expect.element(page.getByText("Removed Card ending 1031.")).toBeVisible();
	expect(statusBox(root).textContent).toContain(W.removedBody);
	expect(statusBox(root).querySelector(".hb-banner--good")).not.toBeNull();
	expect(document.activeElement).toBe(statusBox(root));
	expect(send).toHaveBeenCalledTimes(1);
	expect(rowTitles(root)).toEqual(["Card ending 1313"]);
	expect(root.querySelector(".crd-editor")).toBeNull();
	expect(countText(root)).toBe("1 card.");
});

test("a removal that fails says nothing changed, keeps the row and the form, and puts focus back on its Remove button", async () => {
	const { root } = await open({}, (s) => ({ ...s, removeCard: () => Promise.reject(new Error("lost")) }));
	await ready();
	await editCard("1031");
	await button("Remove", "1031").click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	expect(formHeading()).not.toBeNull();
	await expect.poll(() => document.activeElement).toBe(button("Remove", "1031").element());
	await page.getByRole("button", { name: W.cancel, exact: true }).first().click();
	expect(rows(root)).toHaveLength(2);
});

test("a row that is already gone says so in the server's words, and the list is read again", async () => {
	const { root, source } = await open();
	await ready();
	await editCard("1031");
	await button("Remove", "1031").click();
	const row = (await source.cardsSnapshot()).cards.find((c) => c.id === "card-3");
	const { cardBasis } = await import("@home-budget/core");
	if (row === undefined) throw new Error("no row");
	await source.removeCard("card-3", { requestId: "someone-else-0001", basis: cardBasis(row) });
	await page.getByRole("button", { name: W.yesRemove }).click();
	await expect.element(page.getByText(W.goneTitle)).toBeVisible();
	expect(statusBox(root).textContent).toContain("already gone");
	expect(rowTitles(root)).toEqual(["Card ending 1313"]);
});

// ---------------------------------------------------------------------------------------------------------------
// Look up

test("look up: its own card with a labelled field, a day, a checkbox and Look it up, and a status region that is there before any words", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByRole("heading", { level: 2, name: W.lookHeading })).toBeVisible();
	await expect.element(lookBox()).toBeVisible();
	await expect.element(dayField(W.lookDayLabel)).toBeVisible();
	await expect.element(page.getByRole("checkbox", { name: W.lookMoneyIn })).toBeVisible();
	await expect.element(page.getByRole("button", { name: W.lookButton })).toBeVisible();
	expect(root.querySelector(".crd-look-result")?.getAttribute("role")).toBe("status");
	expect(lookResult(root)).toBe("");
	expect(lookBox().element().getAttribute("spellcheck")).toBe("false");
});

test("look up: a card in use gives its owner, the card, the day and the rule in words", async () => {
	const { root } = await open();
	await ready();
	await lookBox().fill("Purchase authorized on 12/03 CORNER SHOP NJ Card 1313");
	await page.getByRole("button", { name: W.lookButton }).click();
	await expect.poll(() => lookResult(root)).toContain("Gomez: Card ending 1313 belongs to Gomez.");
	expect(lookResult(root)).toContain("Card ending 1313");
	expect(lookResult(root)).toContain("Dec 3, 2026");
	expect(root.querySelector(".crd-look-words svg[aria-hidden=true]")).not.toBeNull();
});

test("look up: the day matters, a card nobody listed says who it belongs to is not known, and a day that isn't real is asked again", async () => {
	const { root } = await open();
	await ready();
	await lookBox().fill("Purchase authorized on 09/20 CORNER SHOP NJ Card 0666");
	await dayField(W.lookDayLabel).fill("2026-09-20");
	await page.getByRole("button", { name: W.lookButton }).click();
	await expect.poll(() => lookResult(root)).toContain("Morticia");
	await dayField(W.lookDayLabel).fill("2026-12-03");
	await page.getByRole("button", { name: W.lookButton }).click();
	await expect
		.poll(() => lookResult(root))
		.toContain("reconcile flags it: whose card is this? Add a row for it.");
	await lookBox().fill("");
	await page.getByRole("button", { name: W.lookButton }).click();
	await expect.poll(() => lookResult(root)).toContain("Paste a bank line to see who it belongs to.");
});

test("look up: Enter in the field looks it up, and the answer follows the table after a save", async () => {
	const { root } = await open();
	await ready();
	await lookBox().fill("CORNER SHOP NJ Card 7777");
	await userEvent.keyboard("{Enter}");
	await expect.poll(() => lookResult(root)).toContain("reconcile flags it");
	await openAdd();
	await field(W.last4Label).fill("7777");
	await page.getByRole("combobox", { name: W.ownerLabel }).selectOptions("morticia");
	await saveButton().click();
	await expect.element(page.getByText("Saved Card ending 7777.")).toBeVisible();
	expect(lookResult(root)).toContain("Card ending 7777 belongs to Morticia.");
});

test("look up: the pasted line goes nowhere: no call carries it, and Clear forgets it", async () => {
	const { root, source } = await open();
	const calls = [
		vi.spyOn(source, "saveCard"),
		vi.spyOn(source, "endCard"),
		vi.spyOn(source, "removeCard"),
		vi.spyOn(source, "cardsSnapshot"),
	];
	await ready();
	await lookBox().fill("PRIVATE SHOP NJ Card 1313");
	await page.getByRole("button", { name: W.lookButton }).click();
	await expect.poll(() => lookResult(root)).toContain("Gomez");
	for (const call of calls) expect(JSON.stringify(call.mock.calls)).not.toContain("PRIVATE SHOP");
	await page.getByRole("button", { name: W.lookClear }).click();
	expect(lookResult(root)).toBe("");
	expect(lookBox().element()).toHaveProperty("value", "");
	expect(document.activeElement).toBe(lookBox().element());
});

// ---------------------------------------------------------------------------------------------------------------
// Accessibility rules

const STATES: [string, MockOptions, (page: HTMLElement) => Promise<void>][] = [
	["the list", {}, () => Promise.resolve()],
	["no cards", { cards: "empty" }, () => Promise.resolve()],
	["problem rows", { cards: "problems" }, () => Promise.resolve()],
	[
		"the add form",
		{},
		async () => {
			await addButton().click();
			await field(W.last4Label).fill("2468");
		},
	],
	[
		"the change form",
		{},
		async () => {
			await editCard("1313");
		},
	],
	[
		"an End box",
		{},
		async () => {
			await editCard("1313");
			await button("End", "1313").click();
		},
	],
	[
		"a remove question",
		{},
		async () => {
			await editCard("1313");
			await button("Remove", "1313").click();
		},
	],
	[
		"the form's mistakes",
		{},
		async () => {
			await addButton().click();
			await saveButton().click();
		},
	],
	[
		"a look-up answer",
		{},
		async () => {
			await lookBox().fill("CORNER SHOP NJ Card 1313");
			await page.getByRole("button", { name: W.lookButton }).click();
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
				<CardsPage role="admin" source={createMockDataSource({ as: "admin", ...options })} />,
			);
			await ready();
			await steps(root);
			await flush();
			// A phone's form covers the list: the hidden list's controls take no room and are not on the screen.
			const controls = [...root.querySelectorAll("button, input:not([type=checkbox]), select")].filter((el) =>
				el.checkVisibility(),
			);
			expect(controls.length, name).toBeGreaterThan(0);
			for (const el of controls) {
				const box = el.getBoundingClientRect();
				const label = `${name} at ${String(width)}: ${el.tagName}: ${el.textContent}`;
				expect(box.height, label).toBeGreaterThanOrEqual(44);
				expect(box.width, label).toBeGreaterThanOrEqual(44);
			}
			for (const el of [...root.querySelectorAll("input[type=checkbox]")].filter((c) =>
				c.checkVisibility(),
			)) {
				const box = el.getBoundingClientRect();
				expect(box.height, `${name}: checkbox`).toBeGreaterThanOrEqual(44);
				expect(box.width, `${name}: checkbox`).toBeGreaterThanOrEqual(44);
			}
			root.remove();
		}
	}
});

test("native controls with visible labels: no div buttons, every control has a label, no animation or transition anywhere", async () => {
	for (const [name, options, steps] of STATES) {
		await page.viewport(390, 844);
		const root = mount(<CardsPage role="admin" source={createMockDataSource({ as: "admin", ...options })} />);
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

test("a phone needs no sideways scrolling at 200% and 300% zoom (a 201px and a 134px viewport), in every state", async () => {
	for (const [width, height] of [
		[402, 874],
		[320, 568],
		[201, 437],
		[134, 291],
	] as const) {
		for (const [name, options, steps] of STATES) {
			await page.viewport(width, height);
			const root = mount(
				<CardsPage role="admin" source={createMockDataSource({ as: "admin", ...options })} />,
			);
			await ready();
			await steps(root);
			await flush();
			expect(document.documentElement.scrollWidth, `${name} at ${String(width)}px`).toBeLessThanOrEqual(
				document.documentElement.clientWidth,
			);
			root.remove();
		}
	}
});

test("the data is not touched on the mock when the form is only looked at: opening, typing and cancelling write nothing", async () => {
	const { source } = await open();
	await ready();
	await openAdd();
	await field(W.last4Label).fill("2468");
	await page.getByRole("button", { name: W.cancel }).click();
	expect((await source.cardsSnapshot()).cards).toEqual(cardsSnapshot("list").cards);
});

// ---------------------------------------------------------------------------------------------------------------
// The compact list, the table and the editor beside it

test("a phone shows one compact row per card: the title with its Edit button on the same line, then 'Owner · Status · Days', then chips", async () => {
	const { root } = await open({ cards: "problems" });
	await ready();
	expect(root.querySelector("table")).toBeNull();
	const plain = rows(root).find((r) => r.querySelector(".hb-row-title")?.textContent === "Card ending 1031");
	expect(plain?.querySelector(".hb-row-facts")?.textContent).toBe(
		"Morticia · In use · From Oct 1, 2026, still in use",
	);
	// A plain row has no chip line at all.
	expect(plain?.querySelector(".hb-row-chips")).toBeNull();
	// One button, Edit, on the title's own line (not a second row of buttons), and the facts under both.
	const edit = plain?.querySelector("button");
	expect(plain?.querySelectorAll("button")).toHaveLength(1);
	expect(edit?.getAttribute("aria-label")).toBe("Edit Card ending 1031, From Oct 1, 2026, still in use");
	const title = rect(plain?.querySelector(".hb-row-title"));
	expect(rect(edit).top).toBeLessThan(title.bottom);
	expect(rect(edit).left).toBeGreaterThan(title.left);
	expect(rect(plain?.querySelector(".hb-row-facts")).top).toBeGreaterThanOrEqual(rect(edit).bottom - 1);
	// Shorter than the card it was (about 220px): under 110px at 390 wide.
	expect(rect(plain).height).toBeLessThan(110);
	// The row that needs fixing says so in words, with the reasons under it.
	const broken = rows(root).find((r) => r.querySelector(".hb-row-title")?.textContent === "Card ending 13");
	expect([...(broken?.querySelectorAll(".hb-chip") ?? [])].map((c) => c.textContent)).toEqual([
		W.needsFixing,
	]);
	expect(broken?.querySelector(".crd-problems")?.textContent).toContain("exactly 4 digits");
});

test("a row's title is a level-3 heading, so heading navigation still lists the cards", async () => {
	await open();
	await ready();
	expect(
		page
			.getByRole("heading", { level: 3 })
			.elements()
			.map((h) => h.textContent),
	).toEqual(["Card ending 1031", "Card ending 1313"]);
});

test("from 56rem the list is a real table: a caption, column headers, the card as each row's header; and no compact list", async () => {
	const { root } = await wide();
	await expect.element(page.getByRole("table", { name: W.listCaption })).toBeVisible();
	expect(root.querySelector(".hb-rows")).toBeNull();
	expect(
		page
			.getByRole("columnheader")
			.elements()
			.map((el) => el.textContent),
	).toEqual([W.cardTerm, W.ownerTerm, W.statusTerm, W.daysTerm, W.notesTerm, W.actionsHeader]);
	const row = page.getByRole("row", { name: /^Card ending 1031/ }).element();
	expect(row.querySelector("th")?.textContent).toBe("Card ending 1031");
	expect([...row.querySelectorAll("td")].map((td) => td.textContent.trim()).slice(0, 4)).toEqual([
		"Morticia",
		"In use",
		"From Oct 1, 2026, still in use",
		"The replacement for 0666.",
	]);
	// Edit is the row's one button, whole (its word is never broken in a narrow column); End and Remove are in the form.
	expect(page.getByRole("button", { name: /^(End|Remove) / }).elements()).toHaveLength(0);
	const edit = button("Edit", "1031").element();
	expect(rect(edit).height).toBeLessThan(60);
	expect(root.querySelectorAll("tbody tr")).toHaveLength(2);
});

test("from 56rem Edit opens the form in a panel beside the list: the list stays, focus is on the panel's heading, Cancel returns to that row's Edit", async () => {
	const { root } = await wide();
	await button("Edit", "1031").click();
	const heading = page.getByRole("heading", { level: 3, name: W.formEditHeading });
	await expect.element(heading).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(heading.element());
	const panel = root.querySelector(".hb-panel");
	expect(panel).not.toBeNull();
	// Beside the list, not under it, and the table is still there.
	expect(rect(panel).left).toBeGreaterThan(rect(root.querySelector(".hb-table")).right - 1);
	expect(rect(panel).top).toBeLessThan(rect(root.querySelector(".hb-table")).bottom);
	expect(root.querySelectorAll("tbody tr")).toHaveLength(2);
	// It is a normal region of the page with a heading, not a dialog.
	expect(root.querySelector("[role=dialog], dialog")).toBeNull();
	expect(panel?.querySelector("form[aria-labelledby]")).not.toBeNull();
	expect(field(W.last4Label).element()).toHaveProperty("value", "1031");
	// The row the form is open on says so in words.
	expect(page.getByRole("row", { name: /^Card ending 1031/ }).element().textContent).toContain("Editing now");
	// What the row says now, as a summary list under a fold.
	const saved = root.querySelector(".crd-saved");
	expect(saved?.hasAttribute("open")).toBe(false);
	await page.getByText(W.savedNow).click();
	expect([...(saved?.querySelectorAll("dt") ?? [])].map((dt) => dt.textContent)).toEqual([
		W.cardTerm,
		W.ownerTerm,
		W.statusTerm,
		W.daysTerm,
		W.notesTerm,
	]);
	// End and Remove are in the panel, under the form, in their own section.
	expect(panel?.querySelector(".crd-more")?.textContent).toContain(W.moreHeading);
	await expect.element(button("End", "1031")).toBeVisible();
	await expect.element(button("Remove", "1031")).toBeVisible();
	await page.getByRole("button", { name: W.cancel, exact: true }).click();
	await expect.poll(() => root.querySelector(".hb-panel")).toBeNull();
	await expect.poll(() => document.activeElement).toBe(button("Edit", "1031").element());
});

test("from 56rem Add a card opens the panel with focus on its heading, and Cancel puts focus back on Add a card", async () => {
	const { root } = await wide();
	await addButton().click();
	const heading = page.getByRole("heading", { level: 3, name: W.formAddHeading });
	await expect.element(heading).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(heading.element());
	// A new card has nothing to end or remove, and no "Saved now".
	expect(root.querySelector(".crd-more")).toBeNull();
	expect(root.querySelector(".crd-saved")).toBeNull();
	await page.getByRole("button", { name: W.cancel, exact: true }).click();
	await expect.poll(() => document.activeElement).toBe(addButton().element());
});

test("in the panel, two mistakes show 'There is a problem' with focus on it; each link goes to its field", async () => {
	const { root } = await wide();
	await addButton().click();
	await saveButton().click();
	const summary = page.getByRole("group", { name: /^There is a problem/ });
	await expect.element(summary).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(summary.element());
	// The summary sits one level under the panel's level-3 heading.
	expect(root.querySelector(".hb-error-summary h4")?.textContent).toBe("There is a problem");
	await page.getByRole("link", { name: "Enter the last 4 digits of the card." }).click();
	await expect.poll(() => document.activeElement).toBe(field(W.last4Label).element());
});

test("the panel and the cover follow the width: an open form moves from beside the list to in place of it on a phone and keeps what was typed", async () => {
	const { root } = await wide();
	await addButton().click();
	await field(W.last4Label).fill("2468");
	await page.viewport(390, 844);
	// On a phone the form is in place of the list: the cover, not the panel beside a table.
	await expect.poll(() => root.querySelector(".crd-cover .crd-editor")).not.toBeNull();
	expect(root.querySelector(".hb-split--open")).toBeNull();
	expect(root.querySelector(".hb-table")).toBeNull();
	expect(field(W.last4Label).element()).toHaveProperty("value", "2468");
	await page.viewport(1280, 900);
	await expect.poll(() => root.querySelector(".hb-split--open .hb-panel .crd-editor")).not.toBeNull();
	expect(field(W.last4Label).element()).toHaveProperty("value", "2468");
});

test("when the width crosses 56rem with focus in the form, focus goes back to the form's heading", async () => {
	const { root } = await wide();
	await addButton().click();
	await field(W.last4Label).click();
	await page.viewport(390, 844);
	await expect.poll(() => root.querySelector(".crd-cover .crd-editor")).not.toBeNull();
	await expect.poll(() => document.activeElement).toBe(formHeading());
});

test("on a phone the form takes the whole screen in place of the list: focus on its heading, the list hidden, Back to the list and Cancel both return to the row's Edit", async () => {
	const { root } = await open();
	await ready();
	await button("Edit", "1031").click();
	const heading = page.getByRole("heading", { level: 2, name: W.formEditHeading });
	await expect.element(heading).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(heading.element());
	const cover = root.querySelector(".crd-cover");
	expect(cover?.querySelector("form[aria-labelledby]")).not.toBeNull();
	// The list, the intro and the look-up are out of the screen (and out of the reading order), not gone.
	expect(root.querySelector<HTMLElement>(".crd-main")?.hidden).toBe(true);
	expect(root.querySelector<HTMLElement>(".crd-list-card")?.checkVisibility()).toBe(false);
	expect(page.getByRole("button", { name: /^Edit / }).elements()).toHaveLength(0);
	await expect.element(page.getByRole("button", { name: W.back })).toBeVisible();
	await page.getByRole("button", { name: W.back }).click();
	await expect.poll(() => root.querySelector(".crd-cover")).toBeNull();
	await expect.poll(() => document.activeElement).toBe(button("Edit", "1031").element());
	expect(root.querySelector<HTMLElement>(".crd-main")?.hidden).toBe(false);
	await button("Edit", "1031").click();
	await page.getByRole("button", { name: W.cancel, exact: true }).click();
	await expect.poll(() => document.activeElement).toBe(button("Edit", "1031").element());
});

test("on a phone Add a card covers the list too, and Back to the list puts focus back on Add a card", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	expect(document.activeElement).toBe(formHeading());
	expect(root.querySelector(".crd-cover")).not.toBeNull();
	await page.getByRole("button", { name: W.back }).click();
	await expect.poll(() => document.activeElement).toBe(addButton().element());
});

test("what was typed in Find and the look-up is still there after the phone's form covers the list and goes back", async () => {
	await open();
	await ready();
	await field(W.filterLabel).fill("gomez");
	await lookBox().fill("CORNER SHOP NJ Card 1313");
	await button("Edit", "1313").click();
	await expect.element(page.getByRole("heading", { name: W.formEditHeading })).toBeVisible();
	await page.getByRole("button", { name: W.back }).click();
	expect(field(W.filterLabel).element()).toHaveProperty("value", "gomez");
	expect(lookBox().element()).toHaveProperty("value", "CORNER SHOP NJ Card 1313");
});

test("the look-up stays below the list, as it was, from 56rem too", async () => {
	const { root } = await wide();
	const list = rect(root.querySelector(".crd-list-card"));
	const look = rect(root.querySelector(".crd-look"));
	expect(look.top).toBeGreaterThanOrEqual(list.bottom - 1);
	await expect.element(page.getByRole("heading", { level: 2, name: W.lookHeading })).toBeVisible();
});

test("a search that hides the open row on a wide screen leaves its End, Remove and 'Saved now' in the form (they come from the whole table)", async () => {
	const { root } = await wide();
	await button("Edit", "1031").click();
	await expect.poll(() => root.querySelector(".hb-panel")).not.toBeNull();
	await field(W.filterLabel).fill("gomez");
	await expect.poll(() => root.querySelectorAll("tbody tr").length).toBe(1);
	await expect.element(button("End", "1031")).toBeVisible();
	await expect.element(button("Remove", "1031")).toBeVisible();
	expect(root.querySelector(".crd-saved")?.textContent).toContain(W.savedNow);
});

test("from 56rem Cancel with the row hidden lands on the Find field", async () => {
	const { root } = await wide();
	await button("Edit", "1031").click();
	await expect.poll(() => root.querySelector(".hb-panel")).not.toBeNull();
	await field(W.filterLabel).fill("gomez");
	await expect.poll(() => root.querySelectorAll("tbody tr").length).toBe(1);
	await page.getByRole("button", { name: W.cancel, exact: true }).click();
	await expect.poll(() => document.activeElement).toBe(field(W.filterLabel).element());
});

test("from 56rem to 70rem the form sits under the table; from 70rem it is beside it: no clipped cells and no sideways scroll", async () => {
	const { root } = await open({ cards: "problems" });
	for (const width of [896, 1000, 1119, 1120, 1183, 1184, 1280, 1359, 1360, 1440]) {
		await page.viewport(width, 900);
		await expect.poll(() => root.querySelector(".hb-table")).not.toBeNull();
		await button("Edit", "1031").click();
		await expect.poll(() => root.querySelector(".hb-panel")).not.toBeNull();
		await flush();
		const label = `${String(width)}px`;
		expect(document.documentElement.scrollWidth, label).toBeLessThanOrEqual(
			document.documentElement.clientWidth,
		);
		const table = rect(root.querySelector(".hb-table"));
		const card = rect(root.querySelector(".crd-list-card"));
		expect(table.right, `${label}: table inside the card`).toBeLessThanOrEqual(card.right + 1);
		for (const cell of root.querySelectorAll<HTMLElement>(".hb-table th, .hb-table td")) {
			expect(cell.scrollWidth, `${label}: ${cell.textContent}`).toBeLessThanOrEqual(cell.clientWidth + 1);
		}
		const panel = rect(root.querySelector(".hb-panel"));
		if (!besideAt(width))
			expect(panel.top, `${label}: panel under the table`).toBeGreaterThan(table.bottom - 1);
		else expect(panel.left, `${label}: panel beside the table`).toBeGreaterThan(table.right - 1);
		await page.getByRole("button", { name: W.cancel, exact: true }).click();
		await expect.poll(() => root.querySelector(".hb-panel")).toBeNull();
	}
});

// ---------------------------------------------------------------------------------------------------------------
// Find, Show and the list's own states

test("the toolbar is Find, then Show (All, Needs fixing, Ended), then the one Add button; and it is not drawn while the list is empty", async () => {
	const { root } = await open();
	await ready();
	const bar = root.querySelector(".hb-toolbar");
	expect([...(bar?.children ?? [])].map((c) => c.className)).toEqual([
		"hb-toolbar-find",
		"hb-toolbar-show",
		"hb-toolbar-add",
	]);
	expect(
		page
			.getByRole("radio")
			.elements()
			.map((r) => r.closest("label")?.textContent),
	).toEqual([W.showAll, W.showFixing, W.showEndedChoice]);
	expect(page.getByRole("button", { name: W.add }).elements()).toHaveLength(1);
	unmountAll();
	const empty = await open({ cards: "empty" });
	await ready();
	expect(empty.root.querySelector(".hb-toolbar")).toBeNull();
	// The empty state has the one Add button.
	expect(page.getByRole("button", { name: W.add }).elements()).toHaveLength(1);
});

test("Show: Needs fixing narrows the rows and the count, and never the whole-list 'need fixing' line", async () => {
	const { root } = await open({ cards: "problems" });
	await ready();
	await showRadio(W.showFixing).click();
	await expect.poll(() => rows(root).length).toBe(4);
	expect(countText(root)).toBe("Showing 3 of 4.");
	expect(root.querySelector(".hb-list-problem")?.textContent).toContain("4 need fixing.");
});

test("Show: Ended shows only the ended cards and turns on Show ended cards", async () => {
	const { root } = await open();
	await ready();
	await showRadio(W.showEndedChoice).click();
	await expect.poll(() => rowTitles(root)).toEqual(["Card ending 0666"]);
	expect(countText(root)).toBe("Showing 1 of 1 ended card.");
	await expect.element(page.getByRole("checkbox", { name: W.showEnded })).toBeChecked();
	// Hiding the ended cards again leaves nothing for Ended to show, so it goes back to All.
	await page.getByRole("checkbox", { name: W.showEnded }).click();
	await expect.element(showRadio(W.showAll)).toBeChecked();
	await expect.poll(() => rowTitles(root)).toEqual(["Card ending 1031", "Card ending 1313"]);
});

test("'Show the ones that need fixing' sends focus to the Show choice it just set, so it is not lost when the button goes", async () => {
	await open({ cards: "problems" });
	await ready();
	await page.getByRole("button", { name: W.showProblems }).click();
	await expect.poll(focusedRadio).toBe("fixing:true");
	expect(document.activeElement).toBe(showRadio(W.showFixing).element());
	// While the problem rows are the ones shown, the button is not offered.
	expect(page.getByRole("button", { name: W.showProblems }).elements()).toHaveLength(0);
});

test("'Clear the search' sends focus to the Find field, which is empty again", async () => {
	await open();
	await ready();
	await field(W.filterLabel).fill("zzzz");
	await page.getByRole("button", { name: W.clearFilter }).click();
	await expect.poll(() => document.activeElement).toBe(field(W.filterLabel).element());
	expect(field(W.filterLabel).element()).toHaveProperty("value", "");
});

test("nothing needs fixing: Show: Needs fixing says so, and 'Show all' goes back with focus on the checked Show choice", async () => {
	const { root } = await open();
	await ready();
	await showRadio(W.showFixing).click();
	await expect.element(page.getByText(W.noneFixing, { exact: true })).toBeVisible();
	expect(countText(root)).toBe("Showing 0 of 2.");
	await page.getByRole("button", { name: W.showAllButton }).click();
	await expect.poll(focusedRadio).toBe("all:true");
	expect(rows(root)).toHaveLength(2);
});

test("with a search on, nothing-needs-fixing says it is about the ones that match, and 'Show all that match' keeps the search", async () => {
	const { root } = await open();
	await ready();
	await field(W.filterLabel).fill("gomez");
	await showRadio(W.showFixing).click();
	await expect.element(page.getByText(W.noneFixingMatching)).toBeVisible();
	await page.getByRole("button", { name: W.showAllMatching }).click();
	await expect.poll(() => rowTitles(root)).toEqual(["Card ending 1313"]);
	expect(field(W.filterLabel).element()).toHaveProperty("value", "gomez");
	await expect.poll(focusedRadio).toBe("all:true");
});

test("Show: Ended with no ended card left says so, and 'Show all' goes back", async () => {
	const { root } = await open();
	await ready();
	await showRadio(W.showEndedChoice).click();
	await editCard("0666");
	await button("Remove", "0666").click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await expect.element(page.getByText(W.noneEnded, { exact: true })).toBeVisible();
	await page.getByRole("button", { name: W.showAllButton }).click();
	await expect.poll(() => rowTitles(root)).toEqual(["Card ending 1031", "Card ending 1313"]);
});

test("the empty state's Add goes while the form is open (it would only start it over) and comes back with Cancel, focused", async () => {
	const { root } = await open({ cards: "empty" });
	await ready();
	await addButton().click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.formAddHeading })).toBeVisible();
	expect(page.getByRole("button", { name: W.add }).elements()).toHaveLength(0);
	expect(root.querySelector(".hb-empty h3")?.textContent).toBe(W.emptyTitle);
	await page.getByRole("button", { name: W.back }).click();
	await expect.poll(() => document.activeElement).toBe(addButton().element());
});

test("a row of an ended card that Show hides still opens its form from a link-less path: Edit on the ended row, then Cancel returns to it", async () => {
	const { root } = await open();
	await ready();
	await showRadio(W.showEndedChoice).click();
	await button("Edit", "0666").click();
	await expect.element(page.getByRole("heading", { name: W.formEditHeading })).toBeVisible();
	await page.getByRole("button", { name: W.back }).click();
	await expect.poll(() => document.activeElement).toBe(button("Edit", "0666").element());
	expect(rows(root)).toHaveLength(1);
});

test("the row that is being edited is marked 'Editing now' in words; so is a row that needs fixing, 'Needs fixing'", async () => {
	const { root } = await wide({ cards: "problems" });
	await button("Edit", "1031").click();
	await expect.poll(() => root.querySelector(".hb-panel")).not.toBeNull();
	const row = page.getByRole("row", { name: /^Card ending 1031/ }).element();
	expect([...row.querySelectorAll(".hb-chip")].map((c) => c.textContent)).toEqual(["Editing now"]);
	const broken = page.getByRole("row", { name: /^Card ending 13 / }).element();
	expect([...broken.querySelectorAll(".hb-chip")].map((c) => c.textContent)).toEqual([W.needsFixing]);
});
