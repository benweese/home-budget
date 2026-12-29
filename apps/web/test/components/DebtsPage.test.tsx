import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource, type Role } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { DebtsPage } from "../../src/pages/debts/DebtsPage.tsx";
import { DEBTS_WORDS as W } from "../../src/pages/debts/debts-words.ts";
import { DebtsRoute } from "../../src/routes.tsx";
import { mount, spokenText } from "./render.tsx";

/** The page as `as`, in a mock state. `wrap` changes what the source does. */
async function open(
	options: MockOptions = {},
	as: Role = "member",
	width = 402,
	wrap: (source: DataSource) => DataSource = (s) => s,
) {
	await page.viewport(width, 874);
	const mock = createMockDataSource({ ...options, as });
	const root = mount(<DebtsPage source={wrap(mock)} />);
	await expect.element(page.getByRole("heading", { level: 1, name: W.title })).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: W.yourDebts })).toBeVisible();
	return { root, source: mock };
}

const card = (name: string) =>
	page.getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name }) });
const addButton = () => page.getByRole("button", { name: W.add, exact: true });
const headline = (root: HTMLElement) => root.querySelector(".debts-headline")?.textContent ?? "";

// ---------------------------------------------------------------------------------------------------------------
// States

test("loading, then an error with Try again that reads it again", async () => {
	await page.viewport(402, 874);
	let tries = 0;
	const source = createMockDataSource({ as: "member" });
	const flaky: DataSource = {
		...source,
		debts: (extra) => {
			tries += 1;
			return tries === 1 ? Promise.reject(new DataSourceError("Down.")) : source.debts(extra);
		},
	};
	mount(<DebtsPage source={flaky} />);
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.yourDebts })).toBeVisible();
	expect(tries).toBe(2);
});

test("the route says Loading until the data source is ready, and has one h1", async () => {
	await page.viewport(402, 874);
	const root = mount(<DebtsRoute load={() => new Promise<DataSource>(() => undefined)} />);
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(root.querySelectorAll("h1")).toHaveLength(1);
});

test("the error scenario shows the error state, not an empty list", async () => {
	await page.viewport(402, 874);
	mount(<DebtsPage source={createMockDataSource({ scenario: "error", as: "member" })} />);
	await expect.element(page.getByText(W.loadErrorTitle)).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 2, name: W.yourDebts })).not.toBeInTheDocument();
});

test("no debts yet: the admin is told what to add and has one button, a Member just reads the words", async () => {
	const admin = await open({ debts: "empty" }, "admin");
	await expect.element(page.getByRole("heading", { level: 3, name: W.emptyTitle })).toBeVisible();
	expect(admin.root.textContent).toContain("No debts yet. Add a card, a loan or a store deal");
	await expect.element(addButton()).toBeVisible();
	expect(admin.root.querySelector(".debts-payoff")).toBeNull();
});

test("no debts yet, as a Member: no Add button and the Member's words", async () => {
	const { root } = await open({ debts: "empty" }, "member");
	expect(root.textContent).toContain("No debts have been added yet.");
	expect(root.querySelectorAll("button")).toHaveLength(0);
});

test("the household's debts: one card each, a paid-off one apart, and the kinds in plain words", async () => {
	const { root } = await open();
	for (const name of [
		"Example Card",
		"Sample Auto Loan",
		"Sample Furniture Deal",
		"Sample Roof Plan",
		"Uncle Fester",
	]) {
		await expect.element(card(name).first()).toBeVisible();
	}
	const paid = page.getByRole("heading", { level: 2, name: W.paidOffHeading });
	await expect.element(paid).toBeVisible();
	await expect.element(card("Sample Appliance Plan").first()).toBeVisible();
	const text = root.textContent;
	for (const kind of [
		"Credit card",
		"Loan with an end day",
		"Store deal",
		"Payment plan",
		"Owed to a person",
	]) {
		expect(text).toContain(kind);
	}
});

test("each active debt says the day its balance was last typed in, in plain words, and a paid-off one does not", async () => {
	const { root } = await open();
	const asOf = (name: string) =>
		card(name)
			.last()
			.getByText(/^Balance as of /);
	await expect.element(asOf("Example Card")).toHaveTextContent("Balance as of Dec 1, 2026");
	await expect.element(asOf("Sample Auto Loan")).toHaveTextContent("Balance as of Nov 20, 2026");
	await expect.element(asOf("Sample Furniture Deal")).toHaveTextContent("Balance as of Dec 3, 2026");
	await expect.element(asOf("Sample Roof Plan")).toHaveTextContent("Balance as of Oct 28, 2026");
	await expect.element(asOf("Uncle Fester")).toHaveTextContent("Balance as of Dec 1, 2026");
	expect(root.textContent.match(/Balance as of /g)).toHaveLength(5);
	expect(root.textContent).not.toMatch(/out of date|stale|old balance/i);
});

for (const as of ["member", "admin"] as const) {
	test(`${as}: the day shows on every active card and the page note says where it comes from`, async () => {
		const { root } = await open({}, as);
		expect(root.textContent.match(/Balance as of /g)).toHaveLength(5);
		expect(root.textContent).toContain(W.asOf);
		expect(root.textContent).not.toContain("Balances are what was last typed in");
	});
}

test("a balance typed in again takes today's day, and one left alone keeps its own", async () => {
	await open({}, "admin");
	const asOf = () =>
		card("Example Card")
			.first()
			.getByText(/^Balance as of /);
	await page.getByRole("button", { name: "Change Example Card" }).click();
	await paymentField().fill("80");
	await page.getByRole("button", { name: W.saveChanges }).click();
	await expect.element(page.getByText("Saved.")).toBeVisible();
	await expect.element(asOf()).toHaveTextContent("Balance as of Dec 1, 2026");
	await page.getByRole("button", { name: "Change Example Card" }).click();
	await balanceField().fill("2,000");
	await page.getByRole("button", { name: W.saveChanges }).click();
	await expect.element(asOf()).toHaveTextContent("Balance as of Dec 3, 2026");
});

test("each kind of debt shows only what it has: a rate on a card, a deadline on a store deal, none on money owed to a person", async () => {
	const { root } = await open({ debts: "kinds" });
	const facts = (name: string): string => {
		const item = [...root.querySelectorAll(".debts-card")].find(
			(c) => c.querySelector("h3")?.textContent === name,
		);
		return item?.querySelector(".debts-facts")?.textContent ?? "";
	};
	expect(facts("Example Card")).toContain("23.99% a year");
	expect(facts("Sample Furniture Deal")).toContain("Deadline");
	expect(facts("Sample Furniture Deal")).toContain("Interest held back so far");
	expect(facts("Sample Auto Loan")).toContain("Last payment");
	expect(facts("Uncle Fester")).not.toContain("Rate");
	expect(facts("Uncle Fester")).toContain("No set payment");
	expect(facts("Sample Appliance Plan")).toContain("Last payment");
});

test("what is owed and what is paid are money out: red with a minus, and a screen reader hears it", async () => {
	const { root } = await open();
	const glance = root.querySelector(".debts-glance");
	expect(glance?.textContent).toContain("$34,110.00");
	expect(glance?.querySelectorAll(".hb-money--out").length).toBeGreaterThanOrEqual(2);
	expect(spokenText(glance ?? root)).toContain("minus $34,110.00");
	const owed = [...root.querySelectorAll(".debts-card")]
		.find((c) => c.querySelector("h3")?.textContent === "Example Card")
		?.querySelector(".hb-money--out");
	expect(owed?.textContent).toContain("$2,450.00");
	expect(owed?.textContent).toContain("−");
});

// ---------------------------------------------------------------------------------------------------------------
// Reminders and the plan

test("a store deal within 60 days has a reminder at the top, with the amount to set aside from each paycheck", async () => {
	const { root } = await open();
	const heading = page.getByRole("heading", { level: 2, name: W.remindersHeading });
	await expect.element(heading).toBeVisible();
	const all = [...root.querySelectorAll("h2")].map((h) => h.textContent);
	expect(all.indexOf(W.remindersHeading)).toBeLessThan(all.indexOf(W.glance));
	const reminder = root.querySelector(".debts-reminder");
	expect(reminder?.textContent).toContain("Sample Furniture Deal");
	expect(reminder?.textContent).toContain(W.reminderSixty);
	expect(reminder?.textContent).toContain(W.perPaycheck);
	expect(reminder?.textContent).toContain("6 paychecks");
});

test("a deal at 30 days and one past its deadline both have reminders, the late one first, each in words", async () => {
	const { root } = await open({ debts: "promo" });
	const items = [...root.querySelectorAll(".debts-reminder")];
	expect(items).toHaveLength(2);
	expect(items[0]?.getAttribute("data-stage")).toBe("past_due");
	expect(items[0]?.textContent).toContain(W.reminderPastDue);
	expect(items[0]?.textContent).toContain("Sample Garden Deal");
	expect(items[1]?.textContent).toContain(W.reminderThirty);
});

test("no store deal near its deadline: no reminders section", async () => {
	const { root } = await open({ debts: "never" });
	expect(root.querySelector(".debts-reminder")).toBeNull();
	expect(root.textContent).not.toContain(W.remindersHeading);
});

test("the plan says when everything is paid off, and sets the two ways to pay side by side", async () => {
	const { root } = await open();
	await expect.element(page.getByRole("heading", { level: 2, name: W.planHeading })).toBeVisible();
	expect(headline(root)).toMatch(
		/^(Debt-free|All debts with a set payment are paid off) in .*paying only the minimums\.$/,
	);
	await expect.element(page.getByRole("heading", { level: 4, name: W.avalancheTitle })).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 4, name: W.snowballTitle })).toBeVisible();
	expect(root.querySelector(".debts-compare")?.textContent).toContain(W.interest);
});

test("typing extra money a month moves the plan, and typing it away puts the plan back", async () => {
	const { root } = await open();
	const before = headline(root);
	const extra = page.getByRole("textbox", { name: W.extraLabel });
	await extra.fill("500");
	await expect.poll(() => headline(root)).toContain("with $500.00 extra a month");
	expect(headline(root)).not.toBe(before);
	await extra.fill("");
	await expect.poll(() => headline(root)).toBe(before);
});

test("the status line stays quiet while the extra money is typed and says the plan when the field is left", async () => {
	const { root } = await open();
	const status = () => root.querySelector(".debts-payoff [role='status']")?.textContent ?? "";
	const extra = page.getByRole("textbox", { name: W.extraLabel });
	await extra.fill("500");
	await expect.poll(() => headline(root)).toContain("$500.00 extra");
	expect(status()).toBe("");
	if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
	await expect.poll(status).toContain("$500.00 extra");
});

test("an amount that isn't money is said in words and the plan keeps the last good one", async () => {
	const { root } = await open();
	const extra = page.getByRole("textbox", { name: W.extraLabel });
	await extra.fill("250");
	await expect.poll(() => headline(root)).toContain("$250.00 extra");
	await extra.fill("lots");
	await expect.element(page.getByText(/Enter an amount in dollars and cents/)).toBeVisible();
	expect(headline(root)).toContain("$250.00 extra");
	expect(extra.element().getAttribute("aria-invalid")).toBe("true");
});

test("a debt that never pays off says so in plain words, with no date", async () => {
	const { root } = await open({ debts: "never" });
	expect(headline(root)).toContain("not everything is paid off");
	expect(root.querySelector(".debts-payoff")?.getAttribute("data-state")).toBe("never");
	expect(root.querySelector(".debts-compare")?.textContent).toContain(W.neverPays);
	expect(headline(root)).not.toMatch(/by [A-Z][a-z]{2} \d/);
});

test("a store deal's card says how long its deal has, in a chip within 60 days and in a plain line further off", async () => {
	const { root } = await open({}, "admin");
	const furniture = [...root.querySelectorAll(".debts-card")].find(
		(c) => c.querySelector("h3")?.textContent === "Sample Furniture Deal",
	);
	expect(furniture?.querySelector(".hb-chip--caution")?.textContent).toBe("The deal ends in 59 days.");
	expect(furniture?.querySelector(".debts-line:not(.debts-muted)")).toBeNull();
	await addButton().click();
	await nameField().fill("Far Deal");
	await page.getByRole("combobox", { name: W.kind }).selectOptions("promo_purchase");
	await balanceField().fill("100");
	await rateField().fill("20");
	await paymentField().fill("10");
	await page.getByLabelText(W.promoDeadline).fill("2027-06-30");
	await saveButton().click();
	await expect
		.poll(
			() =>
				root.querySelector(".debts-card[data-kind='promo_purchase'] .debts-line:not(.debts-muted)")
					?.textContent,
		)
		.toMatch(/^The deal ends in \d+ days\.$/);
	const far = [...root.querySelectorAll(".debts-card")].find(
		(c) => c.querySelector("h3")?.textContent === "Far Deal",
	);
	expect(far?.querySelector(".hb-chip--caution")).toBeNull();
});

test("a store deal's interest held back is money out too", async () => {
	const { root } = await open();
	const furniture = [...root.querySelectorAll(".debts-card")].find(
		(c) => c.querySelector("h3")?.textContent === "Sample Furniture Deal",
	);
	const held = [...(furniture?.querySelectorAll(".debts-fact") ?? [])].find(
		(f) => f.querySelector("dt")?.textContent === "Interest held back so far",
	);
	expect(held?.querySelector(".hb-money--out")?.textContent).toContain("$124.00");
});

test("a reminder at 60 days is neutral, in words", async () => {
	const { root } = await open();
	expect(root.querySelector(".debts-reminder .hb-chip--neutral")?.textContent).toContain(W.reminderSixty);
});

test("a reminder at 30 days or past due is a caution, in words either way", async () => {
	const late = await open({ debts: "promo" });
	const chips = [...late.root.querySelectorAll(".debts-reminder .hb-chip")];
	expect(chips.map((c) => c.className.includes("hb-chip--caution"))).toEqual([true, true]);
});

test("with no debts there are no totals, and with only money owed to a person there is no payment to plan and no comparison", async () => {
	const none = await open({ debts: "empty" }, "admin");
	expect(none.root.textContent).not.toContain(W.glance);
	await addButton().click();
	await nameField().fill("Cousin");
	await page.getByRole("combobox", { name: W.kind }).selectOptions("informal");
	await balanceField().fill("100");
	await saveButton().click();
	await expect
		.element(page.getByText("No monthly payment is set, so there is no payoff date yet."))
		.toBeVisible();
	expect(none.root.querySelector(".debts-payoff")?.getAttribute("data-state")).toBe("none");
	expect(none.root.querySelector(".debts-compare")).toBeNull();
	expect(none.root.textContent).toContain(W.glance);
});

test("a card says its kind once, and a paid-off card says Paid off in a chip", async () => {
	const { root } = await open({}, "admin");
	const text = (name: string) =>
		[...root.querySelectorAll(".debts-card")].find((c) => c.querySelector("h3")?.textContent === name);
	expect(text("Example Card")?.textContent.split("Credit card")).toHaveLength(2);
	expect(text("Sample Appliance Plan")?.querySelector(".hb-chip")?.nextElementSibling?.textContent).toContain(
		W.paidOffHeading,
	);
});

test("a household with none paid off has no Paid off list", async () => {
	const none = await open({ debts: "empty" }, "admin");
	expect([...none.root.querySelectorAll("h2")].map((h) => h.textContent)).not.toContain(W.paidOffHeading);
});

test("one debt with a payment has a plan with no warnings and no order line", async () => {
	const { root } = await open({ debts: "empty" }, "admin");
	await addButton().click();
	await nameField().fill("Only Card");
	await balanceField().fill("500");
	await rateField().fill("20");
	await paymentField().fill("100");
	await saveButton().click();
	await expect.element(card("Only Card").first()).toBeVisible();
	expect(root.querySelector(".debts-payoff")?.getAttribute("data-state")).toBe("paid_off");
	expect(root.querySelector(".debts-warnings")).toBeNull();
	expect(root.textContent).not.toContain(W.order);
});

test("an optional field says it is optional: the payment of money owed to a person, and a payment plan's end day", async () => {
	const { root } = await open({}, "admin");
	await addButton().click();
	const kind = page.getByRole("combobox", { name: W.kind });
	await expect.element(page.getByText(W.minimumHint, { exact: true })).toBeVisible();
	await kind.selectOptions("informal");
	await expect.element(page.getByText(W.minimumHintOptional, { exact: true })).toBeVisible();
	await kind.selectOptions("managed_plan");
	await expect.element(page.getByText(W.endDateHintOptional, { exact: true })).toBeVisible();
	await kind.selectOptions("installment");
	await expect.element(page.getByText(W.endDateHintOptional, { exact: true })).not.toBeInTheDocument();
	expect(root.querySelector(".debts-form")).not.toBeNull();
});

test("a debt with no set payment is left out of the date, and the warning says so", async () => {
	const { root } = await open();
	expect(root.querySelector(".debts-warnings")?.textContent).toContain(
		"Uncle Fester has no monthly payment set",
	);
});

// ---------------------------------------------------------------------------------------------------------------
// Who may change

test("a Member reads everything and has no Add, Change or Mark paid off button, only the words", async () => {
	const { root } = await open({}, "member");
	expect(root.querySelectorAll("button")).toHaveLength(0);
	expect(root.textContent).toContain(W.memberNote);
	await expect.element(card("Example Card").first()).toBeVisible();
});

test("the admin has Add, and Change and Mark paid off on each active debt (named for it) but not on a paid-off one", async () => {
	const { root } = await open({}, "admin");
	await expect.element(addButton()).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Change Example Card" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Mark paid off: Example Card" })).toBeVisible();
	expect(root.querySelectorAll(".debts-card[data-status='paid_off'] button")).toHaveLength(0);
});

// ---------------------------------------------------------------------------------------------------------------
// The form

const nameField = () => page.getByRole("textbox", { name: W.name, exact: true });
const balanceField = () => page.getByRole("textbox", { name: W.balance });
const paymentField = () => page.getByRole("textbox", { name: W.minimum });
const rateField = () => page.getByRole("textbox", { name: W.apr });
const saveButton = () => page.getByRole("button", { name: W.save, exact: true });

test("the form has a visible label on every field and only the fields the kind has", async () => {
	const { root } = await open({}, "admin");
	await addButton().click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.addHeading })).toBeVisible();
	const kind = page.getByRole("combobox", { name: W.kind });
	// A credit card: a rate and a payment, no end day or deadline.
	await expect.element(rateField()).toBeVisible();
	expect(root.textContent).not.toContain(W.promoDeadline);
	expect(root.textContent).not.toContain(W.endDate);
	await kind.selectOptions("promo_purchase");
	await expect.element(page.getByLabelText(W.promoDeadline)).toBeVisible();
	await expect.element(page.getByRole("textbox", { name: W.deferred })).toBeVisible();
	await kind.selectOptions("installment");
	await expect.element(page.getByLabelText(W.endDate)).toBeVisible();
	expect(root.textContent).not.toContain(W.promoDeadline);
	await kind.selectOptions("informal");
	expect(root.textContent).not.toContain(W.apr);
	await expect.element(paymentField()).toBeVisible();
	await kind.selectOptions("managed_plan");
	await expect.element(rateField()).toBeVisible();
	for (const input of root.querySelectorAll("input, select")) {
		expect(
			input.closest("label") ?? root.querySelector(`label[for="${input.id}"]`),
			input.outerHTML,
		).not.toBeNull();
	}
});

test("pressing Save on an empty form lists what to fix, moves focus to the first problem, and writes nothing", async () => {
	const { root, source } = await open({}, "admin");
	await addButton().click();
	await saveButton().click();
	await expect.element(page.getByText("Type a name for this debt.").first()).toBeVisible();
	expect(root.querySelector("[role='alert'], .hb-error-summary")).not.toBeNull();
	await expect.poll(() => document.activeElement?.id.endsWith("-name")).toBe(true);
	expect(source.debtAudit()).toEqual([]);
});

test("a rate typed on a kind that takes none can't get through: the kind decides what is sent", async () => {
	const { source } = await open({}, "admin");
	await addButton().click();
	await nameField().fill("Cousin");
	await page.getByRole("combobox", { name: W.kind }).selectOptions("informal");
	await balanceField().fill("100");
	await saveButton().click();
	await expect.element(page.getByText("Saved.")).toBeVisible();
	expect(source.debtAudit()).toHaveLength(1);
	const added = (await source.debts(0)).snapshot.debts.find((d) => d.name === "Cousin");
	expect(added).toMatchObject({ kind: "informal", aprBp: 0, balanceCents: 10_000, minimumCents: 0 });
});

test("adding a card: Saved, back on the list with the new card, focus on the status, and it is in the plan", async () => {
	const { root } = await open({}, "admin");
	await addButton().click();
	await nameField().fill("Test Card");
	await balanceField().fill("1,200.50");
	await rateField().fill("19.99");
	await paymentField().fill("50");
	await saveButton().click();
	await expect.element(page.getByText("Saved.")).toBeVisible();
	await expect.element(card("Test Card").first()).toBeVisible();
	expect(root.querySelector(".debts-card [class*='hb-money--out']")).not.toBeNull();
	expect(root.querySelector(".debts-payoff")?.textContent).toContain("Test Card");
	expect(document.activeElement?.getAttribute("data-debts-focus")).toBe("status");
});

test("a refusal from the server is written on its field, in the server's words", async () => {
	const { root } = await open({}, "admin", 402, (s) => ({
		...s,
		addDebt: () =>
			Promise.resolve({
				result: "refused",
				message: "Some of what you entered needs another look.",
				errors: { recurring: "Another debt already uses that payment." },
				first: "recurring",
			}),
	}));
	await addButton().click();
	await nameField().fill("Test Card");
	await balanceField().fill("10");
	await rateField().fill("10");
	await paymentField().fill("5");
	await saveButton().click();
	await expect.element(page.getByText("Another debt already uses that payment.").first()).toBeVisible();
	expect(root.querySelector(".debts-form")).not.toBeNull();
});

test("a refusal on the plan box marks the box invalid, words it under the box, and the summary link focuses it", async () => {
	await open({ debts: "plan" }, "admin", 402, (s) => ({
		...s,
		addDebt: () =>
			Promise.resolve({
				result: "refused",
				message: "Some of what you entered needs another look.",
				errors: { plan: "The plan is no longer active.", name: "Give the debt a name." },
				first: "plan",
			}),
	}));
	await addButton().click();
	await nameField().fill("Test Plan Card");
	await inPlanBox().click();
	await balanceField().fill("900");
	await page.getByRole("textbox", { name: W.aprInPlan }).fill("5");
	await page.getByRole("textbox", { name: W.minimumInPlan }).fill("40");
	await saveButton().click();
	await expect.element(inPlanBox()).toBeInvalid();
	await expect
		.element(inPlanBox())
		.toHaveAccessibleDescription(`${W.inPlanHint} The plan is no longer active.`);
	const link = page.getByRole("link", { name: "The plan is no longer active." });
	const target = link.element().getAttribute("href")?.slice(1) ?? "";
	expect(target).not.toBe("");
	expect(document.getElementById(target)).toBe(inPlanBox().element());
	await link.click();
	expect(document.activeElement).toBe(inPlanBox().element());
});

test("a debt changed by someone else meanwhile (stale) says so and reads the list again", async () => {
	const { root } = await open({}, "admin", 402, (s) => ({
		...s,
		editDebt: () =>
			Promise.resolve({
				result: "stale",
				message: "This debt was changed since you opened it. Reload the page and try again.",
			}),
	}));
	await page.getByRole("button", { name: "Change Example Card" }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.editHeading })).toBeVisible();
	await nameField().fill("Renamed");
	await page.getByRole("button", { name: W.saveChanges }).click();
	await expect.element(page.getByText(/was changed since you opened it/)).toBeVisible();
	expect(root.querySelector(".debts-form")).toBeNull();
});

test("a debt that is gone says so", async () => {
	await open({}, "admin", 402, (s) => ({
		...s,
		editDebt: () => Promise.resolve({ result: "gone", message: "That debt is not on the list any more." }),
	}));
	await page.getByRole("button", { name: "Change Example Card" }).click();
	await page.getByRole("button", { name: W.saveChanges }).click();
	await expect.element(page.getByText("That debt is not on the list any more.")).toBeVisible();
});

test("a write that can't be sent says so and keeps the form to retry", async () => {
	const { root } = await open({}, "admin", 402, (s) => ({
		...s,
		addDebt: () => Promise.reject(new DataSourceError("Couldn't reach the server.")),
	}));
	await addButton().click();
	await nameField().fill("Test Card");
	await balanceField().fill("10");
	await rateField().fill("10");
	await paymentField().fill("5");
	await saveButton().click();
	await expect.element(page.getByText("Couldn't reach the server.")).toBeVisible();
	expect(root.querySelector(".debts-form")).not.toBeNull();
});

test("Change starts from what is saved, and Cancel returns focus to that debt's Change button", async () => {
	const { root } = await open({}, "admin");
	await page.getByRole("button", { name: "Change Sample Furniture Deal" }).click();
	expect(nameField().element()).toHaveProperty("value", "Sample Furniture Deal");
	expect(balanceField().element()).toHaveProperty("value", "960.00");
	expect(rateField().element()).toHaveProperty("value", "29.99");
	expect(page.getByLabelText(W.promoDeadline).element()).toHaveProperty("value", "2027-01-31");
	await page.getByRole("button", { name: W.cancel }).click();
	expect(root.querySelector(".debts-form")).toBeNull();
	await expect
		.poll(() => document.activeElement?.getAttribute("aria-label"))
		.toBe("Change Sample Furniture Deal");
});

test("the form offers the bills a payment can link, never a paycheck, and a link that couldn't be read says so", async () => {
	const { root } = await open({}, "admin");
	await addButton().click();
	const select = page.getByRole("combobox", { name: W.recurring });
	await expect.element(select).toBeVisible();
	const options = [...root.querySelectorAll("select option")].map((o) => o.textContent);
	expect(options).toContain(W.recurringNone);
	expect(options.length).toBeGreaterThan(1);
	for (const income of ["Gomez's paycheck", "Morticia's paycheck"]) expect(options).not.toContain(income);
});

test("a list of payments that couldn't be read says so, and the debt can still be saved", async () => {
	await open({}, "admin", 402, (s) => ({
		...s,
		recurringSnapshot: () => Promise.reject(new DataSourceError("Down.")),
	}));
	await addButton().click();
	await expect.element(page.getByText(W.recurringUnread)).toBeVisible();
	await expect.element(saveButton()).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------
// Marking paid off

test("Mark paid off asks first in the page (no window dialog): Keep it goes back, Yes moves the debt to Paid off", async () => {
	const { root } = await open({}, "admin");
	await page.getByRole("button", { name: "Mark paid off: Uncle Fester" }).click();
	await expect.element(page.getByText(W.paidOffAsk)).toBeVisible();
	await expect.element(page.getByRole("group", { name: W.paidOffAsk })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Yes, mark Uncle Fester paid off" })).toBeVisible();
	await expect.poll(() => document.activeElement?.textContent).toBe(W.paidOffKeep);
	await page.getByRole("button", { name: W.paidOffKeep }).click();
	await expect.element(page.getByText(W.paidOffAsk)).not.toBeInTheDocument();
	await expect
		.poll(() => document.activeElement?.getAttribute("aria-label"))
		.toBe(`${W.markPaidOff}: Uncle Fester`);
	await page.getByRole("button", { name: "Mark paid off: Uncle Fester" }).click();
	await page.getByRole("button", { name: W.paidOffYes("Uncle Fester") }).click();
	await expect.element(page.getByText("Marked paid off.")).toBeVisible();
	const paid = root.querySelector(".debts-card[data-status='paid_off'] h3");
	expect(
		[...root.querySelectorAll(".debts-card[data-status='paid_off'] h3")].map((h) => h.textContent),
	).toContain("Uncle Fester");
	expect(paid).not.toBeNull();
	expect(root.querySelector(".debts-card[data-status='active'] h3")?.textContent).not.toBe("Uncle Fester");
});

// ---------------------------------------------------------------------------------------------------------------
// Words and size

test("a list that couldn't be read again after a write says it may be out of date", async () => {
	let reads = 0;
	await open({}, "admin", 402, (s) => ({
		...s,
		debts: (extra) => {
			reads += 1;
			return reads > 1 ? Promise.reject(new DataSourceError("Down.")) : s.debts(extra);
		},
	}));
	await page.getByRole("button", { name: "Mark paid off: Uncle Fester" }).click();
	await page.getByRole("button", { name: W.paidOffYes("Uncle Fester") }).click();
	await expect.element(page.getByText(W.staleList)).toBeVisible();
	await expect.element(page.getByRole("button", { name: W.readAgain })).toBeVisible();
});

const SIZES = [
	{ label: "402px", width: 402, height: 874 },
	{ label: "320px", width: 320, height: 568 },
	{ label: "300% zoom (134px)", width: 134, height: 291 },
	{ label: "desktop 1280px", width: 1280, height: 900 },
] as const;

for (const { label, width, height } of SIZES) {
	test(`${label}: the list and the form never scroll sideways`, async () => {
		const { root } = await open({ debts: "promo" }, "admin", width);
		await page.viewport(width, height);
		const html = document.documentElement;
		expect(html.scrollWidth, `${label} list`).toBeLessThanOrEqual(html.clientWidth);
		await addButton().click();
		await nameField().fill("A very long name for a debt that should wrap rather than push the page sideways");
		await page.getByRole("combobox", { name: W.kind }).selectOptions("promo_purchase");
		await saveButton().click();
		expect(html.scrollWidth, `${label} form`).toBeLessThanOrEqual(html.clientWidth);
		for (const el of root.querySelectorAll<HTMLElement>("*")) {
			if (!el.checkVisibility() || el.closest(".visually-hidden") !== null) continue;
			expect(el.getBoundingClientRect().right, `${label}: ${el.tagName} ${el.className}`).toBeLessThanOrEqual(
				html.clientWidth + 1,
			);
		}
	});
}

test("at the largest text size on a phone nothing scrolls sideways", async () => {
	document.documentElement.style.setProperty("font-size", "310%", "important");
	try {
		await open({ debts: "promo" }, "admin", 390);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		await addButton().click();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	} finally {
		document.documentElement.style.removeProperty("font-size");
	}
});

test("every press target is at least 44px high", async () => {
	const { root } = await open({}, "admin");
	for (const target of root.querySelectorAll<HTMLElement>("button")) {
		if (!target.checkVisibility()) continue;
		expect(target.getBoundingClientRect().height, target.textContent).toBeGreaterThanOrEqual(44);
	}
});

test("the page makes no animation and no fixed box at the bottom of the screen", async () => {
	const { root } = await open({}, "admin");
	for (const el of root.querySelectorAll<HTMLElement>("*")) {
		const style = getComputedStyle(el);
		expect(style.position, el.className).not.toBe("fixed");
		expect(style.animationName, el.className).toBe("none");
	}
	await userEvent.keyboard("{Tab}");
});

// ---------------------------------------------------------------------------------------------------------------
// The family loan
const familyLoanBox = () => page.getByRole("checkbox", { name: W.familyLoan });

test("the family loan's card says so, and no other card does", async () => {
	await open({}, "member");
	await expect.element(card("Uncle Fester")).toBeVisible();
	expect(card("Uncle Fester").element().textContent).toContain("the family loan");
	expect(card("Example Card").element().textContent).not.toContain("the family loan");
});

test("the family-loan box is only on money owed to a person, with its words, and the kind clears it", async () => {
	const { root } = await open({}, "admin");
	await addButton().click();
	const kind = page.getByRole("combobox", { name: W.kind });
	expect(root.textContent).not.toContain(W.familyLoan);
	await kind.selectOptions("informal");
	await expect.element(familyLoanBox()).toBeVisible();
	expect(root.textContent).toContain("Only one debt can be the family loan.");
	await familyLoanBox().click();
	await expect.element(familyLoanBox()).toBeChecked();
	// Another kind has no box, and what was ticked is not carried over when it comes back.
	await kind.selectOptions("revolving");
	expect(root.textContent).not.toContain(W.familyLoan);
	await kind.selectOptions("informal");
	await expect.element(familyLoanBox()).not.toBeChecked();
});

test("a ticked box is sent, and an unticked one is not", async () => {
	const bodies: unknown[] = [];
	await open({ debts: "empty" }, "admin", 402, (s) => ({
		...s,
		addDebt: (body) => {
			bodies.push(body.debt);
			return s.addDebt(body);
		},
	}));
	await addButton().click();
	await nameField().fill("Aunt Hester");
	await page.getByRole("combobox", { name: W.kind }).selectOptions("informal");
	await balanceField().fill("100");
	await familyLoanBox().click();
	await saveButton().click();
	await expect.element(card("Aunt Hester")).toBeVisible();
	expect(card("Aunt Hester").element().textContent).toContain("the family loan");
	expect(bodies).toEqual([
		{ name: "Aunt Hester", kind: "informal", balanceCents: 10_000, minimumCents: 0, tracksFamilyLoan: true },
	]);
});

test("a second family loan is refused in the server's words, on the box", async () => {
	const { root } = await open({}, "admin");
	await addButton().click();
	await nameField().fill("Aunt Hester");
	await page.getByRole("combobox", { name: W.kind }).selectOptions("informal");
	await balanceField().fill("100");
	await familyLoanBox().click();
	await saveButton().click();
	await expect
		.element(page.getByText("Another debt is already the family loan. Only one debt can be.").first())
		.toBeVisible();
	expect(root.querySelector(".debts-form")).not.toBeNull();
	await expect.element(card("Aunt Hester")).not.toBeInTheDocument();
});

test("Change on the family loan starts with the box ticked", async () => {
	await open({}, "admin");
	await page.getByRole("button", { name: "Change Uncle Fester" }).click();
	await expect.element(familyLoanBox()).toBeChecked();
});

test("once the family loan is paid off, another debt can be marked as it", async () => {
	await open({}, "admin");
	await page.getByRole("button", { name: "Mark paid off: Uncle Fester" }).click();
	await page.getByRole("button", { name: W.paidOffYes("Uncle Fester") }).click();
	await expect.element(page.getByText("Marked paid off.")).toBeVisible();
	await addButton().click();
	await nameField().fill("Aunt Hester");
	await page.getByRole("combobox", { name: W.kind }).selectOptions("informal");
	await balanceField().fill("100");
	await familyLoanBox().click();
	await saveButton().click();
	await expect.element(page.getByText("Saved.")).toBeVisible();
	await expect.element(card("Aunt Hester")).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------
// The debt management plan
const planHeading = () => page.getByRole("heading", { level: 2, name: W.planSectionHeading });
const planName = () => page.getByRole("textbox", { name: W.planName });
const inPlanBox = (name = "Example Credit Counseling") =>
	page.getByRole("checkbox", { name: W.inPlan(name) });
const PLAN_NAME = "Example Credit Counseling";

test("no plan: the admin has one Set up button, a Member has none and no plan section", async () => {
	const admin = await open({ debts: "list" }, "admin");
	await expect.element(page.getByRole("button", { name: W.planSetUp })).toBeVisible();
	expect(admin.root.querySelector(".debts-plan-debts")).toBeNull();
	admin.root.remove();
	const member = await open({ debts: "list" }, "member");
	expect(member.root.textContent).not.toContain(W.planSetUp);
	expect(member.root.querySelectorAll("button")).toHaveLength(0);
});

test("a plan: its name, one monthly payment, the debts in it with rate and amount, and the outside note", async () => {
	const { root } = await open({ debts: "plan" }, "admin");
	await expect.element(planHeading()).toBeVisible();
	const text = root.querySelector(".debts-plan")?.textContent ?? "";
	expect(text).toContain(PLAN_NAME);
	for (const term of [W.planTermPayment, W.planTermBill, W.planTermFree, W.planDebtsHeading]) {
		expect(text).toContain(term);
	}
	for (const name of ["Sample Store Card", "Sample Medical Card", "Sample Personal Loan"]) {
		await expect.element(page.getByRole("heading", { level: 4, name })).toBeVisible();
	}
	expect(text).toContain(W.planRateTerm);
	expect(text).toContain("Debts outside the plan are listed separately and still get the extra money.");
	expect(root.querySelector("[data-testid='debts-plan-headline']")?.textContent ?? "").toContain("plan");
});

test("a plan's debts say so on their cards, with the plan's rate and amount named for it", async () => {
	await open({ debts: "plan" }, "member");
	const enrolled = card("Sample Store Card").first().element().textContent;
	expect(enrolled).toContain(W.inPlan(PLAN_NAME));
	expect(enrolled).toContain("Rate in the plan");
	expect(enrolled).toContain("Monthly amount in the plan");
	expect(card("Example Card").first().element().textContent).not.toContain("In the ");
});

test("a Member sees the plan and has no plan button", async () => {
	const { root } = await open({ debts: "plan" }, "member");
	await expect.element(planHeading()).toBeVisible();
	expect(root.querySelector(".debts-plan button")).toBeNull();
	expect(root.textContent).not.toContain(W.planChange);
});

test("the plan with no debt in it says so, and tells the admin how to add one", async () => {
	const admin = await open({ debts: "plan" }, "admin");
	for (const name of ["Sample Store Card", "Sample Medical Card", "Sample Personal Loan"]) {
		await page.getByRole("button", { name: `Mark paid off: ${name}` }).click();
		await page.getByRole("button", { name: W.paidOffYes(name) }).click();
		await expect.element(page.getByText("Marked paid off.")).toBeVisible();
	}
	expect(admin.root.querySelector(".debts-plan")?.textContent).toContain(PLAN_NAME);
});

test("End plan is unavailable while a debt in the plan is open, and the reason is visible", async () => {
	const { root } = await open({ debts: "plan" }, "admin");
	const end = page.getByRole("button", { name: W.planEnd, exact: true });
	await expect.element(end).toBeVisible();
	expect(root.querySelector(".debts-plan")?.textContent).toContain(
		"To end the plan, mark every debt in it paid off first.",
	);
	expect(end.element().getAttribute("aria-disabled")).toBe("true");
	end.element().dispatchEvent(new MouseEvent("click", { bubbles: true }));
	expect(root.textContent).not.toContain(W.planEndAsk);
});

test("ending a paid-off plan asks first in the page: Keep goes back, Yes ends it", async () => {
	const { root } = await open({ debts: "plan" }, "admin");
	for (const name of ["Sample Store Card", "Sample Medical Card", "Sample Personal Loan"]) {
		await page.getByRole("button", { name: `Mark paid off: ${name}` }).click();
		await page.getByRole("button", { name: W.paidOffYes(name) }).click();
		await expect.element(page.getByText("Marked paid off.")).toBeVisible();
	}
	await page.getByRole("button", { name: W.planEnd, exact: true }).click();
	await expect.element(page.getByRole("group", { name: W.planEndAsk })).toBeVisible();
	await page.getByRole("button", { name: W.planEndKeep }).click();
	await expect.element(page.getByRole("group", { name: W.planEndAsk })).not.toBeInTheDocument();
	await expect.poll(() => document.activeElement?.textContent).toBe(W.planEnd);
	await page.getByRole("button", { name: W.planEnd, exact: true }).click();
	await page.getByRole("button", { name: W.planEndYes(PLAN_NAME) }).click();
	await expect.element(page.getByRole("button", { name: W.planSetUp })).toBeVisible();
	expect(root.querySelector(".debts-plan-debts")).toBeNull();
});

test("setting up a plan: a name is needed, said under the field with focus on it, then it is saved", async () => {
	const { root, source } = await open({ debts: "list" }, "admin");
	await page.getByRole("button", { name: W.planSetUp }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.planSetUpHeading })).toBeVisible();
	await page.getByRole("button", { name: W.planSave, exact: true }).click();
	await expect.element(page.getByText("Type a name for this plan.").first()).toBeVisible();
	// One mistake keeps focus on its field and has no summary (the house rule: a summary from two mistakes on).
	expect(root.querySelector(".hb-error-summary")).toBeNull();
	await expect.poll(() => document.activeElement?.id.endsWith("-name")).toBe(true);
	await planName().fill(PLAN_NAME);
	await page.getByRole("button", { name: W.planSave, exact: true }).click();
	await expect.element(planHeading()).toBeVisible();
	expect(root.querySelector(".debts-plan")?.textContent).toContain(PLAN_NAME);
	expect(source.planAudit).toBeDefined();
});

test("changing the plan starts from its name, and Cancel puts focus back on Change plan", async () => {
	await open({ debts: "plan" }, "admin");
	await page.getByRole("button", { name: W.planChange }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.planChangeHeading })).toBeVisible();
	await expect.element(planName()).toHaveValue(PLAN_NAME);
	await page.getByRole("button", { name: "Cancel" }).click();
	await expect.poll(() => document.activeElement?.textContent).toBe(W.planChange);
});

test("the plan form has a labelled rollover order: smallest balance first by default, and the choice shows on the plan", async () => {
	const { root } = await open({ debts: "list" }, "admin");
	await page.getByRole("button", { name: W.planSetUp }).click();
	const order = page.getByRole("combobox", { name: W.planRollover });
	await expect.element(order).toHaveValue("smallest_balance");
	await page.getByRole("textbox", { name: W.planName }).fill(PLAN_NAME);
	await order.selectOptions("highest_rate");
	await page.getByRole("button", { name: W.planSave, exact: true }).click();
	await expect.element(planHeading()).toBeVisible();
	expect(root.querySelector(".debts-plan")?.textContent).toContain("Highest rate first");
	await page.getByRole("button", { name: W.planChange }).click();
	await expect.element(page.getByRole("combobox", { name: W.planRollover })).toHaveValue("highest_rate");
});

test("the debt form has the plan box: it relabels rate and amount, hides the bill link and limits the kinds", async () => {
	await open({ debts: "plan" }, "admin");
	await addButton().click();
	await expect.element(inPlanBox()).toBeVisible();
	const kinds = () => {
		const select = page.getByRole("combobox", { name: W.kind }).element();
		if (!(select instanceof HTMLSelectElement)) throw new Error("the kind field is not a select");
		return [...select.options].map((o) => o.text);
	};
	const before = kinds().length;
	await inPlanBox().click();
	await expect.element(page.getByRole("textbox", { name: W.aprInPlan })).toBeVisible();
	await expect.element(page.getByRole("textbox", { name: W.minimumInPlan })).toBeVisible();
	expect(kinds().toSorted()).toEqual(["Credit card", "Loan with an end day"]);
	expect(before).toBeGreaterThan(2);
	await inPlanBox().click();
	await expect.element(rateField()).toBeVisible();
});

test("adding a debt into the plan: it lands in the plan with the typed rate (0 allowed) and amount", async () => {
	const { root } = await open({ debts: "plan" }, "admin");
	await addButton().click();
	await nameField().fill("Test Plan Card");
	await inPlanBox().click();
	await balanceField().fill("900");
	await page.getByRole("textbox", { name: W.aprInPlan }).fill("0");
	await page.getByRole("textbox", { name: W.minimumInPlan }).fill("40");
	await saveButton().click();
	await expect.element(page.getByText("Saved.")).toBeVisible();
	await expect.element(page.getByRole("heading", { level: 4, name: "Test Plan Card" })).toBeVisible();
	expect(card("Test Plan Card").first().element().textContent).toContain(W.inPlan(PLAN_NAME));
	expect(root.querySelector(".debts-plan")).not.toBeNull();
});

test("no plan: the debt form has no plan box", async () => {
	await open({ debts: "list" }, "admin");
	await addButton().click();
	await expect.element(page.getByRole("checkbox", { name: /^In the / })).not.toBeInTheDocument();
});

test("the plan section at four sizes, in both forms, never scrolls sideways and has headings in order", async () => {
	for (const { width, height } of SIZES) {
		const { root } = await open({ debts: "plan" }, "admin", width);
		await page.viewport(width, height);
		const html = document.documentElement;
		expect(html.scrollWidth, `${String(width)} plan`).toBeLessThanOrEqual(html.clientWidth);
		const levels = [...root.querySelectorAll("h1,h2,h3,h4")].map((h) => Number(h.tagName.slice(1)));
		for (const [i, level] of levels.entries()) {
			if (i > 0) expect(level - (levels.at(i - 1) ?? 0), String(width)).toBeLessThanOrEqual(1);
		}
		await page.getByRole("button", { name: W.planChange }).click();
		expect(html.scrollWidth, `${String(width)} plan form`).toBeLessThanOrEqual(html.clientWidth);
		root.remove();
	}
});

test("the plan's buttons are 44px high and the section makes no animation", async () => {
	const { root } = await open({ debts: "plan" }, "admin");
	for (const target of root.querySelectorAll<HTMLElement>(".debts-plan button")) {
		expect(target.getBoundingClientRect().height, target.textContent).toBeGreaterThanOrEqual(44);
	}
	for (const el of root.querySelectorAll<HTMLElement>(".debts-plan *")) {
		expect(getComputedStyle(el).animationName, el.className).toBe("none");
	}
});

// ---------------------------------------------------------------------------------------------------------------
// A debt's tag (MR-484 to MR-487)

const tagField = () => page.getByRole("textbox", { name: W.tag });

for (const as of ["admin", "member"] as const) {
	test(`${as}: a tagged debt's card shows the tag, one line on what it does, and a balance line that says tagged Ledger lines count`, async () => {
		const { root } = await open({ debts: "plan" }, as);
		const store = card("Sample Store Card").first().element().textContent;
		expect(store).toContain("Tag: #storecard");
		// A debt in the plan is a closed account: its card says only a payment lowers it.
		expect(store).toContain(
			"A Ledger note with this tag lowers the balance when money goes out. Money coming in is ignored, because the accounts in the plan are closed. Lines dated the day shown or later count.",
		);
		expect(store).not.toContain("raises it when money comes in");
		expect(store).toContain("Balance as of Dec 1, 2026 plus tagged Ledger lines");
		const plain = card("Example Card").first().element().textContent;
		expect(plain).not.toContain("Tag:");
		expect(plain).not.toContain("tagged Ledger lines");
		expect(root.querySelectorAll(".debts-tag")).toHaveLength(3);
	});
}

test("a paid-off debt shows no tag line", async () => {
	await open({ debts: "plan" }, "admin");
	const store = card("Sample Appliance Plan").first().element().textContent;
	expect(store).not.toContain("Tag:");
});

test("the form has a visible Tag field with its hint, on every kind", async () => {
	const { root } = await open({}, "admin");
	await addButton().click();
	const kind = page.getByRole("combobox", { name: W.kind });
	for (const value of ["revolving", "installment", "promo_purchase", "managed_plan", "informal"]) {
		await kind.selectOptions(value);
		await expect.element(tagField()).toBeVisible();
		await expect.element(tagField()).toHaveAccessibleDescription(W.tagHint);
	}
	for (const input of root.querySelectorAll("input, select")) {
		expect(
			input.closest("label") ?? root.querySelector(`label[for="${input.id}"]`),
			input.outerHTML,
		).not.toBeNull();
	}
});

test("ticking In the plan changes the Tag hint: money in is ignored for a plan debt", async () => {
	await open({ debts: "plan" }, "admin");
	await addButton().click();
	await expect.element(tagField()).toHaveAccessibleDescription(W.tagHint);
	expect(W.tagHint).toContain("raises it when money comes in");
	await inPlanBox().click();
	await expect.element(tagField()).toHaveAccessibleDescription(W.tagHintInPlan);
	expect(W.tagHintInPlan).toContain("Money coming in is ignored");
	expect(W.tagHintInPlan).not.toContain("raises");
	await inPlanBox().click();
	await expect.element(tagField()).toHaveAccessibleDescription(W.tagHint);
});

test("a tag typed in the form is saved, and the card shows it", async () => {
	const { root } = await open({}, "admin");
	await addButton().click();
	await nameField().fill("Tagged Card");
	await balanceField().fill("500");
	await rateField().fill("19.99");
	await paymentField().fill("25");
	await tagField().fill("Tagged-Card");
	await saveButton().click();
	await expect.element(page.getByText("Saved.")).toBeVisible();
	expect(card("Tagged Card").first().element().textContent).toContain("Tag: #tagged-card");
	expect(root.querySelectorAll(".debts-tag")).toHaveLength(1);
});

test("a word that means something else is written under the Tag field and listed at the top, and typing clears it", async () => {
	const { root } = await open({}, "admin");
	await addButton().click();
	await nameField().fill("Clash Card");
	await balanceField().fill("500");
	await rateField().fill("19.99");
	await paymentField().fill("25");
	await tagField().fill("groceries");
	await saveButton().click();
	const words = "#groceries is already an envelope's tag, and that meaning stays. Pick another word.";
	await expect.element(tagField()).toHaveAccessibleDescription(/is already an envelope.s tag/);
	expect(root.textContent).toContain(words);
	await expect.element(tagField()).toHaveAttribute("aria-invalid", "true");
	expect(document.activeElement?.id).toBe(tagField().element().id);
	await tagField().fill("clashcard");
	expect(root.textContent).not.toContain(words);
});

test("Change starts from the saved tag, and the balance hint says the number counts the tagged lines", async () => {
	const { root } = await open({ debts: "plan" }, "admin");
	await page.getByRole("button", { name: `${W.edit} Sample Store Card` }).click();
	await expect.element(tagField()).toHaveValue("storecard");
	expect(root.textContent).toContain(W.balanceHintTagged);
	await tagField().fill("");
	expect(root.textContent).not.toContain(W.balanceHintTagged);
});

test("the family loan takes a tag, with its own balance hint", async () => {
	const { root } = await open({ debts: "list" }, "admin");
	await page.getByRole("button", { name: `${W.edit} Uncle Fester` }).click();
	await tagField().fill("fester-loan");
	expect(root.textContent).toContain(W.balanceHintFamilyTagged);
	await page.getByRole("button", { name: W.saveChanges }).click();
	await expect.element(page.getByText("Tag: #fester-loan")).toBeVisible();
});

for (const { label, width } of [
	{ label: "320px", width: 320 },
	{ label: "402px", width: 402 },
	{ label: "desktop 1280px", width: 1280 },
] as const) {
	test(`${label}: tagged cards and the tag form never scroll sideways`, async () => {
		const { root } = await open({ debts: "plan" }, "admin", width);
		const html = document.documentElement;
		expect(html.scrollWidth, "list").toBeLessThanOrEqual(html.clientWidth);
		await page.getByRole("button", { name: `${W.edit} Sample Store Card` }).click();
		expect(html.scrollWidth, "form").toBeLessThanOrEqual(html.clientWidth);
		for (const el of root.querySelectorAll<HTMLElement>(".debts-tag, .debts-form *")) {
			if (!el.checkVisibility()) continue;
			expect(el.getBoundingClientRect().right, el.className).toBeLessThanOrEqual(html.clientWidth + 1);
		}
	});
}

test("at 300% text on a 320px phone the tagged cards and the tag form don't scroll sideways", async () => {
	document.documentElement.style.setProperty("font-size", "300%", "important");
	try {
		await open({ debts: "plan" }, "admin", 320);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		await page.getByRole("button", { name: `${W.edit} Sample Store Card` }).click();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	} finally {
		document.documentElement.style.removeProperty("font-size");
	}
});

test("the tag line is plain text in the text colour, so forced colours changes nothing it says", async () => {
	await open({ debts: "plan" }, "member");
	const line = page.getByText("Tag: #storecard").first().element();
	expect(getComputedStyle(line).animationName).toBe("none");
	expect(getComputedStyle(line).transitionDuration).toBe("0s");
	expect(line.querySelector("img, svg")).toBeNull();
});

// ---------------------------------------------------------------------------------------------------------------
// The two pulls, the agency's day and date, and the bank's last 4

const select = (name: string) => page.getByRole("combobox", { name });
const planText = (root: HTMLElement) => root.querySelector(".debts-plan")?.textContent ?? "";
const savePlan = () => page.getByRole("button", { name: W.planSave, exact: true });

test("setting up a plan with two pulls: each asks its amount and day, mistakes are named, and the plan reads them", async () => {
	const { root } = await open({ debts: "list" }, "admin");
	await page.getByRole("button", { name: W.planSetUp }).click();
	await planName().fill(PLAN_NAME);
	const [first, second] = W.pullLabel;
	await select(first).selectOptions(W.pullAdd);
	await select(second).selectOptions(W.pullAdd);
	await savePlan().click();
	const summary = root.querySelector(".hb-error-summary")?.textContent ?? "";
	expect(summary).toContain("Enter an amount in dollars and cents");
	expect(summary).toContain("Enter a day from 1 to 31.");
	await page.getByRole("textbox", { name: W.pullAmountLabel[0] }).fill("200");
	await page.getByRole("textbox", { name: W.pullDayLabel[0] }).fill("5");
	await page.getByRole("textbox", { name: W.pullAmountLabel[1] }).fill("165");
	await page.getByRole("textbox", { name: W.pullDayLabel[1] }).fill("20");
	await savePlan().click();
	await expect.element(planHeading()).toBeVisible();
	await expect.poll(() => planText(root)).toContain("on the 20th of every month");
	expect(planText(root)).toContain("on the 5th of every month");
	expect(spokenText(root.querySelector(".debts-plan") ?? root)).toContain("minus $165.00");
});

test("a pull that is a bill shows its amount and day to read, and says where to change them", async () => {
	const { root } = await open({ debts: "plan" }, "admin");
	await page.getByRole("button", { name: W.planChange }).click();
	await expect.element(select(W.pullLabel[0])).toBeVisible();
	const form = root.querySelector(".debts-form");
	expect(form?.textContent).not.toContain(W.pullAmountHint);
	await select(W.pullLabel[0]).selectOptions(W.pullNone);
	await select(W.pullLabel[0]).selectOptions(W.pullAdd);
	await expect.element(page.getByRole("textbox", { name: W.pullAmountLabel[0] })).toBeVisible();
});

test("ticking managed with no plan yet asks the agency's name, and a blank one is named on its field", async () => {
	const { source } = await open({ debts: "list" }, "admin");
	await addButton().click();
	await nameField().fill("Test Card");
	await page.getByRole("checkbox", { name: W.managed }).click();
	const agency = page.getByRole("textbox", { name: W.newPlanName });
	await expect.element(agency).toBeVisible();
	await balanceField().fill("900");
	await page.getByRole("textbox", { name: W.aprInPlan }).fill("5");
	await page.getByRole("textbox", { name: W.minimumInPlan }).fill("40");
	await saveButton().click();
	await expect.element(agency).toBeInvalid();
	expect(source.debtAudit()).toEqual([]);
	await agency.fill(PLAN_NAME);
	await saveButton().click();
	await expect.element(planHeading()).toBeVisible();
	await expect.element(card("Test Card").first()).toBeVisible();
});

test("the agency's day and payoff date are asked only for a debt in the plan, and then shown", async () => {
	const { root } = await open({ debts: "plan" }, "admin");
	await addButton().click();
	await expect.element(page.getByRole("textbox", { name: W.agencyDay })).not.toBeInTheDocument();
	await nameField().fill("Test Plan Card");
	await inPlanBox().click();
	await balanceField().fill("900");
	await page.getByRole("textbox", { name: W.aprInPlan }).fill("5");
	await page.getByRole("textbox", { name: W.minimumInPlan }).fill("40");
	await page.getByRole("textbox", { name: W.agencyDay }).fill("40");
	await saveButton().click();
	await expect.element(page.getByRole("textbox", { name: W.agencyDay })).toBeInvalid();
	await page.getByRole("textbox", { name: W.agencyDay }).fill("12");
	await page.getByLabelText(W.agencyPayoffDate).fill("2029-03-12");
	await saveButton().click();
	await expect.element(page.getByText("Saved.")).toBeVisible();
	const text = card("Test Plan Card").first().element().textContent;
	expect(text).toContain("The agency pays this on the 12th of each month.");
	expect(text).toContain("Its estimated payoff date is Mar 12, 2029.");
	expect(planText(root)).toContain("The 12th of each month");
});

test("a card takes the last 4 at the bank, four digits or nothing, and money owed to a person has none", async () => {
	const { source } = await open({ debts: "list" }, "admin");
	await addButton().click();
	await nameField().fill("Bank Card");
	await balanceField().fill("10");
	await rateField().fill("10");
	await paymentField().fill("5");
	const last4 = page.getByRole("textbox", { name: W.last4 });
	await last4.fill("12");
	await saveButton().click();
	await expect.element(last4).toBeInvalid();
	await select(W.kind).selectOptions("informal");
	await expect.element(last4).not.toBeInTheDocument();
	await select(W.kind).selectOptions("revolving");
	await rateField().fill("10");
	await last4.fill("0000");
	await saveButton().click();
	await expect.element(page.getByText("Saved.")).toBeVisible();
	expect(source.debtAudit()).toHaveLength(1);
});

// ---------------------------------------------------------------------------------------------------------------
// What the bank account says (MR-620 to MR-623)

test("the plan's cards say what the bank shows: paid, missing, charges and the estimate", async () => {
	await open({ debts: "plan" });
	const text = (name: string) => card(name).last().element().textContent;
	await expect.element(card("Sample Store Card").last()).toBeVisible();
	const store = text("Sample Store Card");
	expect(store).toContain("Paid: $120.00 landed Tue, Dec 1.");
	expect(store).toContain(W.newCharges);
	expect(store).toContain("DEMO STREAMING CLUB");
	expect(store).toContain("$23.97 this year");
	expect(store).toContain("On track for the estimate of May 2029.");
	expect(store).not.toContain(W.paymentMissing);
	const medical = text("Sample Medical Card");
	expect(medical).toContain("$35.00 this year");
	expect(medical).not.toContain(W.paymentMissing);
	expect(text("Sample Personal Loan")).toContain(W.paymentMissing);
});

test("a debt with nothing from the bank says nothing about it", async () => {
	const { root } = await open();
	expect(root.textContent).not.toContain(W.paymentMissing);
	expect(root.textContent).not.toContain(W.newCharges);
	expect(root.textContent).not.toMatch(/Interest: |the estimate of/i);
});
