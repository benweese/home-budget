import { afterEach, expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { mount } from "./render.tsx";

// The Edit transaction form is a clean grid: Amount, What is it? and Which day? share a row when there is room, Which envelope?
// and Status share the next, and in a row every control is the same height with the same top and bottom edge, whatever the
// hints or an error say under them. Real layout in Chromium (the CSS text is in `ledger-css.test.ts`).

afterEach(async () => {
	document.documentElement.style.removeProperty("font-size");
	await page.viewport(414, 800);
});

async function openEdit() {
	const root = mount(<LedgerPage source={createMockDataSource({ as: "admin" })} />);
	// The app's own side gutters (the shell sets them; the bare mount has none), so a phone's form is as wide as it is for real.
	if (window.innerWidth < 960) root.style.paddingInline = "min(1rem, 4vw)";
	await expect.element(page.getByRole("button", { name: "Add a transaction", exact: true })).toBeVisible();
	await userEvent.click(page.getByRole("button", { name: /^Edit Lurch Hardware/ }));
	await expect.element(page.getByRole("heading", { name: "Edit transaction: Lurch Hardware" })).toBeVisible();
	return root;
}

/** The control (input or select) of every field in the form, in drawn order, as boxes. */
function controls(root: HTMLElement): { label: string; box: DOMRect }[] {
	return [...root.querySelectorAll(".ledger-edit .ledger-add-grid > .hb-field")].map((field) => {
		const control = field.querySelector(".hb-input, .hb-select");
		const label = field.querySelector(".hb-label");
		if (control === null || label === null) throw new Error("a field with no label or control");
		return { label: label.textContent, box: control.getBoundingClientRect() };
	});
}

/** The controls that share a row (the same top, to the pixel), top to bottom. */
function rows(list: { label: string; box: DOMRect }[]) {
	const found: { label: string; box: DOMRect }[][] = [];
	for (const item of list) {
		const row = found.find((r) => r[0] !== undefined && Math.abs(r[0].box.top - item.box.top) < 2);
		if (row === undefined) found.push([item]);
		else row.push(item);
	}
	return found;
}

const SAME = 0.5;
function expectAligned(root: HTMLElement, shape: number[]) {
	const list = controls(root);
	expect(list.map((c) => c.label)).toEqual([
		"Amount",
		"What is it?",
		"Which day?",
		"Which envelope?",
		"Status",
	]);
	// The shape: how many controls sit side by side on each line.
	expect(rows(list).map((r) => r.length)).toEqual(shape);
	for (const row of rows(list)) {
		const first = row[0]?.box;
		if (first === undefined) throw new Error("an empty row");
		for (const { label, box } of row) {
			expect(Math.abs(box.top - first.top), `${label}: top edge`).toBeLessThan(SAME);
			expect(Math.abs(box.bottom - first.bottom), `${label}: bottom edge`).toBeLessThan(SAME);
			expect(Math.abs(box.height - first.height), `${label}: height`).toBeLessThan(SAME);
			expect(box.height, `${label}: a 44px target`).toBeGreaterThanOrEqual(44 - SAME);
		}
	}
	// Every control is the same height, in every row; a column of one shares the same left and right edge.
	const heights = new Set(list.map((c) => Math.round(c.box.height)));
	expect([...heights], "every control is one height").toHaveLength(1);
	const grid = root.querySelector(".ledger-edit .ledger-add-form");
	if (grid === null) throw new Error("no form");
	if (shape.every((n) => n === 1)) {
		const [first] = list;
		for (const { label, box } of list) {
			expect(Math.abs(box.left - (first?.box.left ?? 0)), `${label}: left edge`).toBeLessThan(SAME);
			expect(Math.abs(box.right - (first?.box.right ?? 0)), `${label}: right edge`).toBeLessThan(SAME);
		}
	}
	expect(document.documentElement.scrollWidth, "no sideways scrolling").toBeLessThanOrEqual(
		document.documentElement.clientWidth + 1,
	);
	for (const { label, box } of list) {
		expect(box.right, `${label} is inside the page`).toBeLessThanOrEqual(window.innerWidth + SAME);
	}
}

/** Saving with no amount puts an error under Amount only: the other fields' controls must not move for it. */
async function breakAmount() {
	await userEvent.fill(page.getByRole("textbox", { name: "Amount" }), "");
	await userEvent.click(page.getByRole("button", { name: "Save changes" }));
	await expect.element(page.getByText(/Type an amount|amount/i).first()).toBeVisible();
}

test("at 1280px Amount, What is it? and Which day? share one row, Which envelope? and Status the next, aligned", async () => {
	await page.viewport(1280, 900);
	const root = await openEdit();
	expectAligned(root, [3, 2]);
});

test("at 1280px an error under Amount makes its row taller but moves no control out of line", async () => {
	await page.viewport(1280, 900);
	const root = await openEdit();
	await breakAmount();
	expect(root.querySelector(".ledger-edit .hb-error-text")).not.toBeNull();
	expectAligned(root, [3, 2]);
});

test("at 402px every field is one column of the same width and height", async () => {
	await page.viewport(402, 900);
	const root = await openEdit();
	expectAligned(root, [1, 1, 1, 1, 1]);
});

test("at 402px an error under Amount keeps the column aligned", async () => {
	await page.viewport(402, 900);
	const root = await openEdit();
	await breakAmount();
	expectAligned(root, [1, 1, 1, 1, 1]);
});

test("at 320px every field is one column of the same width and height, with no sideways scrolling", async () => {
	await page.viewport(320, 900);
	const root = await openEdit();
	expectAligned(root, [1, 1, 1, 1, 1]);
});

test("at 320px and 300% text every field is one full-width column and nothing scrolls sideways", async () => {
	await page.viewport(320, 900);
	document.documentElement.style.setProperty("font-size", "300%", "important");
	const root = await openEdit();
	expectAligned(root, [1, 1, 1, 1, 1]);
});

async function expectAddRow(width: number, perRow: number) {
	await page.viewport(width, 900);
	const root = mount(<LedgerPage source={createMockDataSource({ as: "admin" })} />);
	if (window.innerWidth < 960) root.style.paddingInline = "min(1rem, 4vw)";
	await userEvent.click(page.getByRole("button", { name: "Add a transaction", exact: true }));
	await expect.element(page.getByRole("heading", { name: "Add a transaction" })).toBeVisible();
	const boxes = [...root.querySelectorAll(".ledger-add .ledger-add-grid > .hb-field")].map((field) => {
		const control = field.querySelector(".hb-input");
		if (control === null) throw new Error("a field with no control");
		return control.getBoundingClientRect();
	});
	expect(boxes).toHaveLength(3);
	const first = boxes[0];
	if (first === undefined) throw new Error("no fields");
	const onFirstLine = boxes.filter((b) => Math.abs(b.top - first.top) < 2);
	expect(onFirstLine).toHaveLength(perRow);
	for (const b of onFirstLine) {
		expect(Math.abs(b.bottom - first.bottom)).toBeLessThan(SAME);
		expect(b.height).toBeGreaterThanOrEqual(44 - SAME);
	}
}

test("the Add form's Amount, What is it? and Which day? share one aligned row at 1280px", async () => {
	await expectAddRow(1280, 3);
});

test("the Add form's Amount, What is it? and Which day? are one column at 402px", async () => {
	await expectAddRow(402, 1);
});
