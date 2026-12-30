import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { DataSourceError, type DataSource, type Role } from "../../src/data/data-source.ts";
import { getDataSource } from "../../src/data/index.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { App } from "../../src/App.tsx";
import { AskBobDock } from "../../src/pages/bob/AskBobDock.tsx";
import { DockContext } from "../../src/pages/bob/dock-context.ts";
import { DOCK_WORDS as D } from "../../src/pages/bob/bob-dock-words.ts";
import { navigate } from "../../src/router.ts";
import { BOB_WORDS as W } from "../../src/pages/bob/bob-words.ts";
import { mount } from "./render.tsx";

// What Bob suggests that writes, in the docked box: a card with core's exact words, native buttons, a result that takes focus.

async function open(as: Role = "member", width = 402, wrap: (source: DataSource) => DataSource = (s) => s) {
	await page.viewport(width, 874);
	const mock = createMockDataSource({ as });
	const saved = { count: 0 };
	const root = mount(
		<DockContext.Provider value={true}>
			<h1>A page</h1>
			<AskBobDock
				source={wrap(mock)}
				onSaved={() => {
					saved.count += 1;
				}}
			/>
		</DockContext.Provider>,
	);
	await expect.element(field()).toBeVisible();
	return { root, source: mock, saved };
}
const field = () => page.getByRole("textbox", { name: D.label, exact: true });
const ask = async (text: string): Promise<void> => {
	await field().fill(text);
	await page.getByRole("button", { name: D.ask, exact: true }).click();
};
const button = (name: string) => page.getByRole("button", { name, exact: true });
const result = () => page.getByRole("status", { name: W.proposal.resultLabel });

test("a typed request shows the card: written kind line, core's words, Confirm and Cancel as 44px buttons, focus on the card", async () => {
	const { root } = await open();
	await ask("I put $25 toward the greenhouse");
	await expect.element(page.getByText(W.kindLine.proposal, { exact: true })).toBeVisible();
	const heading = page.getByRole("heading", { level: 2, name: W.proposal.heading });
	await expect.element(heading).toBeVisible();
	expect(document.activeElement).toBe(heading.element());
	expect(root.querySelector(".bob-proposal-text")?.textContent).toContain("$25.00");
	await expect.element(page.getByText(W.proposal.window)).toBeVisible();
	for (const name of [W.proposal.confirm, W.proposal.cancel]) {
		const box = button(name).element().getBoundingClientRect();
		expect(box.height, name).toBeGreaterThanOrEqual(44);
		expect(box.width, name).toBeGreaterThanOrEqual(44);
	}
	// Nothing has been written.
	expect(root.querySelector("[role=status].bob-proposal-result")?.textContent).toBe("");
});

test("Confirm saves once: the result takes focus, the buttons are gone, and Undo takes it back", async () => {
	const { root, source } = await open();
	const before = (await source.plansSnapshot()).plans.find((p) => p.name.startsWith("Greenhouse"))?.deposits
		.length;
	await ask("I put $25 toward the greenhouse");
	await button(W.proposal.confirm).click();
	await expect.element(page.getByText(W.proposal.saved, { exact: true })).toBeVisible();
	expect(document.activeElement).toBe(result().element());
	expect(root.querySelectorAll(".bob-proposal-buttons")).toHaveLength(0);
	const now = (await source.plansSnapshot()).plans.find((p) => p.name.startsWith("Greenhouse"))?.deposits
		.length;
	expect(now).toBe((before ?? 0) + 1);
	await expect.element(button(W.proposal.undo)).toBeVisible();
	expect(button(W.proposal.undo).element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	await button(W.proposal.undo).click();
	await expect.element(page.getByText(W.proposal.undone, { exact: true })).toBeVisible();
	expect(document.activeElement).toBe(result().element());
	expect(root.querySelectorAll(".bob-proposal-undo")).toHaveLength(0);
	const after = (await source.plansSnapshot()).plans.find((p) => p.name.startsWith("Greenhouse"))?.deposits
		.length;
	expect(after).toBe(before);
});

test("Cancel says nothing was saved and removes the buttons", async () => {
	const { root, source } = await open();
	const writes = source.writes().length;
	await ask("add a charge of $12.50 at Corner Market on Groceries");
	await button(W.proposal.cancel).click();
	await expect.element(page.getByText("That was cancelled, so nothing was saved.")).toBeVisible();
	expect(root.querySelectorAll(".bob-proposal-buttons")).toHaveLength(0);
	expect(source.writes()).toHaveLength(writes);
});

test("choices are native radios; Confirm says why it waits until one is picked, and only the picked one is saved", async () => {
	const { root, source } = await open();
	const plans = (await source.plansSnapshot()).plans.length;
	await ask("I want to buy a laptop for $400");
	const radios = [...root.querySelectorAll<HTMLInputElement>(".bob-proposal-pick input[type=radio]")];
	expect(radios.length).toBeGreaterThanOrEqual(2);
	expect(root.querySelector(".bob-proposal-pick legend")?.textContent).toBe(W.proposal.pickLegend);
	for (const radio of radios) expect(radio.checked).toBe(false);
	const confirm = button(W.proposal.confirm);
	expect(confirm.element().getAttribute("aria-disabled")).toBe("true");
	await expect.element(page.getByText(W.proposal.pickFirst)).toBeVisible();
	// A press on it does nothing (it is aria-disabled, not removed).
	confirm.element().dispatchEvent(new MouseEvent("click", { bubbles: true }));
	expect((await source.plansSnapshot()).plans).toHaveLength(plans);
	const second = radios[1];
	if (second === undefined) throw new Error("no second choice");
	await page.getByRole("radio").nth(1).click();
	expect(second.checked).toBe(true);
	await confirm.click();
	await expect.element(page.getByText(W.proposal.saved, { exact: true })).toBeVisible();
	expect((await source.plansSnapshot()).plans).toHaveLength(plans + 1);
});

test("a refused confirm is said in words, with Not saved first", async () => {
	await open("member", 402, (s) => ({
		...s,
		bobProposalConfirm: () =>
			Promise.resolve({ result: "refused", message: "Groceries has $5.00 left, so that doesn't fit." }),
	}));
	await ask("add a charge of $12.50 at Corner Market on Groceries");
	await button(W.proposal.confirm).click();
	await expect.element(page.getByText(W.proposal.notSaved, { exact: true })).toBeVisible();
	await expect.element(page.getByText("Groceries has $5.00 left, so that doesn't fit.")).toBeVisible();
});

test("an expired suggestion is said in words", async () => {
	await open("member", 402, (s) => ({
		...s,
		bobProposalConfirm: () =>
			Promise.resolve({ result: "expired", message: "That suggestion has run out of time. Ask me again." }),
	}));
	await ask("add a charge of $12.50 at Corner Market on Groceries");
	await button(W.proposal.confirm).click();
	await expect.element(page.getByText("That suggestion has run out of time. Ask me again.")).toBeVisible();
});

test("a lost connection changes nothing and leaves the buttons for another try", async () => {
	let calls = 0;
	const { root } = await open("member", 402, (s) => ({
		...s,
		bobProposalConfirm: (id) => {
			calls += 1;
			return calls === 1 ? Promise.reject(new DataSourceError("down")) : s.bobProposalConfirm(id);
		},
	}));
	await ask("add a charge of $12.50 at Corner Market on Groceries");
	await button(W.proposal.confirm).click();
	await expect.element(page.getByText(W.proposal.unreachable)).toBeVisible();
	expect(root.querySelectorAll(".bob-proposal-buttons")).toHaveLength(1);
	await button(W.proposal.confirm).click();
	await expect.element(page.getByText(W.proposal.saved, { exact: true })).toBeVisible();
	expect(root.querySelectorAll(".bob-proposal-buttons")).toHaveLength(0);
});

test("text in a suggestion is plain text, never markup", async () => {
	const { root } = await open("member", 402, (s) => ({
		...s,
		askBob: () =>
			Promise.resolve({
				kind: "proposal",
				text: "<b>Here</b> is what I'd do.",
				choices: [{ id: "bp_x", label: "Do it", text: '<img src=x onerror="alert(1)"> Add $1.00.' }],
				expiresAt: "2026-12-03T15:15:00.000Z",
			}),
	}));
	await ask("anything");
	await expect.element(page.getByText("Add $1.00.", { exact: false })).toBeVisible();
	expect(root.querySelector(".bob-proposal img")).toBeNull();
	expect(root.querySelector(".bob-words b")).toBeNull();
});

for (const [label, width, height] of [
	["320px", 320, 568],
	["300% zoom (134px)", 134, 291],
] as const) {
	test(`a suggestion with choices, a result and an Undo never scrolls sideways at ${label}`, async () => {
		const { root } = await open("member", width);
		await page.viewport(width, height);
		await ask("I want to buy a laptop for $400");
		await expect.element(page.getByRole("heading", { level: 2, name: W.proposal.heading })).toBeVisible();
		const html = document.documentElement;
		expect(html.scrollWidth, "choices").toBeLessThanOrEqual(html.clientWidth);
		await page.getByRole("radio").nth(0).click();
		await button(W.proposal.confirm).click();
		await expect.element(page.getByText(W.proposal.saved, { exact: true })).toBeVisible();
		expect(html.scrollWidth, "saved").toBeLessThanOrEqual(html.clientWidth);
		for (const el of root.querySelectorAll(".bob-proposal *")) {
			expect(el.getBoundingClientRect().right, `${el.tagName} ${el.className}`).toBeLessThanOrEqual(
				html.clientWidth + 1,
			);
		}
	});
}

test("the largest text size on a phone: nothing scrolls sideways", async () => {
	document.documentElement.style.setProperty("font-size", "310%", "important");
	try {
		await open("member", 390);
		await ask("I put $25 toward the greenhouse");
		await expect.element(page.getByRole("heading", { level: 2, name: W.proposal.heading })).toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
	} finally {
		document.documentElement.style.removeProperty("font-size");
	}
});

test("the page is told to read again after a save and after its Undo, not after a cancel or a refusal", async () => {
	const { saved } = await open();
	await ask("I put $25 toward the greenhouse");
	await expect.element(button(W.proposal.confirm)).toBeVisible();
	expect(saved.count).toBe(0);
	await button(W.proposal.confirm).click();
	await expect.element(page.getByText(W.proposal.saved, { exact: true })).toBeVisible();
	await expect.poll(() => saved.count).toBe(1);
	await button(W.proposal.undo).click();
	await expect.element(page.getByText(W.proposal.undone, { exact: true })).toBeVisible();
	await expect.poll(() => saved.count).toBe(2);
});

test("a cancel and a refused confirm change nothing, so the page is left alone", async () => {
	const { saved } = await open("member", 402, (s) => ({
		...s,
		bobProposalConfirm: () => Promise.resolve({ result: "refused", message: "That doesn't fit." }),
	}));
	await ask("add a charge of $12.50 at Corner Market on Groceries");
	await button(W.proposal.confirm).click();
	await expect.element(page.getByText(W.proposal.notSaved, { exact: true })).toBeVisible();
	await ask("add a charge of $12.50 at Corner Market on Groceries");
	await button(W.proposal.cancel).click();
	await expect.element(page.getByText("That was cancelled, so nothing was saved.")).toBeVisible();
	expect(saved.count).toBe(0);
});

/**
 * Waits for the page's own cards. The box doesn't count: the conversation is shared, so it can show an earlier test's card
 * (with its heading) before the page has read anything.
 */
const loaded = (root: HTMLElement): Promise<void> =>
	expect
		.poll(() => [...root.querySelectorAll("main h2")].filter((h) => h.closest(".bob-dock") === null).length)
		.toBeGreaterThan(0);

for (const path of ["/spend", "/dashboard", "/ledger"]) {
	test(`a charge confirmed in the box on ${path} is read back by the page under it, without reloading it`, async () => {
		await page.viewport(1280, 900);
		history.replaceState(null, "", `${path}?as=admin`);
		navigate(path, { replace: true });
		const root = mount(<App />);
		await expect.element(field()).toBeVisible();
		const main = () => root.querySelector("main")?.textContent ?? "";
		await loaded(root);
		await ask("add a charge of $12.50 at Corner Market on Groceries");
		await expect.element(button(W.proposal.confirm)).toBeVisible();
		const dockText = () => root.querySelector(".bob-dock")?.textContent ?? "";
		const before = main().replace(dockText(), "");
		await button(W.proposal.confirm).click();
		await expect.element(page.getByText(W.proposal.saved, { exact: true })).toBeVisible();
		await expect.poll(() => main().replace(dockText(), "")).not.toBe(before);
		expect(root.querySelector(".bob-dock .bob-proposal")).not.toBeNull();
		history.replaceState(null, "", "/");
	});
}

test("a charge confirmed in the box on /envelopes makes the page under it read again, without reloading it", async () => {
	await page.viewport(1280, 900);
	history.replaceState(null, "", "/envelopes?as=admin");
	navigate("/envelopes", { replace: true });
	const root = mount(<App />);
	await expect.element(field()).toBeVisible();
	await loaded(root);
	// The demo's envelope numbers only follow other pages in the public demo, so the read is what is checked here.
	const reads = vi.spyOn(await getDataSource(), "envelopesEditorSnapshot");
	try {
		await ask("add a charge of $12.50 at Corner Market on Groceries");
		await button(W.proposal.confirm).click();
		await expect.element(page.getByText(W.proposal.saved, { exact: true })).toBeVisible();
		await expect.poll(() => reads.mock.calls.length).toBe(1);
		expect(root.querySelector(".bob-dock .bob-proposal")).not.toBeNull();
	} finally {
		reads.mockRestore();
		history.replaceState(null, "", "/");
	}
});

/** The real app on a page, for what has to survive a change of page. */
async function app(path: string, as: Role = "admin"): Promise<HTMLElement> {
	await page.viewport(1280, 900);
	history.replaceState(null, "", `${path}?as=${as}`);
	navigate(path, { replace: true });
	const root = mount(<App />);
	await expect.element(field()).toBeVisible();
	await loaded(root);
	return root;
}
const heading = () => page.getByRole("heading", { level: 2, name: W.proposal.heading });
/** Changes page and waits for that page's own box (the old one is gone once the new heading is up). */
async function goTo(path: string, title: string): Promise<void> {
	navigate(path);
	await expect.element(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
	await expect.element(field()).toBeVisible();
}

test("a suggestion still waits for Confirm after a change of page, its Undo stays too, and neither takes focus", async () => {
	const root = await app("/spend", "member");
	try {
		await ask("I put $25 toward the greenhouse");
		await expect.element(button(W.proposal.confirm)).toBeVisible();
		await goTo("/envelopes", "Envelopes");
		await expect.element(button(W.proposal.confirm)).toBeVisible();
		expect(root.querySelector(".bob-dock")?.contains(document.activeElement)).toBe(false);
		await button(W.proposal.confirm).click();
		await expect.element(page.getByText(W.proposal.saved, { exact: true })).toBeVisible();
		expect(document.activeElement).toBe(result().element());
		await goTo("/spend", "Can I spend this?");
		await expect.element(button(W.proposal.undo)).toBeVisible();
		expect(root.querySelector(".bob-dock")?.contains(document.activeElement)).toBe(false);
		await button(W.proposal.undo).click();
		await expect.element(page.getByText(W.proposal.undone, { exact: true })).toBeVisible();
	} finally {
		history.replaceState(null, "", "/");
	}
});

test("Close is what puts a suggestion away: the next page has no card", async () => {
	const root = await app("/spend", "member");
	try {
		await ask("I put $25 toward the greenhouse");
		await expect.element(heading()).toBeVisible();
		await button(D.closeLabel).click();
		await goTo("/envelopes", "Envelopes");
		expect(root.querySelector(".bob-proposal")).toBeNull();
	} finally {
		history.replaceState(null, "", "/");
	}
});

test("a save still on its way when the page changes is read back by the page you land on", async () => {
	await app("/spend");
	const source = await getDataSource();
	const confirm = source.bobProposalConfirm.bind(source);
	let release = (): void => undefined;
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	const slow = vi.spyOn(source, "bobProposalConfirm").mockImplementation(async (id) => {
		await held;
		return confirm(id);
	});
	try {
		await ask("add a charge of $12.50 at Corner Market on Groceries");
		await button(W.proposal.confirm).click();
		await goTo("/envelopes", "Envelopes");
		await expect.element(page.getByText(W.proposal.working)).toBeVisible();
		const reads = vi.spyOn(source, "envelopesEditorSnapshot");
		release();
		await expect.element(page.getByText(W.proposal.saved, { exact: true })).toBeVisible();
		await expect.poll(() => reads.mock.calls.length).toBe(1);
		reads.mockRestore();
	} finally {
		slow.mockRestore();
		history.replaceState(null, "", "/");
	}
});

test("the card is outside the box's live region, so a press does not read the whole card out again", async () => {
	const { root } = await open();
	await ask("I put $25 toward the greenhouse");
	await expect.element(heading()).toBeVisible();
	const card = root.querySelector(".bob-proposal");
	expect(card).not.toBeNull();
	expect(card?.parentElement?.closest("[role=status], [aria-live]")).toBeNull();
});

test("a Yes on Can I spend this? goes away when the box saves something, as the numbers under it changed", async () => {
	const root = await app("/spend");
	try {
		await page.getByRole("textbox", { name: "Amount" }).first().fill("5");
		await page.getByRole("button", { name: "Check", exact: true }).click();
		await expect.poll(() => root.querySelector(".spend-result, [data-answer]")).not.toBeNull();
		await ask("add a charge of $12.50 at Corner Market on Groceries");
		await button(W.proposal.confirm).click();
		await expect.element(page.getByText(W.proposal.saved, { exact: true })).toBeVisible();
		await expect.poll(() => root.querySelector(".spend-result, [data-answer]")).toBeNull();
	} finally {
		history.replaceState(null, "", "/");
	}
});
