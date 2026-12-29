import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import type { ReconcileSnapshot, UndoOffer } from "@home-budget/core";
import { ReconcilePage } from "../../src/pages/reconcile/ReconcilePage.tsx";
import { mount } from "./render.tsx";

// "Undo the last reconcile" (MR-370) and the change history (MR-371) on the Reconcile page, in every state.

async function open(
	options: MockOptions = {},
	wrap: (source: DataSource) => DataSource = (s) => s,
	width = 1280,
	unfold = true,
) {
	await page.viewport(width, 900);
	const source = wrap(createMockDataSource({ as: "admin", ...options }));
	const root = mount(<ReconcilePage role="admin" source={source} />);
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
	if (unfold) {
		for (const summary of root.querySelectorAll<HTMLElement>("details.rec-fold > summary")) summary.click();
	}
	return { root, source };
}

const card = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".rec-undo");
	if (found === null) throw new Error("no undo card");
	return found;
};
const undoStatus = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".rec-undo-status");
	if (found === null) throw new Error("no undo status box");
	return found;
};
const tall = (el: Element | null): number => (el === null ? 0 : el.getBoundingClientRect().height);

test("ready: says what the last run wrote, offers one button, and writes nothing yet", async () => {
	const { root, source } = await open();
	const write = vi.spyOn(source, "reconcileUndo");
	expect(card(root).querySelector("summary")?.textContent).toBe("Undo the last reconcile");
	expect(card(root).textContent).toContain("it added 1 line and changed 1 line.");
	const button = page.getByRole("button", { name: "Undo the last reconcile" });
	await expect.element(button).toBeVisible();
	expect(tall(card(root).querySelector("button"))).toBeGreaterThanOrEqual(44);
	// The question and its details are not on the page until the button is pressed.
	expect(card(root).querySelector(".rec-confirm")).toBeNull();
	expect(write).not.toHaveBeenCalled();
});

test("pressing it only asks: the question says what will be taken back and left alone, and focus lands on 'No, keep it'", async () => {
	const { root, source } = await open();
	const write = vi.spyOn(source, "reconcileUndo");
	await page.getByRole("button", { name: "Undo the last reconcile" }).click();
	const group = page.getByRole("group", { name: "Undo the last reconcile?" });
	await expect.element(group).toBeVisible();
	const text = card(root).textContent;
	expect(text).toContain("1 line was edited since, so it will be left alone.");
	expect(text).toContain("The bank lines it added will not be added again as new lines");
	expect(text).toContain("You can undo a run once");
	await expect.element(page.getByRole("button", { name: "No, keep it" })).toHaveFocus();
	for (const name of ["Yes, undo it: the last reconcile", "No, keep it"]) {
		expect(tall(page.getByRole("button", { name }).element())).toBeGreaterThanOrEqual(44);
	}
	expect(write).not.toHaveBeenCalled();
});

test("No, keep it goes back to the button, writes nothing, and focus returns to it", async () => {
	const { root, source } = await open();
	const write = vi.spyOn(source, "reconcileUndo");
	await page.getByRole("button", { name: "Undo the last reconcile" }).click();
	await page.getByRole("button", { name: "No, keep it" }).click();
	expect(card(root).querySelector(".rec-confirm")).toBeNull();
	await expect.element(page.getByRole("button", { name: "Undo the last reconcile" })).toHaveFocus();
	expect(write).not.toHaveBeenCalled();
});

test("Yes writes once with a request id, says what happened in the status box, and the card and history say Undone", async () => {
	const { root, source } = await open();
	const write = vi.spyOn(source, "reconcileUndo");
	await page.getByRole("button", { name: "Undo the last reconcile" }).click();
	await page.getByRole("button", { name: "Yes, undo it: the last reconcile" }).click();
	await expect
		.element(page.getByText("Undone. 1 line taken back. 1 line was edited since, so it was left alone."))
		.toBeVisible();
	expect(write).toHaveBeenCalledTimes(1);
	expect(write.mock.calls.at(0)?.[0].requestId.length).toBeGreaterThanOrEqual(8);
	// It names the run the question was about, so a newer run is never undone unseen.
	expect(write.mock.calls.at(0)?.[0].runId).toMatch(/^run-/);
	expect(document.activeElement).toBe(undoStatus(root));
	// The offer is gone (once only) and the card says when it was undone.
	expect(card(root).querySelector("button")).toBeNull();
	expect(card(root).querySelector(".rec-undo-summary")?.textContent).toMatch(/^Undone /);
	expect(root.querySelector(".rec-run-undone")?.textContent).toMatch(/^Undone /);
	// It shows in the change history, at the top.
	await expect
		.element(page.getByText("undid the last reconcile: 1 line taken back, 1 line left alone."))
		.toBeVisible();
});

test("a press that could not reach the server changes nothing and keeps the question; a retry reuses the request id", async () => {
	let calls = 0;
	const ids: string[] = [];
	const { root } = await open({}, (source) => ({
		...source,
		reconcileUndo: (request) => {
			calls += 1;
			ids.push(request.requestId);
			return calls === 1
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.reconcileUndo(request);
		},
	}));
	await page.getByRole("button", { name: "Undo the last reconcile" }).click();
	await page.getByRole("button", { name: "Yes, undo it: the last reconcile" }).click();
	await expect.element(page.getByText("Nothing changed")).toBeVisible();
	expect(undoStatus(root).textContent).toContain("Can't reach the server right now.");
	// Still asking: nothing was undone, and the same press can be tried again.
	await expect.element(page.getByRole("button", { name: "Yes, undo it: the last reconcile" })).toBeVisible();
	await page.getByRole("button", { name: "Yes, undo it: the last reconcile" }).click();
	await expect.element(page.getByText(/^Undone\. 1 line taken back/)).toBeVisible();
	expect(ids).toHaveLength(2);
	expect(ids[0]).toBe(ids[1]);
});

test("a refusal says why in words and is not an error", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		reconcileUndo: () =>
			Promise.resolve({
				kind: "refused" as const,
				reason: "stale" as const,
				message: "Reconcile ran again. Nothing was undone.",
			}),
	}));
	await page.getByRole("button", { name: "Undo the last reconcile" }).click();
	await page.getByRole("button", { name: "Yes, undo it: the last reconcile" }).click();
	await expect.element(page.getByText("Reconcile ran again. Nothing was undone.")).toBeVisible();
	expect(undoStatus(root).textContent).not.toContain("Nothing changed");
});

/** The mock's page, with what Undo would do swapped once `swap.on` is set (as when a pull wrote after the page was read). */
const swappable = (change: (offer: ReconcileSnapshot["undo"]) => UndoOffer) => {
	const swap = { on: false };
	const wrap = (source: DataSource): DataSource => ({
		...source,
		reconcileSnapshot: async () => {
			const snapshot = await source.reconcileSnapshot();
			if (!swap.on) return snapshot;
			return { ...snapshot, undo: change(snapshot.undo) };
		},
	});
	return { swap, wrap };
};

test("a read that changes which run is offered closes the question: Yes can't answer words the admin never read", async () => {
	const { swap, wrap } = swappable((offer) =>
		offer?.kind === "ready"
			? { ...offer, run: { ...offer.run, runId: "run-newer", added: 4 } }
			: { kind: "none", reason: "never" },
	);
	const { root, source } = await open({}, wrap);
	const write = vi.spyOn(source, "reconcileUndo");
	await page.getByRole("button", { name: "Undo the last reconcile" }).click();
	await expect.element(page.getByRole("group", { name: "Undo the last reconcile?" })).toBeVisible();
	swap.on = true;
	await page.getByRole("button", { name: "Pull now" }).click();
	await expect.element(page.getByText(/the question was closed/)).toBeVisible();
	expect(card(root).querySelector(".rec-confirm")).toBeNull();
	// The press that read the page (Pull now) answers in its own box, where focus goes; the card's status says the question closed.
	expect(document.activeElement?.getAttribute("data-rec-focus")).toBe("pull-status");
	expect(undoStatus(root).textContent).toContain("the question was closed");
	// The new offer needs a new question, which names the new run.
	await page.getByRole("button", { name: "Undo the last reconcile" }).click();
	await page.getByRole("button", { name: "Yes, undo it: the last reconcile" }).click();
	expect(write).toHaveBeenCalledTimes(1);
	expect(write.mock.calls.at(0)?.[0].runId).toBe("run-newer");
});

test("a read that leaves nothing to undo while the question is open closes it, and focus is not lost", async () => {
	const { swap, wrap } = swappable(() => ({ kind: "none", reason: "nothing-left" }));
	const { root, source } = await open({}, wrap);
	const write = vi.spyOn(source, "reconcileUndo");
	await page.getByRole("button", { name: "Undo the last reconcile" }).click();
	await expect.element(page.getByRole("button", { name: "No, keep it" })).toHaveFocus();
	swap.on = true;
	await page.getByRole("button", { name: "Pull now" }).click();
	await expect.element(page.getByText(/the question was closed/)).toBeVisible();
	expect(card(root).querySelector("button")).toBeNull();
	// "No, keep it" (which had focus) is gone: focus is on a real box, never lost to the page.
	expect(document.activeElement).not.toBe(document.body);
	expect(document.activeElement?.getAttribute("data-rec-focus")).toBe("pull-status");
	expect(undoStatus(root).textContent).toContain("the question was closed");
	expect(write).not.toHaveBeenCalled();
});

test("the unchanged page keeps the question open across a read", async () => {
	const { root } = await open();
	await page.getByRole("button", { name: "Undo the last reconcile" }).click();
	await page.getByRole("button", { name: "Pull now" }).click();
	await expect.element(page.getByText(/^Pulled and saved/)).toBeVisible();
	expect(card(root).querySelector(".rec-confirm")).not.toBeNull();
	expect(undoStatus(root).textContent).toBe("");
});

test("nothing to undo: no run yet says so with no button", async () => {
	const { root } = await open({ scenario: "noruns" });
	expect(card(root).textContent).toContain("Reconcile hasn't added or changed anything yet");
	expect(card(root).querySelector("button")).toBeNull();
});

test("a run already undone says so, with no button, and the history says Undone", async () => {
	const { root } = await open({ scenario: "undone" });
	expect(card(root).textContent).toMatch(
		/Undone .*: the run from .* added 1 line and changed 1 line\. 1 line taken back, 1 line left alone\./,
	);
	expect(card(root).querySelector("button")).toBeNull();
	expect(root.querySelector(".rec-run-undone")?.textContent).toMatch(/^Undone /);
});

test("the status box is on the page before it has any words, so the answer is announced", async () => {
	const { root } = await open();
	const box = undoStatus(root);
	expect(box.getAttribute("role")).toBe("status");
	expect(box.textContent).toBe("");
});

test("a Member is refused by the source and the page never offers it", async () => {
	await page.viewport(1280, 900);
	const member = createMockDataSource();
	await expect(member.reconcileUndo({ requestId: "request-0001", runId: "run-1" })).rejects.toMatchObject({
		status: 403,
	});
	await expect(member.auditHistory({ area: "all", skip: 0 })).rejects.toMatchObject({ status: 403 });
	const root = mount(<ReconcilePage role="member" source={member} />);
	await expect
		.element(page.getByRole("heading", { level: 1, name: "This page is for the admin" }))
		.toBeVisible();
	expect(root.textContent).not.toContain("Undo the last reconcile");
	expect(root.textContent).not.toContain("Activity");
});

// ---------------------------------------------------------------------------------------------------------------
// The change history

test("the change history reads when its fold is opened: who, what and when, newest first, 25 at a time", async () => {
	const { root } = await open();
	await expect.element(page.getByText("Showing 25 of 32 changes.")).toBeVisible();
	const rows = root.querySelectorAll(".rec-activity-row");
	expect(rows).toHaveLength(25);
	expect(rows.item(0).textContent).toContain("ran and added 1 line and changed 1 line.");
	expect(rows.item(0).textContent).toContain("Reconcile");
	// A person is named with their avatar (AvatarName), never alone.
	expect(root.querySelector(".rec-activity-row .avatar, .rec-activity-row [class*=avatar]")).not.toBeNull();
	// Nothing of an amount or a name of a merchant: only kinds of things.
	expect(root.querySelector(".rec-activity")?.textContent).not.toMatch(/\$|\d\.\d\d/);
});

test("Show more adds the rest and then says all are shown", async () => {
	const { root } = await open();
	await expect.element(page.getByText("Showing 25 of 32 changes.")).toBeVisible();
	const more = root.querySelector<HTMLElement>(".rec-activity-fold .rec-more button");
	if (more === null) throw new Error("no Show more");
	await userEvent.click(more);
	await expect.element(page.getByText("Showing 32 of 32 changes.")).toBeVisible();
	expect(root.querySelectorAll(".rec-activity-row")).toHaveLength(32);
	expect(more.getAttribute("aria-disabled")).toBe("true");
	expect(root.querySelector(".rec-activity-fold")?.textContent).toContain("All changes are shown.");
});

test("a filter narrows it to one area, from the start", async () => {
	const { root } = await open();
	await expect.element(page.getByText("Showing 25 of 32 changes.")).toBeVisible();
	await page.getByRole("radio", { name: "Reconcile" }).first().click();
	await expect.element(page.getByText(/^Showing \d+ of \d+ changes\.$/).first()).toBeVisible();
	const rows = [...root.querySelectorAll(".rec-activity-row")];
	expect(rows.length).toBeGreaterThan(0);
	expect(rows.every((r) => r.textContent.includes("Reconcile"))).toBe(true);
});

test("an area with nothing in it says so", async () => {
	await open({}, (source) => ({
		...source,
		auditHistory: (query) =>
			query.area === "accounts"
				? Promise.resolve({ lines: [], total: 0, hasMore: false })
				: source.auditHistory(query),
	}));
	await expect.element(page.getByText("Showing 25 of 32 changes.")).toBeVisible();
	await page.getByRole("radio", { name: "Accounts and people" }).click();
	await expect.element(page.getByText("Nothing in this area has been changed yet.")).toBeVisible();
});

test("a history that can't be read says so, with Try again", async () => {
	let calls = 0;
	await open({}, (source) => ({
		...source,
		auditHistory: (query) => {
			calls += 1;
			return calls === 1
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.auditHistory(query);
		},
	}));
	await expect.element(page.getByText("Couldn't load the change history")).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.element(page.getByText("Showing 25 of 32 changes.")).toBeVisible();
});

test("the history is one closed fold that reads only when it is opened", async () => {
	const read = vi.fn();
	const { root } = await open(
		{},
		(source) => ({
			...source,
			auditHistory: (query) => {
				read();
				return source.auditHistory(query);
			},
		}),
		402,
		false,
	);
	const fold = root.querySelector<HTMLDetailsElement>("details.rec-activity-fold");
	if (fold === null) throw new Error("no fold");
	expect(fold.open).toBe(false);
	expect(read).not.toHaveBeenCalled();
	expect(tall(fold.querySelector("summary"))).toBeGreaterThanOrEqual(44);
	await userEvent.click(page.getByText("Activity: who changed what"));
	await expect.element(page.getByText("Showing 25 of 32 changes.")).toBeVisible();
	expect(read).toHaveBeenCalledTimes(1);
	// The fold's summary names it: its content is not a second group that says the same words again.
	expect(fold.querySelector('[role="group"][aria-label="Activity"]')).toBeNull();
	// Nothing scrolls sideways at 402px.
	expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
});
