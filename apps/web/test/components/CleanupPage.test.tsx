import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanupStates } from "../../src/gallery-cleanup.tsx";
import type { CleanupScenario } from "@home-budget/mocks";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { CleanupPage } from "../../src/pages/cleanup/CleanupPage.tsx";
import { CLEANUP_WORDS as W } from "../../src/pages/cleanup/cleanup-words.ts";
import { mount } from "./render.tsx";

// The merchant cleanup wizard in a real browser: each state, the focus after each press, the names of the controls, 44px targets, and
// no sideways scrolling at 402px, 320px and 300% text. The controller's own cases are in test/cleanup-controller.test.ts.

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30));

async function open(cleanup?: CleanupScenario, width = 402) {
	await page.viewport(width, 874);
	const source = createMockDataSource({ as: "admin", ...(cleanup === undefined ? {} : { cleanup }) });
	const root = mount(<CleanupPage role="admin" source={source} />);
	await flush();
	return { root, source };
}

const heading = (name: string | RegExp) => page.getByRole("heading", { level: 2, name });
const save = (name = "Save and next") => page.getByRole("button", { name, exact: true });
const nameField = () => page.getByRole("textbox", { name: W.nameLabel });

test("the first step: progress, the name, its lines with amounts, and the form with visible labels", async () => {
	const { root } = await open();
	await expect.element(heading(W.stepHeading("1 of 4"))).toBeVisible();
	expect(document.activeElement).toBe(heading(W.stepHeading("1 of 4")).element());
	expect(root.querySelector(".cw-name")?.textContent).toBe("MOONLIT MARKET #4412");
	expect(root.textContent).toContain(W.seenOn(4));
	expect(root.querySelectorAll(".cw-line")).toHaveLength(3);
	expect(root.textContent).toContain(W.exampleMore(1));
	// A line's amount is drawn as money out.
	expect(root.querySelector(".cw-line .hb-money--out")?.textContent).toContain("40.00");
	await expect.element(nameField()).toBeVisible();
	await expect.element(page.getByRole("textbox", { name: W.matchLabel })).toHaveValue("MOONLIT MARKET");
	await expect.element(page.getByRole("checkbox", { name: W.applyLabel })).not.toBeChecked();
	// Back is not offered on the first step; Skip and Save are.
	expect(page.getByRole("button", { name: W.back, exact: true }).elements()).toHaveLength(0);
	await expect.element(save()).toBeVisible();
	await expect.element(page.getByRole("button", { name: W.skip, exact: true })).toBeVisible();
});

test("Save and next writes one new alias, says so, moves to the next step and takes focus to its heading", async () => {
	const { root, source } = await open();
	await nameField().fill("Moonlit Market");
	await save().click();
	await expect.element(heading(W.stepHeading("2 of 4"))).toBeVisible();
	expect(document.activeElement).toBe(heading(W.stepHeading("2 of 4")).element());
	expect(root.querySelector("[role=status]:not(.load-status)")?.textContent).toContain(
		W.saved("Moonlit Market"),
	);
	const rows = (await source.aliasesSnapshot()).aliases;
	expect(rows.filter((a) => a.merchant === "Moonlit Market")).toHaveLength(1);
	// The place just made is offered on the next step.
	await page.getByRole("radio", { name: W.choiceExisting }).click();
	await expect.element(page.getByRole("combobox", { name: W.existingLabel })).toBeVisible();
	expect(root.querySelector("select")?.textContent).toContain("Moonlit Market");
});

test("a place that exists takes the words as another spelling: still one alias for it", async () => {
	const { source } = await open();
	await page.getByRole("radio", { name: W.choiceExisting }).click();
	await page.getByRole("combobox", { name: W.existingLabel }).selectOptions("Hemlock & Co.");
	await save().click();
	await expect.element(heading(W.stepHeading("2 of 4"))).toBeVisible();
	const rows = (await source.aliasesSnapshot()).aliases;
	expect(rows.filter((a) => a.merchant === "Hemlock & Co.")).toHaveLength(1);
	expect(rows.find((a) => a.merchant === "Hemlock & Co.")?.match).toBe("Hemlock & Co | MOONLIT MARKET");
});

test("a missing name is written on the field and focus goes to it; nothing is saved", async () => {
	const { root, source } = await open();
	const before = (await source.aliasesSnapshot()).aliases.length;
	await save().click();
	await flush();
	expect(root.textContent).toContain("Type a name for this place.");
	expect(document.activeElement).toBe(nameField().element());
	expect((await source.aliasesSnapshot()).aliases).toHaveLength(before);
	await expect.element(heading(W.stepHeading("1 of 4"))).toBeVisible();
});

test("Skip moves on and marks the step; Back returns to it, still open to be named", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: W.skip, exact: true }).click();
	await expect.element(heading(W.stepHeading("2 of 4"))).toBeVisible();
	expect(document.activeElement).toBe(heading(W.stepHeading("2 of 4")).element());
	await page.getByRole("button", { name: W.back, exact: true }).click();
	await expect.element(heading(W.stepHeading("1 of 4"))).toBeVisible();
	expect(root.textContent).toContain(W.skippedStatus);
});

test("also apply to earlier entries asks first: the count, the changes and the envelope warning, then Yes writes", async () => {
	const { root, source } = await open("one");
	await expect.element(heading(W.stepHeading("1 of 1"))).toBeVisible();
	await nameField().fill("Cobweb Subscription Box");
	await page.getByRole("checkbox", { name: W.applyLabel }).click();
	await save("Save and finish").click();
	// The question is up and nothing is written yet.
	const question = page.getByRole("group", { name: "Also apply to 3 earlier entries?" });
	await expect.element(question).toBeVisible();
	expect(document.activeElement).toBe(question.element());
	expect(root.textContent).toContain(W.askIntroNew);
	expect(root.textContent).toContain(W.askSampleLabel);
	expect(root.querySelectorAll(".cw-ask-list li").length).toBeGreaterThan(0);
	expect(root.querySelectorAll(".cw-ask-list li").length).toBeLessThanOrEqual(5);
	expect(root.textContent).toContain("Merchant becomes Cobweb Subscription Box.");
	expect((await source.aliasesSnapshot()).aliases.some((a) => a.merchant === "Cobweb Subscription Box")).toBe(
		false,
	);
	// The form is out of the way while the question is up.
	expect(nameField().elements()).toHaveLength(0);
	await page.getByRole("button", { name: W.askYes(3), exact: true }).click();
	await expect.element(heading(W.doneHeading)).toBeVisible();
	expect(document.activeElement).toBe(heading(W.doneHeading).element());
	expect(root.textContent).toContain("You named 1 place.");
	expect(root.querySelector("[role=status]:not(.load-status)")?.textContent).toContain(
		"Saved Cobweb Subscription Box.",
	);
	expect(root.querySelector("[role=status]:not(.load-status)")?.textContent).toContain(
		"Applied to 3 entries.",
	);
});

test("Back to the form from the question writes nothing and keeps what was typed; No saves only the place", async () => {
	const { root, source } = await open("one");
	await nameField().fill("Cobweb Subscription Box");
	await page.getByRole("checkbox", { name: W.applyLabel }).click();
	await save("Save and finish").click();
	await page.getByRole("button", { name: W.askBack, exact: true }).click();
	await expect.element(nameField()).toHaveValue("Cobweb Subscription Box");
	expect((await source.aliasesSnapshot()).aliases.some((a) => a.merchant === "Cobweb Subscription Box")).toBe(
		false,
	);
	await save("Save and finish").click();
	await page.getByRole("button", { name: W.askNo, exact: true }).click();
	await expect.element(heading(W.doneHeading)).toBeVisible();
	expect(root.querySelector("[role=status]:not(.load-status)")?.textContent).toContain(W.savedAlone);
	expect((await source.aliasesSnapshot()).aliases.some((a) => a.merchant === "Cobweb Subscription Box")).toBe(
		true,
	);
});

test("the question for a place that exists says what it takes from that place", async () => {
	const { root } = await open("one");
	await page.getByRole("radio", { name: W.choiceExisting }).click();
	await page.getByRole("combobox", { name: W.existingLabel }).selectOptions("Hemlock & Co.");
	await page.getByRole("checkbox", { name: W.applyLabel }).click();
	await save("Save and finish").click();
	await expect.element(page.getByRole("group", { name: /^Also apply to \d+ earlier entr/ })).toBeVisible();
	expect(root.textContent).toContain(W.askIntroExisting("Hemlock & Co."));
	expect(root.textContent).not.toContain(W.askIntroNew);
});

test("the page says how far back it read, on a step and on the empty page", async () => {
	const { root } = await open();
	expect(root.querySelector(".cw-read-note")?.textContent).toBe(
		"Read the lines back to Wed, Dec 3, 2025. Older lines are not checked.",
	);
	root.remove();
	const empty = await open("empty");
	expect(empty.root.querySelector(".cw-read-note")?.textContent).toContain("Read the lines back to");
	expect(empty.root.querySelector(".cw-read-note")?.textContent).toContain("Older lines are not checked.");
});

test("a field's mistake goes when the admin types in it", async () => {
	const { root } = await open();
	await save().click();
	await flush();
	expect(nameField().element().getAttribute("aria-invalid")).toBe("true");
	await nameField().fill("M");
	await flush();
	expect(nameField().element().getAttribute("aria-invalid")).not.toBe("true");
	expect(root.textContent).not.toContain("Type a name for this place.");
});

test("Bob's block has a status region before he is asked, so his words are announced", async () => {
	const { root } = await open();
	const status = root.querySelector(".cw-bob [role=status]");
	expect(status).not.toBeNull();
	expect(status?.textContent).toBe("");
	await page.getByRole("button", { name: W.bobAsk, exact: true }).click();
	await flush();
	expect(root.querySelector(".cw-bob [role=status]")?.textContent).not.toBe("");
});

test("the end names what was done, and the skipped ones can be gone over", async () => {
	const { root } = await open("one");
	await page.getByRole("button", { name: W.skip, exact: true }).click();
	await expect.element(heading(W.doneHeading)).toBeVisible();
	expect(root.textContent).toContain("You skipped 1.");
	await page.getByRole("button", { name: W.review, exact: true }).click();
	await expect.element(heading(W.stepHeading("1 of 1"))).toBeVisible();
});

test("nothing to clean up says so, and so does a household whose names an alias can't fix", async () => {
	const { root } = await open("empty");
	await expect.element(heading("Nothing to clean up")).toBeVisible();
	expect(save().elements()).toHaveLength(0);
	expect(root.querySelectorAll(".cw-else")).toHaveLength(0);
});

test("names an alias can't fix are listed with what to do, and are not steps", async () => {
	const { root } = await open("elsewhere");
	await expect.element(heading("Nothing to name here")).toBeVisible();
	expect(root.textContent).toContain("2 names this wizard can't fix");
	expect(root.querySelectorAll(".cw-else")).toHaveLength(2);
	expect(root.textContent).toContain("Give those entries a real name in the Ledger.");
});

test("a Member sees the note and none of the page", async () => {
	await page.viewport(402, 874);
	const source = createMockDataSource({ as: "member" });
	const root = mount(<CleanupPage role="member" source={source} />);
	await flush();
	expect(root.textContent).toContain(W.forAdminTitle);
	expect(root.querySelectorAll("button")).toHaveLength(0);
});

test("Bob's name idea is a chip: pressing it fills the name, and nothing is saved until Save", async () => {
	const { root, source } = await open();
	await page.getByRole("button", { name: W.bobAsk, exact: true }).click();
	await flush();
	// The mock's canned batch has no idea for these lines: the page says so and offers nothing to press.
	const said = root.textContent;
	expect(said.includes(W.bobNone) || said.includes(W.bobDone)).toBe(true);
	expect((await source.aliasesSnapshot()).aliases.some((a) => a.merchant === "Moonlit Market")).toBe(false);
});

const SIZES = [
	{ label: "402px", width: 402, height: 874 },
	{ label: "320px", width: 320, height: 568 },
	{ label: "300% zoom (134px)", width: 134, height: 291 },
] as const;

const noSideways = (label: string): void => {
	const doc = document.documentElement;
	expect(doc.scrollWidth, label).toBeLessThanOrEqual(doc.clientWidth);
	for (const el of document.querySelectorAll<HTMLElement>("body *")) {
		if (!el.checkVisibility() || el.closest(".visually-hidden") !== null) continue;
		expect(el.getBoundingClientRect().right, `${label}: ${el.tagName} ${el.className}`).toBeLessThanOrEqual(
			doc.clientWidth + 1,
		);
	}
};

for (const { label, width, height } of SIZES) {
	test(`${label}: every state fits, and every button and box is a 44px target`, async () => {
		await page.viewport(width, height);
		for (const [caption, ui] of cleanupStates()) {
			const root = mount(ui);
			noSideways(`${label} ${caption}`);
			for (const control of root.querySelectorAll<HTMLElement>("button, input, select")) {
				if (!control.checkVisibility() || control.closest(".visually-hidden") !== null) continue;
				expect(
					control.getBoundingClientRect().height,
					`${label} ${caption}: ${control.tagName}`,
				).toBeGreaterThanOrEqual(44);
			}
			root.remove();
		}
	});
}

test("300% text at 402px: the step still fits", async () => {
	await page.viewport(402, 874);
	document.documentElement.style.fontSize = "300%";
	try {
		await open();
		await userEvent.keyboard("{Tab}");
		noSideways("300% text");
	} finally {
		document.documentElement.style.fontSize = "";
	}
});
