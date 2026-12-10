import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { AliasesPage } from "../../src/pages/aliases/AliasesPage.tsx";
import { ALIASES_WORDS as W } from "../../src/pages/aliases/aliases-words.ts";
import { mount } from "./render.tsx";

/** "The amount is different every time" (MR-210) and how a marked store's amounts vary (MR-211) on the Aliases page. */
async function open(options: MockOptions = {}, width = 390, height = 844) {
	await page.viewport(width, height);
	const mock = createMockDataSource({ as: "admin", ...options });
	const root = mount(<AliasesPage role="admin" source={mock} />);
	await expect.element(page.getByRole("heading", { level: 2, name: W.listHeading })).toBeVisible();
	return { root, mock };
}
const edit = (match: string) => page.getByRole("button", { name: `Edit ${match}`, exact: true });
const box = () => page.getByRole("checkbox", { name: W.variesLabel, exact: true });
const section = (root: HTMLElement): HTMLElement | null => root.querySelector<HTMLElement>(".ali-varying");
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

test("the form has a native checkbox with a visible label and a hint, unticked for a new alias", async () => {
	await open();
	await page.getByRole("button", { name: W.add }).click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.formAddHeading })).toBeVisible();
	const el = box().element();
	expect(el).toBeInstanceOf(HTMLInputElement);
	expect(el instanceof HTMLInputElement && el.type).toBe("checkbox");
	expect(el instanceof HTMLInputElement && el.checked).toBe(false);
	await expect.element(page.getByText(W.variesLabel, { exact: true })).toBeVisible();
	await expect.element(page.getByText(W.variesHint, { exact: true })).toBeVisible();
	// The hint is read with the box, and the box is a 44px target.
	expect(el.getAttribute("aria-describedby")).not.toBeNull();
	expect(el.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});

test("ticking the box and saving marks the row with a chip in words; the edit form shows it ticked; unticking takes the chip away", async () => {
	const { root } = await open();
	expect(root.textContent).not.toContain(W.variesTerm);
	await edit("Graveside").click();
	await expect.element(box()).toBeVisible();
	await box().click();
	await page.getByRole("button", { name: /^Save alias/ }).click();
	await expect.element(page.getByText("Saved Graveside Grocer.")).toBeVisible();
	await flush();
	const row = [...root.querySelectorAll<HTMLElement>(".hb-row")].find(
		(r) => r.querySelector(".hb-row-title")?.textContent === "Graveside",
	);
	expect(row?.textContent).toContain(W.variesTerm);
	await edit("Graveside").click();
	const ticked = box().element();
	expect(ticked instanceof HTMLInputElement && ticked.checked).toBe(true);
	await box().click();
	await page.getByRole("button", { name: /^Save alias/ }).click();
	await expect.element(page.getByText("Saved Graveside Grocer.")).toBeVisible();
	await flush();
	expect(root.textContent).not.toContain(W.variesTerm);
});

test("a marked store's edit form says how its amounts vary: words, then the last amounts and the months as real tables", async () => {
	const { root } = await open({ aliases: "varies" });
	await edit("Graveside").click();
	await expect
		.element(page.getByRole("heading", { level: 3, name: "How the amount varies at Graveside Grocer" }))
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

test("too few amounts to say what is usual says so, and still lists what there is", async () => {
	const { root } = await open({ aliases: "varies" });
	await edit("Moonlit").click();
	await expect
		.element(page.getByRole("heading", { level: 3, name: "How the amount varies at Moonlit Market" }))
		.toBeVisible();
	const text = section(root)?.textContent ?? "";
	expect(text).toContain("2 posted amounts so far. It takes 3 to say what is usual.");
	expect(text).not.toContain("Usual:");
	expect(section(root)?.querySelectorAll("table")[0]?.querySelectorAll("tbody tr")).toHaveLength(2);
});

test("a marked store with nothing posted yet says so and still shows its months", async () => {
	const { root } = await open({ aliases: "varies" });
	await page.getByRole("button", { name: W.add }).click();
	await page.getByRole("textbox", { name: "Match", exact: true }).fill("Birch Grocer");
	await page.getByRole("textbox", { name: "Canonical merchant", exact: true }).fill("Birch Grocer");
	await box().click();
	await page.getByRole("button", { name: /^Save alias/ }).click();
	await expect.element(page.getByText("Saved Birch Grocer.")).toBeVisible();
	await flush();
	await edit("Birch Grocer").click();
	await expect
		.element(page.getByRole("heading", { level: 3, name: "How the amount varies at Birch Grocer" }))
		.toBeVisible();
	expect(section(root)?.textContent).toContain("No posted amounts at Birch Grocer in the last 6 months.");
	expect(section(root)?.querySelectorAll("table")).toHaveLength(1);
	expect(section(root)?.querySelectorAll("tbody tr")).toHaveLength(6);
});

test("a store that is not marked has no such section, and unticking in the form hides nothing until it is saved", async () => {
	const { root } = await open({ aliases: "varies" });
	await edit("Graveside Fuel").click();
	await expect.element(page.getByRole("heading", { level: 2, name: W.formEditHeading })).toBeVisible();
	expect(section(root)).toBeNull();
	await page.getByRole("button", { name: W.backToList }).click();
	await edit("Graveside").click();
	expect(section(root)).not.toBeNull();
	await box().click();
	expect(section(root)).not.toBeNull();
});

test("the saved fold lists Amount varies as a fact of the row", async () => {
	const { root } = await open({ aliases: "varies" });
	await edit("Graveside").click();
	const fold = root.querySelector<HTMLElement>(".ali-saved");
	expect(fold?.textContent).toContain(W.variesTerm);
	expect(fold?.textContent).toContain(W.variesYes);
});

const SIZES = [
	{ label: "402px", width: 402, height: 874 },
	{ label: "320px", width: 320, height: 568 },
	{ label: "200% zoom (201px)", width: 201, height: 437 },
	{ label: "300% zoom (134px)", width: 134, height: 291 },
] as const;
for (const { label, width, height } of SIZES) {
	test(`${label}: a marked store's tables and the new box never scroll sideways and every target is 44px`, async () => {
		const { root } = await open({ aliases: "varies" }, width, height);
		await edit("Graveside").click();
		await expect
			.element(page.getByRole("heading", { level: 3, name: "How the amount varies at Graveside Grocer" }))
			.toBeVisible();
		const doc = document.documentElement;
		expect(doc.scrollWidth, label).toBeLessThanOrEqual(doc.clientWidth);
		for (const el of root.querySelectorAll<HTMLElement>(".ali-varying *")) {
			if (!el.checkVisibility() || el.closest(".visually-hidden") !== null) continue;
			expect(el.getBoundingClientRect().right, `${label}: ${el.tagName}`).toBeLessThanOrEqual(
				doc.clientWidth + 1,
			);
		}
		expect(box().element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	});
}

test("300% zoom (134px): a figure is never split across lines, and the tables still do not scroll the page", async () => {
	const { root } = await open({ aliases: "varies" }, 134, 291);
	await edit("Graveside").click();
	await expect
		.element(page.getByRole("heading", { level: 3, name: "How the amount varies at Graveside Grocer" }))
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
