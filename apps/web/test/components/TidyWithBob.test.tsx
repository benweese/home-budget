import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { AliasCleanupResult } from "@home-budget/core/wire";
import { tidyStates } from "../../src/gallery-tidy.tsx";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { AliasesPage } from "../../src/pages/aliases/AliasesPage.tsx";
import { TidyWithBob } from "../../src/pages/aliases/TidyWithBob.tsx";
import { TIDY_WORDS as W } from "../../src/pages/aliases/tidy-words.ts";
import { mount, unmountAll } from "./render.tsx";

// "Tidy up with Bob" in a real browser: the states, the focus after each press, the names of the controls, 44px targets, and no
// sideways scrolling at 402px, 320px and 300% text. The controller's own cases are in test/tidy-controller.test.ts.

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30));

async function open(width = 402, wrap: (source: DataSource) => DataSource = (s) => s) {
	await page.viewport(width, 874);
	const mock = createMockDataSource({ as: "admin" });
	const source = wrap(mock);
	const changed = vi.fn();
	const root = mount(<TidyWithBob source={source} onChanged={changed} />);
	await expect.element(page.getByRole("heading", { level: 2, name: W.heading })).toBeVisible();
	return { root, mock, source, changed };
}

const start = () => page.getByRole("button", { name: W.start, exact: true });
const apply = () => page.getByRole("button", { name: W.apply, exact: true });
const ticks = () => page.getByRole("checkbox", { name: /^Merge these/ });
const proposing = (answer: AliasCleanupResult | Error) => (s: DataSource) => ({
	...s,
	proposeAliasCleanup: () => (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)),
});
const statusBox = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>("[data-tidy-focus=status]");
	if (found === null) throw new Error("no status box");
	return found;
};
const proposals = async (): Promise<void> => {
	await start().click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.proposalsTitle(3) })).toBeVisible();
};

test("idle: it says what is sent, that Bob only suggests, and that nothing is saved; one 44px button, no groups yet", async () => {
	const { root } = await open();
	const text = root.textContent;
	expect(text).toContain(W.sends);
	expect(text).toContain(W.onlyProposes);
	expect(text).toContain(W.allowance);
	expect(start().element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	expect(ticks().elements()).toHaveLength(0);
	expect(statusBox(root).getAttribute("role")).toBe("status");
	expect(statusBox(root).textContent).toBe("");
});

test("pressing it runs, then lands on the suggestions' heading with a card per group, all unticked", async () => {
	const { root } = await open();
	await proposals();
	expect(document.activeElement).toBe(
		page.getByRole("heading", { level: 3, name: W.proposalsTitle(3) }).element(),
	);
	expect(ticks().elements()).toHaveLength(3);
	for (const box of ticks().elements()) expect((box as HTMLInputElement).checked).toBe(false);
	expect(root.querySelectorAll(".tidy-card")).toHaveLength(3);
	expect(root.textContent).toContain(
		W.aliasMember("Hemlock & Co.", "Hemlock & Co", "Shopping", "Not set", false),
	);
	expect(root.textContent).toContain(W.bankMember("HMLK CO 8812"));
	expect(root.textContent).toContain(W.onlyBank);
});

test("each card has a native checkbox, a labelled editable name, and a Skip button named for it; all are 44px", async () => {
	const { root } = await open();
	await proposals();
	for (const card of root.querySelectorAll<HTMLElement>(".tidy-card")) {
		expect(card.getAttribute("aria-labelledby")).toBeTruthy();
		const box = card.querySelector<HTMLInputElement>("input[type=checkbox]");
		const name = card.querySelector<HTMLInputElement>("input[type=text], input:not([type])");
		const skip = [...card.querySelectorAll("button")].find((b) => b.textContent === W.skip);
		expect(box).not.toBeNull();
		expect(name?.labels?.[0]?.textContent).toContain(W.nameLabel);
		expect(skip?.getAttribute("aria-label")).toContain(W.skip);
		for (const control of [box, name, skip]) {
			expect(control?.getBoundingClientRect().height ?? 0).toBeGreaterThanOrEqual(44);
		}
	}
	expect(page.getByRole("textbox", { name: W.nameLabel }).elements()).toHaveLength(3);
});

test("Apply says why it can't be pressed until a group is ticked, and pressing it does nothing", async () => {
	const { root } = await open();
	await proposals();
	const button = apply().element();
	expect(button.getAttribute("aria-disabled")).toBe("true");
	expect(root.textContent).toContain(W.applyReason);
	await userEvent.click(button, { force: true });
	await flush();
	expect(root.querySelector("[data-tidy-focus=heading]")?.textContent).toBe(W.proposalsTitle(3));
	await ticks().first().click();
	expect(apply().element().getAttribute("aria-disabled")).toBeNull();
});

test("Tick every group ticks them all and then offers to untick", async () => {
	await open();
	await proposals();
	await page.getByRole("button", { name: W.tickAll, exact: true }).click();
	for (const box of ticks().elements()) expect((box as HTMLInputElement).checked).toBe(true);
	await page.getByRole("button", { name: W.untickAll, exact: true }).click();
	for (const box of ticks().elements()) expect((box as HTMLInputElement).checked).toBe(false);
});

test("Skip removes the card and puts focus on the heading of the card that took its place", async () => {
	const { root } = await open();
	await proposals();
	await page.getByRole("button", { name: W.skipLabel("Hemlock & Co.") }).click();
	expect(root.querySelectorAll(".tidy-card")).toHaveLength(2);
	expect(document.activeElement?.textContent).toBe(W.groupHeading(1, 2));
	expect(document.activeElement?.closest(".tidy-card")).not.toBeNull();
});

test("the name field is editable and a name another alias has shows why on the card at once", async () => {
	const { root } = await open();
	await proposals();
	const field = page.getByRole("textbox", { name: W.nameLabel }).first();
	await field.fill("The Raven's Roost");
	expect(root.querySelector(".tidy-problem")?.textContent).toMatch(/^Can't be applied as it is: /);
});

test("apply, summary, confirm: the summary counts what will change, nothing is written before Yes, and the done page has focus", async () => {
	const { root, mock, changed } = await open();
	await proposals();
	const before = JSON.stringify((await mock.aliasesSnapshot()).aliases);
	await ticks().nth(0).click();
	await ticks().nth(2).click();
	await apply().click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.confirmHeading })).toBeVisible();
	expect(document.activeElement?.textContent).toBe(W.confirmHeading);
	expect(root.querySelector(".tidy-summary")?.textContent).toBe(W.confirmSummary(0, 4, 1));
	expect(root.textContent).toContain(W.confirmEarlier);
	expect(JSON.stringify((await mock.aliasesSnapshot()).aliases)).toBe(before);
	expect(changed).not.toHaveBeenCalled();
	await page.getByRole("button", { name: W.confirmYes, exact: true }).click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.appliedTitle })).toBeVisible();
	expect(document.activeElement?.textContent).toBe(W.appliedTitle);
	expect(root.querySelector(".tidy-summary")?.textContent).toBe(W.appliedSummary(2, 0, 4, 1));
	expect(changed).toHaveBeenCalledTimes(1);
	expect((await mock.aliasesSnapshot()).aliases.some((a) => a.merchant === "Wednesday Wigs")).toBe(true);
	await expect.element(page.getByRole("button", { name: W.moreLeft, exact: true })).toBeVisible();
});

test("Go back from the summary returns to the cards with focus on Apply", async () => {
	await open();
	await proposals();
	await ticks().first().click();
	await apply().click();
	await page.getByRole("button", { name: W.back, exact: true }).click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.proposalsTitle(3) })).toBeVisible();
	expect(document.activeElement).toBe(apply().element());
});

test("Throw these suggestions away returns to the start with focus on its button", async () => {
	await open();
	await proposals();
	await page.getByRole("button", { name: W.throwAway, exact: true }).click();
	await expect.element(start()).toBeVisible();
	expect(document.activeElement).toBe(start().element());
});

test("resting: Bob's own words in an information banner, a Try again button, and the status box holds them", async () => {
	const text = "I'm resting for now. It starts over at 7:00 PM today.";
	const { root } = await open(402, proposing({ kind: "resting", text, back: "2026-12-11T00:00:00.000Z" }));
	await start().click();
	await expect.element(page.getByText(text)).toBeVisible();
	expect(statusBox(root).textContent).toContain(W.restingTitle);
	expect(statusBox(root).contains(document.activeElement)).toBe(true);
	await expect.element(page.getByRole("button", { name: W.tryAgain, exact: true })).toBeVisible();
});

test("unavailable, junk and unreachable each have their own title and the server's words", async () => {
	for (const [answer, title] of [
		[{ kind: "unavailable", text: "No model here." }, W.unavailableTitle],
		[{ kind: "junk", text: "Couldn't read it." }, W.junkTitle],
		[new DataSourceError("Offline."), W.unreachableTitle],
	] as const) {
		const { root } = await open(402, proposing(answer));
		await start().click();
		await expect.element(page.getByText(title)).toBeVisible();
		expect(root.textContent).toContain(answer instanceof Error ? "Offline." : answer.text);
		unmountAll();
	}
});

test("nothing to tidy: says so, offers Close, and Close goes back to the start", async () => {
	await open(402, proposing({ kind: "proposal", groups: [], dropped: 0, looked: 5, remaining: 0 }));
	await start().click();
	await expect.element(page.getByText(W.nothingTitle)).toBeVisible();
	await page.getByRole("button", { name: W.close, exact: true }).click();
	await expect.element(start()).toBeVisible();
	expect(document.activeElement).toBe(start().element());
});

/** Two aliases of one company that disagree, proposed with a bank-names-only group beside them. */
async function disagreeingSource(bankNames: readonly string[] = []) {
	const mock = createMockDataSource({ as: "admin" });
	for (const [n, [match, merchant, envelopeId, owner]] of [
		["Cobweb", "Cobweb Box", "groceries", "gomez"],
		["Cobweb Subscription", "Cobweb Box Co", "shopping", "morticia"],
	].entries()) {
		await mock.saveAlias({
			requestId: `dis-${String(n)}`,
			match: match ?? "",
			merchant: merchant ?? "",
			envelopeId: envelopeId ?? "",
			owner: owner ?? "",
			cardPayment: false,
			notes: "",
		});
	}
	const list = await mock.aliasesSnapshot();
	const ids = ["Cobweb", "Cobweb Subscription"].map((m) => list.aliases.find((a) => a.match === m)?.id ?? "");
	const answer: AliasCleanupResult = {
		kind: "proposal",
		groups: [
			{ id: "g1", name: "Cobweb Box", aliasIds: ids, bankNames },
			{ id: "g2", name: "Acorn Bakery", aliasIds: [], bankNames: ["Acorn Bakery 3", "ACORN BAKERY 9"] },
		],
		dropped: 0,
		looked: 5,
		remaining: 0,
	};
	// The page reads and writes through the seeded mock (the one the aliases are in).
	const wrap = (s: DataSource): DataSource => ({
		...s,
		proposeAliasCleanup: () => Promise.resolve(answer),
		aliasesSnapshot: () => mock.aliasesSnapshot(),
		previewAliasMerge: (b) => mock.previewAliasMerge(b),
		mergeAliases: (b) => mock.mergeAliases(b),
		saveAlias: (b) => mock.saveAlias(b),
	});
	return { wrap, mock };
}

test("aliases that disagree: the card says so and names what the merge would pick, shows each alias's envelope and owner, and stays unticked", async () => {
	const { wrap } = await disagreeingSource();
	const { root } = await open(402, wrap);
	await start().click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.proposalsTitle(2) })).toBeVisible();
	const card = root.querySelector(".tidy-card");
	expect(card?.textContent).toContain("These disagree on envelope and owner");
	expect(card?.textContent).toContain("envelope Groceries and owner Gomez");
	expect(card?.textContent).toContain("Envelope: Groceries. Owner: Gomez.");
	expect(card?.textContent).toContain("Envelope: Shopping. Owner: Morticia.");
	expect(root.textContent).toContain(W.factsNote);
	for (const box of ticks().elements()) expect((box as HTMLInputElement).checked).toBe(false);
	// Tick every group leaves the disagreeing card alone, and says so.
	expect(root.textContent).toContain(W.tickAllHeld(1));
	await page.getByRole("button", { name: W.tickAll, exact: true }).click();
	expect(
		ticks()
			.elements()
			.map((box) => (box as HTMLInputElement).checked),
	).toEqual([false, true]);
});

test("aliases that disagree, ticked by hand: the summary lists every alias's change before anything is written", async () => {
	const { wrap, mock } = await disagreeingSource();
	const { root } = await open(402, wrap);
	await start().click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.proposalsTitle(2) })).toBeVisible();
	await ticks().first().click();
	await apply().click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.confirmHeading })).toBeVisible();
	const text = root.querySelector(".tidy-confirm-list")?.textContent ?? "";
	expect(text).toContain("These disagree on envelope and owner");
	expect(text).toContain('"Cobweb": Kept');
	expect(text).toContain('"Cobweb Subscription": Removed');
	expect(text).toContain("Its envelope Shopping is not kept: the alias uses Groceries.");
	expect(text).toContain("Its owner Morticia is not kept: the alias uses Gomez.");
	expect(mock.archivedAliases()).toHaveLength(0);
});

test("a group merged but not finished stays on the page with its bank names, and the outcome lists them", async () => {
	const { wrap } = await disagreeingSource(["Spider Web Co 7"]);
	const { root } = await open(402, (s) => ({
		...wrap(s),
		saveAlias: () => Promise.resolve({ kind: "gone", message: "That alias is gone." }),
	}));
	await start().click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.proposalsTitle(2) })).toBeVisible();
	await ticks().first().click();
	await apply().click();
	await page.getByRole("button", { name: W.confirmYesOne, exact: true }).click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.appliedTitleProblem })).toBeVisible();
	expect(root.textContent).toContain(
		W.outcomePartial("Cobweb Box", "That alias is gone.", ["Spider Web Co 7"]),
	);
	await page.getByRole("button", { name: W.moreLeft, exact: true }).click();
	// The group is back as what is left to do: the alias that holds the place, and the bank name that was not added.
	const card = root.querySelector(".tidy-card");
	expect(card?.textContent).toContain('Alias "Cobweb Box"');
	expect(card?.textContent).toContain(W.bankMember("Spider Web Co 7"));
	expect(card?.textContent).not.toContain("These disagree");
});

test("a partial failure is listed in words, per group, and the banner points at the Aliases list", async () => {
	const { root } = await open(402, (s) => ({
		...s,
		saveAlias: () => Promise.reject(new DataSourceError("Offline.")),
	}));
	await proposals();
	await ticks().nth(0).click();
	await ticks().nth(2).click();
	await apply().click();
	await page.getByRole("button", { name: W.confirmYes, exact: true }).click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.appliedTitleProblem })).toBeVisible();
	expect(root.textContent).toContain(W.outcomeFailed("Hemlock & Co.", "Offline."));
	expect(root.textContent).toContain(W.outcomeNotTried("Wednesday Wigs"));
	expect(root.textContent).toContain(W.problemBanner);
});

test("on the Aliases page: the admin has the section under the merge bar, a member never sees it, and an applied group shows in the list", async () => {
	await page.viewport(402, 874);
	const mock = createMockDataSource({ as: "admin" });
	mount(<AliasesPage role="admin" source={mock} />);
	await expect.element(page.getByRole("heading", { level: 2, name: W.heading })).toBeVisible();
	await proposals();
	await ticks().nth(2).click();
	await apply().click();
	await page.getByRole("button", { name: W.confirmYesOne, exact: true }).click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.appliedTitle })).toBeVisible();
	await expect.element(page.getByRole("button", { name: /^Edit Wednesday Wigs/ })).toBeVisible();
	unmountAll();
	const proposed = vi.fn();
	const memberSource = { ...createMockDataSource({ as: "member" }), proposeAliasCleanup: proposed };
	const member = mount(<AliasesPage role="member" source={memberSource} />);
	await flush();
	expect(member.textContent).not.toContain(W.heading);
	expect(proposed).not.toHaveBeenCalled();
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
	test(`${label}: every state fits, and every button and box is a 44px target that keeps its words whole`, async () => {
		await page.viewport(width, height);
		for (const [caption, ui] of tidyStates()) {
			const root = mount(ui);
			noSideways(`${label} ${caption}`);
			for (const control of root.querySelectorAll<HTMLElement>("button, input")) {
				if (!control.checkVisibility() || control.closest(".visually-hidden") !== null) continue;
				expect(
					control.getBoundingClientRect().height,
					`${label} ${caption}: ${control.tagName}`,
				).toBeGreaterThanOrEqual(44);
			}
			unmountAll();
		}
	});
}

test("300% text at 402px: the suggestions still fit", async () => {
	await page.viewport(402, 874);
	document.documentElement.style.fontSize = "300%";
	try {
		await open();
		await proposals();
		noSideways("300% text");
	} finally {
		document.documentElement.style.fontSize = "";
	}
});

// The same rule and width as scripts/a11y-check.mjs at the largest text size (310% at an iPhone's 390px): a paragraph or label
// with real words is at least five characters of body text wide. A card's own padding and the caution banner's must leave the
// words that room, with the page's own gutters around the card.
test("310% text at 390px: the words in every group card keep a column of five characters or more", async () => {
	await page.viewport(390, 844);
	document.documentElement.style.setProperty("font-size", "310%", "important");
	try {
		const minimum = parseFloat(getComputedStyle(document.documentElement).fontSize) * 5;
		let checked = 0;
		for (const [caption, ui] of tidyStates()) {
			const root = mount(<main class="layout">{ui}</main>);
			for (const el of root.querySelectorAll<HTMLElement>(".tidy-card p, .tidy-card label")) {
				const text = el.textContent.trim();
				if (text.length < 12 || !el.checkVisibility() || el.closest(".visually-hidden") !== null) continue;
				checked++;
				expect(el.getBoundingClientRect().width, `${caption}: ${text.slice(0, 40)}`).toBeGreaterThanOrEqual(
					minimum,
				);
			}
			unmountAll();
		}
		expect(checked).toBeGreaterThan(10);
	} finally {
		document.documentElement.style.removeProperty("font-size");
	}
});
