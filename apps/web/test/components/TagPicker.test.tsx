import { ENTRY_KINDS, type LedgerEntryView } from "@home-budget/core";
import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { DataSource } from "../../src/data/data-source.ts";
import { galleryAddUi, galleryEdit, galleryLedger, galleryLedgerUi } from "../../src/gallery-ledger.ts";
import { EntryButton } from "../../src/pages/ledger/EntryButton.tsx";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { LedgerReady, type LedgerActions } from "../../src/pages/ledger/LedgerView.tsx";
import { TAG_PICKER_WORDS } from "../../src/components/TagPicker.tsx";
import { mount } from "./render.tsx";

// The tag picker in the Ledger's add and edit forms (MR-194), and the kind chip on a line (MR-195).

afterEach(async () => {
	await page.viewport(414, 800);
});

async function open(source: DataSource = createMockDataSource({ as: "admin" })) {
	const root = mount(<LedgerPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Add a transaction" })).toBeVisible();
	return { root, source };
}

const group = () => page.getByRole("group", { name: TAG_PICKER_WORDS.legend, exact: true });
const box = (label: string) => group().getByRole("checkbox", { name: label, exact: true });
const note = () => page.getByLabelText("What is it?");
const noteValue = (): string => {
	const el = note().element();
	return el instanceof HTMLInputElement ? el.value : "";
};
const openAdd = async () => {
	await userEvent.click(page.getByRole("button", { name: "Add a transaction" }));
	await expect.element(group()).toBeVisible();
};

test("the add form has a Tags group under the note: one native checkbox for each tag on the list, a hint, and none ticked", async () => {
	await open();
	await openAdd();
	const names = group()
		.getByRole("checkbox")
		.elements()
		.map((el) => el.closest("label")?.textContent);
	// The tag list, then the sale events on now or coming (MR-443).
	expect(names).toEqual([
		"Bill",
		"Gift",
		"Subscription",
		"Cobweb Clearance",
		"Cyber Week",
		"Gnome Garden Sale",
	]);
	for (const el of group().getByRole("checkbox").elements()) expect(el).toHaveProperty("checked", false);
	await expect.element(group()).toHaveAccessibleDescription(TAG_PICKER_WORDS.hint);
	// One full-width row below the grid that holds the note, in the page's reading order: note, then Tags, then the envelope.
	const form = document.querySelector(".ledger-add-form");
	const order = [...(form?.children ?? [])].map((c) => c.className || c.tagName);
	expect(order.indexOf("ledger-add-grid")).toBeLessThan(order.indexOf("hb-choice-group hb-tagpick"));
	expect(group().element().closest(".ledger-add-grid")).toBeNull();
});

test("ticking a tag writes #name into the note, unticking takes it out, and the rest of the note stays as typed", async () => {
	await open();
	await openAdd();
	await box("Bill").click();
	expect(noteValue()).toBe("#bill");
	await expect.element(box("Bill")).toBeChecked();
	await note().fill("Corner Grocer #bill");
	await box("Gift").click();
	expect(noteValue()).toBe("Corner Grocer #bill #gift");
	await box("Bill").click();
	expect(noteValue()).toBe("Corner Grocer #gift");
	await expect.element(box("Bill")).not.toBeChecked();
	await expect.element(box("Gift")).toBeChecked();
	await box("Gift").click();
	expect(noteValue()).toBe("Corner Grocer");
});

test("a tag typed in the note shows ticked, by its name or label in any case, and a word on no list stays text", async () => {
	await open();
	await openAdd();
	await note().fill("Dinner #Gift #pumpkins");
	await expect.element(box("Gift")).toBeChecked();
	await expect.element(box("Bill")).not.toBeChecked();
	expect(group().getByRole("checkbox").elements()).toHaveLength(6);
	// A sale event's word reads the same way.
	await note().fill("Pans #Cyber-Week");
	await expect.element(box("Cyber Week")).toBeChecked();
	await note().fill("Dinner #SUBSCRIPTION");
	await expect.element(box("Subscription")).toBeChecked();
	await expect.element(box("Gift")).not.toBeChecked();
	await note().fill("");
	for (const el of group().getByRole("checkbox").elements()) expect(el).toHaveProperty("checked", false);
});

test("the keyboard ticks and unticks: Tab to a box, Space toggles it, and focus stays on the box", async () => {
	await open();
	await openAdd();
	box("Gift").element().focus();
	await userEvent.keyboard(" ");
	expect(noteValue()).toBe("#gift");
	expect(document.activeElement).toBe(box("Gift").element());
	await userEvent.keyboard(" ");
	expect(noteValue()).toBe("");
	expect(document.activeElement).toBe(box("Gift").element());
});

test("a pick that would make the note too long is refused in words, the box stays unticked and the note is not changed", async () => {
	await open();
	await openAdd();
	const long = "x".repeat(97);
	await note().fill(long);
	await box("Bill").click();
	await expect
		.element(page.getByText("There isn't room for #bill: a note holds 100 characters."))
		.toBeVisible();
	await expect.element(box("Bill")).not.toBeChecked();
	expect(noteValue()).toBe(long);
	// The words are in a status that was in the page before it had any, and go away with the next press that works.
	expect(group().element().querySelector("[aria-live=polite]")?.textContent).toContain("There isn't room");
	await note().fill("short");
	await expect.element(page.getByText(/^There isn't room/)).not.toBeInTheDocument();
	await box("Gift").click();
	expect(noteValue()).toBe("short #gift");
	expect(group().element().querySelector("[aria-live=polite]")?.textContent).toBe("");
});

test("the status line is in the page before it has words, with no height, so what it says is announced", async () => {
	await open();
	await openAdd();
	const line = group().element().querySelector<HTMLElement>("[aria-live=polite]");
	expect(line).not.toBeNull();
	expect(line?.textContent).toBe("");
	expect(getComputedStyle(line ?? document.body).display).not.toBe("none");
	expect(line?.getBoundingClientRect().height).toBe(0);
});

test("every box is a 44px target with its words and a drawn tick when ticked", async () => {
	await page.viewport(402, 800);
	await open();
	await openAdd();
	await note().fill("#gift");
	for (const el of group().getByRole("checkbox").elements()) {
		const label = el.closest("label");
		const rect = label?.getBoundingClientRect();
		expect(rect?.height ?? 0).toBeGreaterThanOrEqual(44);
		expect(rect?.width ?? 0).toBeGreaterThanOrEqual(44);
	}
	expect(box("Gift").element().closest("label")?.querySelector("svg")).not.toBeNull();
	expect(box("Bill").element().closest("label")?.querySelector("svg")).toBeNull();
});

test("adding with a tag ticked saves the note with #name in it", async () => {
	const { source } = await open();
	await openAdd();
	await page.getByLabelText("Amount").fill("12.50");
	await note().fill("Test coffee");
	await box("Subscription").click();
	await userEvent.click(page.getByRole("button", { name: "Add transaction" }));
	await expect.element(page.getByText(/^Added\. Test coffee #subscription/)).toBeVisible();
	const snapshot = await source.ledgerSnapshot();
	expect(snapshot.ledger.entries.some((e) => e.note === "Test coffee #subscription")).toBe(true);
});

test("a tag list that can't be read leaves the form as it always was: no Tags group, and adding still works", async () => {
	const base = createMockDataSource({ as: "admin" });
	await open({ ...base, definedTags: () => Promise.reject(new Error("offline")) });
	await userEvent.click(page.getByRole("button", { name: "Add a transaction" }));
	await expect.element(page.getByLabelText("What is it?")).toBeVisible();
	expect(page.getByRole("group", { name: TAG_PICKER_WORDS.legend }).elements()).toHaveLength(0);
});

test("an empty tag list draws nothing", async () => {
	const base = createMockDataSource({ as: "admin" });
	await open({ ...base, definedTags: () => Promise.resolve({ tags: [] }) });
	await userEvent.click(page.getByRole("button", { name: "Add a transaction" }));
	await expect.element(page.getByLabelText("What is it?")).toBeVisible();
	expect(page.getByRole("group", { name: TAG_PICKER_WORDS.legend }).elements()).toHaveLength(0);
});

test("the edit form has the picker too, ticked from the note, and Save keeps the note the picker made", async () => {
	await page.viewport(1280, 900);
	await open();
	await vi.waitFor(async () => {
		await expect.element(page.getByRole("button", { name: /^Edit Lurch Hardware/ })).toBeVisible();
	});
	await userEvent.click(page.getByRole("button", { name: /^Edit Lurch Hardware/ }));
	await expect.element(group()).toBeVisible();
	for (const el of group().getByRole("checkbox").elements()) expect(el).toHaveProperty("checked", false);
	await box("Bill").click();
	expect(noteValue()).toBe("Lurch Hardware #bill");
	await userEvent.click(page.getByRole("button", { name: "Save changes" }));
	await expect.element(page.getByText(/^Saved\. Lurch Hardware #bill/)).toBeVisible();
	await userEvent.click(page.getByRole("button", { name: /^Edit Lurch Hardware #bill/ }));
	await expect.element(box("Bill")).toBeChecked();
	await box("Bill").click();
	expect(noteValue()).toBe("Lurch Hardware");
});

// ---------------------------------------------------------------------------------------------------------------
// The gallery's states, and a locked line

const noop = () => {};
const ACTIONS: LedgerActions = {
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
		setRename: noop,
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
};

test("the gallery's picker states: nothing ticked, tags typed in the note ticked, and no list means no picker", () => {
	const draw = (which: "tags" | "tags-picked" | "tags-none") => {
		const { view, form, adminName } = galleryLedger("default");
		return mount(
			<LedgerReady
				view={view}
				form={form}
				adminName={adminName}
				ui={galleryLedgerUi(galleryAddUi(which))}
				actions={ACTIONS}
			/>,
		);
	};
	const ticked = (root: HTMLElement) =>
		[...root.querySelectorAll<HTMLInputElement>(".hb-tagpick input:checked")].map(
			(el) => el.closest("label")?.textContent,
		);
	expect(ticked(draw("tags"))).toEqual([]);
	expect(document.querySelectorAll(".hb-tagpick")).toHaveLength(1);
	expect(ticked(draw("tags-picked"))).toEqual(["Bill", "Gift"]);
	const none = draw("tags-none");
	expect(none.querySelector(".hb-tagpick")).toBeNull();
});

test("the edit form's gallery state ticks the tag the note carries", () => {
	const { view, form, adminName } = galleryLedger("default");
	const edit = galleryEdit("tags");
	const root = mount(
		<LedgerReady
			view={view}
			form={form}
			editForm={edit.form}
			adminName={adminName}
			ui={galleryLedgerUi(undefined, edit)}
			actions={ACTIONS}
		/>,
	);
	expect(
		[...root.querySelectorAll<HTMLInputElement>(".ledger-edit .hb-tagpick input:checked")].map(
			(el) => el.closest("label")?.textContent,
		),
	).toEqual(["Subscription"]);
});

test("a locked line with no note to change has no picker", () => {
	const { view, form, adminName } = galleryLedger("default");
	const edit = galleryEdit("locked-no-note");
	const root = mount(
		<LedgerReady
			view={view}
			form={form}
			editForm={edit.form}
			adminName={adminName}
			ui={galleryLedgerUi(undefined, { ...edit, ui: { ...edit.ui, tags: [] } })}
			actions={ACTIONS}
		/>,
	);
	expect(root.querySelector(".ledger-edit .hb-tagpick")).toBeNull();
});

// ---------------------------------------------------------------------------------------------------------------
// The kind chip on a line

const entryWith = (kind: LedgerEntryView["kind"]): LedgerEntryView => {
	const { view } = galleryLedger("default");
	const found = view.columns
		.flatMap((c) => c.entries)
		.find((e) => !e.virtual && !e.lock && !e.private && e.kind === undefined);
	if (found === undefined) throw new Error("fixture changed");
	return kind === undefined ? found : { ...found, kind };
};

/** The kind chip's name as a screen reader hears it: a visually hidden "Kind: " in front of the words. */
const kindName = (label: string): string => `Kind: ${label}`;

test("a line's kind is a chip with its words, and part of the button's name for a screen reader", () => {
	for (const kind of Object.values(ENTRY_KINDS)) {
		const entry = entryWith(kind);
		const root = mount(<EntryButton entry={entry} onOpen={() => {}} />);
		const chips = [...root.querySelectorAll(".ledger-chip")].map((c) => c.textContent);
		expect(chips, kind.label).toContain(kindName(kind.label));
		const button = root.querySelector("button");
		expect(button?.textContent, kind.label).toContain(kindName(kind.label));
		// Its words come right after the status chip, set apart by the comma a screen reader hears.
		expect(chips.indexOf(kindName(kind.label))).toBe(1);
	}
});

test("the kind chip says what it is to a screen reader: 'Kind: ' is in the name but visually hidden", () => {
	const root = mount(<EntryButton entry={entryWith(ENTRY_KINDS.bill)} onOpen={() => {}} />);
	const chip = [...root.querySelectorAll(".ledger-chip")].find((c) => c.textContent === "Kind: Bill");
	expect(chip?.querySelector(".visually-hidden")?.textContent).toBe("Kind: ");
	// Only the prefix is hidden: the words are drawn.
	expect([...(chip?.childNodes ?? [])].filter((n) => n.nodeType === 3).map((n) => n.textContent)).toEqual([
		"Bill",
	]);
});

test("a line with no kind has no kind chip", () => {
	const root = mount(<EntryButton entry={entryWith(undefined)} onOpen={() => {}} />);
	const chips = [...root.querySelectorAll(".ledger-chip")].map((c) => c.textContent);
	for (const kind of Object.values(ENTRY_KINDS)) expect(chips).not.toContain(kindName(kind.label));
	expect(chips.some((c) => c.startsWith("Kind: "))).toBe(false);
});

test("on the page, the planned dividends say Income, the set-aside Bill, and a typed line with no item says no kind", async () => {
	await page.viewport(1280, 900);
	const { root } = await open();
	const day = (key: string) =>
		[...root.querySelectorAll(".ledger-day")].find((d) => d.textContent.includes(key));
	const dec4 = day("Fri Dec 4");
	const line = (name: string) =>
		[...(dec4?.querySelectorAll(".ledger-entry") ?? [])].find((e) => e.textContent.includes(name));
	const chipsOf = (el: Element | undefined) =>
		[...(el?.querySelectorAll(".ledger-chip") ?? [])].map((c) => c.textContent);
	expect(chipsOf(line("Gomez's dividends"))).toContain(kindName("Income"));
	expect(chipsOf(line("Mortgage set-aside"))).toContain(kindName("Bill"));
	const typed = [...root.querySelectorAll(".ledger-entry")].find((e) =>
		e.textContent.includes("Lurch Hardware"),
	);
	const kinds = Object.values(ENTRY_KINDS).map((k) => kindName(k.label));
	expect(chipsOf(typed).filter((c) => kinds.includes(c))).toEqual([]);
});
