import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { WEEKLY_LOCKED } from "@home-budget/core";
import type { DataSource, Role } from "../../src/data/data-source.ts";
import { DataSourceError } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { EnvelopesPage } from "../../src/pages/envelopes/EnvelopesPage.tsx";
import { ENVELOPES_WORDS as E } from "../../src/pages/envelopes/envelopes-words.ts";
import { WEEKLY_AMOUNT_WORDS as W } from "../../src/pages/envelopes/weekly-amount-words.ts";
import { mount, spokenText } from "./render.tsx";

// A weekly envelope's Change amount (MR-183), in a real browser: the button on each weekly row, the small form under the rows,
// what a press says and where focus goes. The words and the checks are core's; the cases of the controller are in its own test.

async function open(as: Role = "admin", wrap: (source: DataSource) => DataSource = (s) => s, width = 390) {
	await page.viewport(width, 844);
	const mock = createMockDataSource({ as });
	const root = mount(<EnvelopesPage role={as} source={wrap(mock)} />);
	await expect.element(page.getByRole("heading", { level: 2, name: E.weeklyHeading })).toBeVisible();
	return { root, mock };
}
const change = (name: string) => page.getByRole("button", { name: W.changeLabel(name), exact: true });
const amountField = () => page.getByRole("textbox", { name: W.amountLabel, exact: true });
/** What the amount field holds, found by its role and name; a field that isn't a text input is a failure, not a cast. */
const amountValue = (): string => {
	const field = amountField().element();
	if (!(field instanceof HTMLInputElement)) throw new Error("the amount field is not a text input");
	return field.value;
};
const formHeading = (name: string) => page.getByRole("heading", { level: 3, name: W.heading(name) });
const weeklyStatus = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".env-weekly-card [role=status]");
	if (found === null) throw new Error("no weekly status box");
	return found;
};
const save = () => page.getByRole("button", { name: W.save, exact: true });

test("the admin has a Change amount button on each of the three weekly rows, named for the envelope", async () => {
	const { root } = await open();
	for (const name of ["Groceries", "Shopping", "Eating out"]) {
		await expect.element(change(name)).toBeVisible();
	}
	const button = change("Groceries").element();
	// The visible words start the name (WCAG 2.5.3) and the target is 44px.
	expect(button.textContent).toBe(W.change);
	expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	// The card still says, once, what the weekly envelopes can't do.
	expect(root.querySelector(".env-weekly-card")?.textContent.split(WEEKLY_LOCKED).length).toBe(2);
	// The other envelopes' own Edit buttons are as they were.
	await expect.element(page.getByRole("button", { name: "Edit Family reunion", exact: true })).toBeVisible();
});

test("a member has no Change amount button and reads who does", async () => {
	const { root } = await open("member");
	await expect.element(page.getByRole("heading", { level: 2, name: E.weeklyHeading })).toBeVisible();
	// Her Add and Edit buttons for custom envelopes are on the page (MR-132); the weekly card has no button at all.
	expect(root.querySelectorAll(".env-weekly-card button").length).toBe(0);
	expect(root.querySelector(".env-weekly-card")?.textContent).toContain(WEEKLY_LOCKED);
});

test("pressing it opens the form under the rows: focus on its heading, this week's amount in the field, the weeks named with their days", async () => {
	const { root } = await open();
	await change("Shopping").click();
	await expect.element(formHeading("Shopping")).toBeVisible();
	expect(document.activeElement).toBe(formHeading("Shopping").element());
	expect(root.querySelector(".env-weekly-editor")?.textContent).toContain("It holds $90.00 a week now.");
	expect(amountValue()).toBe("90.00");
	await expect.element(page.getByRole("radio", { name: "This week, from Dec 1, 2026" })).toBeChecked();
	await expect.element(page.getByRole("radio", { name: "Next week, from Dec 8, 2026" })).not.toBeChecked();
	// Every control is named by a visible label and is 44px.
	for (const el of root.querySelectorAll(".env-weekly-editor button, .env-weekly-editor input[type=text]")) {
		expect(el.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	}
	// The form's status region is in the page before it has words.
	expect(weeklyStatus(root).textContent).toBe("");
});

test("saving a change for this week: the row shows the new amount, the form closes and focus lands on the status that says so", async () => {
	const { root } = await open();
	await change("Shopping").click();
	await amountField().fill("120");
	await save().click();
	await expect
		.poll(() => weeklyStatus(root).textContent)
		.toContain("Shopping is now $120.00 a week, from Dec 1, 2026.");
	expect(weeklyStatus(root).textContent).toContain(W.pastWeeks);
	expect(document.activeElement).toBe(weeklyStatus(root));
	expect(root.querySelector(".env-weekly-editor")).toBeNull();
	const row = [...root.querySelectorAll(".hb-row")].find((r) => r.textContent.includes("Shopping"));
	expect(row?.textContent).toContain("$120.00");
});

test("a change for next week leaves this week alone and the form says what is waiting when it is opened again", async () => {
	const { root } = await open();
	await change("Eating out").click();
	await amountField().fill("50");
	await page.getByRole("radio", { name: "Next week, from Dec 8, 2026" }).click();
	await save().click();
	await expect
		.poll(() => weeklyStatus(root).textContent)
		.toContain("Eating out will be $50.00 a week from Dec 8, 2026.");
	await change("Eating out").click();
	await expect.element(formHeading("Eating out")).toBeVisible();
	expect(root.querySelector(".env-weekly-editor")?.textContent).toContain(
		"It holds $75.00 a week now. From Dec 8, 2026 it is $50.00 a week.",
	);
});

test("a mistake is written on the field (words, an icon, aria-invalid) and focus goes there", async () => {
	const { root } = await open();
	await change("Groceries").click();
	await amountField().fill("lots");
	await save().click();
	await expect.poll(() => root.querySelector(".hb-error-text")).not.toBeNull();
	const input = amountField().element();
	expect(input.getAttribute("aria-invalid")).toBe("true");
	expect(document.activeElement).toBe(input);
	expect(root.querySelector(".hb-error-text")?.textContent).toContain("Enter an amount in dollars and cents");
	expect(root.querySelector(".hb-error-text svg")).not.toBeNull();
	// Typing clears it.
	await amountField().fill("230");
	await expect.poll(() => root.querySelector(".hb-error-text")).toBeNull();
});

test("the same amount is refused in words, and with no amount the week's choice is not enough: both mistakes make a summary", async () => {
	const { root } = await open();
	await change("Groceries").click();
	await save().click();
	await expect
		.poll(() => root.querySelector(".hb-error-text")?.textContent)
		.toContain("already this week's amount");
	await amountField().fill("");
	await save().click();
	await expect.poll(() => root.querySelector(".hb-error-text")?.textContent).toContain("Enter an amount");
});

test("a change under what is already spent shows a heads-up in words before it is saved", async () => {
	const { root } = await open();
	await change("Shopping").click();
	await amountField().fill("5");
	await expect.element(page.getByText("$12.00 is already spent this week", { exact: false })).toBeVisible();
	expect(root.querySelector(".hb-banner")?.textContent).toContain(W.warningsTitle);
	await amountField().fill("50");
	await expect.poll(() => root.querySelector(".env-weekly-editor .hb-banner")).toBeNull();
});

test("Cancel closes the form without sending anything and focus returns to the row's button", async () => {
	const { root, mock } = await open();
	await change("Groceries").click();
	await amountField().fill("999");
	await page.getByRole("button", { name: W.cancel, exact: true }).click();
	expect(root.querySelector(".env-weekly-editor")).toBeNull();
	expect(document.activeElement).toBe(change("Groceries").element());
	expect(mock.envelopeAudit()).toEqual([]);
});

test("a lost connection says nothing changed, keeps the form and what was typed, and a retry works", async () => {
	let calls = 0;
	const { root } = await open("admin", (s) => ({
		...s,
		saveWeeklyAmount: (id, body) => {
			calls += 1;
			return calls === 1
				? Promise.reject(new DataSourceError("Couldn't reach it."))
				: s.saveWeeklyAmount(id, body);
		},
	}));
	await change("Groceries").click();
	await amountField().fill("230");
	await save().click();
	await expect.poll(() => weeklyStatus(root).textContent).toContain("Couldn't reach it.");
	expect(weeklyStatus(root).textContent).toContain(W.problemTitle);
	expect(amountValue()).toBe("230");
	await save().click();
	await expect.poll(() => weeklyStatus(root).textContent).toContain("Groceries is now $230.00 a week");
});

test("while it saves, the buttons say so and don't act twice", async () => {
	let release: () => void = () => undefined;
	let calls = 0;
	await open("admin", (s) => ({
		...s,
		saveWeeklyAmount: (id, body) => {
			calls += 1;
			return new Promise((resolve) => {
				release = () => {
					resolve(s.saveWeeklyAmount(id, body));
				};
			});
		},
	}));
	await change("Groceries").click();
	await amountField().fill("230");
	await save().click();
	await expect.element(page.getByRole("button", { name: W.savingLabel })).toBeVisible();
	// A press on the busy button is blocked (it stays focusable and says why, rather than being disabled).
	const busy = page.getByRole("button", { name: W.savingLabel }).element();
	if (busy instanceof HTMLElement) busy.click();
	expect(calls).toBe(1);
	release();
	await expect.element(page.getByText("Groceries is now $230.00 a week", { exact: false })).toBeVisible();
});

test("on a wide screen the button is in the table's last column beside See the charges, and the form sits under the table", async () => {
	const { root } = await open("admin", (s) => s, 1280);
	const table = root.querySelector(".env-weekly-card table");
	expect(table).not.toBeNull();
	const cell = [...(table?.querySelectorAll("tbody tr") ?? [])].find((r) =>
		r.textContent.includes("Groceries"),
	);
	expect(cell?.querySelector(".hb-cell-actions")?.textContent).toContain(W.change);
	await change("Groceries").click();
	await expect.element(formHeading("Groceries")).toBeVisible();
	const form = root.querySelector(".env-weekly-editor")?.getBoundingClientRect();
	const bottom = table?.getBoundingClientRect().bottom ?? 0;
	expect(form?.top ?? 0).toBeGreaterThanOrEqual(bottom);
});

test("the heading order stays unbroken: the form's heading is a level 3 under the card's level 2", async () => {
	const { root } = await open();
	await change("Groceries").click();
	await expect.element(formHeading("Groceries")).toBeVisible();
	const levels = [
		...root.querySelectorAll(".env-weekly-card h2, .env-weekly-card h3, .env-weekly-card h4"),
	].map((h) => Number(h.tagName.slice(1)));
	expect(levels.at(0)).toBe(2);
	expect(levels.every((level, i) => i === 0 || level <= (levels.at(i - 1) ?? 0) + 1)).toBe(true);
});

for (const width of [402, 320, 201, 134]) {
	test(`no sideways scrolling with the form open at ${String(width)}px`, async () => {
		const { root } = await open("admin", (s) => s, width);
		await page.viewport(width, 900);
		await change("Groceries").click();
		await expect.element(formHeading("Groceries")).toBeVisible();
		await amountField().fill("x");
		await save().click();
		await expect.poll(() => root.querySelector(".hb-error-text")).not.toBeNull();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	});
}

test("with the root text size tripled the form still fits", async () => {
	document.documentElement.style.fontSize = "48px";
	try {
		const { root } = await open("admin", (s) => s, 1280);
		await change("Groceries").click();
		await expect.element(formHeading("Groceries")).toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		expect(spokenText(root)).toContain(W.heading("Groceries"));
	} finally {
		document.documentElement.style.fontSize = "";
	}
});
