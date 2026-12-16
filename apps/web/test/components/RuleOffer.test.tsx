import { afterEach, expect, test, vi } from "vitest";
import { render } from "preact";
import { page, userEvent } from "vitest/browser";
import { RuleOfferView, type RuleOfferViewProps } from "../../src/pages/rule-offer/RuleOffer.tsx";
import { galleryRuleQuestions, ruleOfferStates } from "../../src/gallery-rule-offer.tsx";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { mount } from "./render.tsx";

// The offer after a fix: each state, focus, size and the width of a small phone.

afterEach(async () => {
	await page.viewport(414, 800);
});

const states = ruleOfferStates();
const node = (title: RegExp) => {
	const found = states.find((s) => title.test(s.title));
	if (found === undefined) throw new Error(`no state ${String(title)}`);
	return found.node;
};
const noop = () => {};
const props = (over: Partial<RuleOfferViewProps> = {}): RuleOfferViewProps => ({
	question: undefined,
	applyEarlier: false,
	busy: false,
	said: "",
	questionSeq: 0,
	saidSeq: 0,
	onApplyEarlier: noop,
	onYes: noop,
	onOnce: noop,
	...over,
});

test("with no question and nothing said it shows no words, but its polite live region is already on the page", () => {
	const root = mount(<RuleOfferView {...props()} />);
	expect(root.textContent).toBe("");
	const live = root.querySelectorAll('[aria-live="polite"]');
	expect(live).toHaveLength(1);
	expect(live.item(0).getAttribute("role")).toBeNull();
	expect(root.querySelector('[role="status"]')).toBeNull();
});

test("the live region is the same element before and after the words arrive, so they are announced", () => {
	const root = mount(<RuleOfferView {...props()} />);
	const before = root.querySelector('[aria-live="polite"]');
	render(<RuleOfferView {...props({ said: "Done." })} />, root);
	expect(root.querySelector('[aria-live="polite"]')).toBe(before);
	expect(before?.textContent).toBe("Done.");
});

test("ticking the box shows the count before Yes, and Yes is described by it", async () => {
	const root = mount(node(/ticked/));
	await expect.element(page.getByText("12 earlier entries would change.")).toBeVisible();
	const yes = page.getByRole("button", { name: "Yes, always" }).element();
	const count = root.querySelector(".rule-offer-count");
	expect(yes.getAttribute("aria-describedby")).toBe(count?.id);
	expect(count?.getAttribute("aria-live")).toBe("polite");
});

test("while counting, Yes is aria-disabled and keeps focus", async () => {
	mount(node(/^Counting/));
	await expect.element(page.getByText("Counting the earlier entries.")).toBeVisible();
	const yes = page.getByRole("button", { name: "Yes, always" });
	await expect.element(yes).toHaveAttribute("aria-disabled", "true");
	const button = yes.element();
	if (!(button instanceof HTMLElement)) throw new Error("not a button");
	button.focus();
	expect(document.activeElement).toBe(button);
	button.click();
	expect(document.activeElement).toBe(button);
});

test("a busy Yes is aria-disabled, not disabled: it keeps keyboard focus", () => {
	const root = mount(<RuleOfferView {...props({ busy: true })} question={galleryRuleQuestions().fresh} />);
	const yes = [...root.querySelectorAll("button")].find((b) => b.textContent === "Yes, always");
	if (yes === undefined) throw new Error("no Yes");
	expect(yes.hasAttribute("disabled")).toBe(false);
	expect(yes.getAttribute("aria-disabled")).toBe("true");
	yes.focus();
	expect(document.activeElement).toBe(yes);
});

test("a new rule: a labelled group with the question, an unticked box, and the two answers", async () => {
	mount(node(/^A new rule/));
	const group = page.getByRole("group", { name: "Always put Sample Cafe in Dining out?" });
	await expect.element(group).toBeVisible();
	await expect
		.element(page.getByRole("checkbox", { name: "Also apply to earlier entries" }))
		.not.toBeChecked();
	await expect.element(page.getByRole("button", { name: "Yes, always" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Just this once" })).toBeVisible();
});

test("a rule that exists: the question names the rule and both envelopes, and the Yes says change", async () => {
	mount(node(/^A rule that exists/));
	await expect
		.element(
			page.getByRole("group", {
				name: "Change the rule for Sample Grocer from Groceries to Dining out?",
			}),
		)
		.toBeVisible();
	await expect.element(page.getByRole("button", { name: "Yes, change it" })).toBeVisible();
});

test("the box shows ticked when asked", async () => {
	mount(node(/ticked/));
	await expect.element(page.getByRole("checkbox", { name: "Also apply to earlier entries" })).toBeChecked();
});

test("a press on its way is aria-disabled on both answers", async () => {
	mount(node(/Saving the rule/));
	await expect
		.element(page.getByRole("button", { name: "Yes, always" }))
		.toHaveAttribute("aria-disabled", "true");
	await expect
		.element(page.getByRole("button", { name: "Just this once" }))
		.toHaveAttribute("aria-disabled", "true");
});

test("each answer is said in words in a polite live region that stays on the page", () => {
	for (const [title, words] of [
		[/^After Yes, always/, "Done. Later charges from Sample Cafe go to Dining out."],
		[/earlier entries applied/, "Done. Sample Grocer now goes to Dining out. Applied to 4 entries."],
		[/^After Just this once/, "Okay, just this once. No rule for Sample Cafe."],
		[/could not be saved/, "Couldn't reach the server, so the rule was not saved. Check the Aliases page."],
	] as const) {
		const root = mount(node(title));
		const live = root.querySelector('.rule-offer-status[aria-live="polite"]');
		expect(live?.textContent).toBe(words);
		// Its own line: not a second role=status (the Ledger's edit form counts on one).
		expect(root.querySelector('[role="status"]')).toBeNull();
	}
});

test("the buttons call their handlers", async () => {
	const onYes = vi.fn();
	const onOnce = vi.fn();
	const onApplyEarlier = vi.fn();
	mount(
		<RuleOfferView {...props({ onYes, onOnce, onApplyEarlier })} question={galleryRuleQuestions().fresh} />,
	);
	await userEvent.click(page.getByRole("button", { name: "Yes, always" }));
	await userEvent.click(page.getByRole("button", { name: "Just this once" }));
	await userEvent.click(page.getByRole("checkbox", { name: "Also apply to earlier entries" }));
	expect(onYes).toHaveBeenCalledTimes(1);
	expect(onOnce).toHaveBeenCalledTimes(1);
	expect(onApplyEarlier).toHaveBeenCalledWith(true);
});

test("focus goes to the question when it opens and to the status line after an answer", () => {
	const opened = mount(
		<RuleOfferView {...props({ questionSeq: 1 })} question={galleryRuleQuestions().fresh} />,
	);
	expect(document.activeElement).toBe(opened.querySelector('[role="group"]'));
	const said = mount(<RuleOfferView {...props({ saidSeq: 1, said: "Done." })} />);
	expect(document.activeElement).toBe(said.querySelector('[aria-live="polite"]'));
});

test("the targets are 44px and nothing scrolls sideways on a 320px phone", async () => {
	await page.viewport(320, 700);
	const root = mount(node(/^A new rule/));
	await expect.element(page.getByRole("button", { name: "Yes, always" })).toBeVisible();
	for (const el of root.querySelectorAll("button, input[type=checkbox]")) {
		expect(el.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	}
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
});

// ---------------------------------------------------------------------------------------------------------------
// On the Ledger page

async function moveLynx(as: "admin" | "member") {
	const source = createMockDataSource({ as });
	const root = mount(<LedgerPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Add a transaction", exact: true })).toBeVisible();
	await userEvent.click(page.getByRole("button", { name: /^Edit Lurch Hardware/ }).first());
	const select = page.getByLabelText("Which envelope?");
	await expect.element(select).toBeVisible();
	const element = select.element();
	if (!(element instanceof HTMLSelectElement)) throw new Error("not a select");
	const other = [...element.options].find((o) => o.value !== "" && o.value !== element.value);
	if (other === undefined) throw new Error("no other envelope");
	await userEvent.selectOptions(select, other.value);
	await userEvent.click(page.getByRole("button", { name: "Save changes" }));
	return { root, source, label: other.textContent };
}

test("on the Ledger, the admin moving a line to another envelope is asked, and Yes writes one alias and says so", async () => {
	const { root, source, label } = await moveLynx("admin");
	const group = page.getByRole("group", { name: /^(Always put|Change the rule for) Lurch Hardware/ });
	await expect.element(group).toBeVisible();
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(group.element());
	});
	const before = (await source.aliasesSnapshot()).aliases.length;
	await userEvent.click(page.getByRole("button", { name: /^Yes, / }));
	await vi.waitFor(() => {
		expect(root.querySelector('[aria-live="polite"].rule-offer-status')?.textContent).toContain(label);
	});
	expect(root.querySelector('[role="group"].rule-offer-group')).toBeNull();
	const after = (await source.aliasesSnapshot()).aliases.filter((a) => a.merchant === "Lurch Hardware");
	expect(after).toHaveLength(1);
	expect((await source.aliasesSnapshot()).aliases.length - before).toBeLessThanOrEqual(1);
});

test("on the Ledger, a Member is never asked", async () => {
	const { root } = await moveLynx("member");
	await expect.element(page.getByText(/Moved|Saved|Changed|Updated/).first()).toBeVisible();
	expect(root.querySelector(".rule-offer-group")).toBeNull();
	expect(root.querySelector(".rule-offer-status")?.textContent).toBe("");
});

test("on the Ledger, ticking the box shows how many earlier entries would change before Yes is pressed", async () => {
	const { root } = await moveLynx("admin");
	await expect
		.element(page.getByRole("group", { name: /^(Always put|Change the rule for) Lurch Hardware/ }))
		.toBeVisible();
	await userEvent.click(page.getByRole("checkbox", { name: "Also apply to earlier entries" }));
	await vi.waitFor(() => {
		expect(root.querySelector(".rule-offer-count")?.textContent).toMatch(
			/^(No earlier entries|\d+ earlier entr(y|ies)) would change\./,
		);
	});
	// Nothing is saved yet: the question is still there.
	expect(root.querySelector(".rule-offer-group")).not.toBeNull();
});
