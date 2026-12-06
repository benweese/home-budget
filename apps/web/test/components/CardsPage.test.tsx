import { cardsSnapshot } from "@home-budget/mocks";
import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { CardsPage } from "../../src/pages/cards/CardsPage.tsx";
import { CARDS_WORDS as W } from "../../src/pages/cards/cards-words.ts";
import { mount } from "./render.tsx";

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
const rows = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".crd-row")];
const rowTitles = (root: HTMLElement): (string | undefined)[] =>
	rows(root).map((r) => r.querySelector("h3")?.textContent);
const field = (name: string) => page.getByRole("textbox", { name, exact: true });
const dayField = (name: string) => page.getByLabelText(name, { exact: true });
const addButton = () => page.getByRole("button", { name: W.add });
const saveButton = () => page.getByRole("button", { name: /^Save card|^Saving card/ });
const openAdd = async (): Promise<void> => {
	await addButton().click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.formAddHeading })).toBeVisible();
};
/** The days each card of the usual table covers, as the row says them (a button's name ends with them). */
const DAYS = new Map([
	["1313", "Every day, no first or last day"],
	["1031", "From Oct 1, 2026, still in use"],
	["0666", "Through Sep 30, 2026"],
]);
const button = (verb: string, card: string) =>
	page.getByRole("button", { name: `${verb} Card ending ${card}, ${DAYS.get(card) ?? ""}`, exact: true });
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
	await expect.element(page.getByRole("link", { name: W.openSpend })).toBeVisible();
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
	expect(root.querySelector(".crd-count")?.textContent).toBe("2 cards.");
	expect(rowTitles(root)).toEqual(["Card ending 1031", "Card ending 1313"]);
	const first = rows(root).at(0);
	expect(first?.textContent).toContain("Morticia");
	expect(first?.textContent).toContain("From Oct 1, 2026, still in use");
	expect(first?.textContent).toContain("The replacement for 0666.");
	expect(rows(root).at(1)?.textContent).toContain("Every day, no first or last day");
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

test("each row's buttons name the card and its days, so a list of buttons can be told apart", async () => {
	await open();
	await ready();
	for (const verb of ["Edit", "End", "Remove"]) {
		await expect.element(button(verb, "1313")).toBeVisible();
		await expect.element(button(verb, "1031")).toBeVisible();
	}
	const names = [...document.querySelectorAll(".crd-row button")].map((b) => b.getAttribute("aria-label"));
	expect(new Set(names).size).toBe(names.length);
});

test("empty: says there are no cards yet and how to add one", async () => {
	const { root } = await open({ cards: "empty" });
	await ready();
	await expect.element(page.getByRole("heading", { level: 3, name: W.emptyTitle })).toBeVisible();
	expect(root.querySelector(".crd-count")?.textContent).toBe("No cards yet.");
	expect(rows(root)).toHaveLength(0);
	await expect.element(addButton()).toBeVisible();
});

test("the filter narrows the list as it is typed; a filter that finds nothing says so, with a way back", async () => {
	const { root } = await open();
	await ready();
	await field(W.filterLabel).fill("gomez");
	await expect.poll(() => rowTitles(root)).toEqual(["Card ending 1313"]);
	expect(root.querySelector(".crd-count")?.textContent).toBe("Showing 1 of 2.");
	await field(W.filterLabel).fill("zzzz");
	await expect.element(page.getByText(W.noneShown)).toBeVisible();
	await page.getByRole("button", { name: W.clearFilter }).click();
	await expect.poll(() => rows(root).length).toBe(2);
});

test("problem rows: the count says how many need fixing and each row says why, with an icon", async () => {
	const { root } = await open({ cards: "problems" });
	await ready();
	expect(root.querySelector(".crd-problem-count")?.textContent).toContain("4 need fixing.");
	expect(root.querySelector(".crd-problem-count svg[aria-hidden=true]")).not.toBeNull();
	const text = root.textContent;
	expect(text).toContain("The card has to be exactly 4 digits, so reconcile ignores this row.");
	expect(text).toContain("The last day is before the first day, so reconcile ignores this row.");
	expect(text).toContain("Its days overlap another row for this card");
	for (const problems of root.querySelectorAll(".crd-problems")) {
		expect(problems.querySelector("svg[aria-hidden=true]")).not.toBeNull();
	}
	await field(W.filterLabel).fill("1031");
	expect(root.querySelector(".crd-problem-count")?.textContent).toContain("4 need fixing.");
});

// ---------------------------------------------------------------------------------------------------------------
// The form

test("Add a card opens the form with focus on the card, every field labelled and the owner dropdown offering the people", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	expect(document.activeElement).toBe(field(W.last4Label).element());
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

test("saving a blank form says what is wrong on the field itself (aria-invalid, linked, icon and words), with focus on the first", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "saveCard");
	await ready();
	await openAdd();
	await saveButton().click();
	await expect.poll(() => document.activeElement).toBe(field(W.last4Label).element());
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
	await expect.element(page.getByText("Enter the last 4 digits of the card.")).toBeVisible();
	await expect.element(page.getByText("Pick who the card belongs to.")).toBeVisible();
	expect(send).not.toHaveBeenCalled();
	await field(W.last4Label).fill("2468");
	await expect.poll(() => field(W.last4Label).element().getAttribute("aria-invalid")).toBeNull();
	await saveButton().click();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("combobox", { name: W.ownerLabel }).element());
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
	await expect.element(page.getByText(/^Use exactly 4 digits/)).toBeVisible();
	await expect.element(page.getByText("The last day can't be before the first day.")).toBeVisible();
	await expect.element(page.getByText(/^Keep the notes to 200/)).toBeVisible();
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
	expect(root.querySelector(".crd-count")?.textContent).toBe("3 cards.");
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
	root.querySelector<HTMLFormElement>(".crd-form")?.requestSubmit();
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
	await expect.element(page.getByRole("heading", { level: 3, name: W.formEditHeading })).toBeVisible();
	expect(document.activeElement).toBe(field(W.last4Label).element());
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
	expect(rows(root).find((r) => r.textContent.includes("Changed note"))).toBeDefined();
});

test("saving a row that changed meanwhile says so, closes the form and reads the list again", async () => {
	const { root, source } = await open();
	await ready();
	await button("Edit", "1313").click();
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
	expect(rows(root).some((r) => r.textContent.includes("Someone else"))).toBe(true);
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

test("End opens a box with the day (today for a card in use) and focus on it, and Cancel returns focus to End", async () => {
	const { root } = await open();
	await ready();
	await button("End", "1313").click();
	await expect.element(dayField(W.endDayLabel)).toBeVisible();
	expect(document.activeElement).toBe(dayField(W.endDayLabel).element());
	expect(dayField(W.endDayLabel).element()).toHaveProperty("value", "2026-12-03");
	expect(root.querySelector("[role=group]")?.getAttribute("aria-label")).toBe("End Card ending 1313");
	// A card without a last day has no "No last day" button.
	expect(page.getByRole("button", { name: W.endClear }).elements()).toHaveLength(0);
	await page.getByRole("button", { name: W.endCancel }).click();
	expect(document.activeElement).toBe(button("End", "1313").element());
	expect(root.querySelector("[role=group]")).toBeNull();
});

test("ending a card on a day: the status box says what it now covers and the day a replacement can start, and the row changes", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "endCard");
	await ready();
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
	expect(
		rows(root).find((r) => r.querySelector("h3")?.textContent === "Card ending 1313")?.textContent,
	).toContain("In use through Dec 31, 2026");
});

test("a day before the card starts is said on the day, in core's words, and sends nothing", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "endCard");
	await ready();
	await button("End", "1031").click();
	await dayField(W.endDayLabel).fill("2026-09-01");
	await page.getByRole("button", { name: W.endConfirm }).click();
	await expect.element(page.getByText("It can't end before it starts (Oct 1, 2026).")).toBeVisible();
	expect(dayField(W.endDayLabel).element().getAttribute("aria-invalid")).toBe("true");
	expect(document.activeElement).toBe(dayField(W.endDayLabel).element());
	expect(root.querySelector("[role=group]")).not.toBeNull();
	expect(send).not.toHaveBeenCalled();
});

test("an empty day is asked for, and a card with a last day offers No last day, which clears it", async () => {
	const { root, source } = await open({}, (s) => s);
	await ready();
	await page.getByRole("checkbox", { name: W.showEnded }).click();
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

test("an End that fails says nothing changed and keeps the box", async () => {
	const { root } = await open({}, (s) => ({ ...s, endCard: () => Promise.reject(new Error("lost")) }));
	await ready();
	await button("End", "1313").click();
	await page.getByRole("button", { name: W.endConfirm }).click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	expect(statusBox(root).textContent).toContain(W.unreachable);
	expect(root.querySelector("[role=group]")).not.toBeNull();
});

// ---------------------------------------------------------------------------------------------------------------
// Remove

test("Remove asks first, with focus on 'No, keep it'; keeping goes back to Remove and removes nothing", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "removeCard");
	await ready();
	await button("Remove", "1031").click();
	const group = root.querySelector("[role=group]");
	expect(group?.getAttribute("aria-label")).toBe("Remove Card ending 1031?");
	await expect.element(page.getByText(/kept in the history, not deleted/)).toBeVisible();
	await expect.element(page.getByRole("button", { name: W.yesRemove })).toBeVisible();
	expect(document.activeElement?.textContent).toBe(W.noKeep);
	await page.getByRole("button", { name: W.noKeep }).click();
	expect(document.activeElement).toBe(button("Remove", "1031").element());
	expect(root.querySelector("[role=group]")).toBeNull();
	expect(send).not.toHaveBeenCalled();
	expect(rows(root)).toHaveLength(2);
});

test("'Yes, remove it' archives the row: the list loses it, the status box says placed entries keep their owner and takes focus", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "removeCard");
	await ready();
	await button("Remove", "1031").click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await expect.element(page.getByText("Removed Card ending 1031.")).toBeVisible();
	expect(statusBox(root).textContent).toContain(W.removedBody);
	expect(statusBox(root).querySelector(".hb-banner--good")).not.toBeNull();
	expect(document.activeElement).toBe(statusBox(root));
	expect(send).toHaveBeenCalledTimes(1);
	expect(rowTitles(root)).toEqual(["Card ending 1313"]);
	expect(root.querySelector(".crd-count")?.textContent).toBe("1 card.");
});

test("a removal that fails says nothing changed, keeps the row and puts focus back on its Remove button", async () => {
	const { root } = await open({}, (s) => ({ ...s, removeCard: () => Promise.reject(new Error("lost")) }));
	await ready();
	await button("Remove", "1031").click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	expect(rows(root)).toHaveLength(2);
	expect(document.activeElement).toBe(button("Remove", "1031").element());
});

test("a row that is already gone says so in the server's words, and the list is read again", async () => {
	const { root, source } = await open();
	await ready();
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

test("look up: the day matters, a card nobody listed says whose it is not, and a day that isn't real is asked again", async () => {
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
	await expect.poll(() => lookResult(root)).toContain("Paste a bank line to see whose it is.");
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
		"an End box",
		{},
		async () => {
			await button("End", "1313").click();
		},
	],
	[
		"a remove question",
		{},
		async () => {
			await button("Remove", "1313").click();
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
			const controls = root.querySelectorAll("button, input:not([type=checkbox]), select");
			expect(controls.length, name).toBeGreaterThan(0);
			for (const el of controls) {
				const box = el.getBoundingClientRect();
				const label = `${name} at ${String(width)}: ${el.tagName}: ${el.textContent}`;
				expect(box.height, label).toBeGreaterThanOrEqual(44);
				expect(box.width, label).toBeGreaterThanOrEqual(44);
			}
			for (const el of root.querySelectorAll("input[type=checkbox]")) {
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

test("a phone needs no sideways scrolling, also at 200% text, in every state", async () => {
	for (const fontSize of ["16px", "32px"]) {
		document.documentElement.style.fontSize = fontSize;
		try {
			for (const [name, options, steps] of STATES) {
				await page.viewport(390, 844);
				const root = mount(
					<CardsPage role="admin" source={createMockDataSource({ as: "admin", ...options })} />,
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

test("the data is not touched on the mock when the form is only looked at: opening, typing and cancelling write nothing", async () => {
	const { source } = await open();
	await ready();
	await openAdd();
	await field(W.last4Label).fill("2468");
	await page.getByRole("button", { name: W.cancel }).click();
	expect((await source.cardsSnapshot()).cards).toEqual(cardsSnapshot("list").cards);
});
