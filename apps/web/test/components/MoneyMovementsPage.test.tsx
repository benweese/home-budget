import type { MovementSaveResult } from "@home-budget/core/wire";
import { movementsSnapshot } from "@home-budget/mocks";
import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { MoneyMovementsPage } from "../../src/pages/money-movements/MoneyMovementsPage.tsx";
import { MOVEMENTS_WORDS as W } from "../../src/pages/money-movements/money-movements-words.ts";
import { mount, spokenText, unmountAll } from "./render.tsx";

/** The page as the admin, in a mock state. `wrap` changes what the source does. */
async function open(
	options: MockOptions = {},
	wrap: (source: DataSource) => DataSource = (s) => s,
	width = 390,
) {
	await page.viewport(width, 844);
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
const rows = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".hb-row")];
const rowTitles = (root: HTMLElement): (string | undefined)[] =>
	rows(root).map((r) => r.querySelector(".hb-row-title")?.textContent);
const count = (root: HTMLElement): string => root.querySelector(".hb-list-count")?.textContent ?? "";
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
/** Edit opens the row's form, where Remove lives. */
const editRow = async (match: string): Promise<void> => {
	await page.getByRole("button", { name: `Edit ${match}`, exact: true }).click();
	await expect.element(page.getByRole("button", { name: `Remove ${match}`, exact: true })).toBeVisible();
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

test("list: the heading, the intro, the count, and each row in Match order with every fact in words", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByRole("heading", { level: 1, name: "Money movements" })).toBeVisible();
	expect(root.querySelector(".mov-intro")?.textContent).toBe(W.intro);
	expect(count(root)).toBe("7 money movements.");
	expect(rowTitles(root)).toEqual([
		"borrow mortgage",
		"Coffin Cash",
		"Fester loan",
		"from trust",
		"overdraft protection",
		"to mortgage",
		"to trust",
	]);
	// Line 2 reads "In: <side> \u00b7 Out: <side>"; an allowance names the person it is for.
	const factsOf = (match: string): string | undefined =>
		rows(root)
			.find((r) => r.querySelector(".hb-row-title")?.textContent === match)
			?.querySelector(".hb-row-facts")?.textContent;
	expect(factsOf("Coffin Cash")).toBe("In: Not used \u00b7 Out: Allowance for Pugsley");
	expect(factsOf("from trust")).toBe("In: Trust return \u00b7 Out: Not used");
	expect(factsOf("overdraft protection")).toBe("In: Savings in \u00b7 Out: Savings out");
	// A row with no person never says "Allowance for".
	expect(rows(root).find((r) => r.textContent.includes("from trust"))?.textContent).not.toContain(
		"Allowance for",
	);
	// How many recent lines it decides is in the form Edit opens ("Saved now"), not on the row.
	expect(rows(root).find((r) => r.textContent.includes("Coffin Cash"))?.textContent).not.toContain(
		"recent lines",
	);
});

test("each row has ONE button, Edit, named for its Match; Remove is not on the rows", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByRole("button", { name: "Edit to trust" })).toBeVisible();
	expect(page.getByRole("button", { name: /^Edit / }).elements()).toHaveLength(7);
	expect(page.getByRole("button", { name: /^Remove / }).elements()).toHaveLength(0);
	for (const row of rows(root)) expect(row.querySelectorAll("button")).toHaveLength(1);
});

test("a row is one tidy line pair: the Match with Edit on its line, then the facts, and only its kind for a row that is fine", async () => {
	const { root } = await open();
	await ready();
	const row = rows(root).find((r) => r.querySelector(".hb-row-title")?.textContent === "to trust");
	expect(row?.children).toHaveLength(3);
	const head = row?.querySelector(".hb-row-head");
	expect(head?.querySelector("h3.hb-row-title")?.textContent).toBe("to trust");
	expect(head?.querySelector("button")?.textContent).toBe("Edit");
	expect(row?.querySelector(".hb-row-facts")).not.toBeNull();
	// A money movement reads as a Transfer, in words: the one chip a row that is fine has (MR-195).
	expect([...(row?.querySelectorAll(".hb-row-chips .hb-chip") ?? [])].map((c) => c.textContent)).toEqual([
		"Transfer",
	]);
	expect(row?.querySelector(".hb-row-actions")).toBeNull();
	expect(root.querySelector(".hb-rows--dense")).not.toBeNull();
});

test("Edit sits on the Match's line, at the right edge of the row, at 402px and 320px, with no sideways scroll", async () => {
	for (const width of [402, 320]) {
		const { root } = await open({}, (source) => source, width);
		await ready();
		const row = rows(root).find((r) => r.querySelector(".hb-row-title")?.textContent === "to trust");
		const title = row?.querySelector(".hb-row-title")?.getBoundingClientRect();
		const edit = row?.querySelector("button")?.getBoundingClientRect();
		expect(title === undefined || edit === undefined).toBe(false);
		if (title !== undefined && edit !== undefined) {
			expect(edit.left).toBeGreaterThan(title.left);
			expect(edit.top).toBeLessThan(title.bottom);
			expect(edit.width).toBeGreaterThanOrEqual(44);
			expect(edit.height).toBeGreaterThanOrEqual(44);
		}
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
		unmountAll();
	}
});

test("empty: says there are no money movements yet, what the page is for and has one button", async () => {
	const { root } = await open({ movements: "empty" });
	await ready();
	await expect.element(page.getByRole("heading", { level: 3, name: W.emptyTitle })).toBeVisible();
	await expect.element(page.getByText(W.emptyBody)).toBeVisible();
	expect(count(root)).toBe("No money movements yet.");
	expect(rows(root)).toHaveLength(0);
	await expect.element(addButton()).toBeVisible();
	expect(page.getByRole("button", { name: W.add }).elements()).toHaveLength(1);
	expect(root.querySelector(".hb-toolbar")).toBeNull();
});

test("the filter narrows the list as it is typed; a filter that finds nothing says 'No match', with a way back", async () => {
	const { root } = await open();
	await ready();
	await field(W.filterLabel).fill("pugsley");
	await expect.poll(() => rowTitles(root)).toEqual(["Coffin Cash"]);
	expect(count(root)).toBe("Showing 1 of 7.");
	await field(W.filterLabel).fill("zzzz");
	await expect.element(page.getByText(W.noneShown)).toBeVisible();
	expect(rows(root)).toHaveLength(0);
	await page.getByRole("button", { name: W.clearFilter }).click();
	await expect.poll(() => rows(root).length).toBe(7);
	await expect.poll(() => document.activeElement).toBe(field(W.filterLabel).element());
	expect(typed(W.filterLabel).value).toBe("");
});

test("problem rows: the count says how many need fixing, each row says why in words with a chip and an icon, and a filter never hides the count", async () => {
	const { root } = await open({ movements: "problems" });
	await ready();
	expect(root.querySelector(".hb-list-problem")?.textContent).toBe("3 need fixing.");
	expect(root.querySelectorAll(".mov-problems")).toHaveLength(3);
	const text = root.textContent;
	expect(text).toContain('Same words as "to trust".');
	expect(text).toContain("An allowance needs the person it's for.");
	expect(text).toContain("so this money movement wins for every line that fits both.");
	const chips = [...root.querySelectorAll(".hb-chip--caution")];
	expect(chips).toHaveLength(3);
	for (const chip of chips) {
		expect(chip.textContent).toBe(W.needsFixing);
		expect(chip.querySelector("svg[aria-hidden=true]")).not.toBeNull();
	}
	await field(W.filterLabel).fill("coffin");
	await expect.poll(() => rows(root)).toHaveLength(1);
	expect(root.querySelector(".hb-list-problem")?.textContent).toBe("3 need fixing.");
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

test("saving a blank form says what is wrong on the field itself (aria-invalid, linked, icon and words), with focus on the summary of the mistakes", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "saveMovement");
	await ready();
	await openAdd();
	await saveButton().click();
	const summary = page.getByRole("group", { name: /^There is a problem/ });
	await expect.element(summary).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(summary.element());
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
	// Each mistake is said on its field and again as a link in the summary.
	expect(
		page.getByText("Enter the words the bank or the note shows for this movement.").elements(),
	).toHaveLength(2);
	expect(page.getByText("Pick a kind for money in, for money out, or for both.").elements()).toHaveLength(2);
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
	expect(count(root)).toBe("8 money movements.");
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

test("a refusal from the server shows its words on each field it names and in a summary, says nothing was saved, and puts focus on the summary", async () => {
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
	await expect.poll(() => document.activeElement?.classList.contains("hb-error-summary")).toBe(true);
	for (const message of ["Server words for the Match.", "Server words for money out."]) {
		// On its field and again as a link in the summary.
		expect(page.getByText(message).elements()).toHaveLength(2);
		expect(page.getByRole("link", { name: message }).elements()).toHaveLength(1);
	}
	expect(statusBox(root).textContent).toContain(W.refusedTitle);
	expect(typed(W.matchLabel).value).toBe("Weekly treat");
	// A link takes focus to its field.
	await page.getByRole("link", { name: "Server words for money out." }).click();
	await expect.poll(() => document.activeElement).toBe(chosen(W.moneyOutLabel));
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
	await editRow("to trust");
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
	await editRow("to trust");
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
	await editRow("to trust");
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
	await editRow("to trust");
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
			await expect.element(page.getByRole("heading", { level: 4, name: "There is a problem" })).toBeVisible();
		},
	],
	[
		"Remove asking",
		{},
		async () => {
			await editRow("to trust");
			await page.getByRole("button", { name: "Remove to trust" }).click();
			await expect.element(page.getByRole("button", { name: W.yesRemove })).toBeVisible();
		},
	],
	[
		"show: needs fixing, with a form with two mistakes",
		{ movements: "problems" },
		async () => {
			await page.getByRole("radio", { name: W.showFixing, exact: true }).click();
			await openAdd();
			await saveButton().click();
			await expect.element(page.getByRole("heading", { level: 4, name: "There is a problem" })).toBeVisible();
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
	expect(root.querySelector(".hb-list-problem svg[aria-hidden=true]")).not.toBeNull();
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

// ---------------------------------------------------------------------------------------------------------------
// The list kit: Try a bank line first, the toolbar, the table from 56rem, the panel beside the list

const wide = async (options: MockOptions = {}, wrap?: (source: DataSource) => DataSource) => {
	const made = await open(options, wrap);
	await page.viewport(1280, 900);
	await ready();
	await expect.poll(() => made.root.querySelector(".hb-table")).not.toBeNull();
	return made;
};
const rect = (el: Element | null | undefined): DOMRect => el?.getBoundingClientRect() ?? new DOMRect();
const showRadio = (name: string) => page.getByRole("radio", { name, exact: true });
const focusedRadio = (): string | null => {
	const el = document.activeElement;
	return el instanceof HTMLInputElement && el.type === "radio" ? el.value : null;
};
/** No cell's words are cut off or run out of the table, and the table is inside the card. */
const expectNoClippedCells = (root: HTMLElement, label: string): void => {
	const table = rect(root.querySelector(".hb-table"));
	const card = rect(root.querySelector(".mov-list-card"));
	expect(table.right, `${label}: table inside the card`).toBeLessThanOrEqual(card.right + 1);
	for (const cell of root.querySelectorAll<HTMLElement>(".hb-table th, .hb-table td")) {
		const box = cell.getBoundingClientRect();
		expect(cell.scrollWidth, `${label}: ${cell.textContent}`).toBeLessThanOrEqual(cell.clientWidth + 1);
		expect(box.right, `${label}: ${cell.textContent}`).toBeLessThanOrEqual(table.right + 1);
	}
};

test("'Try a bank line' leads the page: it comes before the list, in the page and in Tab order", async () => {
	const { root } = await open();
	await ready();
	expect([...root.querySelectorAll("h2")].map((h) => h.textContent)).toEqual([W.tryHeading, W.listHeading]);
	const bankLine = field(W.tryLabel).element();
	const find = field(W.filterLabel).element();
	expect(bankLine.compareDocumentPosition(find) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("the precedence is written in words under 'Try a bank line': a money movement beats an alias, the longest Match wins, nothing is ordered", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByText(W.howRead)).toBeVisible();
	expect(root.querySelector(".mov-try")?.textContent).toContain(W.howRead);
	expect(W.howRead).toContain("a money movement always beats an alias");
	expect(W.howRead).toContain("longest Match");
	expect(W.howRead).toContain("no order to arrange");
});

test("the toolbar is Find, then Show (All, Needs fixing), then the one Add button", async () => {
	const { root } = await open();
	await ready();
	const controls = [...root.querySelectorAll<HTMLElement>(".hb-toolbar input, .hb-toolbar button")].map(
		(el) => `${el.getAttribute("type") ?? ""}:${el.getAttribute("value") ?? el.textContent}`,
	);
	expect(controls).toEqual(["text:", "radio:all", "radio:fixing", `button:${W.add}`]);
	await expect.element(page.getByRole("group", { name: W.showLegend })).toBeVisible();
	await expect.element(showRadio(W.showAll)).toBeChecked();
	expect(page.getByRole("button", { name: W.add }).elements()).toHaveLength(1);
});

test("empty: the one Add button opens the form, and Cancel returns focus to it; while the form is open the empty state has no second Add", async () => {
	const { root } = await open({ movements: "empty" });
	await ready();
	await addButton().click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.formAddHeading })).toBeVisible();
	expect(page.getByRole("button", { name: W.add }).elements()).toHaveLength(0);
	await page.getByRole("button", { name: W.cancel }).click();
	await expect.poll(() => document.activeElement).toBe(addButton().element());
	expect(root.querySelector(".hb-empty")).not.toBeNull();
});

test("Show: Needs fixing narrows the rows and the count, and never the whole-list 'need fixing' line", async () => {
	const { root } = await open({ movements: "problems" });
	await ready();
	await showRadio(W.showFixing).click();
	await expect.poll(() => rowTitles(root)).toEqual(["Graveside", "pocket money", "To Trust"]);
	expect(count(root)).toContain("Showing 3 of 10.");
	expect(root.querySelector(".hb-list-problem")?.textContent).toBe("3 need fixing.");
	// The button that shows the problems is not offered while they are the rows shown.
	expect(page.getByRole("button", { name: W.showProblems }).elements()).toHaveLength(0);
	await showRadio(W.showAll).click();
	await expect.poll(() => rows(root).length).toBe(10);
});

test("'Show the ones that need fixing' links the problem line to the rows, and sends focus to the Show choice it just set", async () => {
	const { root } = await open({ movements: "problems" });
	await ready();
	await page.getByRole("button", { name: W.showProblems }).click();
	await expect.poll(() => rows(root).length).toBe(3);
	await expect.element(showRadio(W.showFixing)).toBeChecked();
	await expect.poll(focusedRadio).toBe("fixing");
});

test("nothing needs fixing: Show: Needs fixing says so, and 'Show all' sends focus to the checked Show choice", async () => {
	const { root } = await open();
	await ready();
	await showRadio(W.showFixing).click();
	await expect.element(page.getByText(W.noneFixing)).toBeVisible();
	expect(rows(root)).toHaveLength(0);
	await page.getByRole("button", { name: W.showAllButton }).click();
	await expect.poll(() => rows(root).length).toBe(7);
	await expect.poll(focusedRadio).toBe("all");
});

test("with a search on, nothing-needs-fixing says it is about the ones that match, and 'Show all that match' keeps the search", async () => {
	const { root } = await open();
	await ready();
	await field(W.filterLabel).fill("trust");
	await showRadio(W.showFixing).click();
	await expect.element(page.getByText(W.noneFixingMatching)).toBeVisible();
	await page.getByRole("button", { name: W.showAllMatching }).click();
	await expect.poll(() => rowTitles(root)).toEqual(["from trust", "to trust"]);
	expect(typed(W.filterLabel).value).toBe("trust");
});

test("a search that finds nothing says 'No match' and Clear the search brings back every row, also under Needs fixing", async () => {
	const { root } = await open({ movements: "problems" });
	await ready();
	await showRadio(W.showFixing).click();
	await field(W.filterLabel).fill("zzzz");
	await expect.element(page.getByText(W.noneShown)).toBeVisible();
	await page.getByRole("button", { name: W.clearFilter }).click();
	await expect.poll(() => rows(root).length).toBe(10);
	await expect.element(showRadio(W.showAll)).toBeChecked();
	expect(document.activeElement).toBe(field(W.filterLabel).element());
});

test("a phone shows the compact two-line row: the Match, then 'In: <side> · Out: <side>', and chips and why only for a row that needs fixing", async () => {
	const { root } = await open({ movements: "problems" });
	await ready();
	expect(root.querySelector("table")).toBeNull();
	const row = rows(root).find((r) => r.querySelector(".hb-row-title")?.textContent === "pocket money");
	expect(row?.querySelector(".hb-row-facts")?.textContent).toBe("In: Not used \u00b7 Out: Allowance");
	expect([...(row?.querySelectorAll(".hb-chip") ?? [])].map((c) => c.textContent)).toEqual([
		"Transfer",
		W.needsFixing,
	]);
	expect(row?.textContent).toContain("An allowance needs the person it's for.");
	// A plain row has only its kind, and no reason line.
	expect([...(rows(root).at(0)?.querySelectorAll(".hb-chip") ?? [])].map((c) => c.textContent)).toEqual([
		"Transfer",
	]);
	expect(rows(root).at(0)?.querySelector(".mov-problems")).toBeNull();
});

test("a row's heading: a compact row's Match is a level-3 heading, so heading navigation still lists the money movements", async () => {
	await open();
	await ready();
	const titles = page
		.getByRole("heading", { level: 3 })
		.elements()
		.map((el) => el.textContent);
	expect(titles).toEqual([
		"borrow mortgage",
		"Coffin Cash",
		"Fester loan",
		"from trust",
		"overdraft protection",
		"to mortgage",
		"to trust",
	]);
});

test("from 56rem the list is a real table: a caption, column headers, the Match as each row's header, the person in the Out column; and no compact list", async () => {
	const { root } = await wide();
	await expect.element(page.getByRole("table", { name: W.listCaption, exact: true })).toBeVisible();
	expect(root.querySelector(".hb-rows")).toBeNull();
	expect(
		page
			.getByRole("columnheader")
			.elements()
			.map((el) => el.textContent),
	).toEqual([W.matchTerm, W.moneyInTerm, W.moneyOutTerm, W.statusTerm, W.actionsHeader]);
	const coffin = page.getByRole("row", { name: /^Coffin Cash/ }).element();
	expect(coffin.querySelector("th")?.textContent).toBe("Coffin Cash");
	expect([...coffin.querySelectorAll("td")].map((td) => td.textContent.trim()).slice(0, 3)).toEqual([
		"Not used",
		"Allowance for Pugsley",
		"Decides 1 of 20 recent lines.Transfer",
	]);
	await expect.element(page.getByRole("button", { name: "Edit Coffin Cash", exact: true })).toBeVisible();
	expect(page.getByRole("button", { name: /^Remove / }).elements()).toHaveLength(0);
	for (const tr of root.querySelectorAll("tbody tr")) expect(tr.querySelectorAll("button")).toHaveLength(1);
	expect(root.querySelectorAll("tbody tr")).toHaveLength(7);
	// Problems read in words and an icon in the table, too.
	unmountAll();
	const problems = await wide({ movements: "problems" });
	const fixing = [...problems.root.querySelectorAll("tbody tr")].filter(
		(tr) => tr.querySelector(".mov-problems") !== null,
	);
	expect(fixing).toHaveLength(3);
	for (const tr of fixing) {
		expect(tr.querySelector(".hb-chip--caution svg[aria-hidden=true]")).not.toBeNull();
		expect(tr.querySelector(".hb-chip--caution")?.textContent).toBe(W.needsFixing);
	}
});

test("from 56rem Edit opens the form in a panel beside the list: the list stays, focus is on the panel's heading, Cancel returns to that row's Edit", async () => {
	const { root } = await wide();
	await page.getByRole("button", { name: "Edit Coffin Cash", exact: true }).click();
	const heading = page.getByRole("heading", { level: 3, name: W.formEditHeading });
	await expect.element(heading).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(heading.element());
	const panel = root.querySelector(".hb-panel");
	expect(panel).not.toBeNull();
	expect(rect(panel).left).toBeGreaterThan(rect(root.querySelector(".hb-table")).right - 1);
	expect(root.querySelectorAll("tbody tr")).toHaveLength(7);
	// A normal region of the page with a heading, not a dialog.
	expect(root.querySelector("[role=dialog], dialog")).toBeNull();
	expect(panel?.querySelector("form[aria-labelledby]")).not.toBeNull();
	expect(typed(W.matchLabel).value).toBe("Coffin Cash");
	expect(page.getByRole("row", { name: /^Coffin Cash/ }).element().textContent).toContain(W.editingNow);
	// What the row says now, as a summary list under a fold.
	const saved = root.querySelector(".mov-saved");
	expect(saved?.hasAttribute("open")).toBe(false);
	await page.getByText(W.savedNow).click();
	expect([...(saved?.querySelectorAll("dt") ?? [])].map((dt) => dt.textContent)).toEqual([
		W.matchTerm,
		W.moneyInTerm,
		W.moneyOutTerm,
		W.personTerm,
		W.recentTerm,
	]);
	await page.getByRole("button", { name: W.cancel }).click();
	await expect.poll(() => root.querySelector(".hb-panel")).toBeNull();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: "Edit Coffin Cash", exact: true }).element());
});

test("from 56rem Add opens the panel with focus on its heading, and the catches panel sits under the form in it", async () => {
	const { root } = await wide();
	await addButton().click();
	const heading = page.getByRole("heading", { level: 3, name: W.formAddHeading });
	await expect.poll(() => document.activeElement).toBe(heading.element());
	await field(W.matchLabel).fill("escrow");
	await select(W.moneyOutLabel).selectOptions("savings out");
	await expect.poll(() => root.querySelectorAll(".hb-panel .mov-catch").length).toBe(1);
	expect(rect(root.querySelector(".hb-panel .mov-catches")).top).toBeGreaterThan(
		rect(root.querySelector(".hb-panel .mov-form")).bottom - 1,
	);
	await page.getByRole("button", { name: W.cancel }).click();
	await expect.poll(() => document.activeElement).toBe(addButton().element());
});

test("in the panel, two mistakes show 'There is a problem' with focus on it; each link goes to its field", async () => {
	const { root } = await wide();
	await addButton().click();
	await saveButton().click();
	await expect.poll(() => document.activeElement?.classList.contains("hb-error-summary")).toBe(true);
	expect(root.querySelector(".hb-panel .hb-error-summary")).not.toBeNull();
	expect(
		page
			.getByRole("link")
			.elements()
			.filter((el) => el.closest(".hb-error-summary") !== null),
	).toHaveLength(2);
	await page.getByRole("link", { name: "Pick a kind for money in, for money out, or for both." }).click();
	await expect.poll(() => document.activeElement).toBe(chosen(W.moneyInLabel));
});

test("the error summary's links point at their fields (href) and its name says how many need fixing", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await saveButton().click();
	await expect.poll(() => document.activeElement?.classList.contains("hb-error-summary")).toBe(true);
	await expect
		.element(page.getByRole("group", { name: /^There is a problem 2 fields need fixing\./ }))
		.toBeVisible();
	for (const link of root.querySelectorAll<HTMLAnchorElement>(".hb-error-summary a")) {
		const id = link.getAttribute("href")?.slice(1) ?? "";
		expect(id.length, link.textContent).toBeGreaterThan(0);
		expect(document.getElementById(id)?.matches("input, select"), link.textContent).toBe(true);
	}
});

test("from 56rem Remove is in the panel's form, asks there with focus on 'No, keep it', and Remove is the way back", async () => {
	const { root } = await wide();
	expect(page.getByRole("button", { name: /^Remove / }).elements()).toHaveLength(0);
	await editRow("to trust");
	const panel = root.querySelector(".hb-panel");
	expect(panel?.contains(page.getByRole("button", { name: "Remove to trust", exact: true }).element())).toBe(
		true,
	);
	await page.getByRole("button", { name: "Remove to trust", exact: true }).click();
	await expect.element(page.getByRole("group", { name: "Remove to trust?" })).toBeVisible();
	expect(panel?.contains(page.getByRole("group", { name: "Remove to trust?" }).element())).toBe(true);
	expect(document.activeElement).toBe(page.getByRole("button", { name: W.noKeep }).element());
	expect(root.querySelector(".hb-table-extra")).toBeNull();
	await page.getByRole("button", { name: W.noKeep }).click();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: "Remove to trust", exact: true }).element());
});

test("a search that hides the open row on a wide screen leaves its Remove, its question and 'Saved now' in the form (they come from the whole table)", async () => {
	const { root } = await wide();
	await editRow("to trust");
	await field(W.filterLabel).fill("zzzz");
	await expect.poll(() => rows(root).length + root.querySelectorAll("tbody tr").length).toBe(0);
	await expect.element(page.getByRole("button", { name: "Remove to trust", exact: true })).toBeVisible();
	expect(root.querySelector(".mov-saved")?.textContent).toContain(W.savedNow);
	await page.getByRole("button", { name: "Remove to trust", exact: true }).click();
	await expect.element(page.getByRole("group", { name: "Remove to trust?" })).toBeVisible();
	await field(W.filterLabel).fill("yyyy");
	await flush();
	await expect.element(page.getByRole("group", { name: "Remove to trust?" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: W.yesRemove })).toBeVisible();
});

test("the form follows the width: an open form moves under the toolbar on a phone and keeps what was typed; focus follows it", async () => {
	const { root } = await wide();
	await addButton().click();
	const heading = page.getByRole("heading", { level: 3, name: W.formAddHeading });
	await expect.poll(() => document.activeElement).toBe(heading.element());
	await field(W.matchLabel).fill("Weekly treat");
	field(W.matchLabel).element().blur();
	await page.viewport(390, 844);
	await expect.poll(() => root.querySelector(".hb-panel")).toBeNull();
	expect(root.querySelector(".hb-table")).toBeNull();
	expect(root.querySelector(".mov-list-card > .mov-editor")).not.toBeNull();
	expect(typed(W.matchLabel).value).toBe("Weekly treat");
	await page.viewport(1280, 900);
	await expect.poll(() => root.querySelector(".hb-panel .mov-editor")).not.toBeNull();
	expect(typed(W.matchLabel).value).toBe("Weekly treat");
});

test("when the width crosses 56rem, focus on 'No, keep it' follows the question to the other layout", async () => {
	const { root } = await wide();
	await editRow("to trust");
	await page.getByRole("button", { name: "Remove to trust", exact: true }).click();
	await expect.element(page.getByRole("group", { name: "Remove to trust?" })).toBeVisible();
	expect(document.activeElement).toBe(page.getByRole("button", { name: W.noKeep }).element());
	await page.viewport(390, 844);
	await expect.poll(() => root.querySelector(".hb-table")).toBeNull();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: W.noKeep }).element());
	// The question is still the open row's, in the form in the page.
	expect(root.querySelector(".mov-list-card > .mov-editor .mov-confirm")).not.toBeNull();
	await page.viewport(1280, 900);
	await expect.poll(() => root.querySelector(".hb-table")).not.toBeNull();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: W.noKeep }).element());
});

test("Cancel closes the form and its Remove question with it: the next time the form opens, Remove is asked afresh", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "removeMovement");
	await ready();
	await editRow("to trust");
	await page.getByRole("button", { name: "Remove to trust", exact: true }).click();
	await expect.element(page.getByRole("group", { name: "Remove to trust?" })).toBeVisible();
	await page.getByRole("button", { name: W.cancel }).click();
	expect(root.querySelector(".mov-confirm")).toBeNull();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: "Edit to trust", exact: true }).element());
	await editRow("to trust");
	expect(root.querySelector(".mov-confirm")).toBeNull();
	expect(send).not.toHaveBeenCalled();
});

test("Add and another row's Edit leave no Remove question behind, and a new row's form has no Remove", async () => {
	const { root } = await open();
	await ready();
	await editRow("to trust");
	await page.getByRole("button", { name: "Remove to trust", exact: true }).click();
	await expect.element(page.getByRole("group", { name: "Remove to trust?" })).toBeVisible();
	await addButton().click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.formAddHeading })).toBeVisible();
	expect(root.querySelector(".mov-confirm")).toBeNull();
	expect(page.getByRole("button", { name: /^Remove / }).elements()).toHaveLength(0);
	await page.getByRole("button", { name: "Edit Coffin Cash", exact: true }).click();
	await expect.element(page.getByRole("button", { name: "Remove Coffin Cash", exact: true })).toBeVisible();
	expect(page.getByRole("button", { name: /^Remove / }).elements()).toHaveLength(1);
});

test("a real 200% and 300% zoom (the window gets narrower): the rows stay readable, Edit is whole and the page never scrolls sideways", async () => {
	// A text zoom of 200% / 300% on a 402px phone, and 200% on a 320px one, is a window about this many CSS px wide.
	for (const width of [201, 160, 134]) {
		const { root } = await open({ movements: "problems" }, (source) => source, width);
		await ready();
		for (const row of rows(root)) {
			const edit = row.querySelector("button")?.getBoundingClientRect();
			expect(edit === undefined, `${String(width)}px: a row has its Edit`).toBe(false);
			if (edit !== undefined) {
				expect(edit.left, `${String(width)}px: Edit starts inside the window`).toBeGreaterThanOrEqual(0);
				expect(edit.right, `${String(width)}px: Edit ends inside the window`).toBeLessThanOrEqual(width);
				expect(edit.height).toBeGreaterThanOrEqual(44);
			}
		}
		expect(document.documentElement.scrollWidth, `${String(width)}px`).toBeLessThanOrEqual(width);
		await page.getByRole("button", { name: "Edit Graveside", exact: true }).click();
		await flush();
		expect(document.documentElement.scrollWidth, `${String(width)}px with the form`).toBeLessThanOrEqual(
			width,
		);
		unmountAll();
	}
});

test("when the width crosses 56rem and focus was on a row's Edit, it follows the button to the other layout", async () => {
	const { root } = await wide();
	await page.getByRole("button", { name: "Edit to trust", exact: true }).click();
	await page.getByRole("button", { name: W.cancel }).click();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: "Edit to trust", exact: true }).element());
	await page.viewport(390, 844);
	await expect.poll(() => root.querySelector(".hb-table")).toBeNull();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: "Edit to trust", exact: true }).element());
});

test("when the width crosses 56rem, focus that was elsewhere (on the Find field) stays there", async () => {
	const { root } = await wide();
	await addButton().click();
	await field(W.filterLabel).click();
	await page.viewport(390, 844);
	await expect.poll(() => root.querySelector(".hb-panel")).toBeNull();
	expect(document.activeElement).toBe(field(W.filterLabel).element());
});

test("on a phone the form is in the page, under the toolbar and counts, with focus on the Match", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	expect(root.querySelector(".hb-panel")).toBeNull();
	expect(document.activeElement).toBe(field(W.matchLabel).element());
	expect(rect(root.querySelector(".mov-editor")).top).toBeGreaterThan(
		rect(root.querySelector(".hb-toolbar")).bottom - 1,
	);
});

test("Cancel with the row's Edit hidden by Find sends focus to the Find field instead of losing it", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: "Edit Coffin Cash", exact: true }).click();
	await field(W.filterLabel).fill("zzzz");
	await expect.poll(() => rows(root).length).toBe(0);
	await page.getByRole("button", { name: W.cancel }).click();
	await expect.poll(() => document.activeElement).toBe(field(W.filterLabel).element());
});

test("from 56rem to 70rem the form sits under the table; from 70rem it is beside it: no clipped cells and no sideways scroll", async () => {
	const { root } = await open({ movements: "problems" });
	for (const width of [896, 900, 1000, 1119, 1120, 1280]) {
		await page.viewport(width, 900);
		await expect.poll(() => root.querySelector(".hb-table")).not.toBeNull();
		await page.getByRole("button", { name: "Edit Graveside", exact: true }).click();
		await expect.poll(() => root.querySelector(".hb-panel")).not.toBeNull();
		await flush();
		const label = `${String(width)}px`;
		expect(document.documentElement.scrollWidth, label).toBeLessThanOrEqual(
			document.documentElement.clientWidth,
		);
		expectNoClippedCells(root, label);
		const wrap = root.querySelector<HTMLElement>(".hb-table-wrap");
		expect(wrap?.scrollWidth, `${label}: table inside its region`).toBeLessThanOrEqual(
			wrap?.clientWidth ?? 0,
		);
		const panel = rect(root.querySelector(".hb-panel"));
		const list = rect(root.querySelector(".hb-table"));
		if (width < 1120) expect(panel.top, `${label}: panel under the table`).toBeGreaterThan(list.bottom - 1);
		else expect(panel.left, `${label}: panel beside the table`).toBeGreaterThan(list.right - 1);
		await page.getByRole("button", { name: W.cancel }).click();
		await expect.poll(() => root.querySelector(".hb-panel")).toBeNull();
	}
});

test("a wide screen needs no sideways scrolling with the panel open", async () => {
	const { root } = await wide({ movements: "problems" });
	await page.getByRole("button", { name: "Edit Graveside", exact: true }).click();
	await flush();
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	root.remove();
});

test("the table is named just 'Money movements'", async () => {
	await wide();
	await expect.element(page.getByRole("table", { name: "Money movements", exact: true })).toBeVisible();
});
