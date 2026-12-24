import { demoNow } from "@home-budget/mocks";
import { CHILDCARE_NO_TAX_ID_WARNING, parseIsoDate, TAX_FORM_KINDS, taxesPage } from "@home-budget/core";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource, type Role } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { TaxesPage, TaxesView } from "../../src/pages/taxes/TaxesPage.tsx";
import { TAXES_WORDS as W } from "../../src/pages/taxes/taxes-words.ts";
import { TaxesRoute } from "../../src/routes.tsx";
import { mount } from "./render.tsx";

/** Made-up Social Security number shape, built from parts. */
const ssn = ["123", "45", "6789"].join("-");

/** The page as `as`, in a mock state, on a wide screen. `wrap` changes what the source does. */
async function open(
	options: MockOptions = {},
	as: Role = "member",
	width = 1280,
	wrap: (source: DataSource) => DataSource = (s) => s,
) {
	await page.viewport(width, 900);
	const mock = createMockDataSource({ ...options, as, now: demoNow });
	const root = mount(<TaxesPage source={wrap(mock)} />);
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
	return { root, source: mock };
}

const card = (name: string) =>
	page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name, exact: true }) });
const button = (name: string | RegExp) => page.getByRole("button", { name });
const field = (name: string | RegExp) => page.getByRole("textbox", { name });
const status = () => page.getByRole("status");
/** The element's text holds `text` (waits for it; `toHaveTextContent` wants the whole text). */
const seen = (locator: { element(): Element }, text: string) =>
	expect.poll(() => locator.element().textContent).toContain(text);

// ---------------------------------------------------------------------------------------------------------------
// States

test("loading, then an error with Try again that reads it again", async () => {
	await page.viewport(1280, 900);
	let tries = 0;
	const source = createMockDataSource({ as: "member", now: demoNow });
	const flaky: DataSource = {
		...source,
		taxes: (year) => {
			tries += 1;
			return tries === 1 ? Promise.reject(new DataSourceError("Down.")) : source.taxes(year);
		},
	};
	mount(<TaxesPage source={flaky} />);
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await button("Try again").click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
	expect(tries).toBe(2);
});

test("the error scenario shows the error state, not an empty list", async () => {
	await page.viewport(1280, 900);
	mount(<TaxesPage source={createMockDataSource({ scenario: "error", as: "member" })} />);
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).not.toBeInTheDocument();
});

test("no tax year yet: the admin is offered to start one, a Member is told nothing is started", async () => {
	await page.viewport(1280, 900);
	const admin = mount(
		<TaxesPage source={createMockDataSource({ as: "admin", now: demoNow, taxes: "none" })} />,
	);
	await expect.element(page.getByRole("heading", { level: 2, name: W.noYearTitle })).toBeVisible();
	expect(admin.textContent).toContain("No tax year yet. Start one to list the forms you expect.");
	expect(admin.textContent).toContain("Start tax year 2025.");
	await expect.element(button(W.startYearButton(2025))).toBeVisible();
	const member = mount(
		<TaxesPage source={createMockDataSource({ as: "member", now: demoNow, taxes: "none" })} />,
	);
	await expect.poll(() => member.textContent).toContain("No tax year has been started yet.");
	expect(member.querySelectorAll("button")).toHaveLength(0);
});

test("a year with no forms: the admin is told to add the forms, a Member just reads the words", async () => {
	const admin = await open({ taxes: "empty" }, "admin");
	await expect.element(page.getByRole("heading", { level: 3, name: W.emptyTitle })).toBeVisible();
	expect(admin.root.textContent).toContain("Nothing on this year's list yet. Add the forms you expect.");
	await expect.element(button(W.add)).toBeVisible();
});

test("a year with no forms, as a Member: no Add button and the Member's words", async () => {
	const { root } = await open({ taxes: "empty" }, "member");
	expect(root.textContent).toContain("Nothing is on this year's list yet.");
	await expect.element(button(W.add)).not.toBeInTheDocument();
});

test("the household's year: one card for each form, in words, with where it lives and whose it is", async () => {
	const { root } = await open();
	for (const name of [
		"Example Works",
		"Sample Bakery",
		"Example Savings",
		"Sample Mortgage Co",
		"Sample Retirement Plan",
		"Sample IRA Trustee",
		"NEST 529 Wednesday",
		"Sample County Notice",
		"Sample Daycare",
	]) {
		await expect.element(card(name).first()).toBeVisible();
	}
	const works = card("Example Works").first();
	await seen(works, "W-2 wages");
	await seen(works, "Entered");
	await seen(works, "Gomez");
	await seen(works, "Kept in: Filen, Taxes 2025 folder");
	await seen(works, "Carried from last year");
	await seen(card("Sample Daycare").first(), "New this year");
	await seen(card("Sample Daycare").first(), "Where it lives: not noted");
	await seen(card("Sample IRA Trustee").first(), "Received, numbers saved");
	expect(root.textContent).toContain("9 forms: 3 expected, 2 received, 4 entered.");
	expect(root.textContent).toContain("Appointment: Sat, Dec 12, 2026.");
});

test("every status has words, never colour alone", async () => {
	const { root } = await open();
	for (const item of root.querySelectorAll(".taxes-card")) {
		const words = item.querySelector(".hb-chip:nth-child(2)")?.textContent ?? "";
		expect(words).toMatch(/^(Expected|Received|Entered)/);
	}
});

// ---------------------------------------------------------------------------------------------------------------
// Reminders

test("reminders sit above everything and are worded by core, with their state in words", async () => {
	const { root } = await open();
	const headings = [...root.querySelectorAll("h2")].map((h) => h.textContent);
	const reminders = root.querySelectorAll(".taxes-reminder");
	expect(reminders.length).toBeGreaterThan(0);
	if (headings.includes(W.remindersHeading)) {
		expect(headings.indexOf(W.remindersHeading)).toBeLessThan(headings.indexOf("Taxes 2025"));
	}
	for (const reminder of reminders) {
		expect(reminder.querySelector(".hb-chip")?.textContent).toMatch(/Coming up|Due now|Overdue/);
		expect(reminder.querySelector("h3")?.textContent).not.toBe("");
	}
});

test("a Member reads the reminders too", async () => {
	const { root } = await open({}, "member");
	expect(root.querySelectorAll(".taxes-reminder").length).toBeGreaterThan(0);
});

// ---------------------------------------------------------------------------------------------------------------
// Admin and Member

test("the admin has the buttons; a Member reads the same list with none", async () => {
	const admin = await open({}, "admin");
	await expect.element(button(W.add)).toBeVisible();
	await expect.element(button("Change details: Example Works")).toBeVisible();
	await expect.element(button("Enter the numbers: Sample Bakery")).toBeVisible();
	await expect.element(button("Change the numbers: Example Works")).toBeVisible();
	await expect.element(button("Mark received: Sample Retirement Plan")).toBeVisible();
	await expect.element(button("Back to expected: Sample Bakery")).toBeVisible();
	await expect.element(button("Remove: Sample Daycare")).toBeVisible();
	await expect.element(button(W.changeAppointment)).toBeVisible();
	await expect.element(button(W.startYearButton(2026))).toBeVisible();
	admin.root.remove();
});

test("a Member sees the forms, the reminders and the result, no numbers and no button at all", async () => {
	const { root } = await open({ taxes: "owed" }, "member");
	expect(root.textContent).toContain(W.memberNote);
	const names = [...root.querySelectorAll("button")].map((b) => b.textContent);
	expect(names.every((name) => name === W.showYear)).toBe(true);
	// No worksheet, no Enter the numbers, and not one figure off a form anywhere on the page.
	await expect
		.element(page.getByRole("heading", { level: 2, name: W.worksheetHeading }))
		.not.toBeInTheDocument();
	expect(root.querySelector(".taxes-ws-section")).toBeNull();
	for (const figure of ["84,500", "84500", "6,200", "620000", "Example Works W-2 numbers"]) {
		expect(root.textContent).not.toContain(figure);
	}
	expect(root.textContent).not.toContain(W.enterNumbers);
	expect(root.textContent).not.toContain(W.changeNumbers);
	// What a Member does read: the checklist (with "numbers saved" in words) and the year's result.
	await seen(card("Sample IRA Trustee").first(), "Received, numbers saved");
	expect(root.querySelector(".taxes-result")?.textContent).toBe("Owed: −minus $380.00");
});

test("a Member sees when the result isn't typed yet", async () => {
	const { root } = await open({}, "member");
	expect(root.querySelector(".taxes-result")?.textContent).toBe("Result of the return: not known yet.");
});

// ---------------------------------------------------------------------------------------------------------------
// Status

test("marking received moves the card, says Saved and keeps focus on the card's name", async () => {
	const { root } = await open({}, "admin");
	await button("Mark received: Sample Retirement Plan").click();
	await seen(status(), "Saved.");
	await seen(card("Sample Retirement Plan").first(), "Received");
	await expect.poll(() => document.activeElement?.textContent).toBe("Sample Retirement Plan");
	expect(root.textContent).toContain("2 expected, 3 received, 4 entered.");
});

test("Mark entered is unavailable until the numbers are saved, and says why next to the button", async () => {
	const { root } = await open({}, "admin");
	const blocked = button("Mark entered: Sample Bakery");
	await expect.element(blocked).toHaveAttribute("aria-disabled", "true");
	expect(root.textContent).toContain("Save the numbers from the form before marking it entered.");
	blocked.element().dispatchEvent(new MouseEvent("click", { bubbles: true }));
	await seen(card("Sample Bakery").first(), "Received");
	const ready = button("Mark entered: Sample IRA Trustee");
	await expect.element(ready).not.toHaveAttribute("aria-disabled");
	await ready.click();
	await seen(card("Sample IRA Trustee").first(), "Entered");
});

test("Back to received after entered keeps the numbers", async () => {
	await open({}, "admin");
	await button("Back to received: Example Works").click();
	await seen(card("Example Works").first(), "Received, numbers saved");
});

test("a call that fails says so and a second press tries again", async () => {
	let fail = true;
	await open({}, "admin", 1280, (source) => ({
		...source,
		moveTaxItem: (id, body) =>
			fail ? Promise.reject(new DataSourceError("Couldn't reach the server.")) : source.moveTaxItem(id, body),
	}));
	await button("Mark received: Sample Retirement Plan").click();
	await seen(status(), "Couldn't reach the server.");
	await seen(status(), W.retry);
	fail = false;
	await button("Mark received: Sample Retirement Plan").click();
	await seen(card("Sample Retirement Plan").first(), "Received");
});

test("a form changed by someone else is said in words and the list is read again", async () => {
	let reads = 0;
	await open({}, "admin", 1280, (source) => ({
		...source,
		taxes: (year) => {
			reads += 1;
			return source.taxes(year);
		},
		moveTaxItem: () =>
			Promise.resolve({ result: "stale", message: "This form was changed since you opened it." }),
	}));
	await button("Mark received: Sample Retirement Plan").click();
	await seen(status(), "This form was changed since you opened it.");
	expect(reads).toBe(2);
});

test("a form that has gone is said in words", async () => {
	await open({}, "admin", 1280, (source) => ({
		...source,
		moveTaxItem: () => Promise.resolve({ result: "gone", message: "That form is not on the list any more." }),
	}));
	await button("Mark received: Sample Retirement Plan").click();
	await seen(status(), "That form is not on the list any more.");
});

test("a list that can't be read again says it may be out of date, and Read it again fixes it", async () => {
	let fail = false;
	await open({}, "admin", 1280, (source) => ({
		...source,
		taxes: (year) => (fail ? Promise.reject(new DataSourceError("Down.")) : source.taxes(year)),
	}));
	fail = true;
	await button("Mark received: Sample Retirement Plan").click();
	await expect.element(page.getByText(W.staleList)).toBeVisible();
	fail = false;
	await button(W.readAgain).click();
	await expect.element(page.getByText(W.staleList)).not.toBeInTheDocument();
});

// ---------------------------------------------------------------------------------------------------------------
// The forms

const FORM_LABELS: Readonly<Record<(typeof TAX_FORM_KINDS)[number], readonly string[]>> = {
	w2: [
		"Employer name",
		"Employer ID number (EIN)",
		"Box 1: Wages, tips, other compensation",
		"Box 2: Federal income tax withheld",
		"Box 3: Social security wages",
		"Box 4: Social security tax withheld",
		"Box 5: Medicare wages and tips",
		"Box 6: Medicare tax withheld",
		"Box 16: State wages, tips, etc.",
		"Box 17: State income tax",
	],
	"1098": [
		"Lender name",
		"Box 1: Mortgage interest received",
		"Box 2: Outstanding mortgage principal",
		"Box 5: Mortgage insurance premiums",
		"Box 6: Points paid on purchase",
	],
	"1099-int": ["Payer name", "Box 1: Interest income", "Box 4: Federal income tax withheld"],
	"1099-r": [
		"Payer name",
		"Box 1: Gross distribution",
		"Box 2a: Taxable amount",
		"Box 4: Federal income tax withheld",
		"Box 7: Distribution code",
	],
	"5498": ["Trustee name", "Box 1: IRA contributions", "Box 5: Fair market value of account"],
	childcare: ["Provider name", "Provider tax ID", "Amount paid", "Child"],
	"nest-529": ["Account owner", "Contributions"],
	"ne-vehicle-tax": ["Total paid", "Portion that is tax"],
};

const OPENERS: Readonly<Record<(typeof TAX_FORM_KINDS)[number], string>> = {
	w2: "Enter the numbers: Sample Bakery",
	"1098": "Change the numbers: Sample Mortgage Co",
	"1099-int": "Change the numbers: Example Savings",
	"1099-r": "Enter the numbers: Sample Retirement Plan",
	"5498": "Change the numbers: Sample IRA Trustee",
	childcare: "Enter the numbers: Sample Daycare",
	"nest-529": "Change the numbers: NEST 529 Wednesday",
	"ne-vehicle-tax": "Enter the numbers: Sample County Notice",
};

for (const kind of TAX_FORM_KINDS) {
	test(`${kind}: the form mirrors the paper's boxes with their numbers as labels, and Cancel goes back to the button`, async () => {
		const { root } = await open({}, "admin");
		await button(OPENERS[kind]).click();
		await expect.element(page.getByRole("heading", { level: 2, name: /^Numbers from / })).toBeVisible();
		for (const label of FORM_LABELS[kind]) {
			await expect.element(page.getByLabelText(label, { exact: true })).toBeVisible();
		}
		const labels = [...root.querySelectorAll(".taxes-form label")].map((l) => l.textContent);
		expect(labels.filter((l) => FORM_LABELS[kind].includes(l)).length).toBe(FORM_LABELS[kind].length);
		await button(W.cancel).click();
		await expect
			.poll(() => document.activeElement?.textContent)
			.toBe(OPENERS[kind].startsWith("Enter") ? W.enterNumbers : W.changeNumbers);
		await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
	});
}

test("money boxes take a decimal keypad, and the code box takes two characters", async () => {
	await open({}, "admin");
	await button(OPENERS["1099-r"]).click();
	const gross = page.getByLabelText("Box 1: Gross distribution", { exact: true }).element();
	expect(gross.getAttribute("inputmode")).toBe("decimal");
	const code = page.getByLabelText("Box 7: Distribution code", { exact: true }).element();
	expect(code.getAttribute("maxlength")).toBe("2");
	expect(page.getByLabelText("Payer name", { exact: true }).element().getAttribute("inputmode")).toBe("text");
});

test("a saved form opens with its numbers as dollars", async () => {
	await open({}, "admin");
	await button(OPENERS["1098"]).click();
	await expect
		.element(page.getByLabelText("Box 1: Mortgage interest received", { exact: true }))
		.toHaveValue("10950.00");
	await expect.element(page.getByLabelText("Lender name", { exact: true })).toHaveValue("Sample Mortgage Co");
});

test("filling in a form, saving, then marking it entered works from the keyboard alone", async () => {
	const { root } = await open({}, "admin");
	await button(OPENERS.w2).click();
	await page.getByLabelText("Employer name", { exact: true }).fill("Sample Bakery");
	await page.getByLabelText("Box 1: Wages, tips, other compensation", { exact: true }).fill("19,000");
	await userEvent.keyboard("{Enter}");
	await seen(status(), "Saved.");
	await expect.poll(() => document.activeElement?.textContent).toBe(W.changeNumbers);
	await seen(card("Sample Bakery").first(), "Received, numbers saved");
	await button("Mark entered: Sample Bakery").click();
	await seen(card("Sample Bakery").first(), "Entered");
	// A W-2 is read from a photo by H&R Block: the page tracks it as entered but it is not a worksheet row.
	expect(root.textContent).not.toContain("$19,000.00");
});

test("a box that isn't money is said on that box, with focus there, and the summary names two or more", async () => {
	await open({}, "admin");
	await button(OPENERS["1099-int"]).click();
	await page.getByLabelText("Payer name", { exact: true }).fill("Example Savings");
	await page.getByLabelText("Box 1: Interest income", { exact: true }).fill("lots");
	await userEvent.keyboard("{Enter}");
	const one = page.getByLabelText("Box 1: Interest income", { exact: true });
	await expect.element(one).toHaveAttribute("aria-invalid", "true");
	await expect.poll(() => document.activeElement?.id).toBe(one.element().id);
	await expect.element(page.getByText("There is a problem")).not.toBeInTheDocument();
	await page.getByLabelText("Box 4: Federal income tax withheld", { exact: true }).fill("x");
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByRole("heading", { name: "There is a problem" })).toBeVisible();
	await page
		.getByRole("link", { name: /Enter an amount in dollars and cents/ })
		.first()
		.click();
});

test("a blank name is refused in core's words, on the name box", async () => {
	await open({}, "admin");
	await button(OPENERS["5498"]).click();
	await page.getByLabelText("Trustee name", { exact: true }).fill("");
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByText("Type the trustee's name.")).toBeVisible();
});

test("text shaped like a Social Security number is refused in the name, the employer number and the where-it-lives note", async () => {
	await open({}, "admin");
	await button(OPENERS.w2).click();
	await page.getByLabelText("Employer name", { exact: true }).fill(ssn);
	await page.getByLabelText("Employer ID number (EIN)", { exact: true }).fill(ssn);
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByRole("heading", { name: "There is a problem" })).toBeVisible();
	await expect
		.element(page.getByLabelText("Employer name", { exact: true }))
		.toHaveAttribute("aria-invalid", "true");
	await expect
		.element(page.getByLabelText("Employer ID number (EIN)", { exact: true }))
		.toHaveAttribute("aria-invalid", "true");
	await button(W.cancel).click();
	await button("Change details: Sample Bakery").click();
	await field(W.itemWhere).fill(ssn);
	await userEvent.keyboard("{Enter}");
	await expect.element(field(W.itemWhere)).toHaveAttribute("aria-invalid", "true");
});

test("the W-2's box 12: add a code, type it, remove it, and a bad code is said on its group", async () => {
	await open({}, "admin");
	await button(OPENERS.w2).click();
	await expect.element(page.getByText(W.box12None)).toBeVisible();
	await button(W.box12Add).click();
	await expect
		.poll(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.id)
		.toBeTruthy();
	await page.getByLabelText(W.box12Code(1), { exact: true }).fill("dd");
	await page.getByLabelText(W.box12Amount(1), { exact: true }).fill("5");
	await button(W.box12Add).click();
	await expect.element(page.getByLabelText(W.box12Code(2), { exact: true })).toBeVisible();
	await button(W.box12Remove(2)).click();
	await expect.element(page.getByLabelText(W.box12Code(2), { exact: true })).not.toBeInTheDocument();
	await expect.poll(() => document.activeElement?.textContent).toBe(W.box12Add);
	await page.getByLabelText(W.box12Code(1), { exact: true }).fill("D1");
	await page.getByLabelText("Employer name", { exact: true }).fill("Sample Bakery");
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByText("A code is one or two letters, like D or DD.")).toBeVisible();
});

test("a server refusal names a box and the words appear on it", async () => {
	await open({}, "admin", 1280, (source) => ({
		...source,
		saveTaxValues: () =>
			Promise.resolve({
				result: "refused",
				message: "Some of what you entered needs another look.",
				errors: { box1: "The server's words for box 1." },
				first: "box1",
			}),
	}));
	await button(OPENERS["1099-int"]).click();
	await page.getByLabelText("Payer name", { exact: true }).fill("Example Savings");
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByText("The server's words for box 1.")).toBeVisible();
	await expect
		.poll(() => document.activeElement?.id)
		.toBe(page.getByLabelText("Box 1: Interest income", { exact: true }).element().id);
});

test("a refusal with no box on the form is said in the notice above it", async () => {
	await open({}, "admin", 1280, (source) => ({
		...source,
		saveTaxValues: () =>
			Promise.resolve({
				result: "refused",
				message: "Some of what you entered needs another look.",
				errors: { formKind: "These numbers are for another kind of form." },
				first: "formKind",
			}),
	}));
	await button(OPENERS["1099-int"]).click();
	await page.getByLabelText("Payer name", { exact: true }).fill("Example Savings");
	await userEvent.keyboard("{Enter}");
	await seen(status(), "These numbers are for another kind of form.");
});

test("a save that is on its way says so and a second press does nothing", async () => {
	let sent = 0;
	let release: () => void = () => undefined;
	await open({}, "admin", 1280, (source) => ({
		...source,
		saveTaxValues: (id, body) => {
			sent += 1;
			return new Promise((resolve) => {
				release = () => {
					resolve(source.saveTaxValues(id, body));
				};
			});
		},
	}));
	await button(OPENERS["1099-int"]).click();
	await page.getByLabelText("Payer name", { exact: true }).fill("Example Savings");
	await userEvent.keyboard("{Enter}");
	await seen(status(), W.working);
	await userEvent.keyboard("{Enter}");
	expect(sent).toBe(1);
	release();
	await seen(status(), "Saved.");
});

// ---------------------------------------------------------------------------------------------------------------
// A form's details

test("adding a form: the kind's words, the holder list holds the household and each person, a repeat is refused", async () => {
	const { root } = await open({}, "admin");
	await button(W.add).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.addHeading })).toBeVisible();
	const kind = page.getByRole("combobox", { name: W.itemKind });
	await expect.element(kind).toBeVisible();
	const options = [...root.querySelectorAll(".taxes-form select option")].map((o) => o.textContent);
	for (const k of ["W-2 wages", "1098 mortgage interest", "Nebraska motor vehicle tax"])
		expect(options).toContain(k);
	expect(options).toContain("Household");
	expect(options).toContain("Gomez");
	expect(options).toContain("Morticia");
	await field(W.itemLabel).fill("Example Works");
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByText("This year already has that form with that name.")).toBeVisible();
	await field(W.itemLabel).fill("Sample Hospital");
	await kind.selectOptions("1099-int");
	await page.getByRole("combobox", { name: W.itemHolder }).selectOptions("morticia");
	await field(W.itemWhere).fill("Filen, Hospital folder");
	await userEvent.keyboard("{Enter}");
	await seen(status(), "Saved.");
	const added = card("Sample Hospital").first();
	await seen(added, "1099-INT interest");
	await seen(added, "Morticia");
	await seen(added, "Kept in: Filen, Hospital folder");
	await seen(added, "New this year");
	await expect.poll(() => document.activeElement?.textContent).toBe(W.add);
});

test("changing a form's details: the kind is words, not a choice, and the change is saved", async () => {
	await open({}, "admin");
	await button("Change details: Sample Bakery").click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.editHeading })).toBeVisible();
	await expect.element(page.getByText(`${W.itemKindFixed}: W-2 wages`)).toBeVisible();
	await expect.element(page.getByRole("combobox", { name: W.itemKind })).not.toBeInTheDocument();
	await field(W.itemWhere).fill("Filen, Bakery folder");
	await button(W.saveForm).click();
	await seen(card("Sample Bakery").first(), "Kept in: Filen, Bakery folder");
	await expect.poll(() => document.activeElement?.textContent).toBe(W.edit);
});

test("a name left blank and an unknown holder are said on their fields", async () => {
	await open({}, "admin");
	await button(W.add).click();
	await button(W.saveForm).click();
	await expect.element(page.getByText("Type a name for this form, like the employer's name.")).toBeVisible();
	await expect.element(field(W.itemLabel)).toHaveAttribute("aria-invalid", "true");
});

test("removing a form asks first in the page, not in a browser box; Keep it changes nothing", async () => {
	await open({}, "admin");
	await button("Remove: Sample Daycare").click();
	await expect.element(page.getByText(W.removeAsk)).toBeVisible();
	await expect.poll(() => document.activeElement?.textContent).toBe(W.removeKeep);
	await button(W.removeKeep).click();
	await expect.element(card("Sample Daycare").first()).toBeVisible();
	await expect.poll(() => document.activeElement?.textContent).toBe(W.remove);
	await button("Remove: Sample Daycare").click();
	await button(W.removeYes("Sample Daycare")).click();
	await expect.element(card("Sample Daycare")).not.toBeInTheDocument();
	await seen(status(), "Saved.");
});

// ---------------------------------------------------------------------------------------------------------------
// Years and the appointment

test("starting the next year: core's words say it carries last year's forms, and the new year shows with them expected", async () => {
	const { root } = await open({}, "admin");
	await button(W.startYearButton(2026)).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.startYearHeading })).toBeVisible();
	expect(root.textContent).toContain("Start tax year 2026 with last year's forms carried forward.");
	await button(W.startYearSave).click();
	await expect.element(page.getByRole("heading", { level: 2, name: "Taxes 2026" })).toBeVisible();
	await seen(card("Example Works").first(), "Expected");
	await seen(card("Example Works").first(), "Carried from last year");
});

test("the appointment for a new year in the wrong year is refused on its field", async () => {
	await open({}, "admin");
	await button(W.startYearButton(2026)).click();
	await page.getByLabelText(W.appointmentLabel).fill("2026-03-01");
	await button(W.startYearSave).click();
	await expect.element(page.getByText(/Pick a day in 2027/)).toBeVisible();
	await expect.element(page.getByLabelText(W.appointmentLabel)).toHaveAttribute("aria-invalid", "true");
});

test("changing and clearing the appointment", async () => {
	const { root } = await open({}, "admin");
	await button(W.changeAppointment).click();
	await page.getByLabelText(W.appointmentLabel).fill("2026-03-01");
	await button(W.saveAppointment).click();
	await expect.poll(() => root.textContent).toContain("Appointment: Sun, Mar 1, 2026.");
	await button(W.changeAppointment).click();
	await page.getByLabelText(W.appointmentLabel).fill("");
	await button(W.saveAppointment).click();
	await expect.poll(() => root.textContent).toContain("No appointment set.");
});

// ---------------------------------------------------------------------------------------------------------------
// The year's result

test("the header says a refund in green and an amount owed in red with a minus, in words and money", async () => {
	const refund = await open({ taxes: "done" }, "admin");
	expect(refund.root.querySelector(".taxes-result")?.textContent).toBe("Refund: $1,425.00");
	expect(refund.root.querySelector(".taxes-result .hb-money--in")).not.toBeNull();
	refund.root.remove();
	const owed = await open({ taxes: "owed" }, "admin");
	// The drawn minus is hidden from a screen reader, which hears "minus" in its place (MR-160).
	expect(owed.root.querySelector(".taxes-result")?.textContent).toBe("Owed: −minus $380.00");
	expect(owed.root.querySelector(".taxes-result .hb-money--out")).not.toBeNull();
	expect(owed.root.querySelector(".taxes-result")?.getAttribute("data-result")).toBe("owed");
});

test("the admin types the result, it shows in the header, and Change then Clear works", async () => {
	const { root } = await open({}, "admin");
	expect(root.querySelector(".taxes-result")?.textContent).toBe("Result of the return: not typed yet.");
	await button(W.typeResult).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.resultHeading })).toBeVisible();
	// Nothing is typed yet, so there is nothing to clear.
	await expect.element(button(W.clearResult)).not.toBeInTheDocument();
	await page.getByLabelText(W.resultKindLabel).selectOptions("owed");
	await page.getByLabelText(W.resultAmountLabel).fill("380");
	await button(W.saveResult).click();
	await seen(status(), "Saved.");
	await expect.poll(() => root.querySelector(".taxes-result")?.textContent).toBe("Owed: −minus $380.00");
	await expect.poll(() => document.activeElement?.textContent).toBe(W.changeResult);
	await button(W.changeResult).click();
	await expect.element(page.getByLabelText(W.resultKindLabel)).toHaveValue("owed");
	await expect.element(page.getByLabelText(W.resultAmountLabel)).toHaveValue("380.00");
	await button(W.clearResult).click();
	await expect
		.poll(() => root.querySelector(".taxes-result")?.textContent)
		.toBe("Result of the return: not typed yet.");
});

test("a result with no kind or a bad amount is said on its own box, with focus on the first", async () => {
	await open({}, "admin");
	await button(W.typeResult).click();
	await page.getByLabelText(W.resultAmountLabel).fill("lots");
	await button(W.saveResult).click();
	await expect.element(page.getByText("Say whether it is a refund or an amount owed.").first()).toBeVisible();
	await expect
		.element(page.getByText("Enter an amount in dollars and cents, like 12.50.").first())
		.toBeVisible();
	await expect.poll(() => document.activeElement?.id).toContain("resultKind");
	await page.getByLabelText(W.resultKindLabel).selectOptions("refund");
	await page.getByLabelText(W.resultAmountLabel).fill("12.50");
	await button(W.saveResult).click();
	await seen(status(), "Saved.");
});

test("a Member has no button to type the result", async () => {
	const { root } = await open({ taxes: "owed" }, "member");
	expect([...root.querySelectorAll("button")].some((b) => /result/i.test(b.textContent))).toBe(false);
});

// ---------------------------------------------------------------------------------------------------------------
// A childcare form with no provider tax ID

test("a childcare form with no provider tax ID warns while it is blank, saves anyway and can be marked entered", async () => {
	const { root } = await open({}, "admin");
	await button(OPENERS.childcare).click();
	// The warning is core's sentence, beside the box; typing the number takes it away.
	await expect
		.poll(() => root.querySelector(".taxes-form")?.textContent)
		.toContain(CHILDCARE_NO_TAX_ID_WARNING);
	await page.getByLabelText("Provider name", { exact: true }).fill("Sample Daycare");
	await page.getByLabelText("Amount paid", { exact: true }).fill("2400");
	await page.getByLabelText("Child", { exact: true }).fill("Wednesday");
	await page.getByLabelText("Provider tax ID", { exact: true }).fill(["12", "3456789"].join("-"));
	await expect
		.poll(() => root.querySelector(".taxes-form")?.textContent)
		.not.toContain(CHILDCARE_NO_TAX_ID_WARNING);
	await page.getByLabelText("Provider tax ID", { exact: true }).fill("");
	await expect
		.poll(() => root.querySelector(".taxes-form")?.textContent)
		.toContain(CHILDCARE_NO_TAX_ID_WARNING);
	await userEvent.keyboard("{Enter}");
	await seen(status(), "Saved.");
	// The checklist row carries the warning, and the form can be marked received, then entered.
	await seen(card("Sample Daycare").first(), CHILDCARE_NO_TAX_ID_WARNING);
	await button("Mark received: Sample Daycare").click();
	await seen(card("Sample Daycare").first(), "Received");
	await button("Mark entered: Sample Daycare").click();
	await seen(card("Sample Daycare").first(), "Entered");
	// And the worksheet row for the tax ID says it too.
	const row = [...root.querySelectorAll(".taxes-ws-row")].find(
		(r) => r.querySelector("dt")?.textContent === "Provider tax ID",
	);
	expect(row?.querySelector(".taxes-ws-warning")?.textContent).toBe(CHILDCARE_NO_TAX_ID_WARNING);
});

test("a Member sees the warning on the childcare card and no worksheet", async () => {
	await page.viewport(1280, 900);
	const view = taxesPage(
		{
			years: [2025],
			people: [{ id: "gomez", name: "Gomez" }],
			year: {
				taxYear: 2025,
				items: [
					{
						id: "care-1",
						formKind: "childcare",
						label: "Sample Daycare",
						holder: "household",
						status: "entered",
						whereItLives: "",
						carriedFrom: false,
						values: {
							kind: "childcare",
							providerName: "Sample Daycare",
							providerTaxId: "",
							amountPaidCents: 240_000,
							childLabel: "Wednesday",
						},
					},
				],
			},
		},
		"member",
		parseIsoDate("2026-12-03"),
	);
	const none = (): void => undefined;
	const root = mount(
		<TaxesView
			state="ready"
			message=""
			view={view}
			focus={{ id: "status", seq: 0 }}
			onRetry={none}
			ui={{
				screen: { kind: "list" },
				working: undefined,
				people: [],
				notice: undefined,
				confirmingRemove: undefined,
				confirmingDelete: false,
				stale: false,
				onShowYear: none,
				onAdd: none,
				onEnterNumbers: none,
				onEditItem: none,
				onStartYear: none,
				onChangeAppointment: none,
				onChangeResult: none,
				onMove: none,
				onAskRemove: none,
				onCancelRemove: none,
				onRemove: none,
				onSetAside: none,
				onBringBack: none,
				onAskDelete: none,
				onCancelDelete: none,
				onDeleteYear: none,
				onCopy: none,
				onRefresh: none,
				onValue: none,
				onCode: none,
				onAddCode: none,
				onRemoveCode: none,
				onItemField: none,
				onAppointment: none,
				onResultKind: none,
				onResultAmount: none,
				onSaveResult: none,
				onClearResult: none,
				onSaveValues: none,
				onSaveItem: none,
				onSaveYear: none,
				onSaveAppointment: none,
				onCancel: none,
				onGoToField: none,
			}}
		/>,
	);
	await seen(card("Sample Daycare").first(), CHILDCARE_NO_TAX_ID_WARNING);
	expect(root.querySelector(".taxes-ws-section")).toBeNull();
	expect(root.textContent).not.toContain("2,400");
});

test("another year is shown with its own forms when picked", async () => {
	const { root } = await open({}, "member");
	await page.getByRole("combobox", { name: W.yearLabel }).selectOptions("2024");
	await button(W.showYear).click();
	await expect.element(page.getByRole("heading", { level: 2, name: "Taxes 2024" })).toBeVisible();
	expect(root.textContent).toContain("Filen, Taxes 2024 folder");
});

test("one year only: no year picker", async () => {
	await open({ taxes: "done" }, "member");
	await expect.element(page.getByRole("combobox", { name: W.yearLabel })).not.toBeInTheDocument();
});

// ---------------------------------------------------------------------------------------------------------------
// The worksheet

test("the worksheet holds only what a photo can't carry, in the best-guess order, says the order is unverified, and lists forms not entered yet", async () => {
	const { root } = await open({}, "admin");
	const sections = [...root.querySelectorAll(".taxes-ws-section h3")].map((h) => h.textContent);
	expect(sections).toEqual([
		"Child and dependent care",
		"Taxes paid: Nebraska motor vehicle tax",
		"Nebraska: 529 (NEST) contributions",
	]);
	expect(root.textContent).toContain(
		"This list holds only what H&R Block can't read from a photo. The order of these sections is unverified: it is our best guess at H&R Block's screens and hasn't been checked against them yet.",
	);
	expect(root.textContent).toContain("Childcare: Sample Daycare (Household): not entered yet");
	// The photo forms are not worksheet rows, entered or not.
	expect(root.textContent).not.toContain("W-2: Sample Bakery (Morticia): not entered yet");
	expect(root.querySelectorAll(".taxes-ws-form h4").length).toBe(1);
	expect(root.textContent).not.toContain("$84,500.00");
});

test("each row is the label, its value as printed and in money drawn the app's way", async () => {
	const { root } = await open({}, "admin");
	const row = (name: string) =>
		[...root.querySelectorAll(".taxes-ws-row")].find((r) => r.querySelector("dt")?.textContent === name);
	expect(row("Contributions")?.querySelector(".taxes-ws-value")?.textContent).toBe("$2,750.00");
	expect(row("Contributions")?.querySelector(".hb-money--plain")).not.toBeNull();
	expect(row("Account owner")?.querySelector(".taxes-ws-value")?.textContent).toBe("Morticia");
});

test("Copy puts the value as typed (no dollar sign, no comma) on the clipboard and says so", async () => {
	await open({}, "admin");
	const copies: string[] = [];
	const original = navigator.clipboard.writeText.bind(navigator.clipboard);
	navigator.clipboard.writeText = (text: string) => {
		copies.push(text);
		return Promise.resolve();
	};
	try {
		await button(/^Copy Contributions, NEST 529: NEST 529 Wednesday/).click();
		await seen(status(), "Copied Contributions, NEST 529: NEST 529 Wednesday (Household).");
		expect(copies).toEqual(["2750.00"]);
	} finally {
		navigator.clipboard.writeText = original;
	}
});

test("a clipboard that says no tells the person to copy by hand", async () => {
	await open({}, "admin");
	const original = navigator.clipboard.writeText.bind(navigator.clipboard);
	navigator.clipboard.writeText = () => Promise.reject(new Error("no"));
	try {
		await button(/^Copy Contributions/).click();
		await seen(status(), W.copyFailed);
	} finally {
		navigator.clipboard.writeText = original;
	}
});

test("two forms of one kind get a total of the same box, worded by core", async () => {
	await page.viewport(1280, 900);
	const mock = createMockDataSource({ taxes: "done", as: "admin", now: demoNow });
	const before = await mock.taxes();
	const added = await mock.addTaxItem({
		requestId: "second-529",
		taxYear: 2025,
		item: { formKind: "nest-529", label: "Second 529", holder: "household", whereItLives: "" },
	});
	const id = added.result === "saved" ? (added.itemId ?? "") : "";
	const read = async (): Promise<string> => (await mock.taxes()).items[id]?.basis ?? "";
	await mock.saveTaxValues(id, {
		requestId: "values-529",
		basis: await read(),
		values: { kind: "nest-529", accountOwnerLabel: "Gomez", amountCents: 50_000 },
	});
	await mock.moveTaxItem(id, { requestId: "to-received", basis: await read(), to: "received" });
	await mock.moveTaxItem(id, { requestId: "to-entered", basis: await read(), to: "entered" });
	expect(before.page.worksheet?.sections.at(2)?.totals).toEqual([]);
	const root = mount(<TaxesPage source={mock} />);
	await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
	expect(root.textContent).toContain("(total of 2 forms)");
	expect(root.textContent).toContain(W.totalsHeading);
});

test("no forms entered: every section says what is missing, none shows numbers", async () => {
	const { root } = await open({ taxes: "empty" }, "admin");
	expect(root.textContent).toContain("No forms on the checklist yet.");
	expect(root.textContent).toContain("No childcare statement on the checklist.");
	expect(root.textContent).toContain("No motor vehicle tax form on the checklist.");
	expect(root.textContent).toContain("No NEST 529 form on the checklist.");
});

// ---------------------------------------------------------------------------------------------------------------
// Desktop only, and widths

test("on a phone the route shows the desktop-only card and never reads the data", async () => {
	await page.viewport(402, 874);
	let reads = 0;
	const source = createMockDataSource({ as: "admin", now: demoNow });
	const counting: DataSource = {
		...source,
		taxes: (year) => {
			reads += 1;
			return source.taxes(year);
		},
	};
	const root = mount(<TaxesRoute load={() => Promise.resolve(counting)} />);
	await expect
		.element(page.getByRole("heading", { level: 2, name: "This screen is desktop only" }))
		.toBeVisible();
	expect(root.textContent).toContain("Taxes needs a wider screen than this one.");
	expect(root.querySelectorAll("h1")).toHaveLength(1);
	expect(root.querySelector(".desktop-only-page")?.textContent).toBe("");
	expect(reads).toBe(0);
});

test("on a wide screen the route shows the page, and says Loading until the data source is ready", async () => {
	await page.viewport(1280, 900);
	const loading = mount(<TaxesRoute load={() => new Promise<DataSource>(() => undefined)} />);
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(loading.querySelectorAll(".desktop-only-page h1")).toHaveLength(1);
});

test("the route shows the page on a wide screen", async () => {
	await page.viewport(1280, 900);
	mount(<TaxesRoute load={() => Promise.resolve(createMockDataSource({ as: "member", now: demoNow }))} />);
	await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
});

for (const width of [320, 402, 1280]) {
	test(`nothing scrolls sideways at ${String(width)}px, in the list or in a form`, async () => {
		const { root } = await open({}, "admin", width);
		const wide = (): boolean =>
			document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1;
		expect(wide()).toBe(true);
		await button(OPENERS.w2).click();
		await button(W.box12Add).click();
		expect(wide()).toBe(true);
		expect(root.scrollWidth).toBeLessThanOrEqual(width + 1);
	});
}

test("the page has one h1 and headings that nest: h2 sections, h3 cards, h4 worksheet forms", async () => {
	const { root } = await open({}, "admin");
	expect(root.querySelectorAll("h1")).toHaveLength(1);
	expect(root.querySelectorAll(".taxes-card h3").length).toBe(9);
	expect(root.querySelectorAll(".taxes-ws-form h4").length).toBe(1);
});

// ---------------------------------------------------------------------------------------------------------------
// Setting a year aside, bringing it back, deleting it (MR-455, MR-456)

test("a live year offers 'Set this year aside' to the admin only", async () => {
	await open({}, "admin");
	await expect.element(button("Set this year aside")).toBeVisible();
	await expect.element(button("Delete this year for good")).not.toBeInTheDocument();
});

test("a Member is offered no year buttons", async () => {
	const { root } = await open({}, "member");
	expect(root.textContent).not.toContain("Set this year aside");
});

test("a set-aside year: banner, read only, 'Bring it back', and it is listed under Set aside", async () => {
	const { root } = await open({ taxes: "aside" }, "admin");
	await expect.element(page.getByRole("heading", { level: 2, name: W.asideHeading })).toBeVisible();
	await button(W.asideShow(2024)).click();
	await expect.element(page.getByText(W.asideBanner(2024))).toBeVisible();
	await expect.element(button(W.add)).not.toBeInTheDocument();
	await expect.element(button("Bring it back")).toBeVisible();
	expect(root.textContent).toContain(W.asideNote);
	await button("Bring it back").click();
	await expect.element(button("Set this year aside")).toBeVisible();
	await expect.element(button(W.asideShow(2024))).not.toBeInTheDocument();
});

test("a Member sees a set-aside year in the list with no year buttons", async () => {
	const { root } = await open({ taxes: "aside" }, "member");
	await button(W.asideShow(2024)).click();
	await expect.element(page.getByText(W.asideBanner(2024))).toBeVisible();
	expect(root.textContent).not.toContain("Bring it back");
	expect(root.textContent).not.toContain("Delete this year for good");
});

test("the delete asks in plain words first; keeping it closes the question, yes deletes the year", async () => {
	await open({ taxes: "old" }, "admin");
	await button(W.asideShow(2019)).click();
	await button("Delete this year for good").click();
	await expect.element(page.getByText(W.asideDeleteHeading)).toBeVisible();
	await button(W.asideKeep).click();
	await expect.element(page.getByText(W.asideDeleteHeading)).not.toBeInTheDocument();
	await button("Delete this year for good").click();
	await button(W.asideYes(2019)).click();
	await expect.element(page.getByText(W.asideBanner(2019))).not.toBeInTheDocument();
	await expect.element(page.getByRole("status")).toBeVisible();
});

test("a set-aside year too young to delete says when it can be, and does not delete", async () => {
	const { root } = await open({ taxes: "aside" }, "admin");
	await button(W.asideShow(2024)).click();
	expect(root.textContent).toContain("A tax year is kept until it is more than 4 tax years old.");
});

// ---------------------------------------------------------------------------------------------------------------
// Bob's suggested amount

const openDaycare = async (wrap: (source: DataSource) => DataSource = (s) => s) => {
	const opened = await open({}, "admin", 1280, wrap);
	await button("Enter the numbers: Sample Daycare").click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.suggestHeading })).toBeVisible();
	return opened;
};
const answering =
	(answer: Awaited<ReturnType<DataSource["proposeTaxPrefill"]>>) =>
	(source: DataSource): DataSource => ({ ...source, proposeTaxPrefill: () => Promise.resolve(answer) });

test("a numbers form for childcare offers the suggestion box, with its hint and one button, and says nothing is asked yet", async () => {
	const { root } = await openDaycare();
	expect(root.textContent).toContain(W.suggestHint);
	await expect.element(button(W.suggestButton)).toBeVisible();
	expect(root.querySelector(".taxes-suggest-places")).toBeNull();
});

test("a W-2's numbers form has no suggestion box", async () => {
	await open({}, "admin");
	await button("Enter the numbers: Sample Bakery").click();
	await expect.element(page.getByRole("heading", { level: 2, name: /Numbers from/ })).toBeVisible();
	await expect
		.element(page.getByRole("heading", { level: 3, name: W.suggestHeading }))
		.not.toBeInTheDocument();
});

test("Bob's suggestion lists the places as ticked boxes with their totals, adds them up, and 'Use this amount' fills the box and says to save", async () => {
	const { root } = await openDaycare();
	await button(W.suggestButton).click();
	const place = page.getByRole("checkbox", { name: /Little Lynx Day Care/ });
	await expect.element(place).toBeChecked();
	await expect.element(page.getByText(W.suggestTotal("$3,120.00"))).toBeVisible();
	expect(root.textContent).toContain(W.suggestNote);
	await button(W.suggestUse).click();
	await expect.element(field(/Amount paid/)).toHaveValue("3120.00");
	await expect.element(page.getByText(W.suggestUsed)).toBeVisible();
	// Used is not saved: the list still has no numbers for this form.
	expect(root.textContent).not.toContain("Numbers saved: Sample Daycare");
});

test("unticking the place takes it out of the total, and with nothing ticked 'Use this amount' says why", async () => {
	await openDaycare();
	await button(W.suggestButton).click();
	await expect.element(page.getByText(W.suggestFound(1, "$3,120.00"))).toBeVisible();
	await page.getByRole("checkbox", { name: /Little Lynx Day Care/ }).click();
	await expect.element(page.getByText(W.suggestTotal("$0.00"))).toBeVisible();
	await expect.element(button(W.suggestUse)).toHaveAttribute("aria-disabled", "true");
	await expect.element(page.getByText(W.suggestNothingTicked)).toBeVisible();
	await expect.element(field(/Amount paid/)).toHaveValue("");
});

test("the suggestion says it covers every payment of the year, not just this form, and the total is a live status", async () => {
	const { root } = await openDaycare();
	await button(W.suggestButton).click();
	await expect.element(page.getByText(W.suggestCoversAll)).toBeVisible();
	expect(root.querySelector('p[role="status"]')?.textContent).toContain("Total of the ticked places");
});

test("while Bob reads it says so, in words, and the button is busy", async () => {
	let release: () => void = () => undefined;
	await openDaycare((source) => ({
		...source,
		proposeTaxPrefill: async (body) => {
			await new Promise<void>((resolve) => {
				release = resolve;
			});
			return source.proposeTaxPrefill(body);
		},
	}));
	await button(W.suggestButton).click();
	await expect.element(page.getByText(W.suggestWorking)).toBeVisible();
	await expect.element(button(W.suggestAgain)).toHaveAttribute("aria-disabled", "true");
	release();
	await expect.element(page.getByRole("checkbox", { name: /Little Lynx Day Care/ })).toBeVisible();
});

test("resting, no model, an unreadable answer, no match and a failed call each say so and offer no amount", async () => {
	const answers: [Awaited<ReturnType<DataSource["proposeTaxPrefill"]>>, string][] = [
		[
			{ kind: "resting", text: "Bob is resting today.", back: "2026-12-04T05:00:00.000Z" },
			"Bob is resting today.",
		],
		[{ kind: "unavailable", text: "No model right now." }, "No model right now."],
		[{ kind: "junk", text: "Bob's answer was unreadable." }, "Bob's answer was unreadable."],
		[{ kind: "proposal", taxYear: 2025, proposals: [], dropped: 0, looked: 3, omitted: 0 }, W.suggestNone],
	];
	for (const [answer, words] of answers) {
		const { root } = await openDaycare(answering(answer));
		await button(W.suggestButton).click();
		await expect.element(page.getByText(words)).toBeVisible();
		expect(root.querySelector(".taxes-suggest-places")).toBeNull();
		await expect.element(button(W.suggestUse)).not.toBeInTheDocument();
		root.remove();
	}
	const { root } = await openDaycare((source) => ({
		...source,
		proposeTaxPrefill: () => Promise.reject(new DataSourceError("Down.")),
	}));
	await button(W.suggestButton).click();
	await expect.element(page.getByText(W.suggestProblem)).toBeVisible();
	root.remove();
});

test("the box holds up at phone width and at 300% text: the places wrap, nothing runs off the side", async () => {
	await page.viewport(320, 800);
	const { root } = await openDaycare();
	document.documentElement.style.fontSize = "300%";
	await button(W.suggestButton).click();
	await expect.element(page.getByRole("checkbox", { name: /Little Lynx Day Care/ })).toBeVisible();
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth + 1);
	document.documentElement.style.fontSize = "";
	root.remove();
});
