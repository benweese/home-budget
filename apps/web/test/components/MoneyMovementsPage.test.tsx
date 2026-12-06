import type { MovementSaveResult } from "@home-budget/core/wire";
import { movementsSnapshot } from "@home-budget/mocks";
import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { MoneyMovementsPage } from "../../src/pages/money-movements/MoneyMovementsPage.tsx";
import { MOVEMENTS_WORDS as W } from "../../src/pages/money-movements/money-movements-words.ts";
import { mount, spokenText } from "./render.tsx";

/** The page as the admin, in a mock state. `wrap` changes what the source does. */
async function open(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	await page.viewport(390, 844);
	const mock = createMockDataSource({ as: "admin", ...options });
	const source = wrap(mock);
	const root = mount(<MoneyMovementsPage role="admin" source={source} />);
	return { root, source, mock };
}
const ready = async (): Promise<void> => {
	await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
};
const statusBox = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".mov-notice-box");
	if (found === null) throw new Error("no status box");
	return found;
};
const rows = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".mov-row")];
const rowTitles = (root: HTMLElement): (string | undefined)[] =>
	rows(root).map((r) => r.querySelector("h3")?.textContent.replace(/^Match:\s*/, ""));
const field = (name: string) => page.getByRole("textbox", { name, exact: true });
const typed = (name: string): HTMLInputElement => {
	const el = field(name).element();
	if (!(el instanceof HTMLInputElement)) throw new Error(`${name} is not a text field`);
	return el;
};
const select = (name: string) => page.getByRole("combobox", { name, exact: true });
const addButton = () => page.getByRole("button", { name: W.add });
const saveButton = () => page.getByRole("button", { name: /^Save money movement|^Saving money movement/ });
const openAdd = async (): Promise<void> => {
	await addButton().click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.formAddHeading })).toBeVisible();
};
const catchesSummary = (root: HTMLElement): string =>
	root.querySelector(".mov-catches-summary")?.textContent ?? "";
const chosen = (name: string): HTMLSelectElement => {
	const el = select(name).element();
	if (!(el instanceof HTMLSelectElement)) throw new Error(`${name} is not a select`);
	return el;
};
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));
const options = (el: Element): (string | null)[] =>
	[...el.querySelectorAll("option")].map((o) => o.textContent);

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
		movementsSnapshot: () => {
			calls += 1;
			return calls === 1
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.movementsSnapshot();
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
	const read = vi.spyOn(source, "movementsSnapshot");
	const root = mount(<MoneyMovementsPage role="member" source={source} />);
	await expect.element(page.getByRole("heading", { level: 1, name: W.forAdminTitle })).toBeVisible();
	expect(read).not.toHaveBeenCalled();
	expect(root.querySelector(".mov")).toBeNull();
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

test("list: the heading, the intro (with the rule that a movement beats an alias), the count, and each row in Match order with every fact in words", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByRole("heading", { level: 1, name: "Money movements" })).toBeVisible();
	expect(root.querySelector(".mov-intro")?.textContent).toContain(W.winsNote);
	expect(root.querySelector(".mov-count")?.textContent).toBe("7 money movements.");
	expect(rowTitles(root)).toEqual([
		"borrow mortgage",
		"Coffin Cash",
		"Fester loan",
		"from trust",
		"overdraft protection",
		"to mortgage",
		"to trust",
	]);
	const coffin = rows(root).find((r) => r.textContent.includes("Coffin Cash"));
	const facts = [...(coffin?.querySelectorAll("dt, dd") ?? [])].map((el) => el.textContent);
	expect(facts).toEqual([
		"Money in",
		"Not used",
		"Money out",
		"Allowance",
		"Allowance for",
		"Pugsley",
		"Recent lines",
		"Decides 1 of 20 recent lines.",
	]);
	// A row with no person has no "Allowance for" line.
	const trust = rows(root).find((r) => r.textContent.includes("from trust"));
	expect(trust?.textContent).not.toContain("Allowance for");
	expect(trust?.textContent).toContain("Trust return");
});

test("each row's buttons name the Match, so a list of buttons can be told apart", async () => {
	await open();
	await ready();
	await expect.element(page.getByRole("button", { name: "Edit to trust" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Remove to trust" })).toBeVisible();
	expect(page.getByRole("button", { name: /^Edit / }).elements()).toHaveLength(7);
});

test("empty: says there are no money movements yet and how to add one", async () => {
	const { root } = await open({ movements: "empty" });
	await ready();
	await expect.element(page.getByRole("heading", { level: 3, name: W.emptyTitle })).toBeVisible();
	await expect.element(page.getByText(W.emptyBody)).toBeVisible();
	expect(root.querySelector(".mov-count")?.textContent).toBe("No money movements yet.");
	expect(rows(root)).toHaveLength(0);
	await expect.element(addButton()).toBeVisible();
});

test("the filter narrows the list as it is typed; a filter that finds nothing says so, with a way back", async () => {
	const { root } = await open();
	await ready();
	await field(W.filterLabel).fill("pugsley");
	await expect.poll(() => rowTitles(root)).toEqual(["Coffin Cash"]);
	expect(root.querySelector(".mov-count")?.textContent).toBe("Showing 1 of 7.");
	await field(W.filterLabel).fill("zzzz");
	await expect.element(page.getByText(W.noneShown)).toBeVisible();
	expect(rows(root)).toHaveLength(0);
	await page.getByRole("button", { name: W.clearFilter }).click();
	await expect.poll(() => rows(root).length).toBe(7);
});

test("problem rows: the count says how many need fixing, each row says why in words with an icon, and a filter never hides the count", async () => {
	const { root } = await open({ movements: "problems" });
	await ready();
	expect(root.querySelector(".mov-problem-count")?.textContent).toBe("3 need fixing.");
	expect(root.querySelectorAll(".mov-problems")).toHaveLength(3);
	const text = root.textContent;
	expect(text).toContain('Same words as "to trust".');
	expect(text).toContain("An allowance needs the person it's for.");
	expect(text).toContain("so this money movement wins for every line that fits both.");
	for (const title of root.querySelectorAll(".mov-problems-title")) {
		expect(title.querySelector("svg[aria-hidden=true]")).not.toBeNull();
	}
	await field(W.filterLabel).fill("coffin");
	await expect.poll(() => rows(root)).toHaveLength(1);
	expect(root.querySelector(".mov-problem-count")?.textContent).toBe("3 need fixing.");
});

// ---------------------------------------------------------------------------------------------------------------
// The form

test("Add opens the form with focus on the Match, every field labelled, and the kinds offered by direction", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	expect(document.activeElement).toBe(field(W.matchLabel).element());
	await expect.element(field(W.matchLabel)).toBeVisible();
	await expect.element(select(W.moneyInLabel)).toBeVisible();
	await expect.element(select(W.moneyOutLabel)).toBeVisible();
	const inKinds = options(chosen(W.moneyInLabel));
	const outKinds = options(chosen(W.moneyOutLabel));
	expect(inKinds[0]).toBe("Not used for money in");
	expect(outKinds[0]).toBe("Not used for money out");
	expect(inKinds).toContain("Mortgage borrow");
	expect(inKinds).not.toContain("Allowance");
	expect(outKinds).toContain("Allowance");
	// The person is only asked for with an allowance.
	expect(page.getByRole("combobox", { name: W.personLabel }).elements()).toHaveLength(0);
	await expect.element(page.getByRole("button", { name: W.cancel })).toBeVisible();
	expect(root.querySelector("form[aria-labelledby]")).not.toBeNull();
});

test("picking Allowance for money out asks which person, from everyone; picking another kind takes the question away", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await select(W.moneyOutLabel).selectOptions("allowance");
	await expect.element(select(W.personLabel)).toBeVisible();
	const people = options(chosen(W.personLabel));
	expect(people[0]).toBe("Pick a person");
	expect(people).toEqual(expect.arrayContaining(["Gomez", "Pugsley", "Wednesday"]));
	await select(W.personLabel).selectOptions("wednesday");
	await select(W.moneyOutLabel).selectOptions("savings out");
	await expect.poll(() => page.getByRole("combobox", { name: W.personLabel }).elements().length).toBe(0);
	await select(W.moneyOutLabel).selectOptions("allowance");
	await expect.poll(() => chosen(W.personLabel).value).toBe("");
	expect(root.querySelector(".mov-form")).not.toBeNull();
});

test("saving a blank form says what is wrong on the field itself (aria-invalid, linked, icon and words), with focus on the first", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "saveMovement");
	await ready();
	await openAdd();
	await saveButton().click();
	await expect.poll(() => document.activeElement).toBe(field(W.matchLabel).element());
	for (const [label, kind] of [
		[W.matchLabel, "textbox"],
		[W.moneyInLabel, "combobox"],
	] as const) {
		const input = page.getByRole(kind, { name: label, exact: true }).element();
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
	await expect
		.element(page.getByText("Enter the words the bank or the note shows for this movement."))
		.toBeVisible();
	await expect.element(page.getByText("Pick a kind for money in, for money out, or for both.")).toBeVisible();
	expect(send).not.toHaveBeenCalled();
	// Typing in a field clears just that field's mistake.
	await field(W.matchLabel).fill("Weekly treat");
	await expect.poll(() => field(W.matchLabel).element().getAttribute("aria-invalid")).toBeNull();
	expect(chosen(W.moneyInLabel).getAttribute("aria-invalid")).toBe("true");
	// Fixing the first moves focus to the next mistake on the next try.
	await saveButton().click();
	await expect.poll(() => document.activeElement).toBe(chosen(W.moneyInLabel));
	expect(statusBox(root).textContent).toBe("");
});

test("a Match the same as another row is said on the Match, in core's words, naming that row and its kinds", async () => {
	await open();
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("TO  mortgage");
	await select(W.moneyOutLabel).selectOptions("savings out");
	await saveButton().click();
	await expect
		.element(page.getByText(/"to mortgage" already has these words \(money out: Mortgage payback\)\./))
		.toBeVisible();
	expect(field(W.matchLabel).element().getAttribute("aria-invalid")).toBe("true");
});

test("an allowance with no person is said on the person's field, with focus there", async () => {
	await open();
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Weekly treat");
	await select(W.moneyOutLabel).selectOptions("allowance");
	await saveButton().click();
	await expect.element(page.getByText("Pick the person this allowance is for.")).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(chosen(W.personLabel));
});

test("saving a good form: 'Saved <match>.' in the status box with focus, the form closes and the new row is listed", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "saveMovement");
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Weekly treat");
	await select(W.moneyOutLabel).selectOptions("allowance");
	await select(W.personLabel).selectOptions("pugsley");
	await saveButton().click();
	await expect.element(page.getByText("Saved Weekly treat.")).toBeVisible();
	expect(send).toHaveBeenCalledTimes(1);
	expect(send.mock.calls.at(0)?.at(0)).toMatchObject({
		match: "Weekly treat",
		moneyOut: "allowance",
		personId: "pugsley",
	});
	expect(document.activeElement).toBe(statusBox(root));
	expect(root.querySelector("form.mov-form[aria-labelledby]")).toBeNull();
	expect(rowTitles(root)).toContain("Weekly treat");
	expect(root.querySelector(".mov-count")?.textContent).toBe("8 money movements.");
});

test("Enter in the Match saves, like pressing Save", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await select(W.moneyOutLabel).selectOptions("savings out");
	await field(W.matchLabel).fill("Weekly treat");
	typed(W.matchLabel).focus();
	await userEvent.keyboard("{Enter}");
	await expect.poll(() => rowTitles(root)).toContain("Weekly treat");
});

test("saving on its way: the button says so and ignores presses, the box says 'Saving…', and it writes once", async () => {
	let release: (result: MovementSaveResult) => void = () => undefined;
	const send = vi.fn(() => new Promise<MovementSaveResult>((resolve) => (release = resolve)));
	const { root } = await open({}, (source) => ({ ...source, saveMovement: send }));
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Weekly treat");
	await select(W.moneyOutLabel).selectOptions("savings out");
	await saveButton().click();
	await expect.element(page.getByRole("button", { name: W.savingLabel })).toBeVisible();
	expect(statusBox(root).textContent).toContain("Saving…");
	await page.getByRole("button", { name: W.savingLabel }).click({ force: true });
	expect(send).toHaveBeenCalledTimes(1);
	release({ kind: "saved", id: "movement-new-1" });
	await expect.poll(() => statusBox(root).textContent).toContain("Saved Weekly treat.");
});

test("a refusal from the server shows its words on each field it names, says nothing was saved, and puts focus on the first", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		saveMovement: () =>
			Promise.resolve({
				kind: "refused",
				errors: { match: "Server words for the Match.", moneyOut: "Server words for money out." },
				first: "match",
			}),
	}));
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Weekly treat");
	await select(W.moneyOutLabel).selectOptions("savings out");
	await saveButton().click();
	await expect.element(page.getByText("Server words for the Match.")).toBeVisible();
	await expect.element(page.getByText("Server words for money out.")).toBeVisible();
	expect(statusBox(root).textContent).toContain(W.refusedTitle);
	await expect.poll(() => document.activeElement).toBe(field(W.matchLabel).element());
	expect(typed(W.matchLabel).value).toBe("Weekly treat");
});

test("a failed save says nothing changed in the status box, keeps the form and what was typed, and a retry sends the same request id", async () => {
	const sentIds: string[] = [];
	let fail = true;
	const { root } = await open({}, (source) => ({
		...source,
		saveMovement: (body) => {
			sentIds.push(body.requestId);
			return fail ? Promise.reject(new Error("down")) : source.saveMovement(body);
		},
	}));
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Weekly treat");
	await select(W.moneyOutLabel).selectOptions("savings out");
	await saveButton().click();
	await expect.poll(() => statusBox(root).textContent).toContain(W.problemTitle);
	expect(statusBox(root).textContent).toContain(W.unreachable);
	expect(typed(W.matchLabel).value).toBe("Weekly treat");
	expect(document.activeElement).toBe(statusBox(root));
	fail = false;
	await saveButton().click();
	await expect.poll(() => statusBox(root).textContent).toContain("Saved Weekly treat.");
	expect(sentIds).toHaveLength(2);
	expect(sentIds[0]).toBe(sentIds[1]);
});

test("Cancel closes the form without sending anything and puts focus back on Add", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "saveMovement");
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Weekly treat");
	await page.getByRole("button", { name: W.cancel }).click();
	expect(root.querySelector("form.mov-form[aria-labelledby]")).toBeNull();
	expect(document.activeElement).toBe(addButton().element());
	expect(send).not.toHaveBeenCalled();
});

test("an alias with the same words is a notice before Save is pressed and again after it, not a refusal", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Graveside");
	await select(W.moneyOutLabel).selectOptions("savings out");
	await expect.element(page.getByText(W.warningsTitle)).toBeVisible();
	await expect
		.element(page.getByText(/An alias \("Graveside"\) already uses these words and gives Graveside Grocer\./))
		.toBeVisible();
	await expect.element(page.getByText(/named by an alias today\. Saving makes/)).toBeVisible();
	await saveButton().click();
	await expect.poll(() => statusBox(root).textContent).toContain("Saved Graveside.");
	expect(statusBox(root).textContent).toContain("An alias");
});

test("Edit opens the form with the row's values and focus on the Match; saving replaces the row, and Cancel returns focus to its Edit button", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: "Edit Coffin Cash" }).click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.formEditHeading })).toBeVisible();
	expect(document.activeElement).toBe(field(W.matchLabel).element());
	expect(typed(W.matchLabel).value).toBe("Coffin Cash");
	expect(chosen(W.moneyOutLabel).value).toBe("allowance");
	expect(chosen(W.personLabel).value).toBe("pugsley");
	await select(W.personLabel).selectOptions("wednesday");
	await saveButton().click();
	await expect.poll(() => statusBox(root).textContent).toContain("Saved Coffin Cash.");
	expect(rowTitles(root).filter((t) => t === "Coffin Cash")).toHaveLength(1);
	expect(rows(root).find((r) => r.textContent.includes("Coffin Cash"))?.textContent).toContain("Wednesday");
	await page.getByRole("button", { name: "Edit to trust" }).click();
	await page.getByRole("button", { name: W.cancel }).click();
	expect(document.activeElement).toBe(page.getByRole("button", { name: "Edit to trust" }).element());
});

test("the catches panel: its summary is the live part, and typing the Match updates it with what each line becomes", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	expect(catchesSummary(root)).toBe("Type the words to see which recent lines they catch.");
	expect(root.querySelector(".mov-catches-summary")?.getAttribute("aria-live")).toBe("polite");
	expect(root.querySelectorAll(".mov-catches [aria-live]")).toHaveLength(1);
	await field(W.matchLabel).fill("escrow");
	await select(W.moneyOutLabel).selectOptions("savings out");
	await expect.poll(() => root.querySelectorAll(".mov-catch").length).toBe(1);
	expect(root.querySelector(".mov-catch-outcome")?.textContent).toBe(
		'Another money movement wins: Mortgage payback (from "to mortgage").',
	);
	// The bank line's amount is money out: red with the minus, said once as "Money out".
	const amount = root.querySelector(".mov-catch .hb-money");
	expect(amount?.classList.contains("hb-money--out")).toBe(true);
	expect(amount?.textContent).toBe("Money out −$725.00");
	expect(amount && spokenText(amount)).toBe("Money out $725.00");
	await field(W.matchLabel).fill("Fester loan payback");
	await select(W.moneyOutLabel).selectOptions("savings out");
	await expect.poll(() => root.querySelector(".mov-catch-outcome")?.textContent).toBe("Becomes Savings out.");
	expect(catchesSummary(root)).toBe("These words fit 1 of 20 recent lines; 1 would become a money movement.");
	// It says what the line reads as today when that changes.
	expect(root.querySelector(".mov-catch")?.textContent).toContain(
		"Today it reads as: money movement: Family loan payback.",
	);
});

test("the catches panel says when the words fit but the row has no kind for the way the money goes", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("to mortgage");
	await select(W.moneyInLabel).selectOptions("savings in");
	await expect
		.poll(() => root.querySelector(".mov-catch-outcome")?.textContent)
		.toBe("These words fit, but this row has no kind for money going out.");
});

test("a long list of catches stops at 25 and says how many there were", async () => {
	const base = movementsSnapshot("list");
	const lines = Array.from({ length: 30 }, (_, i) => ({ text: `to trust ${String(i)}`, amountCents: -100 }));
	const { root } = await open({}, (source) => ({
		...source,
		movementsSnapshot: () => Promise.resolve({ ...base, lines }),
	}));
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("trust");
	await select(W.moneyOutLabel).selectOptions("hobby transfer");
	await expect.poll(() => root.querySelectorAll(".mov-catch").length).toBe(25);
	await expect.element(page.getByText("Showing the first 25 of 30 lines.")).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------
// Remove

test("Remove asks first, with focus on 'No, keep it'; keeping goes back to Remove and removes nothing", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "removeMovement");
	await ready();
	await page.getByRole("button", { name: "Remove to trust" }).click();
	await expect.element(page.getByRole("group", { name: "Remove to trust?" })).toBeVisible();
	await expect.element(page.getByText(/Remove "to trust"\? It stops matching lines\./)).toBeVisible();
	expect(document.activeElement).toBe(page.getByRole("button", { name: W.noKeep }).element());
	await page.getByRole("button", { name: W.noKeep }).click();
	expect(document.activeElement).toBe(page.getByRole("button", { name: "Remove to trust" }).element());
	expect(send).not.toHaveBeenCalled();
	expect(rows(root)).toHaveLength(7);
});

test("'Yes, remove it' archives the row: the list loses it, the status box says it no longer matches anything and takes focus", async () => {
	const { root, mock } = await open();
	await ready();
	await page.getByRole("button", { name: "Remove to trust" }).click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await expect.poll(() => statusBox(root).textContent).toContain("Removed to trust.");
	expect(statusBox(root).textContent).toContain(W.removedBody);
	expect(document.activeElement).toBe(statusBox(root));
	expect(rowTitles(root)).not.toContain("to trust");
	expect(mock.archivedMovements().map((m) => m.match)).toEqual(["to trust"]);
});

test("a removal that fails says nothing changed, keeps the row and puts focus back on its Remove button", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		removeMovement: () => Promise.reject(new Error("down")),
	}));
	await ready();
	await page.getByRole("button", { name: "Remove to trust" }).click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await expect.poll(() => statusBox(root).textContent).toContain(W.problemTitle);
	expect(rowTitles(root)).toContain("to trust");
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: "Remove to trust" }).element());
});

test("a row that is already gone says so in the server's words, and the list is read again", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		removeMovement: () => Promise.resolve({ kind: "gone", message: "Gone words from the server." }),
	}));
	await ready();
	await page.getByRole("button", { name: "Remove to trust" }).click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await expect.poll(() => statusBox(root).textContent).toContain(W.goneTitle);
	expect(statusBox(root).textContent).toContain("Gone words from the server.");
});

test("saving a row someone removed meanwhile says it is gone, closes the form and reads the list again", async () => {
	const { root, source } = await open();
	await ready();
	await page.getByRole("button", { name: "Edit to trust" }).click();
	await source.removeMovement("movement-3", "other-tab-0001");
	await saveButton().click();
	await expect.poll(() => statusBox(root).textContent).toContain(W.goneTitle);
	expect(root.querySelector("form.mov-form[aria-labelledby]")).toBeNull();
	expect(rowTitles(root)).not.toContain("to trust");
});

test("when the list can't be read again after a save, the rows stay with a 'may be out of date' banner and Try again reads it", async () => {
	let reads = 0;
	let broken = false;
	const { root } = await open({}, (source) => ({
		...source,
		movementsSnapshot: () => {
			reads += 1;
			return broken && reads > 1 ? Promise.reject(new Error("down")) : source.movementsSnapshot();
		},
	}));
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Weekly treat");
	await select(W.moneyOutLabel).selectOptions("savings out");
	broken = true;
	await saveButton().click();
	await expect.element(page.getByText(W.staleTitle)).toBeVisible();
	expect(rows(root)).toHaveLength(7);
	broken = false;
	await page.getByRole("button", { name: W.tryAgain }).click();
	await expect.poll(() => rows(root).length).toBe(8);
	expect(page.getByText(W.staleTitle).elements()).toHaveLength(0);
});

// ---------------------------------------------------------------------------------------------------------------
// Try a bank line

test("try a bank line: its own card with a labelled field, a checkbox and Try it, and a status region that is there before any words", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByRole("heading", { level: 2, name: W.tryHeading })).toBeVisible();
	await expect.element(field(W.tryLabel)).toBeVisible();
	await expect.element(page.getByRole("checkbox", { name: W.tryMoneyIn })).toBeVisible();
	await expect.element(page.getByRole("button", { name: W.tryButton })).toBeVisible();
	expect(root.querySelector(".mov-try-result")?.getAttribute("role")).toBe("status");
	expect(root.querySelector(".mov-try-result")?.textContent).toBe("");
});

test("try a bank line: each answer in words, and which way the money went matters", async () => {
	const { root } = await open();
	await ready();
	const result = (): string => root.querySelector(".mov-try-result")?.textContent ?? "";
	await field(W.tryLabel).fill("Online transfer to mortgage escrow");
	await page.getByRole("button", { name: W.tryButton }).click();
	await expect.poll(result).toBe('Mortgage payback, from the words "to mortgage".');
	await page.getByRole("checkbox", { name: W.tryMoneyIn }).click();
	await page.getByRole("button", { name: W.tryButton }).click();
	await expect.poll(result).toBe("No money movement fits money coming in. It is an ordinary line.");
	await field(W.tryLabel).fill("Graveside Grocer");
	await page.getByRole("checkbox", { name: W.tryMoneyIn }).click();
	await page.getByRole("button", { name: W.tryButton }).click();
	await expect.poll(result).toBe("No money movement fits, so an alias names it: Graveside Grocer.");
	await field(W.tryLabel).fill("");
	await page.getByRole("button", { name: W.tryButton }).click();
	await expect.poll(result).toBe("Paste a bank line to see what the money movements make of it.");
	expect(root.querySelector(".mov-try-words svg[aria-hidden=true]")).not.toBeNull();
});

test("try a bank line: the answer follows the table after a save, and says when an alias fits too", async () => {
	const { root } = await open();
	await ready();
	const result = (): string => root.querySelector(".mov-try-result")?.textContent ?? "";
	await field(W.tryLabel).fill("Graveside Grocer");
	await page.getByRole("button", { name: W.tryButton }).click();
	await expect.poll(result).toContain("an alias names it");
	await openAdd();
	await field(W.matchLabel).fill("Graveside Grocer");
	await select(W.moneyOutLabel).selectOptions("savings out");
	await saveButton().click();
	await expect.poll(result).toContain("An alias (Graveside Grocer) fits too, and the money movement wins.");
});

// ---------------------------------------------------------------------------------------------------------------
// Accessibility: sizes, native controls, no sideways scrolling, words before colour

const STATES: readonly [string, MockOptions, (root: HTMLElement) => Promise<void>][] = [
	["the list", {}, () => Promise.resolve()],
	["empty", { movements: "empty" }, () => Promise.resolve()],
	["problems", { movements: "problems" }, () => Promise.resolve()],
	[
		"the add form with an allowance and what it would catch",
		{},
		async () => {
			await openAdd();
			await field(W.matchLabel).fill("Graveside");
			await select(W.moneyOutLabel).selectOptions("allowance");
		},
	],
	[
		"a blank form saved",
		{},
		async () => {
			await openAdd();
			await saveButton().click();
			await expect
				.element(page.getByText("Pick a kind for money in, for money out, or for both."))
				.toBeVisible();
		},
	],
	[
		"Remove asking",
		{},
		async () => {
			await page.getByRole("button", { name: "Remove to trust" }).click();
			await expect.element(page.getByRole("button", { name: W.yesRemove })).toBeVisible();
		},
	],
	[
		"a bank line tried",
		{},
		async () => {
			await field(W.tryLabel).fill("Online transfer to mortgage escrow");
			await page.getByRole("button", { name: W.tryButton }).click();
			await expect.element(page.getByText(/Mortgage payback, from the words/)).toBeVisible();
		},
	],
];

test("every control is at least 44px by 44px at a phone and a desktop width, in every state", async () => {
	for (const [width, height] of [
		[390, 844],
		[1280, 900],
	] as const) {
		for (const [name, mockOptions, steps] of STATES) {
			await page.viewport(width, height);
			const root = mount(
				<MoneyMovementsPage role="admin" source={createMockDataSource({ as: "admin", ...mockOptions })} />,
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
	for (const [name, mockOptions, steps] of STATES) {
		await page.viewport(390, 844);
		const root = mount(
			<MoneyMovementsPage role="admin" source={createMockDataSource({ as: "admin", ...mockOptions })} />,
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
			for (const [name, mockOptions, steps] of STATES) {
				await page.viewport(390, 844);
				const root = mount(
					<MoneyMovementsPage role="admin" source={createMockDataSource({ as: "admin", ...mockOptions })} />,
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

test("words before colour: each outcome, problem and notice has an icon and words", async () => {
	const { root } = await open({ movements: "problems" });
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Graveside");
	await select(W.moneyOutLabel).selectOptions("savings out");
	await expect.poll(() => root.querySelectorAll(".mov-catch").length).toBeGreaterThan(0);
	for (const item of root.querySelectorAll(".mov-catch-outcome")) {
		expect(item.querySelector("svg[aria-hidden=true]")).not.toBeNull();
		expect(item.textContent.length).toBeGreaterThan(10);
	}
	expect(root.querySelector(".mov-problem-count svg[aria-hidden=true]")).not.toBeNull();
});

test("the data is not touched on the mock when the form is only looked at: opening, typing and cancelling write nothing", async () => {
	const { source } = await open();
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Weekly treat");
	await select(W.moneyOutLabel).selectOptions("savings out");
	await page.getByRole("button", { name: W.cancel }).click();
	expect((await source.movementsSnapshot()).movements).toEqual(movementsSnapshot("list").movements);
});
