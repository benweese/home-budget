import type { AliasSaveResult } from "@home-budget/core/wire";
import { aliasesSnapshot } from "@home-budget/mocks";
import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { AliasesPage } from "../../src/pages/aliases/AliasesPage.tsx";
import { ALIASES_WORDS as W } from "../../src/pages/aliases/aliases-words.ts";
import { TIDY_WORDS } from "../../src/pages/aliases/tidy-words.ts";
import { mount, spokenText, unmountAll } from "./render.tsx";
import { besideAt } from "./split-widths.ts";

/** The page as the admin, in a mock state. `wrap` changes what the source does. */
async function open(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	await page.viewport(390, 844);
	const mock = createMockDataSource({ as: "admin", ...options });
	const source = wrap(mock);
	const root = mount(<AliasesPage role="admin" source={source} />);
	return { root, source, mock };
}
const ready = async (): Promise<void> => {
	await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
};
const statusBox = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".ali-notice-box");
	if (found === null) throw new Error("no status box");
	return found;
};
const rows = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".hb-row")];
const rowTitles = (root: HTMLElement): (string | undefined)[] =>
	rows(root).map((r) => r.querySelector(".hb-row-title")?.textContent);
const field = (name: string) => page.getByRole("textbox", { name, exact: true });
const addButton = () => page.getByRole("button", { name: W.add });
const saveButton = () => page.getByRole("button", { name: /^Save alias|^Saving alias/ });
const openAdd = async (): Promise<void> => {
	await addButton().click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.formAddHeading })).toBeVisible();
};
/** The open form's heading: where focus lands when a form opens (beside the list and in place of it alike). */
const formHeading = (): Element | null => document.querySelector("[data-ali-focus='form-heading']");
const catchesSummary = (root: HTMLElement): string =>
	root.querySelector(".ali-catches-summary")?.textContent ?? "";
const typed = (name: string): HTMLInputElement => {
	const el = field(name).element();
	if (!(el instanceof HTMLInputElement)) throw new Error(`${name} is not a text field`);
	return el;
};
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
		aliasesSnapshot: () => {
			calls += 1;
			return calls === 1
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.aliasesSnapshot();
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
	const read = vi.spyOn(source, "aliasesSnapshot");
	const root = mount(<AliasesPage role="member" source={source} />);
	await expect.element(page.getByRole("heading", { level: 1, name: W.forAdminTitle })).toBeVisible();
	expect(read).not.toHaveBeenCalled();
	expect(root.querySelector(".ali")).toBeNull();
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
	await expect.element(page.getByRole("heading", { level: 1, name: "Aliases" })).toBeVisible();
	await expect.element(page.getByText(W.intro)).toBeVisible();
	expect(root.querySelector(".hb-list-count")?.textContent).toBe("7 aliases.");
	expect(rowTitles(root)).toEqual([
		"ATM",
		"Crypt Card",
		"Graveside",
		"Graveside Fuel",
		"Hemlock & Co",
		"Model Rail",
		"Ravens Roost",
	]);
	const crypt = rows(root).at(1);
	expect(crypt?.textContent).toContain("Household");
	expect(crypt?.textContent).toContain(W.cardTerm);
	const graveside = rows(root).at(2);
	expect(graveside?.textContent).toContain("Graveside Grocer");
	expect(graveside?.textContent).toContain("Groceries");
	// A phone's row is one line and its facts: the notes and the recent lines are in the form Edit opens.
	expect(graveside?.textContent).not.toContain("The corner grocer, in person and online.");
	expect(graveside?.textContent).not.toContain("recent lines");
	// Nothing needs fixing in the usual table.
	expect(root.querySelector(".hb-list-problem")).toBeNull();
	expect(root.querySelector(".ali-problems")).toBeNull();
});

test("each row has one Edit button that names the Match, so a list of buttons can be told apart; Remove is in the form Edit opens", async () => {
	await open();
	await ready();
	await expect.element(page.getByRole("button", { name: "Edit Graveside", exact: true })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Edit Graveside Fuel", exact: true })).toBeVisible();
	expect(page.getByRole("button", { name: /^Edit / }).elements()).toHaveLength(7);
	expect(page.getByRole("button", { name: /^Remove / }).elements()).toHaveLength(0);
	await page.getByRole("button", { name: "Edit Graveside", exact: true }).click();
	await expect.element(page.getByRole("button", { name: "Remove Graveside", exact: true })).toBeVisible();
	expect(page.getByRole("button", { name: /^Remove / }).elements()).toHaveLength(1);
});

test("empty: says there are no aliases yet and how to add one", async () => {
	const { root } = await open({ aliases: "empty" });
	await ready();
	expect(root.querySelector(".hb-list-count")?.textContent).toBe("No aliases yet.");
	await expect.element(page.getByRole("heading", { level: 3, name: W.emptyTitle })).toBeVisible();
	await expect.element(page.getByText(W.emptyBody)).toBeVisible();
	expect(root.querySelector(".hb-rows")).toBeNull();
	expect(root.querySelector(".hb-table")).toBeNull();
	await expect.element(addButton()).toBeVisible();
});

test("the filter narrows the list as it is typed and says how many it shows; a filter that finds nothing says so, with a way back", async () => {
	const { root } = await open();
	await ready();
	expect(field(W.filterLabel).element().getAttribute("inputmode")).toBe("search");
	await field(W.filterLabel).fill("fuel");
	await expect.poll(() => rows(root).length).toBe(1);
	expect(root.querySelector(".hb-list-count")?.textContent).toBe("Showing 1 of 7.");
	expect(rowTitles(root)).toEqual(["Graveside Fuel"]);
	// The count line is the live part: a screen reader hears "Showing 1 of 7."
	expect(root.querySelector(".hb-list-count")?.getAttribute("aria-live")).toBe("polite");
	await field(W.filterLabel).fill("zzzz");
	await expect.element(page.getByText(W.noneShown)).toBeVisible();
	expect(rows(root)).toHaveLength(0);
	await page.getByRole("button", { name: W.clearFilter }).click();
	await expect.poll(() => rows(root).length).toBe(7);
	expect(root.querySelector(".hb-list-count")?.textContent).toBe("7 aliases.");
});

test("problem rows: the count says how many need fixing, each row says why in words with an icon, and a filter never hides the count", async () => {
	const { root } = await open({ aliases: "problems" });
	await ready();
	expect(root.querySelector(".hb-list-count")?.textContent).toBe("10 aliases.3 need fixing.");
	const problem = rows(root).filter((r) => r.querySelector(".ali-problems") !== null);
	expect(problem).toHaveLength(3);
	for (const row of problem) {
		expect(row.querySelector(".hb-chip--caution svg[aria-hidden=true]")).not.toBeNull();
		expect(row.querySelector(".hb-chip--caution")?.textContent).toBe(W.needsFixing);
	}
	const texts = problem.map((r) => r.querySelector(".ali-problems")?.textContent);
	expect(texts).toContain('Same words as "Ravens Roost".');
	expect(texts).toContain("No such envelope.");
	expect(texts.some((t) => t?.startsWith("A money movement uses the same words"))).toBe(true);
	await field(W.filterLabel).fill("cobweb");
	await expect.poll(() => rows(root).length).toBe(1);
	expect(root.querySelector(".hb-list-count")?.textContent).toContain("3 need fixing.");
});

// ---------------------------------------------------------------------------------------------------------------
// The form

test("Add an alias opens the form with focus on its heading, with every field labelled and the dropdowns offering what an alias may point at", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	expect(document.activeElement).toBe(formHeading());
	for (const label of [W.matchLabel, W.merchantLabel, W.notesLabel])
		await expect.element(field(label)).toBeVisible();
	const envelope = page.getByRole("combobox", { name: W.envelopeLabel });
	const owner = page.getByRole("combobox", { name: W.ownerLabel });
	await expect.element(envelope).toBeVisible();
	await expect.element(owner).toBeVisible();
	const options = (el: Element): (string | null)[] =>
		[...el.querySelectorAll("option")].map((o) => o.textContent);
	expect(options(envelope.element())[0]).toBe("No envelope");
	expect(options(envelope.element())).toContain("Groceries");
	expect(options(owner.element()).slice(0, 2)).toEqual(["Not set", "Household"]);
	expect(options(owner.element())).toContain("Gomez");
	const check = page.getByRole("checkbox", { name: W.cardLabel });
	await expect.element(check).toBeVisible();
	expect(check.element().tagName).toBe("INPUT");
	await expect.element(page.getByRole("button", { name: W.cancel })).toBeVisible();
	expect(root.querySelector("form[aria-labelledby]")).not.toBeNull();
});

test("saving a blank form says what is wrong on the field itself (aria-invalid, linked, icon and words), with focus on the summary of the mistakes", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "saveAlias");
	await ready();
	await openAdd();
	await saveButton().click();
	// Two mistakes: "There is a problem" takes focus, with a link to each field.
	await expect.poll(() => document.activeElement?.classList.contains("hb-error-summary")).toBe(true);
	await expect.element(page.getByRole("heading", { level: 3, name: "There is a problem" })).toBeVisible();
	await page.getByRole("link", { name: "Enter the name to use for this merchant." }).click();
	await expect.poll(() => document.activeElement).toBe(field(W.merchantLabel).element());
	for (const label of [W.matchLabel, W.merchantLabel]) {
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
	// Each message is on its field and again as a link in the summary.
	for (const message of [
		"Enter the words the bank shows for this merchant.",
		"Enter the name to use for this merchant.",
	]) {
		expect(page.getByText(message).elements()).toHaveLength(2);
		expect(page.getByRole("link", { name: message }).elements()).toHaveLength(1);
	}
	expect(send).not.toHaveBeenCalled();
	// Typing in a field clears just that field's mistake.
	await field(W.matchLabel).fill("Cobweb");
	await expect.poll(() => field(W.matchLabel).element().getAttribute("aria-invalid")).toBeNull();
	expect(field(W.merchantLabel).element().getAttribute("aria-invalid")).toBe("true");
	// With one mistake left there is no summary: focus goes to the field itself.
	await saveButton().click();
	await expect.poll(() => document.activeElement).toBe(field(W.merchantLabel).element());
	expect(root.querySelector(".hb-error-summary")).toBeNull();
	expect(root.querySelector(".ali-notice-box")?.textContent).toBe("");
});

test("a Match the same as another row is said on the Match, in core's words, naming that row", async () => {
	await open();
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("graveside");
	await field(W.merchantLabel).fill("Graveside Anything");
	await saveButton().click();
	await expect.element(page.getByText(/"Graveside" already has these words/)).toBeVisible();
	expect(document.activeElement).toBe(field(W.matchLabel).element());
});

test("a too-long note is said on the notes field", async () => {
	await open();
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Cobweb");
	await field(W.merchantLabel).fill("Cobweb Subscription Box");
	await field(W.notesLabel).fill("n".repeat(201));
	await saveButton().click();
	await expect.element(page.getByText("Keep the notes to 200 characters or fewer.")).toBeVisible();
	expect(document.activeElement).toBe(field(W.notesLabel).element());
});

test("saving a good form: 'Saved <merchant>.' in the status box with focus, the form closes and the new row is listed", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "saveAlias");
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Hearse");
	await field(W.merchantLabel).fill("Hearse Rental");
	await page.getByRole("combobox", { name: W.envelopeLabel }).selectOptions("shopping");
	await page.getByRole("combobox", { name: W.ownerLabel }).selectOptions("gomez");
	await page.getByRole("checkbox", { name: W.cardLabel }).click();
	await field(W.notesLabel).fill("Monthly box");
	await saveButton().click();
	await expect.element(page.getByText("Saved Hearse Rental.")).toBeVisible();
	expect(document.activeElement).toBe(statusBox(root));
	expect(statusBox(root).querySelector(".hb-banner--good svg[aria-hidden=true]")).not.toBeNull();
	expect(root.querySelector("form[aria-labelledby]:not(.ali-try form)")).toBeNull();
	expect(root.querySelector(".hb-list-count")?.textContent).toBe("8 aliases.");
	expect(rowTitles(root)).toContain("Hearse");
	expect(send).toHaveBeenCalledTimes(1);
	expect(send.mock.calls.at(0)?.at(0)).toMatchObject({
		match: "Hearse",
		merchant: "Hearse Rental",
		envelopeId: "shopping",
		owner: "gomez",
		cardPayment: true,
		notes: "Monthly box",
	});
	const row = rows(root).find((r) => r.querySelector(".hb-row-title")?.textContent.includes("Hearse"));
	expect(row?.textContent).toContain("Shopping");
	expect(row?.textContent).toContain("Gomez");
	expect(row?.textContent).toContain(W.cardTerm);
});

test("Enter in a field saves, like pressing Save alias", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Hearse");
	await field(W.merchantLabel).fill("Hearse Rental");
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByText("Saved Hearse Rental.")).toBeVisible();
	expect(rowTitles(root)).toContain("Hearse");
});

test("saving on its way: the button says so and ignores presses, the box says 'Saving…', and it writes once", async () => {
	let release: (result: AliasSaveResult) => void = () => undefined;
	const wait = vi.fn(() => new Promise<AliasSaveResult>((resolve) => (release = resolve)));
	const { root } = await open({}, (s) => ({ ...s, saveAlias: wait }));
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Hearse");
	await field(W.merchantLabel).fill("Hearse Rental");
	await saveButton().click();
	await expect.element(page.getByRole("button", { name: W.savingLabel })).toBeVisible();
	expect(
		[...root.querySelectorAll(".ali-form button[aria-disabled=true]")].map((b) => b.textContent),
	).toContain(W.saving);
	expect(statusBox(root).textContent).toBe(W.workingSave);
	// "Saving…" is a plain line, not a notice with a tone.
	expect(statusBox(root).querySelector(".hb-banner")).toBeNull();
	for (const button of root.querySelectorAll<HTMLButtonElement>(".ali-form button[aria-disabled=true]"))
		button.click();
	root.querySelector<HTMLFormElement>(".ali-form")?.requestSubmit();
	expect(wait).toHaveBeenCalledTimes(1);
	release({ kind: "saved", id: "alias-new-1" });
	await expect.element(page.getByText("Saved Hearse Rental.")).toBeVisible();
});

test("a refusal from the server shows its words on each field it names and in a summary, says nothing was saved, and puts focus on the summary", async () => {
	const { root } = await open({}, (s) => ({
		...s,
		saveAlias: () =>
			Promise.resolve({
				kind: "refused",
				errors: {
					match: "Server words for the Match.",
					merchant: "Server words for the name.",
					envelope: "Server words for the envelope.",
					owner: "Server words for the owner.",
					notes: "Server words for the notes.",
				},
				first: "envelope",
			}),
	}));
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Hearse");
	await field(W.merchantLabel).fill("Hearse Rental");
	await saveButton().click();
	await expect.element(page.getByText(W.refusedTitle)).toBeVisible();
	await expect.element(page.getByText(W.refusedBody)).toBeVisible();
	expect(statusBox(root).querySelector(".hb-banner--caution")).not.toBeNull();
	for (const word of ["Match", "name", "envelope", "owner", "notes"]) {
		// On its field, and as a link in the summary.
		expect(page.getByText(`Server words for the ${word}.`).elements()).toHaveLength(2);
		expect(page.getByRole("link", { name: `Server words for the ${word}.` }).elements()).toHaveLength(1);
	}
	const invalid = [...root.querySelectorAll(".ali-form [aria-invalid=true]")];
	expect(invalid).toHaveLength(5);
	expect(document.activeElement?.classList.contains("hb-error-summary")).toBe(true);
	await page.getByRole("link", { name: "Server words for the envelope." }).click();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("combobox", { name: W.envelopeLabel }).element());
	// What was typed is still there.
	expect(typed(W.matchLabel).value).toBe("Hearse");
});

test("a failed save says nothing changed in the status box, keeps the form and what was typed, and a retry sends the same request id", async () => {
	let calls = 0;
	const ids: string[] = [];
	const { root } = await open({}, (s) => ({
		...s,
		saveAlias: (body) => {
			calls += 1;
			ids.push(body.requestId);
			return calls === 1 ? Promise.reject(new Error("down")) : s.saveAlias(body);
		},
	}));
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Hearse");
	await field(W.merchantLabel).fill("Hearse Rental");
	await saveButton().click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	expect(statusBox(root).textContent).toContain(W.unreachable);
	expect(statusBox(root).querySelector(".hb-banner--bad")).not.toBeNull();
	expect(document.activeElement).toBe(statusBox(root));
	expect(typed(W.matchLabel).value).toBe("Hearse");
	await saveButton().click();
	await expect.element(page.getByText("Saved Hearse Rental.")).toBeVisible();
	expect(ids).toHaveLength(2);
	expect(ids.at(0)).toBe(ids.at(1));
});

test("Cancel closes the form without sending anything and puts focus back on Add an alias", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "saveAlias");
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Cobweb");
	await page.getByRole("button", { name: W.cancel }).click();
	expect(root.querySelector(".ali-editor")).toBeNull();
	expect(document.activeElement).toBe(addButton().element());
	expect(send).not.toHaveBeenCalled();
	// Opening it again starts blank.
	await openAdd();
	expect(typed(W.matchLabel).value).toBe("");
});

test("a Match a money movement also uses is saved with an info notice, shown before pressing Save and again after", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("to trust");
	await field(W.merchantLabel).fill("Hobby Trust Fund");
	await expect.element(page.getByText(W.warningsTitle)).toBeVisible();
	const words = "A money movement uses these same words, so it wins for every line that fits both.";
	await expect.element(page.getByText(words)).toBeVisible();
	await saveButton().click();
	await expect.element(page.getByText("Saved Hobby Trust Fund.")).toBeVisible();
	expect(statusBox(root).textContent).toContain(words);
});

// ---------------------------------------------------------------------------------------------------------------
// Editing

test("Edit opens the form with the row's values and focus on its heading; saving replaces the row, and Cancel returns focus to its Edit button", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: "Edit Graveside", exact: true }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.formEditHeading })).toBeVisible();
	expect(document.activeElement).toBe(formHeading());
	expect(typed(W.matchLabel).value).toBe("Graveside");
	expect(typed(W.merchantLabel).value).toBe("Graveside Grocer");
	expect(chosen(W.envelopeLabel).value).toBe("groceries");
	expect(typed(W.notesLabel).value).toBe("The corner grocer, in person and online.");
	await page.getByRole("button", { name: W.cancel }).click();
	expect(document.activeElement).toBe(
		page.getByRole("button", { name: "Edit Graveside", exact: true }).element(),
	);
	await page.getByRole("button", { name: "Edit Graveside", exact: true }).click();
	await field(W.merchantLabel).fill("Graveside Grocery");
	await saveButton().click();
	await page.getByRole("button", { name: W.noSaveAlone }).click();
	await expect.element(page.getByText("Saved Graveside Grocery.")).toBeVisible();
	expect(root.querySelector(".hb-list-count")?.textContent).toBe("7 aliases.");
	expect(
		rows(root).find((r) => r.querySelector(".hb-row-title")?.textContent.endsWith("Graveside"))?.textContent,
	).toContain("Graveside Grocery");
});

test("the catches panel: its summary is the live part, and typing the Match updates it with what each line becomes", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	const summary = root.querySelector(".ali-catches-summary");
	expect(summary?.getAttribute("aria-live")).toBe("polite");
	expect(root.querySelector(".ali-catches")?.getAttribute("aria-live")).toBeNull();
	expect(summary?.textContent).toBe("Type the words to see which recent lines they catch.");
	await field(W.matchLabel).fill("Cobweb");
	await field(W.merchantLabel).fill("Cobweb Subscription Box");
	await expect
		.poll(() => catchesSummary(root))
		.toBe("These words fit 1 of 12 recent lines; 1 would become Cobweb Subscription Box.");
	// The same element, so its words are announced; the list under it is not live.
	expect(root.querySelector(".ali-catches-summary")).toBe(summary);
	expect(root.querySelector(".ali-catch-list")?.getAttribute("aria-live")).toBeNull();
	const lines = [...root.querySelectorAll(".ali-catch")];
	expect(lines).toHaveLength(1);
	expect(lines.at(0)?.textContent).toContain("COBWEB SUBSCRIPTION BOX");
	expect(lines.at(0)?.textContent).toContain("−$18.00");
	// A bank line is money moving: red with the minus, and a screen reader hears "Money out" once, not the sign too.
	const amount = lines.at(0)?.querySelector(".hb-money");
	expect(amount?.classList.contains("hb-money--out")).toBe(true);
	expect(amount && spokenText(amount)).toBe("Money out $18.00");
	expect(lines.at(0)?.textContent).toContain("Becomes Cobweb Subscription Box.");
	// The line already read as that name today, so there is nothing to say about a change.
	expect(lines.at(0)?.textContent).not.toContain("Today it reads as:");
	expect(lines.at(0)?.querySelector("svg[aria-hidden=true]")).not.toBeNull();
	await field(W.merchantLabel).fill("Cobweb Box");
	await expect.element(page.getByText("Today it reads as: COBWEB SUBSCRIPTION BOX.")).toBeVisible();
	expect(catchesSummary(root)).toContain("(1 read differently today)");
	await field(W.matchLabel).fill("Nothing like it");
	await expect.poll(() => catchesSummary(root)).toBe("These words catch none of the 12 recent lines.");
	expect(root.querySelectorAll(".ali-catch")).toHaveLength(0);
});

test("the catches panel names the other outcomes in words: another alias wins, a tie, a money movement", async () => {
	const { root } = await open();
	await ready();
	// Editing Graveside: the fuel line is Graveside Fuel's.
	await page.getByRole("button", { name: "Edit Graveside", exact: true }).click();
	await expect.poll(() => catchesSummary(root)).toContain("These words fit 3 of 12 recent lines");
	expect(root.querySelector(".ali-catches")?.textContent).toContain("Another alias wins: Graveside Fuel.");
	expect(root.querySelector(".ali-catches")?.textContent).toContain("Becomes Graveside Grocer.");
	await page.getByRole("button", { name: W.cancel }).click();
	// A new row with the same words but another merchant: neither wins.
	await openAdd();
	await field(W.matchLabel).fill("Graveside");
	await field(W.merchantLabel).fill("Graveside Anything");
	await expect
		.element(page.getByText(/Tied with another alias for a different merchant/).first())
		.toBeVisible();
	// Words a money movement uses.
	await field(W.matchLabel).fill("escrow");
	await field(W.merchantLabel).fill("Escrow Company");
	await expect.element(page.getByText("A money movement wins: mortgage payback.")).toBeVisible();
});

test("a long list of catches stops at 25 and says how many there were", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		aliasesSnapshot: async () => {
			const snapshot = await source.aliasesSnapshot();
			const lines = Array.from({ length: 30 }, (_, i) => ({
				text: `Purchase authorized on 12/01 COBWEB SHOP ${String(i + 1)} NJ`,
				amountCents: -1_000 - i,
			}));
			return { ...snapshot, lines };
		},
	}));
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Cobweb");
	await field(W.merchantLabel).fill("Cobweb Shop");
	await expect.poll(() => root.querySelectorAll(".ali-catch").length).toBe(25);
	await expect.element(page.getByText("Showing the first 25 of 30 lines.")).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------
// Remove

/** Open a row's form, where its Remove button is. */
const openEdit = async (match: string): Promise<void> => {
	await page.getByRole("button", { name: `Edit ${match}`, exact: true }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.formEditHeading })).toBeVisible();
};

test("Remove is in the form of the row: it asks first, with focus on 'No, keep it'; keeping goes back to Remove, keeps the form and removes nothing", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "removeAlias");
	await ready();
	await openEdit("Graveside Fuel");
	await page.getByRole("button", { name: "Remove Graveside Fuel", exact: true }).click();
	const group = root.querySelector("[role=group]");
	expect(group?.getAttribute("aria-label")).toBe("Remove Graveside Fuel?");
	await expect.element(page.getByText(/It stops matching bank lines/)).toBeVisible();
	await expect.element(page.getByRole("button", { name: W.yesRemove })).toBeVisible();
	expect(document.activeElement?.textContent).toBe(W.noKeep);
	await page.getByRole("button", { name: W.noKeep }).click();
	expect(document.activeElement).toBe(
		page.getByRole("button", { name: "Remove Graveside Fuel", exact: true }).element(),
	);
	expect(root.querySelector("[role=group]")).toBeNull();
	expect(send).not.toHaveBeenCalled();
	expect(rows(root)).toHaveLength(7);
	// The form is still open on the same row, with what it held.
	expect(typed(W.matchLabel).value).toBe("Graveside Fuel");
});

test("'Yes, remove it' archives the row: the list loses it, the status box says it no longer matches anything and takes focus", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "removeAlias");
	await ready();
	await openEdit("Graveside Fuel");
	await page.getByRole("button", { name: "Remove Graveside Fuel", exact: true }).click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await expect.element(page.getByText("Removed Graveside Fuel.")).toBeVisible();
	expect(statusBox(root).textContent).toContain("It no longer matches anything.");
	expect(statusBox(root).querySelector(".hb-banner--good")).not.toBeNull();
	expect(document.activeElement).toBe(statusBox(root));
	expect(send).toHaveBeenCalledTimes(1);
	expect(rowTitles(root)).not.toContain("Graveside Fuel");
	expect(root.querySelector(".hb-list-count")?.textContent).toBe("6 aliases.");
	// The form closed with the row, and the list is back.
	expect(root.querySelector(".ali-editor")).toBeNull();
	await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
	// Graveside now wins the fuel line too: the counts were read again (they are in its "Saved now").
	await openEdit("Graveside");
	await page.getByText(W.savedNow).click();
	await expect.element(page.getByText("Wins 3 of 12 recent lines.")).toBeVisible();
});

test("a removal that fails says nothing changed, keeps the row and puts focus back on its Remove button", async () => {
	const { root } = await open({}, (s) => ({ ...s, removeAlias: () => Promise.reject(new Error("down")) }));
	await ready();
	await openEdit("ATM");
	await page.getByRole("button", { name: "Remove ATM", exact: true }).click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	expect(statusBox(root).textContent).toContain(W.unreachable);
	expect(document.activeElement).toBe(
		page.getByRole("button", { name: "Remove ATM", exact: true }).element(),
	);
	expect(rows(root)).toHaveLength(7);
});

test("a row that is already gone says so in the server's words, and the list is read again", async () => {
	const { root, source } = await open();
	await ready();
	await openEdit("ATM");
	await source.removeAlias("alias-7", "someone-else-0001");
	await page.getByRole("button", { name: "Remove ATM", exact: true }).click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await expect.element(page.getByText(W.goneTitle)).toBeVisible();
	expect(statusBox(root).textContent).toContain("That alias is already gone.");
	expect(statusBox(root).querySelector(".hb-banner--caution")).not.toBeNull();
	expect(rowTitles(root)).not.toContain("ATM");
	expect(document.activeElement).toBe(statusBox(root));
});

test("saving a row someone removed meanwhile says it is gone, closes the form and reads the list again", async () => {
	const { root, source } = await open();
	await ready();
	await page.getByRole("button", { name: "Edit ATM", exact: true }).click();
	await source.removeAlias("alias-7", "someone-else-0002");
	await field(W.merchantLabel).fill("Cash Machine");
	await saveButton().click();
	await expect.element(page.getByText(W.goneTitle)).toBeVisible();
	expect(root.querySelector(".ali-editor")).toBeNull();
	expect(rowTitles(root)).not.toContain("ATM");
});

test("when the list can't be read again after a save, the rows stay with a 'may be out of date' banner and Try again reads it", async () => {
	let reads = 0;
	const { root } = await open({}, (s) => ({
		...s,
		aliasesSnapshot: () => {
			reads += 1;
			return reads === 2 ? Promise.reject(new Error("down")) : s.aliasesSnapshot();
		},
	}));
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Hearse");
	await field(W.merchantLabel).fill("Hearse Rental");
	await saveButton().click();
	await expect.element(page.getByText(W.staleTitle)).toBeVisible();
	expect(rows(root)).toHaveLength(7);
	await page.getByRole("button", { name: W.tryAgain }).click();
	await expect.poll(() => rows(root).length).toBe(8);
	expect(root.textContent).not.toContain(W.staleTitle);
});

// ---------------------------------------------------------------------------------------------------------------
// Try a bank line

const tryLineBox = () => field(W.tryLabel);
const tryResult = (root: HTMLElement): string => root.querySelector(".ali-try-result")?.textContent ?? "";
/** Open the "Try a bank line" fold if it is shut (it starts shut under the list). */
async function openTry(): Promise<void> {
	const fold = document.querySelector<HTMLDetailsElement>(".ali-try-fold");
	if (fold !== null && !fold.open) await page.getByText(W.trySummary, { exact: true }).click();
	await expect.element(tryLineBox()).toBeVisible();
}
async function tryIt(text: string, moneyIn = false): Promise<void> {
	await openTry();
	await tryLineBox().fill(text);
	const check = page.getByRole("checkbox", { name: W.tryMoneyIn });
	const box = check.element();
	if (box instanceof HTMLInputElement && box.checked !== moneyIn) await check.click();
	await page.getByRole("button", { name: W.tryButton }).click();
}

test("try a bank line: its own card under the list, shut until opened, with a labelled field, a checkbox and Try it, and a status region that is there before any words", async () => {
	const { root } = await open();
	await ready();
	const card = root.querySelector(".ali-try");
	expect(card?.querySelector("h2")?.textContent).toBe(W.tryHeading);
	// Shut: the field is not on the screen until the fold is opened (by its summary, native). The heading stays outside the summary, so
	// it is a heading in every browser (some give a summary the button role, which removes the roles inside it).
	const fold = card?.querySelector("details");
	expect(fold?.open).toBe(false);
	expect(fold?.querySelector("summary")?.textContent).toBe(W.trySummary);
	expect(fold?.querySelector("h2")).toBeNull();
	expect(card?.querySelector(":scope > h2")?.textContent).toBe(W.tryHeading);
	await expect.element(page.getByRole("heading", { level: 2, name: W.tryHeading })).toBeVisible();
	expect(root.querySelector<HTMLElement>(".ali-try input")?.checkVisibility()).toBe(false);
	await openTry();
	expect(fold?.open).toBe(true);
	await expect.element(tryLineBox()).toBeVisible();
	await expect.element(page.getByRole("checkbox", { name: W.tryMoneyIn })).toBeVisible();
	expect(card?.querySelector("[role=status]")?.textContent).toBe("");
});

test("try a bank line: an alias says the merchant, the alias, the envelope and owner", async () => {
	const { root } = await open();
	await ready();
	await tryIt("Purchase authorized on 12/03 RAVENS ROOST NJ");
	await expect.poll(() => tryResult(root)).toContain(`The Raven's Roost, from the alias "Ravens Roost".`);
	expect(tryResult(root)).toContain("Envelope: Eating out. Owner: Not set.");
	expect(tryResult(root)).not.toContain(W.tryCardPayment);
	await tryIt("Crypt Card payment thank you");
	await expect.poll(() => tryResult(root)).toContain("Owner: Household.");
	expect(tryResult(root)).toContain(W.tryCardPayment);
});

test("try a bank line: a money movement, which way the money went matters, and no alias fits says what reconcile would call it", async () => {
	const { root } = await open();
	await ready();
	await tryIt("Online transfer to mortgage escrow");
	await expect.poll(() => tryResult(root)).toContain("A money movement: mortgage payback.");
	// A movement has no envelope or owner of its own to report.
	expect(tryResult(root)).not.toContain("Envelope:");
	await tryIt("Online transfer to mortgage escrow", true);
	await expect.poll(() => tryResult(root)).not.toContain("mortgage payback");
	await tryIt("Zzz Unknown Shop");
	await expect.poll(() => tryResult(root)).toContain("No alias fits. Reconcile would name it");
});

test("try a bank line: an empty line says what to do, and two aliases that tie say so", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		aliasesSnapshot: async () => {
			const snapshot = await source.aliasesSnapshot();
			return {
				...snapshot,
				aliases: [
					{ id: "alias-a", match: "Cobweb", merchant: "Cobweb Box", notes: "" },
					{ id: "alias-b", match: "Boxset", merchant: "Boxset Hub", notes: "" },
				],
			};
		},
	}));
	await ready();
	await openTry();
	await page.getByRole("button", { name: W.tryButton }).click();
	await expect.poll(() => tryResult(root)).toBe("Paste a bank line to see what the aliases make of it.");
	await tryIt("COBWEB BOXSET NJ");
	await expect.poll(() => tryResult(root)).toContain("Two aliases tie for different merchants");
});

test("try a bank line: the answer follows the table after a save, and Enter in the field presses Try it", async () => {
	const { root } = await open();
	await ready();
	await openTry();
	await tryLineBox().fill("Purchase authorized on 12/04 HEARSE RENTAL NJ");
	await userEvent.keyboard("{Enter}");
	await expect.poll(() => tryResult(root)).toContain("No alias fits.");
	await openAdd();
	await field(W.matchLabel).fill("Hearse");
	await field(W.merchantLabel).fill("Hearse Rental");
	await saveButton().click();
	await expect.element(page.getByText("Saved Hearse Rental.")).toBeVisible();
	expect(tryResult(root)).toContain("Hearse Rental, from the alias");
});

// ---------------------------------------------------------------------------------------------------------------
// Accessibility rules

const STATES: [string, MockOptions, (page: HTMLElement) => Promise<void>][] = [
	["the list", {}, () => Promise.resolve()],
	["no aliases", { aliases: "empty" }, () => Promise.resolve()],
	["problem rows", { aliases: "problems" }, () => Promise.resolve()],
	[
		"the add form",
		{},
		async () => {
			await addButton().click();
			await field(W.matchLabel).fill("Graveside");
		},
	],
	[
		"a remove question",
		{},
		async () => {
			await page.getByRole("button", { name: "Edit ATM", exact: true }).click();
			await page.getByRole("button", { name: "Remove ATM", exact: true }).click();
		},
	],
	[
		"show: needs fixing, with a form with two mistakes",
		{ aliases: "problems" },
		async () => {
			await showRadio(W.showFixing).click();
			await addButton().click();
			await saveButton().click();
			await expect.element(page.getByRole("heading", { name: "There is a problem" })).toBeVisible();
		},
	],
	[
		"the question: also apply to earlier entries",
		{},
		async () => {
			await addButton().click();
			await field(W.matchLabel).fill("Cobweb");
			await field(W.merchantLabel).fill("Cobweb Subscription Box");
			await saveButton().click();
			await expect.element(page.getByRole("button", { name: W.noSaveAlone })).toBeVisible();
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
				<AliasesPage role="admin" source={createMockDataSource({ as: "admin", ...options })} />,
			);
			await ready();
			await steps(root);
			await flush();
			// What is on the screen: a list hidden under a phone's form, or the shut "Try a bank line" fold, has no boxes to measure.
			const controls = [
				...root.querySelectorAll("button, input:not([type=checkbox]), select, summary"),
			].filter((el) => el.checkVisibility());
			expect(controls.length, name).toBeGreaterThan(0);
			for (const el of controls) {
				const box = el.getBoundingClientRect();
				const label = `${name} at ${String(width)}: ${el.tagName}: ${el.textContent}`;
				expect(box.height, label).toBeGreaterThanOrEqual(44);
				expect(box.width, label).toBeGreaterThanOrEqual(44);
			}
			// A checkbox is a 44px target too: the real input covers its whole choice.
			for (const el of [...root.querySelectorAll("input[type=checkbox]")].filter((box) =>
				box.checkVisibility(),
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
		const root = mount(
			<AliasesPage role="admin" source={createMockDataSource({ as: "admin", ...options })} />,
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
		// Headings go down one level at a time.
		const levels = [...document.querySelectorAll("h1, h2, h3, h4")]
			.filter((h) => h.checkVisibility())
			.map((h) => Number(h.tagName.slice(1)));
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
					<AliasesPage role="admin" source={createMockDataSource({ as: "admin", ...options })} />,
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
	const { root } = await open({ aliases: "problems" });
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Graveside");
	await field(W.merchantLabel).fill("Graveside Grocer");
	await expect.poll(() => root.querySelectorAll(".ali-catch").length).toBeGreaterThan(0);
	for (const item of root.querySelectorAll(".ali-catch-outcome")) {
		expect(item.querySelector("svg[aria-hidden=true]")).not.toBeNull();
		expect(item.textContent.length).toBeGreaterThan(10);
	}
	expect(root.querySelector(".hb-list-problem svg[aria-hidden=true]")).not.toBeNull();
});

test("the data is not touched on the mock when the form is only looked at: opening, typing and cancelling write nothing", async () => {
	const { source } = await open();
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Cobweb");
	await field(W.merchantLabel).fill("Cobweb Subscription Box");
	await page.getByRole("button", { name: W.cancel }).click();
	expect((await source.aliasesSnapshot()).aliases).toEqual(aliasesSnapshot("list").aliases);
});

// ---------------------------------------------------------------------------------------------------------------
// Also apply to earlier entries

const questionGroup = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".ali-ask");
	if (found === null) throw new Error("no question");
	return found;
};
/** Fills the Cobweb alias (it fits three earlier entries on the mock) and presses Save: the question comes up. */
const askCobweb = async (): Promise<void> => {
	await openAdd();
	await field(W.matchLabel).fill("Cobweb");
	await field(W.merchantLabel).fill("Cobweb Subscription Box");
	await saveButton().click();
	await expect
		.element(page.getByRole("heading", { level: 2, name: "Also apply to 3 earlier entries?" }))
		.toBeVisible();
};

test("the question: it gets focus, names the count, shows a sample, and the form steps aside; nothing is saved yet", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "saveAlias");
	await ready();
	await askCobweb();
	const group = questionGroup(root);
	expect(document.activeElement).toBe(group);
	expect(group.getAttribute("role")).toBe("group");
	expect(group.getAttribute("aria-labelledby")).toBeTruthy();
	expect(group.querySelectorAll(".ali-ask-list li")).toHaveLength(3);
	expect(root.querySelector("form[aria-labelledby]:not(.ali-try form)")).toBeNull();
	expect(send).not.toHaveBeenCalled();
	for (const name of [W.yesApply(3), W.noSaveAlone, W.backToForm]) {
		const button = page.getByRole("button", { name, exact: true }).element();
		expect(button.tagName).toBe("BUTTON");
		expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	}
	expect(rowTitles(root)).not.toContain("Cobweb");
});

test("Back to the form returns to the form with what was typed, and focus on Save alias", async () => {
	const { root } = await open();
	await ready();
	await askCobweb();
	await page.getByRole("button", { name: W.backToForm }).click();
	expect(root.querySelector(".ali-ask")).toBeNull();
	expect(typed(W.matchLabel).value).toBe("Cobweb");
	expect(document.activeElement).toBe(saveButton().element());
});

test("the keyboard answers the question: Tab reaches Yes, then No, then Back, and Enter on No saves the alias alone", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "saveAlias");
	await ready();
	await askCobweb();
	await userEvent.keyboard("{Tab}");
	expect(document.activeElement?.textContent).toBe(W.yesApply(3));
	await userEvent.keyboard("{Tab}");
	expect(document.activeElement?.textContent).toBe(W.noSaveAlone);
	await userEvent.keyboard("{Tab}");
	expect(document.activeElement?.textContent).toBe(W.backToForm);
	await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByText("Saved Cobweb Subscription Box.")).toBeVisible();
	expect(send.mock.calls.at(0)?.at(0)).not.toHaveProperty("apply");
	expect(statusBox(root).textContent).toContain(W.savedAlone);
	expect(document.activeElement).toBe(statusBox(root));
});

test("Yes: the box says it is saving and applying, then reports the result in the live status box with focus", async () => {
	let release: (result: AliasSaveResult) => void = () => undefined;
	const { root } = await open({}, (s) => ({
		...s,
		saveAlias: () =>
			new Promise<AliasSaveResult>((resolve) => {
				release = (result) => {
					resolve(result);
				};
			}),
	}));
	await ready();
	await askCobweb();
	await page.getByRole("button", { name: W.yesApply(3) }).click();
	await expect.element(page.getByText(W.workingApply)).toBeVisible();
	expect(statusBox(root).getAttribute("role")).toBe("status");
	expect(root.querySelector(".ali-ask button[aria-disabled=true]")).not.toBeNull();
	release({
		kind: "saved",
		id: "alias-new-1",
		applied: { applied: 3, skipped: 0, rest: 0, words: "3 applied." },
	});
	await expect.element(page.getByText("Saved Cobweb Subscription Box.")).toBeVisible();
	expect(statusBox(root).textContent).toContain("3 applied.");
	expect(statusBox(root).querySelector(".hb-banner--good")).not.toBeNull();
	expect(document.activeElement).toBe(statusBox(root));
	expect(root.querySelector(".ali-ask")).toBeNull();
});

test("Yes on the mock applies to the earlier entries and the answer says how many", async () => {
	const { root } = await open();
	await ready();
	await askCobweb();
	await page.getByRole("button", { name: W.yesApply(3) }).click();
	await expect.element(page.getByText("Saved Cobweb Subscription Box.")).toBeVisible();
	expect(statusBox(root).textContent).toContain("Applied to 3 entries.");
	expect(rowTitles(root)).toContain("Cobweb");
});

test("some entries changed meanwhile: the answer says how many were skipped, as a caution with an icon", async () => {
	const { root, mock } = await open();
	await ready();
	await askCobweb();
	mock.changeAliasEntryMeanwhile("bank-0007");
	await page.getByRole("button", { name: W.yesApply(3) }).click();
	await expect.element(page.getByText("Saved Cobweb Subscription Box.")).toBeVisible();
	expect(statusBox(root).textContent).toContain("2 applied, 1 changed meanwhile and was skipped.");
	expect(statusBox(root).querySelector(".hb-banner--caution svg[aria-hidden=true]")).not.toBeNull();
	expect(document.activeElement).toBe(statusBox(root));
});

test("the save fails while applying: the question stays, the box says nothing changed, and focus is on the box", async () => {
	const { root } = await open({}, (s) => ({
		...s,
		saveAlias: () => Promise.reject(new DataSourceError("Can't reach the server right now.")),
	}));
	await ready();
	await askCobweb();
	await page.getByRole("button", { name: W.yesApply(3) }).click();
	await expect.element(page.getByText(W.problemTitle)).toBeVisible();
	expect(statusBox(root).textContent).toContain("Can't reach the server right now.");
	expect(root.querySelector(".ali-ask")).not.toBeNull();
	expect(document.activeElement).toBe(statusBox(root));
});

test("a cap: the answer offers Apply the rest, which asks again, and Not now puts focus back on it", async () => {
	const { root } = await open({}, (s) => ({
		...s,
		saveAlias: (request) =>
			s
				.saveAlias(request)
				.then((result) =>
					result.kind === "saved" && request.apply !== undefined
						? { ...result, applied: { applied: 3, skipped: 0, rest: 2, words: "3 applied, 2 more wait." } }
						: result,
				),
		previewAliasApply: (request) =>
			s
				.previewAliasApply(request)
				.then((result) =>
					result.kind === "preview" && request.again === true
						? { ...result, count: 2, question: "Also apply to 2 earlier entries?", sample: ["One more."] }
						: result,
				),
	}));
	await ready();
	await askCobweb();
	await page.getByRole("button", { name: W.yesApply(3) }).click();
	await expect.element(page.getByText("3 applied, 2 more wait.")).toBeVisible();
	const rest = page.getByRole("button", { name: W.applyTheRest(2) });
	await expect.element(rest).toBeVisible();
	expect(rest.element().tagName).toBe("BUTTON");
	expect(rest.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	await rest.click();
	await expect
		.element(page.getByRole("heading", { level: 2, name: "Also apply to 2 earlier entries?" }))
		.toBeVisible();
	expect(document.activeElement).toBe(questionGroup(root));
	// There is no "save only the alias" here: it is saved already.
	expect(page.getByRole("button", { name: W.noSaveAlone }).elements()).toHaveLength(0);
	await page.getByRole("button", { name: W.notNow }).click();
	expect(root.querySelector(".ali-ask")).toBeNull();
	expect(document.activeElement).toBe(page.getByRole("button", { name: W.applyTheRest(2) }).element());
});

test("an alias that changes no earlier entry saves at once, and says so", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await field(W.matchLabel).fill("Hearse");
	await field(W.merchantLabel).fill("Hearse Rental");
	await saveButton().click();
	await expect.element(page.getByText("Saved Hearse Rental.")).toBeVisible();
	expect(statusBox(root).textContent).toContain(W.nothingEarlier);
	expect(root.querySelector(".ali-ask")).toBeNull();
});

// ---------------------------------------------------------------------------------------------------------------
// The shared list kit on this page: Try leads, the toolbar, the table from 56rem, the panel beside it

const wide = async (options: MockOptions = {}, wrap?: (source: DataSource) => DataSource) => {
	const made = await open(options, wrap);
	await page.viewport(1400, 900);
	await ready();
	await expect.poll(() => made.root.querySelector(".hb-table")).not.toBeNull();
	return made;
};
const rect = (el: Element | null | undefined): DOMRect => el?.getBoundingClientRect() ?? new DOMRect();
/** No cell's words are cut off or run out of the table, and the table is inside the card. */
const expectNoClippedCells = (root: HTMLElement, label: string): void => {
	const table = rect(root.querySelector(".hb-table"));
	const card = rect(root.querySelector(".ali-list-card"));
	expect(table.right, `${label}: table inside the card`).toBeLessThanOrEqual(card.right + 1);
	for (const cell of root.querySelectorAll<HTMLElement>(
		".ali-list-card .hb-table th, .ali-list-card .hb-table td",
	)) {
		const box = cell.getBoundingClientRect();
		expect(cell.scrollWidth, `${label}: ${cell.textContent}`).toBeLessThanOrEqual(cell.clientWidth + 1);
		expect(box.right, `${label}: ${cell.textContent}`).toBeLessThanOrEqual(table.right + 1);
	}
};
const showRadio = (name: string) => page.getByRole("radio", { name, exact: true });

test("the list leads the page: it comes before 'Try a bank line', in the page and in Tab order, and the first rows are on the first screen (F62, R46)", async () => {
	const { root } = await open();
	await ready();
	const headings = [...root.querySelectorAll("h2")].map((h) => h.textContent);
	// The admin's "Tidy up with Bob" section sits between the list and the fold.
	expect(headings).toEqual([W.listHeading, TIDY_WORDS.heading, W.tryHeading]);
	const find = root.querySelector(".ali-list-card .hb-toolbar input");
	const bankLine = root.querySelector(".ali-try input");
	expect(find?.compareDocumentPosition(bankLine ?? root) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
	// The list is where people come to work, so its first rows are on a phone's first screen (390 by 844), above the Try fold.
	const first = rect(rows(root).at(0));
	expect(first.top).toBeLessThan(844 - 100);
	await expect.element(page.getByRole("button", { name: "Edit ATM", exact: true })).toBeInViewport();
	expect(rect(root.querySelector(".ali-try")).top).toBeGreaterThan(rect(rows(root).at(-1)).bottom - 1);
});

test("the toolbar is Find, then Show (All, Needs fixing), then the one Add button; and it is not drawn while the list is empty", async () => {
	const { root } = await open();
	await ready();
	const controls = [...root.querySelectorAll<HTMLElement>(".hb-toolbar input, .hb-toolbar button")].map(
		(el) => `${el.getAttribute("type") ?? ""}:${el.getAttribute("value") ?? el.textContent}`,
	);
	expect(controls).toEqual(["text:", "radio:all", "radio:fixing", `button:${W.add}`]);
	await expect.element(page.getByRole("group", { name: W.showLegend })).toBeVisible();
	await expect.element(showRadio(W.showAll)).toBeChecked();
	expect(page.getByRole("button", { name: W.add }).elements()).toHaveLength(1);
	unmountAll();
	const empty = await open({ aliases: "empty" });
	await ready();
	expect(empty.root.querySelector(".hb-toolbar")).toBeNull();
	// The empty state has the page's one Add button.
	expect(page.getByRole("button", { name: W.add }).elements()).toHaveLength(1);
});

test("empty: says why it is empty, what an alias is for, and has one button that opens the form with focus coming back to it", async () => {
	const { root } = await open({ aliases: "empty" });
	await ready();
	await expect.element(page.getByRole("heading", { level: 3, name: W.emptyTitle })).toBeVisible();
	await expect.element(page.getByText(W.emptyBody)).toBeVisible();
	await addButton().click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.formAddHeading })).toBeVisible();
	await page.getByRole("button", { name: W.cancel }).click();
	await expect.poll(() => document.activeElement).toBe(addButton().element());
	expect(root.querySelector(".hb-empty")).not.toBeNull();
});

test("Show: Needs fixing narrows the rows and the count, and never the whole-list 'need fixing' line", async () => {
	const { root } = await open({ aliases: "problems" });
	await ready();
	await showRadio(W.showFixing).click();
	await expect.poll(() => rows(root).length).toBe(3);
	expect(root.querySelector(".hb-list-count")?.textContent).toBe("Showing 3 of 10.3 need fixing.");
	for (const row of rows(root)) expect(row.querySelector(".ali-problems")).not.toBeNull();
	await showRadio(W.showAll).click();
	await expect.poll(() => rows(root).length).toBe(10);
});

test("'Show the ones that need fixing' links the problem line to the rows", async () => {
	const { root } = await open({ aliases: "problems" });
	await ready();
	await page.getByRole("button", { name: W.showProblems }).click();
	await expect.poll(() => rows(root).length).toBe(3);
	await expect.element(showRadio(W.showFixing)).toBeChecked();
	// Already showing them: the button is not offered again.
	expect(page.getByRole("button", { name: W.showProblems }).elements()).toHaveLength(0);
	unmountAll();
	const fine = await open();
	await ready();
	expect(fine.root.querySelector(".hb-text-button")).toBeNull();
});

test("nothing needs fixing: Show: Needs fixing says so, with a way back to all", async () => {
	const { root } = await open();
	await ready();
	await showRadio(W.showFixing).click();
	await expect.element(page.getByText(W.noneFixing)).toBeVisible();
	expect(rows(root)).toHaveLength(0);
	await page.getByRole("button", { name: W.showAllButton }).click();
	await expect.poll(() => rows(root).length).toBe(7);
	await expect.element(showRadio(W.showAll)).toBeChecked();
});

test("a search that finds nothing says 'No match' and Clear the search brings back every row, also under Needs fixing", async () => {
	const { root } = await open({ aliases: "problems" });
	await ready();
	await showRadio(W.showFixing).click();
	await field(W.filterLabel).fill("zzzz");
	await expect.element(page.getByText(W.noneShown)).toBeVisible();
	await page.getByRole("button", { name: W.clearFilter }).click();
	await expect.poll(() => rows(root).length).toBe(10);
	expect(typed(W.filterLabel).value).toBe("");
	await expect.element(showRadio(W.showAll)).toBeChecked();
});

test("a phone shows one compact row per alias: the Match with its Edit button on the same line, then 'Merchant · Envelope · Owner', then chips", async () => {
	const { root } = await open();
	await ready();
	expect(root.querySelector("table")).toBeNull();
	const crypt = rows(root).at(1);
	expect(crypt?.querySelector(".hb-row-title")?.textContent).toBe("Crypt Card");
	expect(crypt?.querySelector(".hb-row-facts")?.textContent).toBe("Crypt Card · No envelope · Household");
	expect([...(crypt?.querySelectorAll(".hb-chip") ?? [])].map((c) => c.textContent)).toEqual([W.cardTerm]);
	// A plain row has no chip line at all.
	expect(rows(root).at(0)?.querySelector(".hb-row-chips")).toBeNull();
	// One button, Edit, on the title's own line (not a second row of buttons), and the facts under both.
	const edit = crypt?.querySelector("button");
	expect(crypt?.querySelectorAll("button")).toHaveLength(1);
	expect(edit?.textContent).toBe(W.edit);
	expect(edit?.getAttribute("aria-label") ?? edit?.textContent).toContain("Crypt Card");
	const title = rect(crypt?.querySelector(".hb-row-title"));
	expect(rect(edit).top).toBeLessThan(title.bottom);
	expect(rect(edit).left).toBeGreaterThan(title.left);
	expect(rect(crypt?.querySelector(".hb-row-facts")).top).toBeGreaterThanOrEqual(rect(edit).bottom - 1);
	// A plain row is about a line and a half shorter than the card it was (about 170px): under 100px at 390 wide.
	expect(rect(rows(root).at(0)).height).toBeLessThan(100);
	expect(rect(crypt).height).toBeLessThan(130);
});

test("from 56rem the list is a real table: a caption, column headers, the Match as each row's header; and no compact list", async () => {
	const { root } = await wide();
	await expect.element(page.getByRole("table", { name: W.listCaption })).toBeVisible();
	expect(root.querySelector(".hb-rows")).toBeNull();
	expect(
		page
			.getByRole("columnheader")
			.elements()
			.map((el) => el.textContent),
	).toEqual([W.matchTerm, W.merchantTerm, W.envelopeTerm, W.ownerTerm, W.statusTerm, W.actionsHeader]);
	const graveside = page.getByRole("row", { name: /^Graveside Graveside Grocer/ }).element();
	expect(graveside.querySelector("th")?.textContent).toBe("Graveside");
	expect([...graveside.querySelectorAll("td")].map((td) => td.textContent.trim()).slice(0, 4)).toEqual([
		"Graveside Grocer" + "The corner grocer, in person and online.",
		"Groceries",
		"Not set",
		"Wins 2 of 12 recent lines.",
	]);
	// Each row's buttons still name the Match.
	await expect.element(page.getByRole("button", { name: "Edit Graveside", exact: true })).toBeVisible();
	// Edit is the row's one button, whole (its word is never broken in a narrow column); Remove is in the form Edit opens.
	expect(page.getByRole("button", { name: /^Remove / }).elements()).toHaveLength(0);
	const edit = page.getByRole("button", { name: "Edit Graveside", exact: true }).element();
	expect(rect(edit).height).toBeLessThan(60);
	expect(root.querySelectorAll(".ali-list-card tbody tr")).toHaveLength(7);
	// Problems read in words and an icon in the table, too.
	unmountAll();
	const problems = await wide({ aliases: "problems" });
	const fixing = [...problems.root.querySelectorAll(".ali-list-card tbody tr")].filter(
		(tr) => tr.querySelector(".ali-problems") !== null,
	);
	expect(fixing).toHaveLength(3);
	for (const tr of fixing) {
		expect(tr.querySelector(".hb-chip--caution svg[aria-hidden=true]")).not.toBeNull();
		expect(tr.querySelector(".hb-chip--caution")?.textContent).toBe(W.needsFixing);
	}
});

test("from 56rem Edit opens the form in a panel beside the list: the list stays, focus is on the panel's heading, Cancel returns to that row's Edit", async () => {
	const { root } = await wide();
	await page.getByRole("button", { name: "Edit Graveside", exact: true }).click();
	const heading = page.getByRole("heading", { level: 3, name: W.formEditHeading });
	await expect.element(heading).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(heading.element());
	const panel = root.querySelector(".hb-panel");
	expect(panel).not.toBeNull();
	// Beside the list, not under it, and the table is still there.
	expect(rect(panel).left).toBeGreaterThan(rect(root.querySelector(".hb-table")).right - 1);
	expect(rect(panel).top).toBeLessThan(rect(root.querySelector(".hb-table")).bottom);
	expect(rows(root)).toHaveLength(0);
	expect(root.querySelectorAll(".ali-list-card tbody tr")).toHaveLength(7);
	// It is a normal region of the page with a heading, not a dialog.
	expect(root.querySelector("[role=dialog], dialog")).toBeNull();
	expect(panel?.querySelector("form[aria-labelledby]")).not.toBeNull();
	expect(typed(W.matchLabel).value).toBe("Graveside");
	// The row the form is open on says so in words.
	expect(page.getByRole("row", { name: /^Graveside Graveside Grocer/ }).element().textContent).toContain(
		"Editing now",
	);
	// What the row says now, as a summary list under a fold.
	const saved = root.querySelector(".ali-saved");
	expect(saved?.hasAttribute("open")).toBe(false);
	await page.getByText(W.savedNow).click();
	expect([...(saved?.querySelectorAll("dt") ?? [])].map((dt) => dt.textContent)).toEqual([
		W.matchTerm,
		W.merchantTerm,
		W.envelopeTerm,
		W.ownerTerm,
		W.cardTerm,
		W.notesTerm,
		W.recentTerm,
	]);
	await page.getByRole("button", { name: W.cancel }).click();
	await expect.poll(() => root.querySelector(".hb-panel")).toBeNull();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: "Edit Graveside", exact: true }).element());
});

test("from 56rem Add an alias opens the panel with focus on its heading, and the catches panel sits under the form in it", async () => {
	const { root } = await wide();
	await addButton().click();
	const heading = page.getByRole("heading", { level: 3, name: W.formAddHeading });
	await expect.poll(() => document.activeElement).toBe(heading.element());
	await field(W.matchLabel).fill("Graveside");
	await field(W.merchantLabel).fill("Graveside Grocer");
	await expect.poll(() => root.querySelectorAll(".hb-panel .ali-catch").length).toBeGreaterThan(0);
	expect(root.querySelector(".hb-panel .ali-catches")).not.toBeNull();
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
	await page.getByRole("link", { name: "Enter the words the bank shows for this merchant." }).click();
	await expect.poll(() => document.activeElement).toBe(field(W.matchLabel).element());
});

test("the question 'Also apply to N earlier entries?' takes the panel from 56rem, with focus on it, and Back returns to the form", async () => {
	const { root } = await wide();
	await addButton().click();
	await field(W.matchLabel).fill("Cobweb");
	await field(W.merchantLabel).fill("Cobweb Subscription Box");
	await saveButton().click();
	await expect
		.element(page.getByRole("heading", { level: 3, name: "Also apply to 3 earlier entries?" }))
		.toBeVisible();
	expect(root.querySelector(".hb-panel .ali-ask")).not.toBeNull();
	await expect.poll(() => document.activeElement?.classList.contains("ali-ask")).toBe(true);
	await page.getByRole("button", { name: W.backToForm }).click();
	await expect.poll(() => document.activeElement).toBe(saveButton().element());
	expect(typed(W.matchLabel).value).toBe("Cobweb");
});

test("from 56rem Remove is in the panel: it asks there, with focus on 'No, keep it', and the Remove button is the way back", async () => {
	const { root } = await wide();
	await page.getByRole("button", { name: "Edit ATM", exact: true }).click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.formEditHeading })).toBeVisible();
	await page.getByRole("button", { name: "Remove ATM", exact: true }).click();
	const keep = page.getByRole("button", { name: W.noKeep });
	await expect.element(keep).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(keep.element());
	// The question is under the form, in the panel; nothing is drawn under the row in the table.
	expect(root.querySelector("tr.hb-table-extra")).toBeNull();
	const group = root.querySelector(".hb-panel [role=group]");
	expect(group?.getAttribute("aria-label")).toBe("Remove ATM?");
	expect(root.querySelectorAll(".ali-list-card tbody tr")).toHaveLength(7);
	await keep.click();
	await expect.poll(() => root.querySelector(".hb-panel [role=group]")).toBeNull();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: "Remove ATM", exact: true }).element());
	// Yes removes it, closes the panel and says so.
	await page.getByRole("button", { name: "Remove ATM", exact: true }).click();
	await page.getByRole("button", { name: W.yesRemove }).click();
	await expect.element(page.getByText("Removed ATM.")).toBeVisible();
	await expect.poll(() => root.querySelector(".hb-panel")).toBeNull();
	expect(root.querySelectorAll(".ali-list-card tbody tr")).toHaveLength(6);
	expect(document.activeElement).toBe(statusBox(root));
});

test("the panel and the cover follow the width: an open form moves from beside the list to in place of it on a phone and keeps what was typed", async () => {
	const { root } = await wide();
	await addButton().click();
	await field(W.matchLabel).fill("Cobweb");
	await page.viewport(390, 844);
	// On a phone the form is in place of the list: the cover, not the panel beside a table.
	await expect.poll(() => root.querySelector(".ali-cover .ali-editor")).not.toBeNull();
	expect(root.querySelector(".hb-split--open")).toBeNull();
	expect(root.querySelector(".hb-table")).toBeNull();
	expect(typed(W.matchLabel).value).toBe("Cobweb");
	await page.viewport(1280, 900);
	await expect.poll(() => root.querySelector(".hb-split--open .hb-panel .ali-editor")).not.toBeNull();
	expect(typed(W.matchLabel).value).toBe("Cobweb");
});

test("on a phone the form takes the whole screen in place of the list: focus on its heading, the list hidden, Back to the list and Cancel both return to the row's Edit", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: "Edit Graveside", exact: true }).click();
	const heading = page.getByRole("heading", { level: 2, name: W.formEditHeading });
	await expect.element(heading).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(heading.element());
	const cover = root.querySelector(".ali-cover");
	expect(cover).not.toBeNull();
	expect(cover?.querySelector("form[aria-labelledby]")).not.toBeNull();
	// The list, the intro and the Try fold are out of the screen (and out of the reading order), not gone.
	expect(root.querySelector<HTMLElement>(".ali-main")?.hidden).toBe(true);
	expect(root.querySelector<HTMLElement>(".ali-list-card")?.checkVisibility()).toBe(false);
	expect(page.getByRole("button", { name: /^Edit / }).elements()).toHaveLength(0);
	// It sits right under the page title, with a Back button before it.
	expect(rect(heading.element()).top).toBeLessThan(rect(root.querySelector(".ali-cover")).top + 120);
	await expect.element(page.getByRole("button", { name: W.backToList })).toBeVisible();
	// Back to the list: the list again, focus on that row's Edit.
	await page.getByRole("button", { name: W.backToList }).click();
	await expect.poll(() => root.querySelector(".ali-cover")).toBeNull();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: "Edit Graveside", exact: true }).element());
	expect(root.querySelector<HTMLElement>(".ali-main")?.hidden).toBe(false);
	// Cancel does the same.
	await page.getByRole("button", { name: "Edit Graveside", exact: true }).click();
	await page.getByRole("button", { name: W.cancel }).click();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("button", { name: "Edit Graveside", exact: true }).element());
});

test("on a phone Add an alias covers the list too, and Cancel puts focus back on Add an alias", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	expect(document.activeElement).toBe(formHeading());
	expect(root.querySelector(".ali-cover")).not.toBeNull();
	await page.getByRole("button", { name: W.backToList }).click();
	await expect.poll(() => document.activeElement).toBe(addButton().element());
});

test("what was typed in Find and Try a bank line is still there after the phone's form covers the list and goes back", async () => {
	const { root } = await open();
	await ready();
	await field(W.filterLabel).fill("grave");
	await expect.poll(() => rowTitles(root)).toEqual(["Graveside", "Graveside Fuel"]);
	await openTry();
	await tryLineBox().fill("Online transfer to mortgage escrow");
	await page.getByRole("button", { name: W.tryButton }).click();
	await expect.poll(() => tryResult(root)).toContain("A money movement");
	await page.getByRole("button", { name: "Edit Graveside Fuel", exact: true }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.formEditHeading })).toBeVisible();
	await page.getByRole("button", { name: W.backToList }).click();
	await expect.poll(() => root.querySelector(".ali-cover")).toBeNull();
	expect(typed(W.filterLabel).value).toBe("grave");
	expect(rowTitles(root)).toEqual(["Graveside", "Graveside Fuel"]);
	expect(root.querySelector<HTMLDetailsElement>(".ali-try-fold")?.open).toBe(true);
	expect(typed(W.tryLabel).value).toBe("Online transfer to mortgage escrow");
	expect(tryResult(root)).toContain("A money movement");
});

test("the Try fold stays open when the typed line is cleared (the person owns the fold after it first draws)", async () => {
	const { root } = await open();
	await ready();
	await openTry();
	await tryLineBox().fill("Online transfer to mortgage escrow");
	await tryLineBox().fill("");
	await expect.element(tryLineBox()).toBeVisible();
	expect(root.querySelector<HTMLDetailsElement>(".ali-try-fold")?.open).toBe(true);
});

test("a search that hides the open row on a wide screen leaves its Remove and 'Saved now' in the form (they come from the whole table)", async () => {
	const { root } = await wide();
	await page.getByRole("button", { name: "Edit Graveside", exact: true }).click();
	await expect.element(page.getByRole("button", { name: "Remove Graveside", exact: true })).toBeVisible();
	await field(W.filterLabel).fill("atm");
	await expect.poll(() => root.querySelectorAll(".ali-list-card tbody tr").length).toBe(1);
	await expect.element(page.getByRole("button", { name: "Remove Graveside", exact: true })).toBeVisible();
	await expect.element(page.getByText(W.savedNow)).toBeVisible();
});

test("from 56rem to 70rem the form sits under the table, so six columns keep the width; from 70rem it is beside it: no clipped cells and no sideways scroll", async () => {
	const { root } = await open({ aliases: "problems" });
	for (const width of [896, 900, 1000, 1119, 1120, 1183, 1184, 1280, 1359, 1360, 1440]) {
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
		// The table fits its own scroll region too: nobody has to scroll sideways to reach a column.
		const wrap = root.querySelector<HTMLElement>(".hb-table-wrap");
		expect(wrap?.scrollWidth, `${label}: table inside its region`).toBeLessThanOrEqual(
			wrap?.clientWidth ?? 0,
		);
		const panel = rect(root.querySelector(".hb-panel"));
		const list = rect(root.querySelector(".hb-table"));
		if (!besideAt(width)) {
			expect(panel.top, `${label}: panel under the table`).toBeGreaterThan(list.bottom - 1);
			// The table keeps (nearly) the whole card.
			expect(list.width, label).toBeGreaterThan(width - 160);
		} else {
			expect(panel.left, `${label}: panel beside the table`).toBeGreaterThan(list.right - 1);
			expect(list.width, label).toBeGreaterThan(640);
		}
		await page.getByRole("button", { name: W.cancel }).click();
		await expect.poll(() => root.querySelector(".hb-panel")).toBeNull();
	}
});

test("the precedence is written in words under the list, in the Try a bank line fold: longest wins, a money movement beats an alias, a tie guesses nothing", async () => {
	await open();
	await ready();
	await openTry();
	await expect.element(page.getByText(W.howRead)).toBeVisible();
	expect(W.howRead).toContain("longest");
	expect(W.howRead).toContain("money movement always beats an alias");
	expect(W.howRead).toContain("nothing is guessed");
});

// Setting the root font size does not move the rem breakpoints (a real text zoom does: at 200% a 1280px window is a phone's layout), so
// this is harder than a real 200%; the widths where the wide layout really starts are in the 56rem to 70rem test above.
test("a wide screen needs no sideways scrolling with the panel open, also with the root text size doubled", async () => {
	for (const fontSize of ["16px", "32px"]) {
		document.documentElement.style.fontSize = fontSize;
		try {
			const { root } = await wide({ aliases: "problems" });
			await page.getByRole("button", { name: "Edit Graveside", exact: true }).click();
			await flush();
			expect(document.documentElement.scrollWidth, fontSize).toBeLessThanOrEqual(
				document.documentElement.clientWidth,
			);
			root.remove();
		} finally {
			document.documentElement.style.fontSize = "";
		}
	}
});

// ---------------------------------------------------------------------------------------------------------------
// Review pass: focus after a button goes away, Cancel with the row hidden, wording, layout flips

const focusedRadio = (): string | null => {
	const el = document.activeElement;
	return el instanceof HTMLInputElement && el.type === "radio" ? `${el.value}:${String(el.checked)}` : null;
};

test("'Show the ones that need fixing' sends focus to the Show choice it just set, so it is not lost when the button goes", async () => {
	await open({ aliases: "problems" });
	await ready();
	await page.getByRole("button", { name: W.showProblems }).click();
	await expect.poll(focusedRadio).toBe("fixing:true");
	expect(document.activeElement).toBe(showRadio(W.showFixing).element());
});

test("'Clear the search' sends focus to the Find field, which is empty again", async () => {
	await open();
	await ready();
	await field(W.filterLabel).fill("zzzz");
	await page.getByRole("button", { name: W.clearFilter }).click();
	await expect.poll(() => document.activeElement).toBe(field(W.filterLabel).element());
	expect(typed(W.filterLabel).value).toBe("");
});

test("'Show all' (nothing needs fixing) sends focus to the checked Show choice", async () => {
	await open();
	await ready();
	await showRadio(W.showFixing).click();
	await page.getByRole("button", { name: W.showAllButton }).click();
	await expect.poll(focusedRadio).toBe("all:true");
});

test("with a search on, nothing-needs-fixing says it is about the ones that match, and 'Show all that match' keeps the search", async () => {
	const { root } = await open();
	await ready();
	await field(W.filterLabel).fill("fuel");
	await showRadio(W.showFixing).click();
	await expect.element(page.getByText(W.noneFixingMatching)).toBeVisible();
	expect(page.getByText(W.noneFixing, { exact: true }).elements()).toHaveLength(0);
	expect(page.getByRole("button", { name: W.showAllButton, exact: true }).elements()).toHaveLength(0);
	await page.getByRole("button", { name: W.showAllMatching }).click();
	await expect.poll(() => rowTitles(root)).toEqual(["Graveside Fuel"]);
	expect(typed(W.filterLabel).value).toBe("fuel");
	await expect.element(showRadio(W.showAll)).toBeChecked();
	await expect.poll(focusedRadio).toBe("all:true");
});

test("from 56rem Cancel with the row hidden also lands on the Find field", async () => {
	const { root } = await wide();
	await page.getByRole("button", { name: "Edit Graveside", exact: true }).click();
	await expect.poll(() => root.querySelector(".hb-panel")).not.toBeNull();
	await field(W.filterLabel).fill("atm");
	await expect.poll(() => root.querySelectorAll(".ali-list-card tbody tr").length).toBe(1);
	await page.getByRole("button", { name: W.cancel }).click();
	await expect.poll(() => document.activeElement).toBe(field(W.filterLabel).element());
});

test("the empty state's Add goes while the form is open (it would only start it over) and comes back with Cancel, focused", async () => {
	const { root } = await open({ aliases: "empty" });
	await ready();
	await addButton().click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.formAddHeading })).toBeVisible();
	expect(page.getByRole("button", { name: W.add }).elements()).toHaveLength(0);
	expect(root.querySelector(".hb-empty h3")?.textContent).toBe(W.emptyTitle);
	await field(W.matchLabel).fill("Cobweb");
	await page.getByRole("button", { name: W.cancel }).click();
	await expect.poll(() => document.activeElement).toBe(addButton().element());
});

test("a row's heading: a compact row's Match is a level-3 heading, so heading navigation still lists the aliases", async () => {
	await open();
	await ready();
	const names = page
		.getByRole("heading", { level: 3 })
		.elements()
		.map((el) => el.textContent);
	expect(names).toEqual([
		"ATM",
		"Crypt Card",
		"Graveside",
		"Graveside Fuel",
		"Hemlock & Co",
		"Model Rail",
		"Ravens Roost",
	]);
});

test("the table is named just 'Aliases'", async () => {
	await wide();
	await expect.element(page.getByRole("table", { name: "Aliases", exact: true })).toBeVisible();
});

test("changing from one row's form to another's starts a fresh form: the 'Saved now' fold is shut again", async () => {
	const { root } = await wide();
	await page.getByRole("button", { name: "Edit Graveside", exact: true }).click();
	await page.getByText(W.savedNow).click();
	expect(root.querySelector(".ali-saved")?.hasAttribute("open")).toBe(true);
	await page.getByRole("button", { name: "Edit ATM", exact: true }).click();
	await expect.poll(() => typed(W.matchLabel).value).toBe("ATM");
	expect(root.querySelector(".ali-saved")?.hasAttribute("open")).toBe(false);
});

test("the error summary's links point at their fields (href) and its name says how many need fixing", async () => {
	const { root } = await open();
	await ready();
	await openAdd();
	await saveButton().click();
	await expect.poll(() => document.activeElement?.classList.contains("hb-error-summary")).toBe(true);
	const group = page.getByRole("group", { name: /^There is a problem 2 fields need fixing\./ });
	await expect.element(group).toBeVisible();
	for (const link of root.querySelectorAll<HTMLAnchorElement>(".hb-error-summary a")) {
		const id = link.getAttribute("href")?.slice(1) ?? "";
		expect(id.length, link.textContent).toBeGreaterThan(0);
		expect(document.getElementById(id)?.matches("input, select"), link.textContent).toBe(true);
	}
});

test("when the width crosses 56rem with the form open, focus follows it: to the panel's heading wide, to the cover's heading on a phone", async () => {
	const { root } = await wide();
	await addButton().click();
	const heading = page.getByRole("heading", { level: 3, name: W.formAddHeading });
	await expect.poll(() => document.activeElement).toBe(heading.element());
	await page.viewport(390, 844);
	await expect.poll(() => root.querySelector(".hb-split--open")).toBeNull();
	const phoneHeading = page.getByRole("heading", { level: 2, name: W.formAddHeading });
	await expect.poll(() => document.activeElement).toBe(phoneHeading.element());
	await page.viewport(1280, 900);
	await expect.poll(() => root.querySelector(".hb-split--open .hb-panel .ali-editor")).not.toBeNull();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("heading", { level: 3, name: W.formAddHeading }).element());
});

test("when the width crosses 56rem, focus that was elsewhere (on the Find field) stays there wide; on a phone, where the form covers Find, it goes to the form's heading", async () => {
	const { root } = await wide();
	await addButton().click();
	await field(W.filterLabel).click();
	expect(document.activeElement).toBe(field(W.filterLabel).element());
	await page.viewport(390, 844);
	await expect.poll(() => root.querySelector(".hb-split--open")).toBeNull();
	await expect
		.poll(() => document.activeElement)
		.toBe(page.getByRole("heading", { level: 2, name: W.formAddHeading }).element());
});

// ---------------------------------------------------------------------------------------------------------------
// One alias per place (MR-200): rows that already share a name

const withTwin = (source: DataSource): DataSource =>
	new Proxy(source, {
		get(target, key, receiver) {
			if (key === "aliasesSnapshot") {
				return async () => {
					const snapshot = await target.aliasesSnapshot();
					return {
						...snapshot,
						aliases: [
							...snapshot.aliases,
							{ id: "twin-1", match: "Hemlock Cafe", merchant: "hemlock & co", notes: "" },
						],
					};
				};
			}
			return Reflect.get(target, key, receiver) as unknown;
		},
	});

test("two rows with one name both say Needs fixing and why, and each offers to merge them; the button opens the merge on those two", async () => {
	const { root } = await open({}, withTwin);
	await ready();
	const fixing = rows(root).filter((r) => r.textContent.includes(W.needsFixing));
	expect(fixing.map((r) => r.querySelector(".hb-row-title")?.textContent).sort()).toEqual([
		"Hemlock & Co",
		"Hemlock Cafe",
	]);
	for (const row of fixing) expect(row.textContent).toContain("is also called");
	const buttons = page.getByRole("button", { name: /^Merge the 2 aliases called/ });
	expect(buttons.elements().length).toBe(2);
	// The accessible name holds the visible words and says which row it is on.
	const names = buttons.elements().map((b) => b.getAttribute("aria-label") ?? b.textContent);
	expect(new Set(names).size).toBe(2);
	await userEvent.click(page.getByRole("button", { name: /^Merge the 2 aliases called.*Hemlock Cafe/ }));
	await expect.element(page.getByRole("heading", { name: W.mergeHeading(2) })).toBeVisible();
	// In merge mode the rows have boxes and the buttons are gone (the panel is the way on).
	expect(page.getByRole("button", { name: /^Merge the 2 aliases called/ }).elements().length).toBe(0);
});
