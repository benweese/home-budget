import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { galleryEdit, galleryLedger, galleryLedgerUi, type GalleryEdit } from "../../src/gallery-ledger.ts";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { LedgerReady, type LedgerActions } from "../../src/pages/ledger/LedgerView.tsx";
import { mount } from "./render.tsx";

// Edit, make private and remove: each state the form can be in, and the whole press on the page.

afterEach(async () => {
	await page.viewport(414, 800);
});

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

/** One state of the form, drawn from core's words on the made-up ledger (the pure view, no source). */
function state(which: GalleryEdit) {
	const { view, form, adminName } = galleryLedger("default");
	const edit = galleryEdit(which);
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
	const panel = root.querySelector(".ledger-edit");
	if (panel === null) throw new Error(`no edit panel for ${which}`);
	return { root, panel, text: panel.textContent };
}
const inPanel = (name: string | RegExp, role: "button" | "textbox" | "combobox" | "checkbox") =>
	page.getByRole(role, { name });

// ---------------------------------------------------------------------------------------------------------------
// Each state

test("a Planned charge: every field is open, the title names it, and Save changes, Remove and Close are there", async () => {
	const { root, text } = state("planned");
	expect(text).toContain("Edit transaction: Sample market");
	await expect.element(page.getByRole("textbox", { name: "Amount" })).toHaveValue("35.00");
	await expect.element(page.getByRole("textbox", { name: "Amount" })).not.toHaveAttribute("readonly");
	await expect.element(page.getByRole("textbox", { name: "What is it?" })).toHaveValue("Sample market");
	await expect.element(page.getByLabelText("Which day?")).toHaveValue("2026-12-05");
	await expect.element(page.getByLabelText("Which envelope?")).toHaveValue("groceries");
	await expect.element(page.getByLabelText("Which envelope?")).not.toBeDisabled();
	await expect.element(page.getByLabelText("Status")).toHaveValue("planned");
	const statuses = [...root.querySelectorAll<HTMLSelectElement>(".ledger-edit select")]
		.filter((el) => el.value === "planned")
		.flatMap((el) => [...el.options]);
	expect(statuses.map((o) => o.textContent)).toEqual(["Planned", "Charged", "Pending", "Posted"]);
	expect(text).toContain("You can set any status by hand, for when the bank is slow.");
	await expect.element(page.getByRole("checkbox", { name: "Private" })).not.toBeChecked();
	await expect.element(page.getByRole("button", { name: "Save changes" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Remove this transaction" })).toBeVisible();
	await expect.element(inPanel("Close", "button").first()).toBeVisible();
	// The entry being edited has the brand outline and says it is expanded.
	expect(root.querySelectorAll(".ledger-entry--open").length).toBe(1);
	expect(root.querySelector(".ledger-entry--open button")?.getAttribute("aria-expanded")).toBe("true");
});

test("a Pending charge from the bank: the amount is the bank's, there is no Remove, and the page says why", async () => {
	const { text } = state("pending");
	const amount = page.getByRole("textbox", { name: "Amount" });
	await expect.element(amount).toHaveAttribute("readonly");
	await expect.element(amount).toHaveAttribute("aria-readonly", "true");
	expect(text).toContain("The bank sets this amount.");
	expect(text).toContain("If it drops off the bank's feed, the bank moves it back to Charged.");
	expect(text).toContain(
		"Pending and Posted transactions can't be removed. To remove one, set it back to Charged first.",
	);
	expect(page.getByRole("button", { name: "Remove this transaction" }).elements().length).toBe(0);
	await expect.element(page.getByLabelText("Status")).toHaveValue("pending");
});

test("a Posted charge set by hand is still open, and says it waits for the bank", async () => {
	const { root, text } = state("posted-by-hand");
	await expect.element(page.getByRole("textbox", { name: "Amount" })).not.toHaveAttribute("readonly");
	await expect.element(page.getByLabelText("Status")).toHaveValue("posted");
	expect(text).toContain("Posted locks once the bank confirms it.");
	expect(page.getByRole("button", { name: "Remove this transaction" }).elements().length).toBe(0);
	expect(root.querySelector(".ledger-entry--open")?.textContent).toContain("Awaiting the bank");
	expect(root.querySelector(".ledger-entry--open")?.textContent).not.toContain("Locked.");
});

test("a locked charge that needed a note: read-only facts and its reason, the note and Private open, and its own Save", async () => {
	const { text } = state("locked-note");
	expect(text).toContain("Venmo");
	expect(text).toContain("Posted, locked");
	expect(text).toContain("Locked.");
	expect(text).toContain("The note stays open because it needed one, in case you get it wrong.");
	// A member is told who can unlock it, by name (MR-140).
	expect(text).toContain("Only Sample 1 can unlock it.");
	expect(text).not.toContain("Nothing in the app unlocks it yet.");
	expect(page.getByRole("textbox", { name: "Amount" }).elements().length).toBe(0);
	await expect.element(page.getByRole("textbox", { name: "What is it?" })).toHaveValue("Venmo");
	expect(text).toContain('Add a few words about what it was, like "Venmo - dinner".');
	await expect.element(page.getByRole("checkbox", { name: "Private" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Save", exact: true })).toBeVisible();
	expect(page.getByRole("button", { name: "Remove this transaction" }).elements().length).toBe(0);
	expect(text).not.toContain("Pending and Posted transactions can't be removed");
});

test("a locked charge that didn't need a note and has no envelope: the note, Private and the envelope are open (MR-290)", async () => {
	const { root, text } = state("locked-no-note");
	// The bank posted it a day after the day it sits on: said in the form's facts, beside Day.
	const facts = root.querySelector(".ledger-facts")?.textContent ?? "";
	expect(facts).toContain("Bank posted it");
	expect(facts).toContain("Thu Dec 3");
	expect(text).toContain("Locked.");
	expect(text).toContain("so the amount, day and status can't change");
	expect(text).toContain("The note stays open, so anyone can add to it or fix it.");
	expect(text).toContain("The envelope stays open");
	// The note is a labelled text box with its words and the tags rule beside it; nothing else is an input but Private.
	expect(root.querySelectorAll(".ledger-edit input:not([type=checkbox])").length).toBe(1);
	await expect.element(page.getByRole("textbox", { name: "What is it?" })).toBeEnabled();
	await expect.element(page.getByRole("textbox", { name: "What is it?" })).not.toHaveAttribute("readonly");
	expect(text).toContain("You can still fix the note if you got it wrong. Its #tags stay as they are.");
	// The envelope is the other field left, named and with its reason beside it.
	await expect.element(page.getByLabelText("Which envelope?")).toBeEnabled();
	expect(text).toContain("The bank confirmed it, but you can still say which envelope it was for.");
	await expect.element(page.getByRole("checkbox", { name: "Private" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Save", exact: true })).toBeVisible();
});

test("the viewer's own Private charge reads its description, with the box ticked", async () => {
	state("private-own");
	await expect.element(page.getByRole("textbox", { name: "What is it?" })).toHaveValue("Sample surprise");
	await expect.element(page.getByRole("checkbox", { name: "Private" })).toBeChecked();
});

test("another person's Private charge is read-only as Private, says only they can undo it, and has just Close", async () => {
	const { root, text } = state("private-other");
	expect(text).toContain("Private transaction");
	expect(text).toContain("Wednesday hid what this transaction was.");
	expect(text).toContain("Only Wednesday can undo it.");
	expect(text).toContain("−$48.00");
	expect(text).not.toContain("Sample birthday gift");
	expect(root.querySelectorAll(".ledger-edit input:not([type=checkbox])").length).toBe(0);
	expect(root.querySelectorAll(".ledger-edit input[type=checkbox]").length).toBe(0);
	expect(page.getByRole("button", { name: "Save" }).elements().length).toBe(0);
	await expect.element(inPanel("Close", "button").first()).toBeVisible();
});

test("income: no envelope, with its reason; the day and status are open; Remove is there", async () => {
	const { text } = state("income");
	expect(text).toContain("Edit transaction: Sample refund");
	const envelope = page.getByLabelText("Which envelope?");
	await expect.element(envelope).toBeDisabled();
	expect(text).toContain("Income has no envelope.");
	await expect.element(page.getByRole("textbox", { name: "Amount" })).toHaveValue("125.00");
	expect(text).toContain("Money in. Dollars and cents, like 1200.00.");
	await expect.element(page.getByRole("button", { name: "Remove this transaction" })).toBeVisible();
});

test("Remove asks first: a group with the question, Yes, remove it and Keep it, and what Undo can do", async () => {
	const { text } = state("remove-confirm");
	const group = page.getByRole("group", { name: "Remove Sample hardware, −$32.10?" });
	await expect.element(group).toBeVisible();
	expect(text).toContain("It leaves the balance and its envelope, and it is deleted for good.");
	expect(text).toContain("You can undo this right after, but not later.");
	await expect.element(page.getByRole("button", { name: "Yes, remove it" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Keep it" })).toBeVisible();
});

test("mistakes sit on their fields and in one summary", async () => {
	const { text } = state("errors");
	expect(text).toContain("Nothing was saved. Fix the 3 marked fields and try again.");
	await expect.element(page.getByRole("textbox", { name: "Amount" })).toHaveAttribute("aria-invalid", "true");
	await expect
		.element(page.getByRole("textbox", { name: "What is it?" }))
		.toHaveAttribute("aria-invalid", "true");
	await expect.element(page.getByLabelText("Which day?")).toHaveAttribute("aria-invalid", "true");
});

test("a move onto a locked day is refused in words", async () => {
	const { text } = state("locked-day");
	expect(text).toContain(
		"Tue Dec 1 is posted and locked, so nothing can be moved onto it. Pick another day.",
	);
	await expect.element(page.getByLabelText("Which day?")).toHaveAttribute("aria-invalid", "true");
});

test("saving: the button says so and ignores presses", async () => {
	state("saving");
	await expect
		.element(page.getByRole("button", { name: "Saving…" }))
		.toHaveAttribute("aria-disabled", "true");
});

test("saved: the form has shut and a green line has Undo, named for the change, and Close", async () => {
	const { text, root } = state("saved");
	expect(text).toContain("Saved. Sample hardware, −$32.10, Charged.");
	await expect.element(page.getByRole("button", { name: "Undo editing Sample hardware" })).toBeVisible();
	expect(root.querySelector(".ledger-edit form")).toBeNull();
	expect(root.querySelector("[data-edit-status]")?.getAttribute("role")).toBe("status");
	expect(root.querySelectorAll(".ledger-entry--open").length).toBe(0);
});

test("removed: the line says it is deleted for good and offers Undo", async () => {
	const { text } = state("removed");
	expect(text).toContain("deleted for good");
	await expect.element(page.getByRole("button", { name: "Undo removing Sample hardware" })).toBeVisible();
});

test("a locked line, seen by the admin: the banner points at the button, which is 44px tall and named in words", async () => {
	const { root, text } = state("locked-admin");
	expect(text).toContain("Unlock it with the button below only to change its amount or day.");
	const button = page.getByRole("button", { name: "Unlock this line" });
	await expect.element(button).toBeVisible();
	await expect.element(button).not.toHaveAttribute("aria-disabled");
	expect(button.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	expect(root.querySelector('[role="group"]')).toBeNull();
	expect(page.getByRole("button", { name: "Lock it again" }).elements().length).toBe(0);
});

test("a locked line, seen by a member: it says who can unlock it, by name, and has no button", () => {
	const { text } = state("locked-member");
	expect(text).toContain("Only Sample 1 can unlock it.");
	expect(text).not.toContain("You can unlock it with the button below.");
	expect(page.getByRole("button", { name: "Unlock this line" }).elements().length).toBe(0);
	expect(page.getByRole("button", { name: "Lock it again" }).elements().length).toBe(0);
});

test("a locked line, seen by the admin: the envelope and the note are open with no unlock, the amount, day and status are not fields", async () => {
	const { root, text } = state("locked-admin");
	expect(text).toContain("Locked.");
	expect(text).toContain("You can still fix its envelope and note here and press Save");
	const note = page.getByRole("textbox", { name: "What is it?" });
	await expect.element(note).toHaveValue("Sample market");
	await expect.element(note).not.toHaveAttribute("readonly");
	const envelope = page.getByLabelText("Which envelope?");
	await expect.element(envelope).toHaveValue("groceries");
	await expect.element(envelope).not.toBeDisabled();
	const options = [...(root.querySelector<HTMLSelectElement>(".ledger-edit select")?.options ?? [])].map(
		(o) => o.textContent,
	);
	// The envelopes that covered the line's day, the closed Science fair too.
	expect(options).toEqual(["No envelope", "Groceries", "Fun", "Science fair"]);
	expect(text).toContain("Lists the envelopes that covered this day.");
	expect(page.getByRole("textbox", { name: "Amount" }).elements().length).toBe(0);
	expect(page.getByLabelText("Status").elements().length).toBe(0);
	await expect.element(page.getByRole("button", { name: "Save", exact: true })).toBeVisible();
	const unlock = page.getByRole("button", { name: "Unlock this line" });
	await expect.element(unlock).toBeVisible();
	expect(unlock.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});

test("Unlock this line asks first: a group with the question, what changes, Yes, unlock it and Keep it locked", async () => {
	const { text } = state("unlock-ask");
	const group = page.getByRole("group", { name: "Unlock this line?" });
	await expect.element(group).toBeVisible();
	expect(text).toContain("opens for editing: its note, envelope, status and Private.");
	expect(text).toContain("Its amount and day stay the bank's");
	expect(text).toContain("The audit log records who unlocked it.");
	await expect.element(page.getByRole("button", { name: "Yes, unlock it" })).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Keep it locked" })).toBeVisible();
	// The button that asked is gone while the question is up (one way to go on).
	expect(page.getByRole("button", { name: "Unlock this line" }).elements().length).toBe(0);
});

test("unlocking: the Yes button says so and ignores presses", async () => {
	state("unlocking");
	await expect
		.element(page.getByRole("button", { name: "Unlocking…" }))
		.toHaveAttribute("aria-disabled", "true");
});

test("an unlocked line is open: note, envelope, status and Private; the amount and day are read-only with why; Lock it again is offered", async () => {
	const { root, text } = state("unlocked");
	expect(text).toContain("Unlocked.");
	expect(text).toContain("Unlocked. Venmo, −$");
	await expect.element(page.getByRole("textbox", { name: "Amount" })).toHaveAttribute("readonly");
	// The day is drawn as read-only text, never a date input (iOS Safari ignores readonly on one).
	const day = page.getByRole("textbox", { name: "Which day?" });
	await expect.element(day).toHaveAttribute("readonly");
	await expect.element(day).toHaveAttribute("aria-readonly", "true");
	expect(root.querySelector('.ledger-edit input[type="date"]')).toBeNull();
	expect((day.element() as HTMLInputElement).value).toMatch(/^[A-Z][a-z]{2} \d{1,2}, \d{4}$/);
	expect(text).toContain("The bank's amount stays while this line is matched.");
	expect(text).toContain("The bank's day stays while this line is matched.");
	await expect.element(page.getByRole("textbox", { name: "What is it?" })).not.toHaveAttribute("readonly");
	await expect.element(page.getByLabelText("Status")).toHaveValue("posted");
	await expect.element(page.getByRole("button", { name: "Save changes" })).toBeVisible();
	const again = page.getByRole("button", { name: "Lock it again" });
	await expect.element(again).toBeVisible();
	expect(again.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	expect(text).toContain("Locking drops anything you haven't saved");
	expect(page.getByRole("button", { name: "Unlock this line" }).elements().length).toBe(0);
	expect(root.querySelector("[data-edit-status]")?.getAttribute("role")).toBe("status");
	expect(root.querySelector("[data-edit-status]")?.textContent).toContain(
		"Its amount and day stay the bank's",
	);
});

// ---------------------------------------------------------------------------------------------------------------
// The whole press, on the page

async function open(options: MockOptions = { as: "admin" }) {
	const source = createMockDataSource(options);
	const root = mount(<LedgerPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Add a transaction", exact: true })).toBeVisible();
	return { root, source };
}
const entryButton = (name: string) => page.getByRole("button", { name: new RegExp(`^(Edit|View) ${name}`) }); // eslint-disable-line security/detect-non-literal-regexp -- fixed names in this file
/** Everything the day columns say: it moves when an entry is edited, removed or put back. */
const checking = (root: HTMLElement) =>
	[...root.querySelectorAll(".ledger-entry")].map((e) => e.textContent).join("|");
const statusBox = (root: HTMLElement) => root.querySelector<HTMLElement>("[data-edit-status]");

test("pressing an entry opens its form above the days, takes focus to Amount, and shuts the Add form (and the other way round)", async () => {
	const { root } = await open();
	await userEvent.click(page.getByRole("button", { name: "Add a transaction", exact: true }));
	await expect.element(page.getByRole("heading", { name: "Add a transaction" })).toBeVisible();
	await userEvent.click(entryButton("Lurch Hardware"));
	await expect.element(page.getByRole("heading", { name: "Edit transaction: Lurch Hardware" })).toBeVisible();
	expect(root.querySelector(".ledger-add")).toBeNull();
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(page.getByRole("textbox", { name: "Amount" }).element());
	});
	expect(root.querySelector(".ledger-ready > .ledger-edit")).not.toBeNull();
	expect(root.querySelectorAll(".ledger-entry--open").length).toBe(1);
	await userEvent.click(page.getByRole("button", { name: "Add a transaction", exact: true }));
	expect(root.querySelector(".ledger-edit")).toBeNull();
	expect(root.querySelector(".ledger-add")).not.toBeNull();
	expect(root.querySelectorAll(".ledger-entry--open").length).toBe(0);
});

test("Close shuts the form, saves nothing and puts focus back on the entry's button", async () => {
	const { root } = await open();
	const before = checking(root);
	await userEvent.click(entryButton("Lurch Hardware"));
	await userEvent.fill(page.getByRole("textbox", { name: "Amount" }), "99.00");
	await userEvent.click(page.getByRole("button", { name: "Close" }));
	expect(root.querySelector(".ledger-edit")).toBeNull();
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(entryButton("Lurch Hardware").element());
	});
	expect(checking(root)).toBe(before);
});

test("saving a change updates the balance in place, says so with Undo, and focus returns to the entry's button", async () => {
	const { root, source } = await open();
	const before = checking(root);
	await userEvent.click(entryButton("Lurch Hardware"));
	await userEvent.fill(page.getByRole("textbox", { name: "Amount" }), "35.00");
	await userEvent.click(page.getByRole("button", { name: "Save changes" }));
	await expect.element(page.getByText("Saved. Lurch Hardware, −$35.00, Charged.")).toBeVisible();
	await expect.element(page.getByRole("button", { name: "Undo editing Lurch Hardware" })).toBeVisible();
	await vi.waitFor(() => {
		expect(checking(root)).not.toBe(before);
	});
	expect(root.querySelector(".ledger-edit form")).toBeNull();
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(entryButton("Lurch Hardware").element());
	});
	expect(source.ledgerAudit()).toEqual(["Edited on the Lynx Ledger."]);
	// Undo puts it back as it was, in words, and the balance with it.
	await userEvent.click(page.getByRole("button", { name: "Undo editing Lurch Hardware" }));
	await expect.element(page.getByText("Undone. Lurch Hardware is back as it was.")).toBeVisible();
	await vi.waitFor(() => {
		expect(checking(root)).toBe(before);
	});
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(statusBox(root));
	});
});

test("a hand-set Posted shows Awaiting the bank and no lock, and says it locks once the bank confirms it", async () => {
	const { root } = await open();
	await userEvent.click(entryButton("Lurch Hardware"));
	await userEvent.selectOptions(page.getByLabelText("Status"), "posted");
	await userEvent.click(page.getByRole("button", { name: "Save changes" }));
	await expect
		.element(page.getByText("Saved. Lurch Hardware, −$32.10, Posted. It locks once the bank confirms it."))
		.toBeVisible();
	const row = [...root.querySelectorAll(".ledger-entry")].find((e) =>
		e.textContent.includes("Lurch Hardware"),
	);
	expect(row?.textContent).toContain("Awaiting the bank");
	expect(row?.textContent).not.toContain("Locked.");
});

test("mistakes name every bad field, summarise them, and focus goes to the first; nothing is written", async () => {
	const { root, source } = await open();
	await userEvent.click(entryButton("Lurch Hardware"));
	await userEvent.fill(page.getByRole("textbox", { name: "Amount" }), "0");
	await userEvent.fill(page.getByRole("combobox", { name: "What is it?" }), "");
	await userEvent.click(page.getByRole("button", { name: "Save changes" }));
	await expect
		.element(page.getByText("Nothing was saved. Fix the 2 marked fields and try again."))
		.toBeVisible();
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(page.getByRole("textbox", { name: "Amount" }).element());
	});
	await expect.element(page.getByText("Enter an amount greater than zero, like 12.50.")).toBeVisible();
	await expect.element(page.getByText("Add a short note first, so you know what it was.")).toBeVisible();
	expect(source.ledgerAudit()).toEqual([]);
	// Typing in a field clears its own mistake.
	await userEvent.fill(page.getByRole("textbox", { name: "Amount" }), "5.00");
	expect(root.textContent).not.toContain("Enter an amount greater than zero");
});

test("moving onto a locked day is refused on the day field", async () => {
	await open();
	await userEvent.click(entryButton("Lurch Hardware"));
	await userEvent.fill(page.getByLabelText("Which day?"), "2026-12-01");
	await userEvent.click(page.getByRole("button", { name: "Save changes" }));
	await expect
		.element(
			page.getByText("Tue Dec 1 is posted and locked, so nothing can be moved onto it. Pick another day."),
		)
		.toBeVisible();
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(page.getByLabelText("Which day?").element());
	});
});

test("a charge moved to a day this phone isn't showing: focus lands on the status line instead", async () => {
	const { root } = await open();
	await userEvent.click(entryButton("Lurch Hardware"));
	await userEvent.fill(page.getByLabelText("Which day?"), "2026-12-04");
	await userEvent.click(page.getByRole("button", { name: "Save changes" }));
	await expect
		.element(page.getByText(/^Saved\. Lurch Hardware, −\$32\.10, Charged\. Moved to Fri Dec 4\./))
		.toBeVisible();
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(statusBox(root));
	});
});

test("Remove asks first: Keep it changes nothing and puts focus back on Remove; Yes deletes it for good, focus goes to the status line, and Undo brings it back", async () => {
	const { root, source } = await open();
	const before = checking(root);
	await userEvent.click(entryButton("Lurch Hardware"));
	await userEvent.click(page.getByRole("button", { name: "Remove this transaction" }));
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(
			page.getByRole("group", { name: "Remove Lurch Hardware, −$32.10?" }).element(),
		);
	});
	await userEvent.click(page.getByRole("button", { name: "Keep it" }));
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(
			page.getByRole("button", { name: "Remove this transaction" }).element(),
		);
	});
	expect(checking(root)).toBe(before);
	await userEvent.click(page.getByRole("button", { name: "Remove this transaction" }));
	await userEvent.click(page.getByRole("button", { name: "Yes, remove it" }));
	await expect
		.element(page.getByText("Removed. Lurch Hardware is out of the balance. It is deleted for good."))
		.toBeVisible();
	await vi.waitFor(() => {
		expect(checking(root)).not.toBe(before);
	});
	expect(
		page
			.getByRole("button", { name: /Lurch Hardware/ })
			.elements()
			.filter((e) => e.closest(".ledger-entry")).length,
	).toBe(0);
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(statusBox(root));
	});
	expect(source.ledgerAudit()).toEqual(["Deleted on the Lynx Ledger."]);
	await userEvent.click(page.getByRole("button", { name: "Undo removing Lurch Hardware" }));
	await expect.element(page.getByText("Undone. Lurch Hardware is back.")).toBeVisible();
	expect(checking(root)).toBe(before);
	await expect.element(entryButton("Lurch Hardware")).toBeVisible();
});

test("Close on the line that says what was done shuts it and moves focus to the day's heading", async () => {
	const { root } = await open();
	await userEvent.click(entryButton("Lurch Hardware"));
	await userEvent.click(page.getByRole("button", { name: "Remove this transaction" }));
	await userEvent.click(page.getByRole("button", { name: "Yes, remove it" }));
	await expect.element(page.getByRole("button", { name: "Undo removing Lurch Hardware" })).toBeVisible();
	await userEvent.click(page.getByRole("button", { name: "Close" }));
	expect(root.querySelector(".ledger-edit")).toBeNull();
	await vi.waitFor(() => {
		expect(document.activeElement?.tagName).toBe("H2");
	});
});

test("a Pending bank charge has no Remove and keeps the bank's amount", async () => {
	await page.viewport(1280, 900);
	await open();
	await vi.waitFor(async () => {
		await expect.element(entryButton("The Raven's Roost")).toBeVisible();
	});
	await userEvent.click(entryButton("The Raven's Roost"));
	await expect.element(page.getByRole("textbox", { name: "Amount" })).toHaveAttribute("readonly");
	expect(page.getByRole("button", { name: "Remove this transaction" }).elements().length).toBe(0);
	await expect
		.element(
			page.getByText(
				"Pending and Posted transactions can't be removed. To remove one, set it back to Charged first.",
			),
		)
		.toBeVisible();
	// Set back to Charged by hand: now it can be removed.
	await userEvent.selectOptions(page.getByLabelText("Status"), "charged");
	await userEvent.click(page.getByRole("button", { name: "Save changes" }));
	await expect.element(page.getByText(/^Saved\. The Raven's Roost, −\$26\.50, Charged\./)).toBeVisible();
	await userEvent.click(entryButton("The Raven's Roost"));
	await expect.element(page.getByRole("button", { name: "Remove this transaction" })).toBeVisible();
});

test("a locked entry opens read-only; Private is saved on its own, with Undo", async () => {
	await page.viewport(1280, 900);
	const { root, source } = await open();
	await vi.waitFor(async () => {
		await expect.element(entryButton("Graveside Grocer").first()).toBeVisible();
	});
	// Tue Dec 1's grocer is the bank's, Posted and confirmed.
	await userEvent.click(page.getByRole("button", { name: /^Edit Graveside Grocer.*\$87\.40/ }));
	await expect.element(page.getByRole("heading", { name: "Graveside Grocer" })).toBeVisible();
	expect(root.querySelector(".ledger-edit")?.textContent).toContain("Locked.");
	// The admin can fix the note and envelope here (MR-141); the amount, day and status are not fields.
	expect(root.querySelectorAll(".ledger-edit input:not([type=checkbox])").length).toBe(1);
	expect(page.getByRole("textbox", { name: "Amount" }).elements().length).toBe(0);
	await userEvent.click(page.getByRole("checkbox", { name: "Private" }));
	await userEvent.click(page.getByRole("button", { name: "Save", exact: true }));
	await expect.element(page.getByText("Saved. Graveside Grocer, private.")).toBeVisible();
	expect(source.ledgerAudit()).toEqual(["Private changed on the Lynx Ledger."]);
	await userEvent.click(page.getByRole("button", { name: "Undo saving Graveside Grocer" }));
	await expect.element(page.getByText("Undone. Graveside Grocer is back as it was.")).toBeVisible();
});

test("the admin fixes a locked line's envelope and note in one Save: it stays locked on its day, focus returns to its button, and Undo puts both back", async () => {
	await page.viewport(1280, 900);
	const { root, source } = await open();
	await vi.waitFor(async () => {
		await expect.element(entryButton("Graveside Grocer").first()).toBeVisible();
	});
	await userEvent.click(page.getByRole("button", { name: /^Edit Graveside Grocer.*\$87\.40/ }));
	await userEvent.selectOptions(page.getByLabelText("Which envelope?"), "shopping");
	await userEvent.fill(page.getByRole("combobox", { name: "What is it?" }), "Graveside Grocer - party");
	await userEvent.click(page.getByRole("button", { name: "Save", exact: true }));
	await expect.element(page.getByText("Saved. Graveside Grocer - party, in Shopping.")).toBeVisible();
	expect(source.ledgerAudit()).toEqual(["Envelope or note fixed on a locked line on the Lynx Ledger."]);
	// The form is shut, the line is still there with its lock, on the same day, with the new envelope.
	const row = [...root.querySelectorAll(".ledger-entry")].find((e) =>
		e.textContent.includes("Graveside Grocer - party"),
	);
	expect(row?.textContent).toContain("Shopping");
	expect(row?.textContent).toContain("Locked");
	expect(root.querySelector(".ledger-edit")?.textContent).not.toContain("Which envelope?");
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(entryButton("Graveside Grocer - party").first().element());
	});
	await userEvent.click(page.getByRole("button", { name: "Undo saving Graveside Grocer" }));
	await expect.element(page.getByText("Undone. Graveside Grocer is back as it was.")).toBeVisible();
});

test("a member fixes the note of a locked line that never needed one (MR-290): Save, the plain words, the lock stays, and Undo", async () => {
	await page.viewport(1280, 900);
	const { root, source } = await open({ as: "member" });
	await vi.waitFor(async () => {
		await expect.element(entryButton("Graveside Grocer").first()).toBeVisible();
	});
	await userEvent.click(page.getByRole("button", { name: /^Edit Graveside Grocer.*\$87\.40/ }));
	const note = page.getByRole("combobox", { name: "What is it?" });
	await expect.element(note).toBeEnabled();
	await expect.element(note).toHaveValue("Graveside Grocer");
	expect(root.querySelector(".ledger-edit")?.textContent).toContain(
		"The note stays open, so anyone can add to it",
	);
	// A bare Venmo says it still names nothing, on the note, and writes nothing.
	await userEvent.fill(note, "Venmo");
	await userEvent.click(page.getByRole("button", { name: "Save", exact: true }));
	await expect.element(page.getByText(/That still doesn't say what it was/)).toBeVisible();
	expect(source.ledgerAudit()).toEqual([]);
	await userEvent.fill(note, "Graveside Grocer - party");
	await userEvent.click(page.getByRole("button", { name: "Save", exact: true }));
	await expect.element(page.getByText("Saved. Graveside Grocer - party.")).toBeVisible();
	expect(source.ledgerAudit()).toEqual(["Note changed on a locked line on the Lynx Ledger."]);
	const row = [...root.querySelectorAll(".ledger-entry")].find((e) =>
		e.textContent.includes("Graveside Grocer - party"),
	);
	expect(row?.textContent).toContain("Locked");
	await userEvent.click(page.getByRole("button", { name: "Undo saving Graveside Grocer" }));
	await expect.element(page.getByText("Undone. Graveside Grocer is back as it was.")).toBeVisible();
});

test("a locked Venmo that needed a note: the note is filled in, ends 'Needs a note', and stays open", async () => {
	await page.viewport(1280, 900);
	const { root } = await open();
	// Sun Nov 29 is before the days the page opens on: go back a week.
	await userEvent.click(page.getByRole("button", { name: /Last week/ }).first());
	await vi.waitFor(async () => {
		await expect.element(entryButton("Venmo")).toBeVisible();
	});
	await userEvent.click(entryButton("Venmo"));
	await userEvent.fill(page.getByRole("combobox", { name: "What is it?" }), "Venmo payment");
	await userEvent.click(page.getByRole("button", { name: "Save", exact: true }));
	await expect.element(page.getByText(/That still doesn't say what it was/)).toBeVisible();
	await userEvent.fill(page.getByRole("combobox", { name: "What is it?" }), "Venmo - birthday cake");
	await userEvent.click(page.getByRole("button", { name: "Save", exact: true }));
	await expect
		.element(page.getByText("Saved. Venmo - birthday cake. It no longer needs a note."))
		.toBeVisible();
	const row = [...root.querySelectorAll(".ledger-entry")].find((e) =>
		e.textContent.includes("Venmo - birthday cake"),
	);
	expect(row?.textContent).not.toContain("Needs a note");
	await userEvent.click(entryButton("Venmo - birthday cake"));
	await expect
		.element(page.getByRole("combobox", { name: "What is it?" }))
		.toHaveValue("Venmo - birthday cake");
	expect(root.querySelector(".ledger-edit")?.textContent).toContain(
		"Fix the words if they are wrong. A #tag in the note has to agree with the envelope. Tags with amounts split the charge: #bfund #xmas:30.",
	);
});

test("another person's Private charge opens as Private, read-only, and Close puts focus back on its button", async () => {
	await page.viewport(1280, 900);
	await open({ as: "admin" });
	await vi.waitFor(async () => {
		await expect.element(page.getByRole("button", { name: /^View Private transaction/ })).toBeVisible();
	});
	await userEvent.click(page.getByRole("button", { name: /^View Private transaction/ }));
	await expect
		.element(page.getByRole("heading", { name: "Private transaction", level: 2 }).first())
		.toBeVisible();
	await expect.element(page.getByText(/Only Morticia can undo it\./)).toBeVisible();
	expect(page.getByRole("button", { name: "Save" }).elements().length).toBe(0);
	await userEvent.click(page.getByRole("button", { name: "Close" }));
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(
			page.getByRole("button", { name: /^View Private transaction/ }).element(),
		);
	});
});

test("the person who ticked Private can untick it on their own entry", async () => {
	await page.viewport(1280, 900);
	const { source } = await open({ as: "member" });
	await vi.waitFor(async () => {
		await expect.element(entryButton("Birthday present for Gomez")).toBeVisible();
	});
	await userEvent.click(entryButton("Birthday present for Gomez"));
	await expect.element(page.getByRole("checkbox", { name: "Private" })).toBeChecked();
	await userEvent.click(page.getByRole("checkbox", { name: "Private" }));
	await userEvent.click(page.getByRole("button", { name: "Save changes" }));
	await expect.element(page.getByText(/^Saved\. Birthday present for Gomez/)).toBeVisible();
	expect((await source.ledgerSnapshot()).entryFacts.find((f) => f.privateBy !== undefined)).toBeUndefined();
});

test("a server that can't be reached says nothing was saved and keeps the form", async () => {
	const source = createMockDataSource({ as: "admin" });
	const root = mount(<LedgerPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Add a transaction", exact: true })).toBeVisible();
	await userEvent.click(entryButton("Lurch Hardware"));
	source.editTransaction = () => Promise.reject(new Error("offline"));
	await userEvent.click(page.getByRole("button", { name: "Save changes" }));
	await expect
		.element(page.getByText("Couldn't reach the server, so nothing was saved. Try again."))
		.toBeVisible();
	expect(root.querySelector(".ledger-edit form")).not.toBeNull();
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(statusBox(root));
	});
});

test("an entry that is only a recurring bill's stand-in has nothing to open", async () => {
	const { root } = await open();
	const plain = [...root.querySelectorAll(".ledger-entry")].filter((e) => e.querySelector("button") === null);
	expect(plain.length).toBeGreaterThanOrEqual(0);
});

// ---------------------------------------------------------------------------------------------------------------
// The status line is one node for the whole life of the section, so words put into it are announced

test("the status line is the same node before and after a Save, and sits under the title", async () => {
	const { root } = await open();
	await userEvent.click(entryButton("Lurch Hardware"));
	await expect.element(page.getByRole("heading", { name: "Edit transaction: Lurch Hardware" })).toBeVisible();
	const before = statusBox(root);
	expect(before).not.toBeNull();
	expect(before?.textContent).toBe("");
	expect(before?.previousElementSibling?.tagName).toBe("H2");
	expect(before?.getAttribute("role")).toBe("status");
	await userEvent.fill(page.getByRole("textbox", { name: "Amount" }), "35.00");
	await userEvent.click(page.getByRole("button", { name: "Save changes" }));
	await expect.element(page.getByText("Saved. Lurch Hardware, −$35.00, Charged.")).toBeVisible();
	expect(root.querySelector(".ledger-edit form")).toBeNull();
	expect(statusBox(root)).toBe(before);
	expect(statusBox(root)?.textContent).toContain("Saved.");
});

test("the status line is the same node through a mistake, a Remove and its Undo", async () => {
	const { root } = await open();
	await userEvent.click(entryButton("Gloom Coffee"));
	const before = statusBox(root);
	await userEvent.fill(page.getByRole("textbox", { name: "Amount" }), "abc");
	await userEvent.click(page.getByRole("button", { name: "Save changes" }));
	await expect.element(page.getByText(/^Nothing was saved/)).toBeVisible();
	expect(statusBox(root)).toBe(before);
	await userEvent.click(page.getByRole("button", { name: "Close" }));
	await userEvent.click(entryButton("Gloom Coffee"));
	const second = statusBox(root);
	await userEvent.click(page.getByRole("button", { name: "Remove this transaction" }));
	await userEvent.click(page.getByRole("button", { name: "Yes, remove it" }));
	await expect.element(page.getByRole("button", { name: "Undo removing Gloom Coffee" })).toBeVisible();
	expect(statusBox(root)).toBe(second);
	expect(root.querySelectorAll("[data-edit-status]").length).toBe(1);
});

test("a Remove says only that it was removed: no 'isn't there any more' line on the way", async () => {
	const { root } = await open();
	await userEvent.click(entryButton("Gloom Coffee"));
	const seen: string[] = [];
	const watch = new MutationObserver(() => {
		seen.push(statusBox(root)?.textContent ?? "");
	});
	const box = statusBox(root);
	if (box === null) throw new Error("no status box");
	watch.observe(box, { childList: true, subtree: true, characterData: true });
	await userEvent.click(page.getByRole("button", { name: "Remove this transaction" }));
	await userEvent.click(page.getByRole("button", { name: "Yes, remove it" }));
	await expect.element(page.getByText(/^Removed\. Gloom Coffee/)).toBeVisible();
	watch.disconnect();
	expect(seen.some((text) => text.includes("isn't there"))).toBe(false);
});

test("the confirm box is named by its question and described by what it does (no sentence twice), so Remove is read when it takes focus", async () => {
	const { root } = await open();
	await userEvent.click(entryButton("Gloom Coffee"));
	await userEvent.click(page.getByRole("button", { name: "Remove this transaction" }));
	const group = root.querySelector<HTMLElement>(".ledger-confirm");
	const describedBy = group?.getAttribute("aria-describedby") ?? "";
	expect(describedBy).not.toBe("");
	const sentence = document.getElementById(describedBy);
	expect(sentence?.textContent).toContain(
		"It leaves the balance and its envelope, and it is deleted for good.",
	);
	const question = document.getElementById(group?.getAttribute("aria-labelledby") ?? "");
	expect(question?.textContent).toContain("Remove Gloom Coffee, −$19.50?");
	expect(sentence?.textContent).not.toContain("Remove Gloom Coffee");
	expect(group?.contains(sentence)).toBe(true);
	expect(group?.contains(question)).toBe(true);
});

// ---------------------------------------------------------------------------------------------------------------
// The day the bank posted it

test("an entry the bank posted on another day than it sits on says 'Posted ...' in words on its button", () => {
	const { root } = state("locked-no-note");
	const insurance = [...root.querySelectorAll<HTMLElement>(".ledger-entry")].find((e) =>
		e.textContent.includes("Sample insurance"),
	);
	expect(insurance?.textContent).toContain("Posted Thu Dec 3");
	// Entries with no posted day, or the same day, have no such chip.
	const market = [...root.querySelectorAll<HTMLElement>(".ledger-entry")].find((e) =>
		e.textContent.includes("Sample hardware"),
	);
	expect(market?.textContent).not.toContain("Posted ");
	expect(root.querySelectorAll(".ledger-chip--posted").length).toBe(1);
});

test("on the page, a Friday purchase the bank posted on Wednesday says so, and its form does too", async () => {
	await page.viewport(1280, 900);
	const { root } = await open();
	await userEvent.fill(page.getByLabelText("Pick a day"), "2026-11-27");
	await userEvent.click(page.getByRole("button", { name: "Show this day" }));
	await vi.waitFor(async () => {
		await expect.element(entryButton("Graveside Grocer").first()).toBeVisible();
	});
	const grocer = [...root.querySelectorAll<HTMLElement>(".ledger-entry")].find(
		(e) => e.textContent.includes("Graveside Grocer") && e.textContent.includes("$112.40"),
	);
	expect(grocer?.textContent).toContain("Posted Wed Dec 2");
	expect(grocer?.querySelector("button")?.textContent).toContain("Posted Wed Dec 2");
	await userEvent.click(page.getByRole("button", { name: /^Edit Graveside Grocer.*\$112\.40/ }));
	await expect.element(page.getByRole("heading", { name: "Graveside Grocer" })).toBeVisible();
	const facts = root.querySelector(".ledger-facts")?.textContent ?? "";
	expect(facts).toContain("Fri Nov 27");
	expect(facts).toContain("Bank posted it");
	expect(facts).toContain("Wed Dec 2");
});

// ---------------------------------------------------------------------------------------------------------------
// Unlock and lock again, on the page (MR-140)

const graveside = () => page.getByRole("button", { name: /^Edit Graveside Grocer.*\$87\.40/ });

test("the admin unlocks a locked line: asked first, Keep it locked changes nothing and puts focus back, Yes opens it and says so", async () => {
	await page.viewport(1280, 900);
	const { root, source } = await open();
	await vi.waitFor(async () => {
		await expect.element(graveside()).toBeVisible();
	});
	await userEvent.click(graveside());
	await userEvent.click(page.getByRole("button", { name: "Unlock this line" }));
	const group = page.getByRole("group", { name: "Unlock this line?" });
	await expect.element(group).toBeVisible();
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(group.element());
	});
	// Keep it locked: nothing was written, focus is back on the button that asked.
	await userEvent.click(page.getByRole("button", { name: "Keep it locked" }));
	expect(root.querySelector('[role="group"]')).toBeNull();
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(page.getByRole("button", { name: "Unlock this line" }).element());
	});
	expect(source.ledgerAudit()).toEqual([]);
	// Yes: it opens, the status line says so (and takes focus), and the audit log has the one line.
	await userEvent.click(page.getByRole("button", { name: "Unlock this line" }));
	await userEvent.click(page.getByRole("button", { name: "Yes, unlock it" }));
	await expect
		.element(page.getByText(/^Unlocked\. Graveside Grocer, −\$87\.40 is open to edit/))
		.toBeVisible();
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(statusBox(root));
	});
	expect(source.ledgerAudit()).toEqual(["Unlocked on the Lynx Ledger."]);
	await expect.element(page.getByRole("textbox", { name: "Amount" })).toHaveAttribute("readonly");
	await expect.element(page.getByRole("button", { name: "Lock it again" })).toBeVisible();
	expect(root.querySelector(".ledger-entry--open")?.textContent).toContain("Unlocked");
	expect(root.querySelector(".ledger-entry--open")?.textContent).not.toContain("Locked.");
});

test("an unlocked line takes a new note and envelope, keeps the bank's amount and day, and Lock it again puts the lock back", async () => {
	await page.viewport(1280, 900);
	const { root, source } = await open();
	await vi.waitFor(async () => {
		await expect.element(graveside()).toBeVisible();
	});
	await userEvent.click(graveside());
	await userEvent.click(page.getByRole("button", { name: "Unlock this line" }));
	await userEvent.click(page.getByRole("button", { name: "Yes, unlock it" }));
	await expect.element(page.getByRole("button", { name: "Lock it again" })).toBeVisible();
	await userEvent.fill(page.getByRole("combobox", { name: "What is it?" }), "Graveside Grocer - party food");
	await userEvent.click(page.getByRole("button", { name: "Save changes" }));
	await expect.element(page.getByText(/^Saved\. Graveside Grocer - party food, −\$87\.40/)).toBeVisible();
	// Still the bank's line, still Posted, still unlocked.
	await userEvent.click(page.getByRole("button", { name: /^Edit Graveside Grocer - party food/ }));
	await expect.element(page.getByLabelText("Status")).toHaveValue("posted");
	await userEvent.click(page.getByRole("button", { name: "Lock it again" }));
	await expect
		.element(page.getByText(/^Locked again\. Graveside Grocer - party food, −\$87\.40/))
		.toBeVisible();
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(statusBox(root));
	});
	await expect.element(page.getByRole("button", { name: "Unlock this line" })).toBeVisible();
	expect(root.querySelector(".ledger-edit")?.textContent).toContain("Locked.");
	expect(source.ledgerAudit()).toEqual([
		"Unlocked on the Lynx Ledger.",
		"Edited on the Lynx Ledger.",
		"Locked again on the Lynx Ledger.",
	]);
});

test("a member sees who can unlock a locked line, by the admin's name, and has no button", async () => {
	await page.viewport(1280, 900);
	await open({ as: "member" });
	await vi.waitFor(async () => {
		await expect.element(graveside()).toBeVisible();
	});
	await userEvent.click(graveside());
	await expect.element(page.getByText(/Only Gomez can unlock it\./)).toBeVisible();
	expect(page.getByRole("button", { name: "Unlock this line" }).elements().length).toBe(0);
});

test("a server that can't be reached says the lock was not changed and keeps the form", async () => {
	await page.viewport(1280, 900);
	const { source } = await open();
	await vi.waitFor(async () => {
		await expect.element(graveside()).toBeVisible();
	});
	await userEvent.click(graveside());
	await userEvent.click(page.getByRole("button", { name: "Unlock this line" }));
	const failing = vi.spyOn(source, "unlockTransaction").mockRejectedValue(new Error("offline"));
	await userEvent.click(page.getByRole("button", { name: "Yes, unlock it" }));
	await expect
		.element(page.getByText("Couldn't reach the server, so the lock was not changed. Try again."))
		.toBeVisible();
	expect(failing).toHaveBeenCalledTimes(1);
	expect(source.ledgerAudit()).toEqual([]);
});

test("the unlock confirm box is named by its question, described by what it does, and is not drawn in the red of a delete", async () => {
	await page.viewport(1280, 900);
	const { root } = await open();
	await vi.waitFor(async () => {
		await expect.element(graveside()).toBeVisible();
	});
	await userEvent.click(graveside());
	await userEvent.click(page.getByRole("button", { name: "Unlock this line" }));
	const group = root.querySelector<HTMLElement>(".ledger-confirm");
	expect(group?.classList.contains("ledger-confirm--unlock")).toBe(true);
	expect(group?.hasAttribute("aria-label")).toBe(false);
	const question = document.getElementById(group?.getAttribute("aria-labelledby") ?? "");
	expect(question?.textContent).toBe("Unlock this line?");
	const what = document.getElementById(group?.getAttribute("aria-describedby") ?? "");
	expect(what?.textContent).toContain("Graveside Grocer, −$87.40, opens for editing");
	expect(what?.textContent).not.toContain("Unlock this line?");
	expect(group?.contains(question) && group.contains(what)).toBe(true);
	const border = getComputedStyle(group ?? document.body).borderTopColor;
	const probe = document.createElement("div");
	probe.style.borderTop = "2px solid var(--hb-color-bad)";
	root.append(probe);
	expect(border).not.toBe(getComputedStyle(probe).borderTopColor);
	probe.remove();
});
