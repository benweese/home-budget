import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import {
	galleryAddUi,
	galleryEdit,
	galleryLedger,
	galleryLedgerUi,
	type GalleryEdit,
} from "../../src/gallery-ledger.ts";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { LedgerReady, type LedgerActions } from "../../src/pages/ledger/LedgerView.tsx";
import { mount } from "./render.tsx";

// The "What is it?" type-ahead (MR-201) and the offer after a rename (MR-202): each state, then the whole press on the page.

afterEach(async () => {
	await page.viewport(414, 800);
});

const noop = () => {};
const actionsWith = (setRename: (on: boolean) => void): LedgerActions => ({
	go: noop,
	jumpDanger: noop,
	pick: noop,
	typePick: noop,
	toggleAdd: noop,
	openAdd: noop,
	closeAdd: noop,
	setDirection: noop,
	setAmount: noop,
	setNote: noop,
	setDay: noop,
	setEnvelope: noop,
	setPrivate: noop,
	setOwner: noop,
	add: noop,
	undo: noop,
	openEntry: noop,
	edit: {
		setAmount: noop,
		setNote: noop,
		setDay: noop,
		setEnvelope: noop,
		setStatus: noop,
		setPrivate: noop,
		setOwner: noop,
		setRename,
		save: noop,
		askRemove: noop,
		keepIt: noop,
		removeIt: noop,
		askUnlock: noop,
		keepLocked: noop,
		unlockIt: noop,
		relockIt: noop,
		close: noop,
		undo: noop,
		dismiss: noop,
	},
});

function editState(which: GalleryEdit, setRename: (on: boolean) => void = noop) {
	const { view, form, adminName } = galleryLedger("default");
	const edit = galleryEdit(which);
	const root = mount(
		<LedgerReady
			view={view}
			form={form}
			editForm={edit.form}
			adminName={adminName}
			ui={galleryLedgerUi(undefined, edit)}
			actions={actionsWith(setRename)}
		/>,
	);
	const panel = root.querySelector<HTMLElement>(".ledger-edit");
	if (panel === null) throw new Error(`no edit panel for ${which}`);
	return { root, panel };
}
const listOf = (scope: ParentNode, id: string): string[] =>
	[...(scope.querySelector(`datalist[id="${id}"]`)?.querySelectorAll("option") ?? [])].map((o) => o.value);

test("Add: typing a name offers the alias names that begin with it, in the browser's own list under the field", async () => {
	const { view, form, adminName } = galleryLedger("default");
	const root = mount(
		<LedgerReady
			view={view}
			form={form}
			adminName={adminName}
			ui={galleryLedgerUi(galleryAddUi("type-ahead"))}
			actions={actionsWith(noop)}
		/>,
	);
	const field = page.getByRole("combobox", { name: "What is it?" });
	await expect.element(field).toHaveValue("sam");
	const input = field.element();
	const listId = input.getAttribute("list") ?? "";
	expect(listId).not.toBe("");
	expect(listOf(root, listId)).toEqual(["Sample Grill", "Sample Grocer", "Sample Hardware"]);
	// It is still the plain field: the label names it, and the datalist is not announced as a second control.
	expect(root.querySelectorAll(".ledger-add datalist").length).toBe(1);
	expect(root.querySelector(".ledger-add datalist")?.closest("[aria-hidden]")).toBeNull();
});

test("Add: a field with nothing to offer keeps its list (empty), so the role never flips while typing", () => {
	const { view, form, adminName } = galleryLedger("default");
	const root = mount(
		<LedgerReady
			view={view}
			form={form}
			adminName={adminName}
			ui={galleryLedgerUi({ ...galleryAddUi("empty"), suggestions: [] })}
			actions={actionsWith(noop)}
		/>,
	);
	const input = page.getByRole("combobox", { name: "What is it?" }).element();
	expect(listOf(root, input.getAttribute("list") ?? "")).toEqual([]);
});

test("the admin renamed a bank line to a name an alias has: one unticked box offers to add the bank's name to that alias", async () => {
	const { root, panel } = editState("rename-add");
	const box = page.getByRole("checkbox", {
		name: "Also add the bank's name as another match for Sample Grocer",
	});
	await expect.element(box).toBeVisible();
	await expect.element(box).not.toBeChecked();
	expect(panel.textContent).toContain('Adds "Sample diner" to its Match. Nothing else about it changes.');
	// The box is described by its hint, and sits right under the first row of fields, not inside the grid.
	const described = box.element().getAttribute("aria-describedby") ?? "";
	expect(document.getElementById(described)?.textContent).toContain("Nothing else about it changes.");
	expect(box.element().closest(".ledger-add-grid")).toBeNull();
	// The list under the field says the names that begin with what was typed.
	const input = page.getByRole("combobox", { name: "What is it?" }).element();
	expect(listOf(root, input.getAttribute("list") ?? "")).toEqual(["Sample Grocer"]);
});

test("the same offer, ticked", async () => {
	editState("rename-add-ticked");
	await expect
		.element(
			page.getByRole("checkbox", { name: "Also add the bank's name as another match for Sample Grocer" }),
		)
		.toBeChecked();
});

test("pressing the box tells the page which way it was turned", async () => {
	const calls: boolean[] = [];
	editState("rename-add", (on) => calls.push(on));
	await userEvent.click(
		page.getByRole("checkbox", { name: "Also add the bank's name as another match for Sample Grocer" }),
	);
	expect(calls).toEqual([true]);
});

test("a new name: one box offers to make it an alias, with the bank's name as its Match", async () => {
	const { panel } = editState("rename-new");
	const box = page.getByRole("checkbox", { name: 'Make "Sample Bistro" an alias' });
	await expect.element(box).toBeVisible();
	await expect.element(box).not.toBeChecked();
	expect(panel.textContent).toContain(
		'Later bank lines that read "Sample diner" will be named Sample Bistro.',
	);
});

test("when another alias already reads the bank's words, there is no box and the line says why", () => {
	const { panel } = editState("rename-blocked");
	expect(panel.querySelectorAll("input[type=checkbox]").length).toBe(1); // Private only
	const line = panel.querySelector("[data-rename-blocked]");
	expect(line?.textContent).toContain("The bank's name can't be saved as an alias.");
	expect(line?.textContent).toContain("Corner Diner");
	// Said politely: the line sits in a live region that is on the page whether or not it has words.
	expect(line?.closest("[aria-live=polite]")).not.toBeNull();
});

test("the live region is on the page, empty, while an offer with a box is shown", () => {
	const { panel } = editState("rename-add");
	const empty = Array.from(panel.querySelectorAll("[aria-live=polite]")).filter(
		(el) => el.textContent === "",
	);
	expect(empty.length).toBeGreaterThan(0);
});

test("the edit form has exactly one status element, whatever the offer says", () => {
	for (const state of ["rename-add", "rename-blocked"] as const) {
		const { panel } = editState(state);
		expect(panel.querySelectorAll("[role=status]").length).toBe(1);
	}
});

test("a Member gets the list and never the offer", async () => {
	const { panel } = editState("rename-member");
	await expect.element(page.getByRole("combobox", { name: "What is it?" })).toBeVisible();
	expect(panel.textContent).not.toContain("alias");
	expect(panel.querySelector("[data-rename-blocked]")).toBeNull();
});

test("the offer is one line in the narrow form too: no horizontal scroll at 320px", async () => {
	await page.viewport(320, 700);
	const { root } = editState("rename-add");
	await expect.element(page.getByRole("checkbox", { name: /^Also add the bank's name/ })).toBeVisible();
	expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth + 1);
});

// ---------------------------------------------------------------------------------------------------------------
// The whole press, on the page

async function openPage(as: "admin" | "member" = "admin") {
	const source = createMockDataSource({ as });
	const root = mount(<LedgerPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Add a transaction", exact: true })).toBeVisible();
	return { root, source };
}

test("on the page, the Add form's field lists the alias names for what is typed", async () => {
	const { root } = await openPage();
	await userEvent.click(page.getByRole("button", { name: "Add a transaction", exact: true }));
	const field = page.getByRole("combobox", { name: "What is it?" });
	await expect.element(field).toBeVisible();
	await userEvent.fill(field, "grave");
	await vi.waitFor(() => {
		expect(listOf(root, field.element().getAttribute("list") ?? "")).toEqual([
			"Graveside Fuel",
			"Graveside Grocer",
		]);
	});
});

test("on the page, the admin renames a bank line, ticks the box, saves: the line is saved and the alias is made, said in one line", async () => {
	await page.viewport(1280, 900);
	const { source } = await openPage();
	// In the demo an alias already reads this note (so no offer is made, see the controller tests): free the note first.
	const raven = (await source.aliasesSnapshot()).aliases.find((a) => a.merchant === "The Raven's Roost");
	if (raven === undefined) throw new Error("no alias for the line");
	await source.saveAlias({
		requestId: "free-raven",
		id: raven.id,
		match: "Roost Diner",
		merchant: raven.merchant,
		...(raven.envelopeId === undefined ? {} : { envelopeId: raven.envelopeId }),
		cardPayment: false,
		notes: "",
	});
	await userEvent.click(page.getByRole("button", { name: /^Edit The Raven's Roost/ }));
	const field = page.getByRole("combobox", { name: "What is it?" });
	await expect.element(field).toHaveValue("The Raven's Roost");
	await expect.element(page.getByRole("checkbox", { name: /alias/ })).not.toBeInTheDocument();
	await userEvent.fill(field, "Raven Roost Cafe");
	const box = page.getByRole("checkbox", { name: 'Make "Raven Roost Cafe" an alias' });
	await expect.element(box).not.toBeChecked();
	await userEvent.click(box);
	await expect.element(box).toBeChecked();
	await userEvent.click(page.getByRole("button", { name: "Save changes" }));
	await expect.element(page.getByText(/Made "Raven Roost Cafe" an alias\./)).toBeVisible();
	const rows = (await source.aliasesSnapshot()).aliases;
	expect(rows.filter((a) => a.merchant === "Raven Roost Cafe")).toHaveLength(1);
});

test("on the page, a Member editing the same line never sees the offer", async () => {
	await page.viewport(1280, 900);
	await openPage("member");
	await userEvent.click(page.getByRole("button", { name: /^(Edit|View) The Raven's Roost/ }));
	const field = page.getByRole("combobox", { name: "What is it?" });
	if (field.elements().length > 0) await userEvent.fill(field, "Raven Roost Cafe");
	expect(page.getByRole("checkbox", { name: /alias/ }).elements().length).toBe(0);
});
