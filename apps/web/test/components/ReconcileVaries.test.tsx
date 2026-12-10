import { expect, test } from "vitest";
import { page } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { ReconcilePage } from "../../src/pages/reconcile/ReconcilePage.tsx";
import { mount } from "./render.tsx";

/** Amount differs at a store whose amount varies (MR-210): tagged "Expected to vary" in words, listed all the same. */
async function open(reconcile: "varies" | undefined, width = 1280) {
	await page.viewport(width, 900);
	const root = mount(
		<ReconcilePage
			role="admin"
			source={createMockDataSource({ as: "admin", ...(reconcile === undefined ? {} : { reconcile }) })}
		/>,
	);
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
	return root;
}
const differs = (root: HTMLElement): HTMLElement[] => {
	const group = [...root.querySelectorAll<HTMLElement>(".rec-group")].find(
		(g) => g.querySelector("h3")?.textContent.startsWith("Amount differs") === true,
	);
	return [...(group?.querySelectorAll<HTMLElement>(".rec-item") ?? [])];
};

test("an ordinary difference has no tag and the page reads as it always did", async () => {
	const root = await open(undefined);
	expect(differs(root)).toHaveLength(1);
	expect(root.querySelector(".rec-expected")).toBeNull();
	expect(root.textContent).not.toContain("Expected to vary");
});

test("a difference inside the store's usual range says Expected to vary, how far from usual and what usual is, and still sits under Amount differs", async () => {
	const root = await open("varies");
	const items = differs(root);
	expect(items.map((i) => i.querySelector(".rec-item-label")?.textContent)).toEqual([
		"Electric company",
		"Graveside Grocer",
		"Moonlit Market",
		"Graveside Grocer",
	]);
	// The two that are not expected come first, the expected one after them.
	const expected = items.filter((i) => i.querySelector(".rec-expected") !== null);
	expect(expected).toHaveLength(1);
	const tag = expected[0]?.querySelector(".rec-expected-tag");
	expect(tag?.textContent).toContain("Expected to vary");
	expect(tag?.textContent).toContain("$24.00 more than usual.");
	expect(expected[0]?.textContent).toContain(
		"Usual at Graveside Grocer: $100.00, the middle of the last 5 amounts (from $80.00 to $110.00).",
	);
	// The bank's amount and what it was are still both there.
	expect(expected[0]?.textContent).toContain("Bank's amount");
	expect(expected[0]?.textContent).toContain("It was");
	// Words and an icon carry it, not colour: the chip has text and an icon.
	expect(tag?.querySelector(".hb-chip svg, .hb-chip .hb-icon")).not.toBeNull();
	await expect.element(page.getByRole("heading", { level: 3, name: /^Amount differs/ })).toBeVisible();
});

test("a difference far above the usual range, and one at a store with too few amounts, are ordinary and carry no tag", async () => {
	const root = await open("varies");
	const [electric, far, moonlit, expected] = differs(root);
	for (const item of [electric, moonlit]) expect(item?.querySelector(".rec-expected")).toBeNull();
	expect(far?.querySelector(".rec-expected")).toBeNull();
	expect(far?.textContent).toContain("−$310.00");
	expect(expected?.querySelector(".rec-expected")).not.toBeNull();
});

test("an expected difference never counts under Needs you, and has no buttons", async () => {
	const root = await open("varies");
	for (const item of differs(root)) expect(item.querySelectorAll("button")).toHaveLength(0);
	await expect.element(page.getByText("3 items need you.")).toBeVisible();
});

test("at the narrowest width the page is drawn (56rem), nothing sticks out sideways", async () => {
	const root = await open("varies", 900);
	const doc = document.documentElement;
	expect(doc.scrollWidth).toBeLessThanOrEqual(doc.clientWidth);
	for (const el of root.querySelectorAll<HTMLElement>(".rec-expected, .rec-expected *")) {
		expect(el.getBoundingClientRect().right).toBeLessThanOrEqual(doc.clientWidth + 1);
	}
});
