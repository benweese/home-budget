import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { partnerHome } from "@home-budget/core";
import { demoNow } from "@home-budget/mocks";
import { DataSourceError } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { MoveMoneyView, type MoveMoneyViewProps } from "../../src/pages/spend/MoveMoney.tsx";
import { SpendPage } from "../../src/pages/spend/SpendPage.tsx";
import { mount } from "./render.tsx";

async function open(options: MockOptions = {}) {
	const source = createMockDataSource(options);
	return openWith(source);
}

async function openWith(source: ReturnType<typeof createMockDataSource>) {
	const root = mount(<SpendPage source={source} />);
	await expect.element(page.getByRole("heading", { level: 2, name: "Move money" })).toBeVisible();
	return { root, source };
}

const card = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".spend-move");
	if (found === null) throw new Error("no Move money card");
	return found;
};
const status = (root: HTMLElement): HTMLElement => {
	const found = card(root).querySelector<HTMLElement>("[role=status]");
	if (found === null) throw new Error("no status box");
	return found;
};
const optionTexts = (select: Element): string[] =>
	[...select.querySelectorAll<HTMLOptionElement>("option")].map((o) => o.text);

const from = () => page.getByLabelText("From envelope");
const to = () => page.getByLabelText("To envelope");
const amount = () => page.getByLabelText("How much to move?");
const press = () => page.getByRole("button", { name: "Move money" });

async function fillMove(fromId: string, toId: string, text: string) {
	await userEvent.selectOptions(from(), fromId);
	await userEvent.selectOptions(to(), toId);
	await amount().fill(text);
}

// ---------------------------------------------------------------------------------------------------------------
// The empty form

test("empty form: labelled native fields, what each envelope has left, this week, and a 44px button", async () => {
	const { root } = await open();
	await expect.element(page.getByText(/^Take money from one envelope and put it in another\./)).toBeVisible();
	expect(card(root).textContent).toContain("for this week only (Tue, Dec 1 to Mon, Dec 7)");
	expect(from().element().tagName).toBe("SELECT");
	expect(to().element().tagName).toBe("SELECT");
	expect(optionTexts(from().element())).toEqual([
		"Pick one",
		"Groceries, $127.60 left",
		"Shopping, $58.00 left",
		"Eating out, $48.50 left",
	]);
	expect(optionTexts(to().element())).toEqual(["Pick one", "Groceries", "Shopping", "Eating out"]);
	await expect.element(amount()).toHaveAttribute("inputmode", "decimal");
	await expect.element(amount()).toHaveAccessibleDescription("Dollars and cents, like 12.50.");
	expect(status(root).textContent).toBe("");
	const size = press().element().getBoundingClientRect();
	expect(size.height).toBeGreaterThanOrEqual(44);
	expect(card(root).querySelectorAll("[aria-invalid]")).toHaveLength(0);
});

test("the Add-it form's Amount field is still the only one called Amount", async () => {
	await open();
	await expect.element(page.getByLabelText("Amount")).toBeVisible();
});

test("another person's private envelope is never offered", async () => {
	const member = await open({ scenario: "recent" });
	expect(optionTexts(from().element()).join("|")).not.toMatch(/Private|train set/);
	expect(optionTexts(to().element())).toEqual(["Pick one", "Groceries", "Shopping", "Eating out"]);
	member.root.remove();
});

test("a custom envelope is not offered, even the admin's own private one: moves are for the weekly envelopes", async () => {
	await open({ scenario: "recent", as: "admin" });
	expect(optionTexts(to().element())).toEqual(["Pick one", "Groceries", "Shopping", "Eating out"]);
});

test("with fewer than two envelopes to move between, it says so instead of a form", async () => {
	const home = partnerHome(await createMockDataSource({ scenario: "empty" }).partnerSnapshot(), demoNow);
	const root = mount(
		<MoveMoneyView
			{...baseProps(home.moveForm)}
			form={{ ...home.moveForm, options: home.moveForm.options.slice(0, 1) }}
		/>,
	);
	await expect
		.element(page.getByText(/^Moving money needs at least two weekly envelopes you can use\./))
		.toBeVisible();
	expect(root.querySelector("form")).toBeNull();
	expect(root.querySelector("select")).toBeNull();
	expect(root.textContent).toContain("Ask Gomez to set them up.");
});

test("with fewer than two envelopes, the admin is not told to ask themselves", async () => {
	const home = partnerHome(await createMockDataSource({ scenario: "empty" }).partnerSnapshot(), demoNow);
	const root = mount(
		<MoveMoneyView
			{...baseProps(home.moveForm)}
			askAdmin={undefined}
			form={{ ...home.moveForm, options: [] }}
		/>,
	);
	await expect
		.element(page.getByText("Moving money needs at least two weekly envelopes you can use."))
		.toBeVisible();
	expect(root.textContent).not.toContain("Ask");
});

test("the form is named by its heading, like the other cards", async () => {
	await open();
	await expect.element(page.getByRole("form", { name: "Move money" })).toBeVisible();
});

test("stale numbers beside a field to fix: the status box is on the page (not hidden) before, holds the words after, and focus stays on the field", async () => {
	const { root } = await open({ scenario: "stale" });
	const box = status(root);
	// Empty, but still in the accessibility tree: zero height, not display: none.
	expect(getComputedStyle(box).display).not.toBe("none");
	expect(box.getBoundingClientRect().height).toBe(0);
	await press().click();
	await expect.element(page.getByText("Numbers may be out of date, so nothing was moved.")).toBeVisible();
	expect(status(root)).toBe(box);
	expect(box.textContent).toContain("Numbers may be out of date, so nothing was moved.");
	expect(document.activeElement).toBe(from().element());
});

// ---------------------------------------------------------------------------------------------------------------
// Bad input: each kind is said on its field, nothing is written, focus goes to the field

test("nothing picked: each missing field says so, and focus goes to From", async () => {
	const { root, source } = await open();
	await press().click();
	await expect.element(page.getByText("Pick the envelope to take it from.")).toBeVisible();
	await expect.element(page.getByText("Pick the envelope to put it in.")).toBeVisible();
	await expect.element(page.getByText("Enter an amount in dollars and cents, like 12.50.")).toBeVisible();
	await expect.element(from()).toHaveAttribute("aria-invalid", "true");
	await expect.element(from()).toHaveAccessibleDescription("Pick the envelope to take it from.");
	expect(document.activeElement).toBe(from().element());
	expect(source.moves()).toEqual([]);
	expect(status(root).textContent).toBe("");
});

test("the same envelope twice: To says to pick a different one, and has focus", async () => {
	const { source } = await open();
	await fillMove("shopping", "shopping", "5");
	await press().click();
	await expect.element(page.getByText("Pick a different envelope to put it in.")).toBeVisible();
	await expect.element(to()).toHaveAttribute("aria-invalid", "true");
	expect(document.activeElement).toBe(to().element());
	expect(source.moves()).toEqual([]);
});

test("a zero amount, and one that can't be read: the amount field says what to type, and has focus", async () => {
	const { source } = await open();
	await fillMove("shopping", "groceries", "0");
	await press().click();
	await expect.element(page.getByText("Enter an amount more than $0.")).toBeVisible();
	expect(document.activeElement).toBe(amount().element());
	await amount().fill("-5");
	await press().click();
	await expect.element(page.getByText("Enter an amount in dollars and cents, like 12.50.")).toBeVisible();
	await expect
		.element(amount())
		.toHaveAccessibleDescription(
			"Dollars and cents, like 12.50. Enter an amount in dollars and cents, like 12.50.",
		);
	expect(source.moves()).toEqual([]);
});

test("more than From has left: the amount field says how much it has", async () => {
	const { source } = await open();
	await fillMove("shopping", "groceries", "58.01");
	await press().click();
	await expect.element(page.getByText("Shopping only has $58.00 left.")).toBeVisible();
	expect(document.activeElement).toBe(amount().element());
	expect(source.moves()).toEqual([]);
	// Exactly what's left is fine.
	await amount().fill("58");
	await press().click();
	await expect.element(page.getByText("Moved $58.00 from Shopping to Groceries.")).toBeVisible();
});

test("an over-spent From has nothing left to give", async () => {
	await open({ scenario: "over" });
	await fillMove("groceries", "shopping", "1");
	await press().click();
	await expect.element(page.getByText(/^Groceries has nothing left this week\./)).toBeVisible();
});

test("typing in a field clears its error", async () => {
	await open();
	await press().click();
	await userEvent.selectOptions(from(), "shopping");
	await expect.element(page.getByText("Pick the envelope to take it from.")).not.toBeInTheDocument();
	await expect.element(from()).not.toHaveAttribute("aria-invalid");
	await expect.element(page.getByText("Pick the envelope to put it in.")).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------
// It works

test("works: the status box exists before its words, then says what moved and takes focus; the cards change", async () => {
	const { root, source } = await open();
	// The envelope cards load folded on a phone: open them (the page's own toggle) so their numbers can be read.
	const toggle = page.getByRole("button", { name: "Envelopes this week" });
	await toggle.click();
	await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
	const box = status(root);
	expect(box.textContent).toBe("");
	await fillMove("shopping", "eatingout", "10");
	await press().click();
	await expect.element(page.getByText("Moved $10.00 from Shopping to Eating out.")).toBeVisible();
	// The same element, now with words in it, and the keyboard is there.
	expect(status(root)).toBe(box);
	expect(document.activeElement).toBe(box);
	expect(box.getAttribute("role")).toBe("status");
	// The form is clean for the next move.
	await expect.element(from()).toHaveValue("");
	await expect.element(amount()).toHaveValue("");
	// The cards read again: Shopping has $10 less, Eating out $10 more.
	await expect.element(page.getByText("$48.00 left")).toBeVisible();
	await expect.element(page.getByText("$58.50 left")).toBeVisible();
	expect(source.moves()).toHaveLength(1);
	expect(source.moves().at(0)).toMatchObject({
		madeOn: "2026-12-03",
		periodStart: "2026-12-01",
		by: "morticia",
	});
});

test("works for the admin too, and the dollars-and-cents amount is read as typed", async () => {
	const { source } = await open({ as: "admin" });
	await fillMove("groceries", "shopping", "$12.5");
	await press().click();
	await expect.element(page.getByText("Moved $12.50 from Groceries to Shopping.")).toBeVisible();
	expect(source.moves().at(0)?.by).toBe("gomez");
});

test("a move does not appear in Recently added (it is not an entry)", async () => {
	const { root } = await open();
	const before = root.querySelectorAll(".spend-recent-row").length;
	await fillMove("shopping", "eatingout", "10");
	await press().click();
	await expect.element(page.getByText("Moved $10.00 from Shopping to Eating out.")).toBeVisible();
	expect(root.querySelectorAll(".spend-recent-row")).toHaveLength(before);
});

// ---------------------------------------------------------------------------------------------------------------
// Refused, stale, error, loading

test("stale numbers: refused in words before anything is sent, with focus in the status box", async () => {
	const { root, source } = await open({ scenario: "stale" });
	await fillMove("shopping", "eatingout", "1");
	await press().click();
	await expect.element(page.getByText("Couldn't move that")).toBeVisible();
	await expect.element(page.getByText("Numbers may be out of date, so nothing was moved.")).toBeVisible();
	expect(document.activeElement).toBe(status(root));
	expect(source.moves()).toEqual([]);
});

test("refused by the server: its words are shown, what she typed stays, focus is in the status box", async () => {
	const mock = createMockDataSource();
	const refuse = vi.fn(() =>
		Promise.resolve({ kind: "problem" as const, problems: ["Shopping doesn't have that much left."] }),
	);
	const { root } = await openWith({ ...mock, moveBetweenEnvelopes: refuse });
	await fillMove("shopping", "eatingout", "10");
	await press().click();
	await expect.element(page.getByText("Couldn't move that")).toBeVisible();
	await expect.element(page.getByText("Shopping doesn't have that much left.")).toBeVisible();
	expect(document.activeElement).toBe(status(root));
	await expect.element(amount()).toHaveValue("10");
	expect(refuse).toHaveBeenCalledOnce();
});

test("an unreachable server: says nothing was moved and to try again; the form keeps what she typed", async () => {
	const mock = createMockDataSource();
	const { root } = await openWith({
		...mock,
		moveBetweenEnvelopes: () => Promise.reject(new DataSourceError("")),
	});
	await fillMove("shopping", "eatingout", "10");
	await press().click();
	await expect
		.element(page.getByText("Couldn't reach the server, so nothing was moved. Try again."))
		.toBeVisible();
	expect(document.activeElement).toBe(status(root));
	await expect.element(amount()).toHaveValue("10");
	await expect.element(press()).toBeVisible();
});

test("while a move is on its way the button says so and presses do nothing", async () => {
	const home = partnerHome(await createMockDataSource().partnerSnapshot(), demoNow);
	const onSubmit = vi.fn();
	mount(<MoveMoneyView {...baseProps(home.moveForm)} busy={true} onSubmit={onSubmit} />);
	const button = page.getByRole("button", { name: "Moving money" });
	await expect.element(button).toHaveAttribute("aria-disabled", "true");
	await expect.element(button).toHaveTextContent("Moving…");
	button.element().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
	expect(onSubmit).not.toHaveBeenCalled();
});

test("the page while loading or after a failed read has no move form", async () => {
	const loading = mount(<SpendPage source={createMockDataSource({ scenario: "loading" })} />);
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(loading.querySelector(".spend-move")).toBeNull();
	const failed = mount(<SpendPage source={createMockDataSource({ scenario: "error" })} />);
	await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
	expect(failed.querySelector(".spend-move")).toBeNull();
});

// ---------------------------------------------------------------------------------------------------------------
// Keyboard and the pure view

test("Enter in the amount field submits the form", async () => {
	const { source } = await open();
	await fillMove("shopping", "groceries", "3");
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByText("Moved $3.00 from Shopping to Groceries.")).toBeVisible();
	expect(source.moves()).toHaveLength(1);
});

test("the pure view shows every field error at once, each linked to its field", async () => {
	const home = partnerHome(await createMockDataSource().partnerSnapshot(), demoNow);
	mount(
		<MoveMoneyView
			{...baseProps(home.moveForm)}
			errors={{ from: "F problem.", to: "T problem.", amount: "A problem." }}
			focus={{ field: "to", seq: 1 }}
		/>,
	);
	await expect.element(from()).toHaveAccessibleDescription("F problem.");
	await expect.element(to()).toHaveAccessibleDescription("T problem.");
	await expect.element(amount()).toHaveAccessibleDescription("Dollars and cents, like 12.50. A problem.");
	expect(document.activeElement).toBe(to().element());
});

function baseProps(form: MoveMoneyViewProps["form"]): MoveMoneyViewProps {
	return {
		form,
		askAdmin: "Gomez",
		from: "",
		to: "",
		amount: "",
		errors: {},
		busy: false,
		notice: undefined,
		noticeSeq: 0,
		focus: undefined,
		onFrom: () => undefined,
		onTo: () => undefined,
		onAmount: () => undefined,
		onSubmit: () => undefined,
	};
}
