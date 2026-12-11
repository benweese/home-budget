import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { AliasesPage } from "../../src/pages/aliases/AliasesPage.tsx";
import { ALIASES_WORDS as W } from "../../src/pages/aliases/aliases-words.ts";
import { mount } from "./render.tsx";

/** What a store's amounts did (MR-211) on the Aliases page: shown for any saved alias whose store has posted spending, no switch. */
async function open(options: MockOptions = {}, width = 390, height = 844) {
	await page.viewport(width, height);
	const mock = createMockDataSource({ as: "admin", ...options });
	const root = mount(<AliasesPage role="admin" source={mock} />);
	await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
	return { root, mock };
}
const edit = (match: string) => page.getByRole("button", { name: `Edit ${match}`, exact: true });
const section = (root: HTMLElement): HTMLElement | null => root.querySelector<HTMLElement>(".ali-varying");
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

test("the form has no box for it: nothing to tick, nothing on a row, nothing in the saved facts", async () => {
	const { root } = await open();
	await edit("Graveside").click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.formEditHeading })).toBeVisible();
	expect(root.textContent).not.toMatch(/different every time|Amount varies|Expected to vary/);
	expect(page.getByRole("checkbox", { name: /different every time/ }).elements()).toHaveLength(0);
});

test("a saved alias's edit form says what its store's amounts did: words, then the last amounts and the months as real tables", async () => {
	const { root } = await open();
	await edit("Graveside").click();
	await expect
		.element(page.getByRole("heading", { level: 3, name: "Spending at Graveside Grocer" }))
		.toBeVisible();
	const panel = section(root);
	expect(panel).not.toBeNull();
	const text = panel?.textContent ?? "";
	// Typical is the middle of the latest 8, in words.
	expect(text).toContain("Usual: $95.48, the middle of the last 8 amounts.");
	expect(text).toContain("Lowest $80.30, highest $121.05.");
	expect(text).toContain("The latest was $11.36 less than usual.");
	const tables = [...(panel?.querySelectorAll("table") ?? [])];
	expect(tables.map((t) => t.querySelector("caption")?.textContent)).toEqual([
		"The last 8 amounts, newest first",
		"Money out by month, the last 6 months",
	]);
	// Real headers, a row header for every row, and every amount is money out with its minus and its words.
	for (const table of tables) {
		expect([...table.querySelectorAll("thead th")].every((th) => th.getAttribute("scope") === "col")).toBe(
			true,
		);
		expect([...table.querySelectorAll("tbody th")].every((th) => th.getAttribute("scope") === "row")).toBe(
			true,
		);
	}
	expect(tables.at(0)?.querySelectorAll("tbody tr")).toHaveLength(8);
	expect(tables.at(1)?.querySelectorAll("tbody tr")).toHaveLength(6);
	const first = tables.at(0)?.querySelector("tbody tr");
	expect(first?.textContent).toContain("Tue, Dec 1");
	expect(first?.textContent).toContain("2 days ago");
	expect(first?.textContent).toContain("Money out");
	expect(first?.textContent).toContain("$84.12");
	expect(tables.at(1)?.querySelector("tbody tr:last-child")?.textContent).toContain("Dec 2026");
	// No picture: nothing in it is an image or a canvas.
	expect(panel?.querySelector("img, svg, canvas")).toBeNull();
});

test("a new alias for a store with posted spending shows its numbers once it is saved, too few to say what is usual says so", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: W.add }).click();
	await page.getByRole("textbox", { name: "Match", exact: true }).fill("Moonlit");
	await page.getByRole("textbox", { name: "Canonical merchant", exact: true }).fill("Moonlit Market");
	// Not saved yet: nothing to show.
	expect(section(root)).toBeNull();
	await page.getByRole("button", { name: /^Save alias/ }).click();
	await expect.element(page.getByText("Saved Moonlit Market.")).toBeVisible();
	await flush();
	await edit("Moonlit").click();
	await expect
		.element(page.getByRole("heading", { level: 3, name: "Spending at Moonlit Market" }))
		.toBeVisible();
	const text = section(root)?.textContent ?? "";
	expect(text).toContain("2 posted amounts so far. It takes 3 to say what is usual.");
	expect(text).not.toContain("Usual:");
	expect(section(root)?.querySelectorAll("table")[0]?.querySelectorAll("tbody tr")).toHaveLength(2);
});

test("an alias whose store has no posted spending shows nothing, and so does the add form", async () => {
	const { root } = await open();
	await edit("Graveside Fuel").click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.formEditHeading })).toBeVisible();
	expect(section(root)).toBeNull();
	await page.getByRole("button", { name: W.backToList }).click();
	await page.getByRole("button", { name: W.add }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.formAddHeading })).toBeVisible();
	expect(section(root)).toBeNull();
});

const SIZES = [
	{ label: "402px", width: 402, height: 874 },
	{ label: "320px", width: 320, height: 568 },
	{ label: "200% zoom (201px)", width: 201, height: 437 },
	{ label: "300% zoom (134px)", width: 134, height: 291 },
] as const;
for (const { label, width, height } of SIZES) {
	test(`${label}: a store's tables never scroll sideways`, async () => {
		const { root } = await open({}, width, height);
		await edit("Graveside").click();
		await expect
			.element(page.getByRole("heading", { level: 3, name: "Spending at Graveside Grocer" }))
			.toBeVisible();
		const doc = document.documentElement;
		expect(doc.scrollWidth, label).toBeLessThanOrEqual(doc.clientWidth);
		for (const el of root.querySelectorAll<HTMLElement>(".ali-varying *")) {
			if (!el.checkVisibility() || el.closest(".visually-hidden") !== null) continue;
			expect(el.getBoundingClientRect().right, `${label}: ${el.tagName}`).toBeLessThanOrEqual(
				doc.clientWidth + 1,
			);
		}
	});
}

test("300% zoom (134px): a figure is never split across lines, and the tables still do not scroll the page", async () => {
	const { root } = await open({}, 134, 291);
	await edit("Graveside").click();
	await expect
		.element(page.getByRole("heading", { level: 3, name: "Spending at Graveside Grocer" }))
		.toBeVisible();
	const cells = root.querySelectorAll<HTMLElement>(".ali-varying td.ali-varying-num");
	expect(cells.length).toBeGreaterThan(0);
	for (const cell of cells) {
		expect(getComputedStyle(cell).whiteSpace).toBe("nowrap");
		// One line box for the whole figure (the words kept for a screen reader are off screen and not counted).
		const tops = new Set<number>();
		const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
			if (node.parentElement?.closest(".visually-hidden") != null || (node.textContent ?? "").trim() === "")
				continue;
			const range = document.createRange();
			range.selectNodeContents(node);
			for (const rect of range.getClientRects()) tops.add(Math.round(rect.top));
		}
		const lines = tops;
		expect(lines.size, cell.textContent).toBe(1);
	}
	const doc = document.documentElement;
	expect(doc.scrollWidth).toBeLessThanOrEqual(doc.clientWidth);
});
