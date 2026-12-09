import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { AliasesPage } from "../../src/pages/aliases/AliasesPage.tsx";
import { ALIASES_WORDS as W } from "../../src/pages/aliases/aliases-words.ts";
import { mount, spokenText } from "./render.tsx";

// Merge several aliases into one (MR-175): the picks, the panel, the question, the answers. The page's other states are in AliasesPage.test.tsx.

const SPELLINGS = [
	["Cobweb", "Cobweb Box"],
	["Cobweb Subscription", "Cobweb Subscription"],
	["Cobweb Subscription Box", "Cobweb Subscription Box Co"],
] as const;
const COBWEBS = SPELLINGS.map(([match]) => match);

/** The demo table plus three spellings of one company, as the admin. `wrap` changes what the source does. */
async function open(width = 390, wrap: (source: DataSource) => DataSource = (s) => s) {
	await page.viewport(width, 844);
	const mock = createMockDataSource({ as: "admin" });
	for (const [n, [match, merchant]] of SPELLINGS.entries()) {
		await mock.saveAlias({ requestId: `seed-${String(n)}`, match, merchant, cardPayment: false, notes: "" });
	}
	const source = wrap(mock);
	const root = mount(<AliasesPage role="admin" source={source} />);
	await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
	return { root, source, mock };
}
const startButton = () => page.getByRole("button", { name: W.mergeStart, exact: true });
const pick = (match: string) => page.getByRole("checkbox", { name: W.pickLabel(match), exact: true });
const mergeButton = (count: number) => page.getByRole("button", { name: W.mergeOpen(count), exact: true });
const statusBox = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".ali-notice-box");
	if (found === null) throw new Error("no status box");
	return found;
};
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));
const startPicking = async (): Promise<void> => {
	await startButton().click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.mergeBarHeading })).toBeVisible();
};
const pickCobwebs = async (): Promise<void> => {
	await startPicking();
	for (const match of COBWEBS) await pick(match).click();
};
const openPanel = async (): Promise<void> => {
	await pickCobwebs();
	await mergeButton(3).click();
	await expect.element(page.getByRole("heading", { name: W.mergeHeading(3) })).toBeVisible();
};
const askCobwebs = async (): Promise<void> => {
	await openPanel();
	await page.getByRole("textbox", { name: W.mergeNameLabel, exact: true }).fill("Cobweb Subscription Box");
	await page.getByRole("button", { name: W.mergeSave, exact: true }).click();
	await expect.element(page.getByRole("heading", { name: "Also apply to 3 earlier entries?" })).toBeVisible();
};
const rowTitles = (root: HTMLElement): (string | undefined)[] =>
	[...root.querySelectorAll<HTMLElement>(".hb-row")].map(
		(r) => r.querySelector(".hb-row-title")?.textContent,
	);

test("a Merge aliases button sits under the toolbar and starts picking, with focus on the bar and a box on every row", async () => {
	const { root } = await open();
	expect(startButton().element().tagName).toBe("BUTTON");
	await startButton().click();
	const bar = root.querySelector<HTMLElement>(".ali-merge-bar");
	expect(bar).not.toBeNull();
	expect(document.activeElement).toBe(bar);
	expect(bar?.getAttribute("role")).toBe("group");
	expect(bar?.getAttribute("aria-labelledby")).toBeTruthy();
	for (const match of COBWEBS) await expect.element(pick(match)).toBeVisible();
	expect(root.querySelectorAll(".ali-pick input[type=checkbox]")).toHaveLength(rowTitles(root).length);
	expect(startButton().elements()).toHaveLength(0);
});

test("the count of picks is a live status, and 'Merge N aliases' says why it can't be pressed until two are picked", async () => {
	const { root } = await open();
	await startPicking();
	const count = (): string => root.querySelector(".ali-picked-count")?.textContent ?? "";
	expect(root.querySelector(".ali-picked-count")?.getAttribute("aria-live")).toBe("polite");
	expect(count()).toBe(W.pickedCount(0));
	await pick("Cobweb").click();
	expect(count()).toBe(W.pickedCount(1));
	const merge = mergeButton(1).element();
	expect(merge.getAttribute("aria-disabled")).toBe("true");
	expect(spokenText(merge.closest(".hb-button-wrap") ?? merge)).toContain(W.mergeNeedTwo);
	await userEvent.click(merge, { force: true });
	expect(root.querySelector("form[aria-labelledby]:not(.ali-try form)")).toBeNull();
	await pick("Cobweb Subscription").click();
	expect(count()).toBe(W.pickedCount(2));
	expect(mergeButton(2).element().getAttribute("aria-disabled")).toBeNull();
});

test("Pick the ones shown takes what the search leaves; Clear the picks empties them and returns focus to the bar", async () => {
	const { root } = await open();
	await startPicking();
	await page.getByRole("textbox", { name: W.filterLabel, exact: true }).fill("cobweb");
	await page.getByRole("button", { name: W.mergePickShown, exact: true }).click();
	expect(root.querySelector(".ali-picked-count")?.textContent).toBe(W.pickedCount(3));
	await page.getByRole("button", { name: W.mergeClearPicks, exact: true }).click();
	expect(root.querySelector(".ali-picked-count")?.textContent).toBe(W.pickedCount(0));
	expect(document.activeElement).toBe(root.querySelector(".ali-merge-bar"));
});

test("Cancel leaves picking: the boxes go and focus returns to the Merge aliases button", async () => {
	const { root } = await open();
	await startPicking();
	await page.getByRole("button", { name: W.mergeCancelPicking, exact: true }).click();
	expect(root.querySelectorAll(".ali-pick")).toHaveLength(0);
	expect(document.activeElement).toBe(startButton().element());
});

test("the panel: it covers the list on a phone with focus on its heading, every field is labelled, and it names what each picked row becomes", async () => {
	const { root } = await open();
	await openPanel();
	expect(document.activeElement).toBe(
		page.getByRole("heading", { level: 2, name: W.mergeHeading(3) }).element(),
	);
	expect(root.querySelector(".ali-cover .ali-editor")).not.toBeNull();
	expect(root.querySelector<HTMLElement>(".ali-main")?.hidden).toBe(true);
	for (const label of [W.mergeNameLabel]) {
		expect(page.getByRole("textbox", { name: label, exact: true }).element()).toBeTruthy();
	}
	for (const label of [W.mergeKeepLabel, W.mergeEnvelopeLabel, W.mergeOwnerLabel]) {
		expect(page.getByRole("combobox", { name: label, exact: true }).element()).toBeTruthy();
	}
	expect(page.getByRole("checkbox", { name: W.mergeRemoveLabel, exact: true }).element()).toBeTruthy();
	const plan = [...root.querySelectorAll(".ali-merge-row")];
	expect(plan).toHaveLength(3);
	for (const row of plan) {
		expect(row.querySelector(".hb-chip")?.textContent).toMatch(/Kept|Stays|Removed/);
		expect((row.querySelector(".ali-muted")?.textContent ?? "").length).toBeGreaterThan(5);
	}
	expect(root.querySelector(".ali-merge-plan-box .ali-catches-summary")?.textContent).toMatch(
		/^3 aliases become/,
	);
});

test("changing the name updates the plan's words on the spot", async () => {
	const { root } = await open();
	await openPanel();
	const summary = (): string =>
		root.querySelector(".ali-merge-plan-box .ali-catches-summary")?.textContent ?? "";
	await page.getByRole("textbox", { name: W.mergeNameLabel, exact: true }).fill("Cobweb Co");
	expect(summary()).toContain("Cobweb Co");
	await page.getByRole("textbox", { name: W.mergeNameLabel, exact: true }).fill("Cobweb Corp");
	expect(summary()).toContain("Cobweb Corp");
});

test("a blank name says so on the field (aria-invalid, linked words), puts focus on it, and sends nothing", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "previewAliasMerge");
	await openPanel();
	const name = page.getByRole("textbox", { name: W.mergeNameLabel, exact: true });
	await name.fill("");
	await page.getByRole("button", { name: W.mergeSave, exact: true }).click();
	expect(send).not.toHaveBeenCalled();
	expect(name.element().getAttribute("aria-invalid")).toBe("true");
	expect(document.activeElement).toBe(name.element());
	expect((root.querySelector(".hb-error-text")?.textContent ?? "").length).toBeGreaterThan(0);
});

test("the question: it takes focus, names the count, and the panel steps aside; nothing is merged yet", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "mergeAliases");
	await askCobwebs();
	const group = root.querySelector<HTMLElement>(".ali-ask");
	expect(document.activeElement).toBe(group);
	expect(group?.getAttribute("role")).toBe("group");
	expect(group?.querySelectorAll(".ali-ask-list li")).toHaveLength(3);
	expect(send).not.toHaveBeenCalled();
	for (const name of [W.yesApply(3), W.noMergeAlone, W.backToMerge]) {
		expect(
			page.getByRole("button", { name, exact: true }).element().getBoundingClientRect().height,
		).toBeGreaterThanOrEqual(44);
	}
	expect(rowTitles(root)).toContain("Cobweb Subscription");
});

test("Back to the merge returns to the panel with what was typed, and focus on Merge", async () => {
	const { root } = await open();
	await askCobwebs();
	await page.getByRole("button", { name: W.backToMerge, exact: true }).click();
	expect(root.querySelector(".ali-ask")).toBeNull();
	const name = page.getByRole("textbox", { name: W.mergeNameLabel, exact: true }).element();
	if (!(name instanceof HTMLInputElement)) throw new Error("the name is not a text field");
	expect(name.value).toBe("Cobweb Subscription Box");
	expect(document.activeElement).toBe(page.getByRole("button", { name: W.mergeSave, exact: true }).element());
});

test("the keyboard answers the question: Tab reaches Yes, then No, then Back, and Enter on No merges alone", async () => {
	const { root, source } = await open();
	const send = vi.spyOn(source, "mergeAliases");
	await askCobwebs();
	await userEvent.keyboard("{Tab}");
	expect(document.activeElement?.textContent).toBe(W.yesApply(3));
	await userEvent.keyboard("{Tab}");
	expect(document.activeElement?.textContent).toBe(W.noMergeAlone);
	await userEvent.keyboard("{Enter}");
	await expect.element(page.getByText(W.merged(3, "Cobweb Subscription Box"))).toBeVisible();
	expect(send.mock.calls.at(0)?.at(0)).not.toHaveProperty("apply");
	expect(statusBox(root).textContent).toContain(W.mergedAlone);
	expect(document.activeElement).toBe(statusBox(root));
});

test("Yes merges and applies: the status box says what was done and has focus, the covered rows are gone, the boxes are gone", async () => {
	const { root, mock } = await open();
	await askCobwebs();
	await page.getByRole("button", { name: W.yesApply(3), exact: true }).click();
	await expect.element(page.getByText(W.merged(3, "Cobweb Subscription Box"))).toBeVisible();
	expect(document.activeElement).toBe(statusBox(root));
	expect(statusBox(root).textContent).toContain("Applied to 3 entries.");
	expect(rowTitles(root)).toContain("Cobweb");
	expect(rowTitles(root)).not.toContain("Cobweb Subscription");
	expect(root.querySelectorAll(".ali-pick")).toHaveLength(0);
	expect(mock.aliasEntries().filter((e) => e.merchant === "Cobweb Subscription Box")).toHaveLength(3);
});

test("a merge that can't reach the server says nothing changed, keeps the panel, and focus is on the status box", async () => {
	const { root } = await open(390, (source) => ({
		...source,
		mergeAliases: () => Promise.reject(new DataSourceError("Can't reach the server right now.")),
	}));
	await askCobwebs();
	await page.getByRole("button", { name: W.noMergeAlone, exact: true }).click();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	expect(document.activeElement).toBe(statusBox(root));
	expect(root.querySelector(".ali-pick")).not.toBeNull();
});

test("a member of the household never sees the merge button", async () => {
	await page.viewport(390, 844);
	const root = mount(<AliasesPage role="member" source={createMockDataSource({ as: "member" })} />);
	await flush();
	expect(root.textContent).not.toContain(W.mergeStart);
});

test("from 56rem the picks are a column of the table with a header, and the panel sits beside the list", async () => {
	const { root } = await open(1280);
	await startPicking();
	const header = [...root.querySelectorAll("th")].find((th) => th.textContent.includes(W.pickColumn));
	expect(header).toBeDefined();
	await pick("Cobweb").click();
	await pick("Cobweb Subscription").click();
	await mergeButton(2).click();
	await expect.element(page.getByRole("heading", { level: 3, name: W.mergeHeading(2) })).toBeVisible();
	expect(root.querySelector("table")).not.toBeNull();
});

const STATES: [string, (root: HTMLElement) => Promise<void>][] = [
	["the merge button", () => Promise.resolve()],
	["picking", startPicking],
	["two picked", pickCobwebs],
	["the panel", openPanel],
	["the question", askCobwebs],
	[
		"the panel with a blank name",
		async () => {
			await openPanel();
			await page.getByRole("textbox", { name: W.mergeNameLabel, exact: true }).fill("");
			await page.getByRole("button", { name: W.mergeSave, exact: true }).click();
		},
	],
];

// One test per width: all three in one test run past the 15 s limit on a busy CI runner.
for (const width of [320, 402, 1280]) {
	test(`every control is at least 44px by 44px at ${String(width)}px, in every merge state, and nothing scrolls sideways`, async () => {
		for (const [name, steps] of STATES) {
			const { root } = await open(width);
			await steps(root);
			await flush();
			for (const el of [...root.querySelectorAll("button, input, select, summary")].filter((e) =>
				e.checkVisibility(),
			)) {
				const box = el.getBoundingClientRect();
				const label = `${name} at ${String(width)}: ${el.tagName}: ${el.textContent}`;
				expect(box.height, label).toBeGreaterThanOrEqual(44);
				expect(box.width, label).toBeGreaterThanOrEqual(44);
			}
			expect(document.documentElement.scrollWidth, `${name} at ${String(width)}`).toBeLessThanOrEqual(
				document.documentElement.clientWidth,
			);
			root.remove();
		}
	});
}

test("native controls with visible names in every merge state, headings step down one level at a time, and nothing animates", async () => {
	for (const [name, steps] of STATES) {
		const { root } = await open();
		await steps(root);
		await flush();
		expect(root.querySelectorAll("[role=button], [onclick]"), name).toHaveLength(0);
		for (const input of root.querySelectorAll("input, select")) {
			expect(
				root.querySelector(`label[for="${input.id}"]`)?.textContent || input.closest("label")?.textContent,
				name,
			).toBeTruthy();
		}
		for (const el of root.querySelectorAll("*")) {
			const style = getComputedStyle(el);
			expect(style.animationName, name).toBe("none");
			expect(Number.parseFloat(style.transitionDuration), name).toBe(0);
		}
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
