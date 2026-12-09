import { afterEach, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import { FIND_BASE, FIND_NO_ACTIONS, findConfirm, findDone, findPicked } from "../../src/gallery-find.tsx";
import { FindFixView, type FindActions, type FindUi } from "../../src/pages/ledger/find/FindFixView.tsx";
import { LedgerPage } from "../../src/pages/ledger/LedgerPage.tsx";
import { mount } from "./render.tsx";

// Find and fix, each state of the pure view (made-up lines), then the whole press on the Ledger with the mock source.

afterEach(async () => {
	await page.viewport(414, 800);
});

function show(ui: FindUi, actions: Partial<FindActions> = {}): HTMLElement {
	return mount(<FindFixView ui={ui} actions={{ ...FIND_NO_ACTIONS, ...actions }} />);
}

test("results with nothing picked: a heading with the count, one native checkbox per fixable line, and a reason for the one that can't", async () => {
	const root = show(FIND_BASE);
	await expect.element(page.getByRole("heading", { name: "6 lines found" })).toBeVisible();
	const boxes = root.querySelectorAll<HTMLInputElement>(".find-list input[type='checkbox']");
	expect(boxes.length).toBe(5);
	expect([...boxes].every((b) => !b.checked)).toBe(true);
	expect(page.getByRole("checkbox", { name: /Cake for Pugsley #bfund.*−\$42\.18/ }).elements().length).toBe(
		1,
	);
	expect(root.querySelectorAll(".find-list > li").length).toBe(6);
	// The one that can't be fixed has no box and says why in words.
	expect(root.querySelector(".find-row--fixed-no")?.textContent).toContain(
		"Can't be fixed here: Money in can only go to a fund, on the Ledger.",
	);
	// The reason is visible text beside the line, so the line needs no description pointing at it.
	expect(root.querySelector(".find-row--fixed-no [aria-describedby]")).toBeNull();
	await expect.element(page.getByRole("checkbox", { name: "Select all 5 shown" })).not.toBeChecked();
	await expect.element(page.getByText("1 line shown can't be fixed here, so it has no box.")).toBeVisible();
	expect(root.querySelector(".find-count")?.textContent).toBe("0 lines picked");
	// Nothing to apply until something is picked.
	expect(root.querySelector(".find-apply")).toBeNull();
});

test("money out wears a minus and red, money in has no sign and green", () => {
	const root = show(FIND_BASE);
	const out = root.querySelector(".find-amount--out");
	const money = root.querySelector(".find-amount--in");
	if (out === null || money === null) throw new Error("the amounts are missing");
	expect(out.textContent.startsWith("−$")).toBe(true);
	expect(money.textContent).toBe("$15.00");
	expect(getComputedStyle(out).color).not.toBe(getComputedStyle(money).color);
});

test("every control is 44px tall at least, and the phone layout has no sideways scroll", async () => {
	await page.viewport(320, 800);
	const root = show(findPicked(["line-2", "line-3"], "env-gifts"));
	for (const el of root.querySelectorAll<HTMLElement>(
		"input:not([type='checkbox']), select, button, .hb-check",
	)) {
		expect(el.getBoundingClientRect().height, el.outerHTML.slice(0, 60)).toBeGreaterThanOrEqual(43.5);
	}
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
});

test("searching: the state says so and the Search button is busy", async () => {
	show({ ...FIND_BASE, state: { kind: "loading" }, rows: [] });
	await expect.element(page.getByText("Loading…")).toBeVisible();
	await expect
		.element(page.getByRole("button", { name: "Searching…" }))
		.toHaveAttribute("aria-disabled", "true");
	expect(page.getByRole("heading", { name: /lines? found/ }).elements().length).toBe(0);
});

test("a search that failed says so, with Try again", async () => {
	const retry = vi.fn();
	show(
		{ ...FIND_BASE, state: { kind: "error", message: "Can't reach the server right now." }, rows: [] },
		{ retry },
	);
	await expect.element(page.getByText("Couldn't search")).toBeVisible();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	await userEvent.click(page.getByRole("button", { name: "Try again" }));
	expect(retry).toHaveBeenCalledOnce();
});

test("no lines match: a plain sentence and no selection controls", async () => {
	const root = show({ ...FIND_BASE, rows: [], total: 0 });
	await expect.element(page.getByRole("heading", { name: "No lines found" })).toBeVisible();
	await expect.element(page.getByText(/No lines match/)).toBeVisible();
	expect(root.querySelector(".find-list")).toBeNull();
	expect(page.getByRole("checkbox").elements().length).toBe(0);
});

test("a mistake in the form is on its field and in a summary", async () => {
	show({
		...FIND_BASE,
		errors: { to: "The last day can't be before the first day." },
		summary: "Fix the day below and search again.",
	});
	await expect.element(page.getByText("Fix the day below and search again.")).toBeVisible();
	await expect
		.element(page.getByLabelText("To day"))
		.toHaveAccessibleDescription(/The last day can't be before the first day\./);
	await expect.element(page.getByLabelText("To day")).toHaveAttribute("aria-invalid", "true");
});

test("typing and pressing Search send the fields and the press", async () => {
	const setField = vi.fn();
	const search = vi.fn();
	show(FIND_BASE, { setField, search });
	await userEvent.fill(page.getByLabelText("Tags"), "#xmas");
	expect(setField).toHaveBeenLastCalledWith("tag", "#xmas");
	await userEvent.selectOptions(page.getByLabelText("Money"), "out");
	expect(setField).toHaveBeenLastCalledWith("direction", "out");
	await userEvent.selectOptions(page.getByLabelText("Envelope"), "none");
	expect(setField).toHaveBeenLastCalledWith("envelope", "none");
	await userEvent.click(page.getByRole("button", { name: "Search" }));
	expect(search).toHaveBeenCalledOnce();
});

test("more lines: a Show more button, and a failed one says so", async () => {
	const more = vi.fn();
	show(
		{ ...FIND_BASE, total: 140, hasMore: true, moreError: "Couldn't load more lines. Try again." },
		{ more },
	);
	await expect.element(page.getByRole("heading", { name: "140 lines found, showing 6" })).toBeVisible();
	await expect.element(page.getByText("Couldn't load more lines. Try again.")).toBeVisible();
	await userEvent.click(page.getByRole("button", { name: "Show more lines" }));
	expect(more).toHaveBeenCalledOnce();
});

test("selection: ticking a line, Select all, and the live count", async () => {
	const pick = vi.fn();
	const pickAll = vi.fn();
	show(FIND_BASE, { pick, pickAll });
	await userEvent.click(page.getByRole("checkbox", { name: /Candles/ }));
	expect(pick).toHaveBeenCalledWith("line-4", true);
	await userEvent.click(page.getByRole("checkbox", { name: "Select all 5 shown" }));
	expect(pickAll).toHaveBeenCalledWith(true);
});

test("three picked: the count is a status, Select all is a partial state, and the envelope picker appears", async () => {
	const root = show(findPicked(["line-1", "line-2", "line-3"]));
	const count = root.querySelector(".find-count");
	expect(count?.getAttribute("role")).toBe("status");
	expect(count?.textContent).toBe("3 lines picked");
	await expect.element(page.getByRole("checkbox", { name: /Cake for Pugsley/ })).toBeChecked();
	await expect.element(page.getByRole("checkbox", { name: "Select all 5 shown" })).not.toBeChecked();
	const select = page.getByLabelText("Envelope for the lines picked");
	await expect.element(select).toHaveValue("pick");
	// Envelopes that cover all three come first; the closed one covers only two of the three, and says how many.
	const options = [...root.querySelectorAll<HTMLOptionElement>(".find-apply option")].map(
		(o) => o.textContent,
	);
	expect(options).toEqual([
		"Pick an envelope",
		"No envelope",
		"Gifts",
		"Birthday fund",
		"Holiday (closed) (2 of 3 lines)",
	]);
	await expect
		.element(select)
		.toHaveAccessibleDescription(/One that covered only some of them says how many/);
});

test("all picked ticks Select all", async () => {
	show(findPicked(["line-1", "line-2", "line-3", "line-4", "line-5"]));
	await expect.element(page.getByRole("checkbox", { name: "Select all 5 shown" })).toBeChecked();
});

test("choosing an envelope and pressing Review the change", async () => {
	const chooseEnvelope = vi.fn();
	const review = vi.fn();
	show(findPicked(["line-2", "line-3"]), { chooseEnvelope, review });
	await userEvent.selectOptions(page.getByLabelText("Envelope for the lines picked"), "env-gifts");
	expect(chooseEnvelope).toHaveBeenCalledWith("env-gifts");
	await userEvent.click(page.getByRole("button", { name: "Review the change" }));
	expect(review).toHaveBeenCalledOnce();
});

test("no envelope chosen: the mistake is on the picker", async () => {
	show(findPicked(["line-2"], "pick", { choiceError: "Pick an envelope first, or No envelope." }));
	await expect
		.element(page.getByLabelText("Envelope for the lines picked"))
		.toHaveAccessibleDescription(/Pick an envelope first/);
});

test("the question: the count, the first five changes in words, the notes, and both answers", async () => {
	const apply = vi.fn();
	const keepThem = vi.fn();
	const root = show(findConfirm(["line-1", "line-2", "line-3", "line-4", "line-5"], "env-savings"), {
		apply,
		keepThem,
	});
	const group = page.getByRole("group", { name: "Put 5 lines in Birthday fund?" });
	await expect.element(group).toBeVisible();
	const changes = [...root.querySelectorAll(".find-changes li")].map((li) => li.textContent);
	expect(changes.length).toBe(5);
	expect(changes[0]).toBe(
		"Wed, Mar 4, 2026: Cake for Pugsley #bfund, −$42.18, from No envelope to Birthday fund.",
	);
	await expect.element(group).toHaveAccessibleDescription(/Only the envelope changes/);
	await userEvent.click(page.getByRole("button", { name: "Keep them as they are" }));
	expect(keepThem).toHaveBeenCalledOnce();
	await userEvent.click(page.getByRole("button", { name: "Yes, fix them" }));
	expect(apply).toHaveBeenCalledOnce();
});

test("while fixing the buttons are busy and the status says so", async () => {
	show({ ...findConfirm(["line-2", "line-3"], "env-gifts"), applying: true });
	await expect
		.element(page.getByRole("button", { name: "Fixing the lines…" }))
		.toHaveAttribute("aria-disabled", "true");
	await expect
		.element(page.getByRole("button", { name: "Keep them as they are" }))
		.toHaveAttribute("aria-disabled", "true");
});

test("fixed: the summary is a status, with Undo this batch and Done", async () => {
	const undo = vi.fn();
	const dismiss = vi.fn();
	const root = show(
		{ ...findPicked([]), outcome: { kind: "applied", answer: findDone(3, 0) }, canUndo: true },
		{ undo, dismiss },
	);
	const box = root.querySelector(".find-result");
	expect(box?.getAttribute("role")).toBe("status");
	expect(box?.textContent).toContain("3 fixed.");
	// Only the words are announced: the buttons sit beside the status, not in it.
	expect(box?.querySelector("button")).toBeNull();
	expect(box?.textContent).not.toMatch(/Undo this batch|Done/);
	expect(root.querySelectorAll(".find-outcome .hb-button").length).toBe(2);
	await userEvent.click(page.getByRole("button", { name: "Undo this batch" }));
	expect(undo).toHaveBeenCalledOnce();
	await userEvent.click(page.getByRole("button", { name: "Done" }));
	expect(dismiss).toHaveBeenCalledOnce();
	expect(root.querySelector(".hb-banner--good")).not.toBeNull();
});

test("partly fixed: a caution with the skipped lines named in words", () => {
	const root = show({
		...findPicked([]),
		outcome: { kind: "applied", answer: findDone(2, 1) },
		canUndo: true,
	});
	expect(root.querySelector(".hb-banner--caution")).not.toBeNull();
	const box = root.querySelector(".find-result");
	expect(box?.textContent).toContain("2 fixed, 1 changed meanwhile and was skipped.");
	expect(box?.querySelector(".find-skipped")?.textContent).toContain("It changed meanwhile.");
});

test("the buttons after a result sit outside the coloured banner (their light text would not read on the caution fill)", () => {
	const root = show({
		...findPicked([]),
		outcome: { kind: "applied", answer: findDone(2, 1) },
		canUndo: true,
	});
	expect(root.querySelector(".hb-banner--caution .hb-button")).toBeNull();
	expect(root.querySelectorAll(".find-outcome .find-buttons .hb-button").length).toBe(2);
	const stale = show({ ...FIND_BASE, stale: true });
	expect(stale.querySelector(".hb-banner--caution .hb-button")).toBeNull();
});

test("a batch with nothing fixed offers no Undo", () => {
	show({ ...findPicked([]), outcome: { kind: "applied", answer: findDone(0, 2) }, canUndo: false });
	expect(page.getByRole("button", { name: "Undo this batch" }).elements().length).toBe(0);
});

test("undone and a failed call are words with Done", async () => {
	const root = show({
		...findPicked([]),
		outcome: { kind: "undone", message: "Undone. 3 lines are back as they were." },
	});
	await expect.element(page.getByText("Undone. 3 lines are back as they were.")).toBeVisible();
	expect(root.querySelector(".hb-banner--info")).not.toBeNull();
	const failed = show({
		...findPicked([]),
		outcome: { kind: "problem", message: "Couldn't reach the server, so nothing was fixed. Try again." },
	});
	expect(failed.querySelector(".hb-banner--bad")).not.toBeNull();
});

test("a list that may be out of date says so", async () => {
	show({ ...FIND_BASE, stale: true });
	await expect.element(page.getByText(/may be out of date/)).toBeVisible();
});

test("focus moves where the controller says: the results heading, the question, the result, a field", async () => {
	const root = show({ ...findConfirm(["line-2"], "env-gifts"), focus: { id: "results", seq: 1 } });
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(root.querySelector("[data-find-focus='results']"));
	});
	const asked = show({ ...findConfirm(["line-2"], "env-gifts"), focus: { id: "confirm", seq: 1 } });
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(asked.querySelector("[data-find-focus='confirm']"));
	});
	const done = show({
		...findPicked([]),
		outcome: { kind: "undone", message: "Undone." },
		focus: { id: "status", seq: 1 },
	});
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(done.querySelector("[data-find-focus='status']"));
	});
	const field = show({ ...FIND_BASE, errors: { tag: "No." }, focus: { id: "field:tag", seq: 2 } });
	await vi.waitFor(() => {
		expect(document.activeElement?.getAttribute("aria-invalid")).toBe("true");
		expect(field.contains(document.activeElement)).toBe(true);
	});
});

// ---------------------------------------------------------------------------------------------------------------
// On the Ledger, with the mock source

async function openLedger(as: "admin" | "member") {
	const source = createMockDataSource({ as });
	const root = mount(<LedgerPage source={source} />);
	await expect.element(page.getByRole("button", { name: "Add a transaction", exact: true })).toBeVisible();
	return { source, root };
}

test("the Ledger has a Find and fix button for the admin, and none for a Member", async () => {
	const admin = await openLedger("admin");
	await expect.element(page.getByRole("button", { name: "Find and fix", exact: true })).toBeVisible();
	admin.root.remove();
});

test("a Member sees no Find and fix", async () => {
	await openLedger("member");
	expect(page.getByRole("button", { name: "Find and fix" }).elements().length).toBe(0);
});

test("the button opens the panel with the newest lines, and Close puts focus back on the button", async () => {
	const { root } = await openLedger("admin");
	const button = page.getByRole("button", { name: "Find and fix", exact: true });
	await expect.element(button).toHaveAttribute("aria-expanded", "false");
	await userEvent.click(button);
	await expect.element(page.getByRole("heading", { name: "Find and fix", level: 2 })).toBeVisible();
	await expect.element(button).toHaveAttribute("aria-expanded", "true");
	await vi.waitFor(() => {
		expect(root.querySelector(".find-list")).not.toBeNull();
	});
	await userEvent.click(page.getByRole("button", { name: "Close" }));
	expect(root.querySelector(".find")).toBeNull();
	expect(document.activeElement).toBe(button.element());
});

test("search a day, pick, choose an envelope, review, fix, then Undo the batch", async () => {
	const { root, source } = await openLedger("admin");
	const all = await source.searchLedger({
		q: "",
		tag: "",
		envelope: "",
		direction: "any",
		offset: 0,
		limit: 200,
	});
	const target = all.rows.find((r) => r.fix.ok);
	if (target === undefined || !target.fix.ok) throw new Error("the mock ledger has a line that can be fixed");
	const other = target.fix.envelopeIds.find((id) => id !== target.envelopeId);
	if (other === undefined) throw new Error("the line has another envelope to go to");
	await userEvent.click(page.getByRole("button", { name: "Find and fix", exact: true }));
	await vi.waitFor(() => {
		expect(root.querySelector(".find-list")).not.toBeNull();
	});
	await userEvent.fill(page.getByLabelText("From day"), target.date);
	await userEvent.fill(page.getByLabelText("To day"), target.date);
	await userEvent.click(page.getByRole("button", { name: "Search", exact: true }));
	// After a search focus is on the results heading.
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(root.querySelector("[data-find-focus='results']"));
	});
	await userEvent.click(page.getByRole("checkbox", { name: /^Select all/ }));
	expect(root.querySelector(".find-count")?.textContent).toMatch(/^\d+ lines? picked$/);
	// Review before choosing: the picker says so and focus goes to it.
	await userEvent.click(page.getByRole("button", { name: "Review the change" }));
	await expect.element(page.getByText("Pick an envelope first, or No envelope.")).toBeVisible();
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(page.getByLabelText("Envelope for the lines picked").element());
	});
	await userEvent.selectOptions(page.getByLabelText("Envelope for the lines picked"), other);
	await userEvent.click(page.getByRole("button", { name: "Review the change" }));
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(root.querySelector("[data-find-focus='confirm']"));
	});
	await userEvent.click(page.getByRole("button", { name: "Yes, fix them" }));
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(root.querySelector("[data-find-focus='status']"));
	});
	expect(root.querySelector(".find-result")?.textContent).toMatch(/\d+ fixed/);
	const fixed = (
		await source.searchLedger({ q: "", tag: "", envelope: "", direction: "any", offset: 0, limit: 200 })
	).rows.find((r) => r.id === target.id);
	expect(fixed?.envelopeId).toBe(other);
	await userEvent.click(page.getByRole("button", { name: "Undo this batch" }));
	await expect.element(page.getByText(/^Undone\./)).toBeVisible();
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(root.querySelector("[data-find-focus='status']"));
	});
	const back = (
		await source.searchLedger({ q: "", tag: "", envelope: "", direction: "any", offset: 0, limit: 200 })
	).rows.find((r) => r.id === target.id);
	expect(back?.envelopeId).toBe(target.envelopeId);
});

test("the Ledger behind the panel reads its days again after a fix and after an Undo", async () => {
	const source = createMockDataSource({ as: "admin" });
	let reads = 0;
	const counted = {
		...source,
		ledgerSnapshot: () => {
			reads += 1;
			return source.ledgerSnapshot();
		},
	};
	const root = mount(<LedgerPage source={counted} />);
	await expect.element(page.getByRole("button", { name: "Add a transaction", exact: true })).toBeVisible();
	const all = await source.searchLedger({
		q: "",
		tag: "",
		envelope: "",
		direction: "any",
		offset: 0,
		limit: 200,
	});
	const target = all.rows.find((r) => r.fix.ok);
	if (target === undefined || !target.fix.ok) throw new Error("the mock ledger has a line that can be fixed");
	const other = target.fix.envelopeIds.find((id) => id !== target.envelopeId);
	if (other === undefined) throw new Error("the line has another envelope to go to");
	await userEvent.click(page.getByRole("button", { name: "Find and fix", exact: true }));
	await vi.waitFor(() => {
		expect(root.querySelector(".find-list")).not.toBeNull();
	});
	await userEvent.fill(page.getByLabelText("From day"), target.date);
	await userEvent.fill(page.getByLabelText("To day"), target.date);
	await userEvent.click(page.getByRole("button", { name: "Search", exact: true }));
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(root.querySelector("[data-find-focus='results']"));
	});
	// Searching alone does not touch the Ledger.
	const afterSearch = reads;
	await userEvent.click(page.getByRole("checkbox", { name: /^Select all/ }));
	await userEvent.selectOptions(page.getByLabelText("Envelope for the lines picked"), other);
	await userEvent.click(page.getByRole("button", { name: "Review the change" }));
	await userEvent.click(page.getByRole("button", { name: "Yes, fix them" }));
	await vi.waitFor(() => {
		expect(reads).toBeGreaterThan(afterSearch);
	});
	const afterFix = reads;
	// The panel stays open, with its result and focus where they were.
	await vi.waitFor(() => {
		expect(document.activeElement).toBe(root.querySelector("[data-find-focus='status']"));
	});
	await userEvent.click(page.getByRole("button", { name: "Undo this batch" }));
	await expect.element(page.getByText(/^Undone\./)).toBeVisible();
	await vi.waitFor(() => {
		expect(reads).toBeGreaterThan(afterFix);
	});
	expect(root.querySelector(".find")).not.toBeNull();
});

test("a page with nothing that can be fixed says so and offers no Select all", async () => {
	const { root, source } = await openLedger("admin");
	await userEvent.click(page.getByRole("button", { name: "Find and fix", exact: true }));
	await vi.waitFor(() => {
		expect(root.querySelector(".find-list")).not.toBeNull();
	});
	// The panel opens on today and earlier; a day still to come has nothing locked to fix.
	const newest = (
		await source.searchLedger({ q: "", tag: "", envelope: "", direction: "any", offset: 0, limit: 1 })
	).rows.at(0);
	if (newest === undefined) throw new Error("the mock has no lines");
	await userEvent.fill(page.getByLabelText("From day"), newest.date);
	await userEvent.fill(page.getByLabelText("To day"), newest.date);
	await userEvent.click(page.getByRole("button", { name: "Search", exact: true }));
	await expect.element(page.getByText("None of the lines shown can be fixed here.")).toBeVisible();
	expect(page.getByRole("checkbox").elements().length).toBe(0);
});
