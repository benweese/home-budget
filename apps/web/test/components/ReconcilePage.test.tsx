import { expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { ReconcileSnapshot } from "@home-budget/core";
import { pullNowDoneWords } from "@home-budget/core/wire";
import { DataSourceError, type DataSource } from "../../src/data/data-source.ts";
import { createMockDataSource } from "../../src/data/mock-data-source.ts";
import type { MockOptions } from "../../src/data/mock-options.ts";
import { ReconcilePage } from "../../src/pages/reconcile/ReconcilePage.tsx";
import { mount } from "./render.tsx";

/** The page as the admin, on a wide screen, in a mock state. `wrap` changes what the source does. */
async function open(options: MockOptions = {}, wrap: (source: DataSource) => DataSource = (s) => s) {
	await page.viewport(1280, 900);
	const source = wrap(createMockDataSource({ as: "admin", ...options }));
	const root = mount(<ReconcilePage role="admin" source={source} />);
	return { root, source };
}
const ready = async (): Promise<void> => {
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
};

const statusBox = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".rec-status");
	if (found === null) throw new Error("no status box");
	return found;
};
/** The box right under Pull now, where that button's answer goes. */
const pullStatusBox = (root: HTMLElement): HTMLElement => {
	const found = root.querySelector<HTMLElement>(".rec-pull-status");
	if (found === null) throw new Error("no pull status box");
	return found;
};
const items = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(".rec-item")];
const labelsOf = (root: HTMLElement): (string | undefined)[] =>
	items(root).map((li) => li.querySelector(".rec-item-label")?.textContent);

/** The mock's snapshot, changed. */
const changed =
	(change: (snapshot: ReconcileSnapshot) => ReconcileSnapshot) =>
	(source: DataSource): DataSource => ({
		...source,
		reconcileSnapshot: () => source.reconcileSnapshot().then(change),
	});

// ---------------------------------------------------------------------------------------------------------------
// Loading, error, not for you

test("loading: a status says Loading… and none of the page's data is there", async () => {
	const { root } = await open({ scenario: "loading" });
	await expect.element(page.getByText("Loading…")).toBeVisible();
	expect(root.querySelector("h2")).toBeNull();
	expect(root.querySelector("[role=status]")).not.toBeNull();
});

test("error: says it couldn't load, with Try again that reads it again and moves focus to the status box", async () => {
	let calls = 0;
	const { root } = await open({}, (source) => ({
		...source,
		reconcileSnapshot: () => {
			calls += 1;
			return calls === 1
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: source.reconcileSnapshot();
		},
	}));
	await expect.element(page.getByText("Couldn't load the page")).toBeVisible();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	await page.getByRole("button", { name: "Try again" }).click();
	await ready();
	expect(calls).toBe(2);
	expect(root.querySelector(".load-status")?.textContent).toBe("");
});

test("a Member sees 'This page is for the admin' and the page never asks for its data", async () => {
	await page.viewport(1280, 900);
	const source = createMockDataSource();
	const read = vi.spyOn(source, "reconcileSnapshot");
	const root = mount(<ReconcilePage role="member" source={source} />);
	await expect
		.element(page.getByRole("heading", { level: 1, name: "This page is for the admin" }))
		.toBeVisible();
	expect(read).not.toHaveBeenCalled();
	expect(root.querySelector(".rec")).toBeNull();
	expect(root.textContent).not.toContain("Last run");
	expect(root.querySelectorAll("button")).toHaveLength(0);
});

// ---------------------------------------------------------------------------------------------------------------
// The states of the data

test("no runs yet: says so, nothing needs you, an empty history and no pulls", async () => {
	const { root } = await open({ scenario: "noruns" });
	await expect.element(page.getByRole("heading", { level: 2, name: "Last run" })).toBeVisible();
	await expect.element(page.getByText(/^No bank run has happened yet/).first()).toBeVisible();
	await expect.element(page.getByText("Nothing needs you.")).toBeVisible();
	await expect.element(page.getByText("No bank pulls in this list.")).toBeVisible();
	expect(root.querySelector("table")).toBeNull();
	expect(items(root)).toHaveLength(0);
	// Without runs there is nothing to filter yet: the count line is empty.
	expect(root.querySelector(".rec-filter-status")?.textContent).toBe("");
});

test("a clean run: it worked, the balance matches, nothing needs you, no buttons", async () => {
	const { root } = await open({ scenario: "cleanrun" });
	await ready();
	expect(root.querySelector(".rec-last")?.textContent).toContain("It worked.");
	await expect.element(page.getByText("The bank's balance and the record match.").first()).toBeVisible();
	await expect.element(page.getByText("Nothing needs you.")).toBeVisible();
	expect(items(root)).toHaveLength(0);
	expect(root.querySelectorAll(".rec-actions")).toHaveLength(0);
	await expect.element(page.getByText("Live: each run writes what it finds.")).toBeVisible();
});

test("a failed latest pull: says 'The latest bank pull failed.' with the saved reason, and marks the pull lines Failed", async () => {
	const { root } = await open({ scenario: "failedpull" });
	await ready();
	await expect.element(page.getByText(/The latest bank pull failed\./).first()).toBeVisible();
	expect(root.querySelector(".rec-last")?.textContent).toContain("The latest bank pull failed.");
	const failedCells = [...root.querySelectorAll("td.rec-run-failed")].map((td) => td.textContent);
	expect(failedCells).toEqual(["Failed", "Failed", "Failed"]);
	expect(root.querySelector(".rec-last .rec-outcome--bad")).not.toBeNull();
	// The reason the run saved is shown under the fixed words, in the last run and in the history.
	expect(root.querySelector(".rec-last .rec-reason")?.textContent).toBe(
		"Why: SimpleFIN answered with an error (HTTP 503).",
	);
	expect(root.querySelector(".rec-run .rec-run-summary")?.textContent).toContain("Why: SimpleFIN answered");
});

test("a dry run is a warning and is marked Dry run in words", async () => {
	const { root } = await open(
		{ scenario: "cleanrun" },
		changed((s) => ({ ...s, runs: s.runs.map((r, i) => (i === 0 ? { ...r, mode: "dry-run" } : r)) })),
	);
	await ready();
	expect(root.querySelector(".rec-last .rec-outcome--caution")).not.toBeNull();
	await expect
		.element(page.getByText(/It was a dry run: it reported what it would do and wrote nothing\./))
		.toBeVisible();
	expect(root.querySelector(".rec-tag--dry")?.textContent).toBe("Dry run");
});

test("reconcile off: says so, with a warning icon, and says nothing about a dry run", async () => {
	const { root } = await open(
		{},
		changed((s) => ({ ...s, mode: "off" })),
	);
	await ready();
	await expect.element(page.getByText("Off: bank pulls aren't running.")).toBeVisible();
	expect(root.textContent).not.toContain("a dry run writes nothing");
	expect(root.querySelector(".rec-needs-note")).toBeNull();
	expect(root.querySelector(".rec-mode .hb-icon")).not.toBeNull();
});

test("a page left open past midnight rewords the ages on its next change, and does not read the data again", async () => {
	let days = 0;
	const reads = { count: 0 };
	const { root } = await open({}, (source) => ({
		...source,
		now: () => new Date(source.now().getTime() + days * 86_400_000),
		reconcileSnapshot: () => {
			reads.count++;
			return source.reconcileSnapshot();
		},
	}));
	await ready();
	const meta = () => items(root).map((li) => li.querySelector(".rec-item-meta")?.textContent);
	const before = meta();
	expect(before.join(" ")).toMatch(/Dated \d+ days? ago\./);
	days = 1;
	// Nothing has changed on the page yet (no timer rewrites it): the words are the same until something does.
	expect(meta()).toEqual(before);
	// Asking Drop this? and keeping the item is a change on the page that reads nothing.
	await page.getByRole("button", { name: /^Drop this\?: Cobweb/ }).click();
	await page.getByRole("button", { name: /^No, keep it: Cobweb/ }).click();
	await expect.poll(() => meta().join("|")).not.toBe(before.join("|"));
	const after = meta();
	// Every age is a day older (the one 'today' stays a day-old entry: "Dated 1 day ago.").
	expect(after.join(" ")).not.toContain("Dated today.");
	expect(reads.count).toBe(1);
});

test("while the day has not changed, a re-render keeps the same words (the view is built once)", async () => {
	const { root } = await open();
	await ready();
	const first = items(root).map((li) => li.textContent);
	await page.getByRole("button", { name: /^Drop this\?: Cobweb/ }).click();
	await page.getByRole("button", { name: /^No, keep it: Cobweb/ }).click();
	expect(items(root).map((li) => li.textContent)).toEqual(first);
});

test("the dry-run setting says the lists come from the last live run", async () => {
	const { root } = await open(
		{},
		changed((s) => ({ ...s, mode: "dry-run" })),
	);
	await ready();
	await expect
		.element(page.getByText("Dry run: runs report what they would do and write nothing."))
		.toBeVisible();
	await expect
		.element(page.getByText("These come from the last live run: a dry run writes nothing."))
		.toBeVisible();
	expect(root.querySelectorAll(".rec-needs-note")).toHaveLength(1);
});

test("items that need the admin: every kind, in words, with the buttons its kind offers and no others", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByText("3 items need you.")).toBeVisible();
	expect([...root.querySelectorAll("h3")].map((h) => h.textContent.replace(/\s+/g, " ").trim())).toEqual([
		"Didn't post (2)",
		"Drop this? (1)",
		"Not at bank (1)",
		"Amount differs (1)",
		"Bank pulls",
	]);
	expect(labelsOf(root)).toEqual([
		"Thing's manicure",
		"Gomez's dividends",
		"Cobweb subscription box",
		"Hardware store",
		"Electric company",
	]);
	const manicure = items(root).at(0);
	expect(manicure?.textContent).toContain("$35.00");
	expect(manicure?.textContent).toContain("Mon, Nov 23");
	expect(manicure?.textContent).toContain("Waiting 6 business days.");
	expect(manicure?.textContent).toContain("It was expected Mon, Nov 23 and has not shown up at the bank.");
	expect([...(manicure?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label"))).toEqual([
		"Still coming: Thing's manicure, Mon, Nov 23",
		"Skip this one: Thing's manicure, Mon, Nov 23",
		"Ended: Thing's manicure, Mon, Nov 23",
	]);
	expect([...(manicure?.querySelectorAll("button") ?? [])].map((b) => b.textContent)).toEqual([
		"Still coming",
		"Skip this one",
		"Ended",
	]);
	// Money in shows green with no sign; a paycheck gets its own reason.
	expect(items(root).at(1)?.textContent).toContain("$1,250.00");
	expect(items(root).at(1)?.textContent).toContain("A paycheck gets one business day");
	// Drop this? has one button; Not at bank and Amount differs have none.
	expect(items(root).at(2)?.querySelectorAll("button")).toHaveLength(1);
	expect(items(root).at(3)?.querySelectorAll("button")).toHaveLength(0);
	expect(items(root).at(4)?.querySelectorAll("button")).toHaveLength(0);
	// Amount differs shows both amounts.
	expect(items(root).at(4)?.textContent).toContain("Bank's amountMoney out −$142.18");
	expect(items(root).at(4)?.textContent).toContain("It wasMoney out −$140.00");
	// Who added it: a name with an avatar that is decoration.
	const added = items(root).at(2)?.querySelector(".hb-avatar-name");
	expect(added?.textContent).toContain("Morticia");
	expect(added?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
	expect(items(root).at(0)?.querySelector(".hb-avatar-name")).toBeNull();
	// Every button is a 44px target.
	for (const b of root.querySelectorAll("button")) {
		expect(b.getBoundingClientRect().height, b.textContent).toBeGreaterThanOrEqual(44);
	}
});

test("Not at bank and Amount differs sit under For your information: no button, and they are not counted", async () => {
	const { root } = await open();
	await ready();
	const info = root.querySelector(".rec-info");
	expect(info?.querySelector("h2")?.textContent).toBe("For your information");
	expect(info?.textContent).toContain("They don't count as needing you.");
	expect([...(info?.querySelectorAll(".rec-item-label") ?? [])].map((l) => l.textContent)).toEqual([
		"Hardware store",
		"Electric company",
	]);
	expect(info?.querySelectorAll("button")).toHaveLength(0);
	expect(root.querySelector(".rec-needs")?.textContent).not.toContain("Hardware store");
});

test("only read-only entries listed: 'Nothing needs you.' still shows", async () => {
	const { root } = await open(
		{},
		changed((s) => ({ ...s, needsAdmin: { ...s.needsAdmin, didntPost: [], dropAsks: [] } })),
	);
	await ready();
	await expect.element(page.getByText("Nothing needs you.")).toBeVisible();
	expect(root.querySelector(".rec-info")).not.toBeNull();
	expect(root.querySelectorAll(".rec-needs .rec-item")).toHaveLength(0);
});

test("the page's structure: one h1, h2 sections, h3 groups, a status box that exists before any words", async () => {
	const { root } = await open();
	await ready();
	expect([...root.querySelectorAll("h1")].map((h) => h.textContent)).toEqual(["Reconcile"]);
	expect([...root.querySelectorAll("h2")].map((h) => h.textContent)).toEqual([
		"Last run",
		"Undo the last reconcile",
		"Needs you",
		"For your information",
		"History",
		"Activity",
	]);
	const box = statusBox(root);
	expect(box.getAttribute("role")).toBe("status");
	expect(box.textContent).toBe("");
	expect(box.getAttribute("tabindex")).toBe("-1");
});

test("the last run: when, mode, outcome, balance check and every count", async () => {
	const { root } = await open();
	await ready();
	const last = root.querySelector(".rec-last")?.textContent ?? "";
	expect(last).toContain("Live run, today, 3:00 AM. It worked.");
	expect(last).toContain("The bank's balance and the record match.");
	const counts = [...root.querySelectorAll(".rec-count")].map((c) => c.textContent);
	expect(counts).toEqual([
		"Matched15",
		"Amount differs1",
		"At the bank, not in the record0",
		"In the record, not at the bank2",
		"Still pending2",
		"Added1",
		"Changed1",
	]);
});

// ---------------------------------------------------------------------------------------------------------------
// History, the filter and the pulls

test("history: every run newest first with dry runs marked, and a real table of pulls", async () => {
	const { root } = await open();
	await ready();
	const runs = [...root.querySelectorAll(".rec-run")];
	expect(runs).toHaveLength(5);
	expect(runs.map((r) => r.querySelector(".rec-tag")?.textContent)).toEqual([
		"Live run",
		"Dry run",
		"Live run",
		"Live run",
		"Dry run",
	]);
	expect(runs.at(2)?.textContent).toContain("The latest bank pull failed.");
	expect(runs.at(3)?.textContent).toContain("The bank is $12.50 lower than the record.");
	const table = root.querySelector("table");
	expect(table?.querySelector("caption")?.textContent).toContain("Bank pulls");
	expect([...(table?.querySelectorAll("thead th") ?? [])].map((th) => th.getAttribute("scope"))).toEqual(
		Array.from({ length: 6 }, () => "col"),
	);
	expect([...(table?.querySelectorAll("thead th") ?? [])].map((th) => th.textContent)).toEqual([
		"When",
		"Account",
		"Result",
		"Items",
		"Pending",
		"Bank updated",
	]);
	expect(table?.querySelectorAll("tbody tr")).toHaveLength(15);
	expect(
		[...(table?.querySelectorAll("tbody th") ?? [])].every((th) => th.getAttribute("scope") === "row"),
	).toBe(true);
	await expect.element(page.getByRole("table", { name: /Bank pulls/ })).toBeVisible();
});

test("the run filter: native radios; each choice narrows the runs and pulls, and says how many are shown", async () => {
	const { root } = await open();
	await ready();
	const group = page.getByRole("group", { name: "Show runs" });
	await expect.element(group).toBeVisible();
	await expect.element(page.getByRole("radio", { name: "All runs (5)" })).toBeChecked();
	await expect.element(page.getByText("Showing 5 of 5 runs.")).toBeVisible();
	await page.getByRole("radio", { name: "Dry runs (2)" }).click();
	await expect.element(page.getByText("Showing 2 of 2 runs.")).toBeVisible();
	expect(root.querySelectorAll(".rec-run")).toHaveLength(2);
	expect(root.querySelectorAll("tbody tr")).toHaveLength(6);
	await page.getByRole("radio", { name: "Failed runs (1)" }).click();
	expect(root.querySelectorAll(".rec-run")).toHaveLength(1);
	expect(root.querySelector(".rec-run")?.textContent).toContain("The latest bank pull failed.");
	await page.getByRole("radio", { name: "Live runs (3)" }).click();
	expect(root.querySelectorAll(".rec-run")).toHaveLength(3);
	// The last run and the needs-you list don't change with the filter.
	expect(items(root)).toHaveLength(5);
	expect(root.querySelector(".rec-last")?.textContent).toContain("Live run, today, 3:00 AM");
});

/** The mock's snapshot with `count` runs (a minute apart, each with a pull), for a long history. */
const withRuns = (count: number) =>
	changed((s) => {
		const template = s.runs.at(0);
		const pullTemplate = s.pulls.at(0);
		if (template === undefined || pullTemplate === undefined) throw new Error("the mock has runs");
		const runs = Array.from({ length: count }, (_, i) => ({
			...template,
			id: `long-${String(i)}`,
			startedAt: new Date(Date.UTC(2026, 10, 1, 0, 0) + i * 60_000).toISOString(),
		}));
		const pulls = runs.map((r) => ({
			...pullTemplate,
			id: `${r.id}-pull`,
			runId: r.id,
			pulledAt: r.startedAt,
		}));
		return { ...s, runs, pulls };
	});

test("a long history shows the newest 25 runs, and Show more adds 25 more with focus staying on the button", async () => {
	const { root } = await open({}, withRuns(60));
	await ready();
	expect(root.querySelectorAll(".rec-run")).toHaveLength(25);
	expect(root.querySelectorAll("tbody tr")).toHaveLength(25);
	await expect.element(page.getByText("Showing 25 of 60 runs.")).toBeVisible();
	// The Activity list below the history has a Show more of its own; the history's comes first.
	const more = page.getByRole("button", { name: "Show more" }).first();
	await more.click();
	await expect.element(page.getByText("Showing 50 of 60 runs.")).toBeVisible();
	expect(root.querySelectorAll(".rec-run")).toHaveLength(50);
	expect(document.activeElement?.textContent).toBe("Show more");
	await more.click();
	await expect.element(page.getByText("Showing 60 of 60 runs.")).toBeVisible();
	expect(root.querySelectorAll(".rec-run")).toHaveLength(60);
	// Nothing is left to show: the button stays (so focus isn't lost), says why, and does nothing.
	expect(document.activeElement?.textContent).toBe("Show more");
	const last = root.querySelector<HTMLElement>(".rec-history .rec-more button");
	expect(last?.getAttribute("aria-disabled")).toBe("true");
	await expect.element(page.getByText("All runs are shown.")).toBeVisible();
	await more.click({ force: true });
	expect(root.querySelectorAll(".rec-run")).toHaveLength(60);
});

test("changing the filter starts the history over at one page, and a short history has no Show more", async () => {
	const { root } = await open({}, withRuns(60));
	await ready();
	await page.getByRole("button", { name: "Show more" }).first().click();
	await expect.element(page.getByText("Showing 50 of 60 runs.")).toBeVisible();
	await page.getByRole("radio", { name: /^Live runs/ }).click();
	await expect.element(page.getByText("Showing 25 of 60 runs.")).toBeVisible();
	expect(root.querySelectorAll(".rec-run")).toHaveLength(25);
});

test("a short history has no Show more", async () => {
	const { root } = await open();
	await ready();
	await expect.element(page.getByText("Showing 5 of 5 runs.")).toBeVisible();
	expect(root.querySelector(".rec-history .rec-more")).toBeNull();
});

test("a filter with nothing in it says so, and the pulls say so too", async () => {
	const { root } = await open({ scenario: "cleanrun" });
	await ready();
	await page.getByRole("radio", { name: "Dry runs (0)" }).click();
	await expect.element(page.getByText("No runs match this filter.")).toBeVisible();
	await expect.element(page.getByText("No bank pulls in this list.")).toBeVisible();
	expect(root.querySelector("table")).toBeNull();
	// The filter is a radio group: arrow keys move through it.
	await page.getByRole("radio", { name: "Dry runs (0)" }).click();
	await userEvent.keyboard("{ArrowRight}");
	await expect.element(page.getByRole("radio", { name: "Failed runs (0)" })).toBeChecked();
});

// ---------------------------------------------------------------------------------------------------------------
// The buttons

test("Skip this one: the status says it in words, the item is gone, and focus moves to the status box", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: "Skip this one: Thing's manicure, Mon, Nov 23" }).click();
	await expect
		.element(page.getByText("Skipped. It's archived, not deleted, and the item it came from carries on."))
		.toBeVisible();
	expect(labelsOf(root)).toEqual([
		"Gomez's dividends",
		"Cobweb subscription box",
		"Hardware store",
		"Electric company",
	]);
	await expect.element(page.getByText("2 items need you.")).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(statusBox(root));
	expect(statusBox(root).textContent).toContain("Skipped.");
});

test("Still coming: the item leaves Didn't post (its roll starts over) and focus moves to the status box", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: "Still coming: Thing's manicure, Mon, Nov 23" }).click();
	await expect.element(page.getByText("Okay, it's still coming. It will roll forward again.")).toBeVisible();
	expect(labelsOf(root)).not.toContain("Thing's manicure");
	expect(root.querySelector(".rec-group h3")?.textContent).toContain("Didn't post (1)");
	await expect.poll(() => document.activeElement).toBe(statusBox(root));
});

test("Ended: the item is archived, the recurring item ends the day before its Monday, and focus moves to the status box", async () => {
	await page.viewport(1280, 900);
	const source = createMockDataSource({ as: "admin" });
	const root = mount(<ReconcilePage role="admin" source={source} />);
	await ready();
	await page.getByRole("button", { name: "Ended: Thing's manicure, Mon, Nov 23" }).click();
	await expect
		.element(page.getByText(/^Ended\. It's archived, and the item it came from ends here\./))
		.toBeVisible();
	expect(labelsOf(root)).not.toContain("Thing's manicure");
	await expect.poll(() => document.activeElement).toBe(statusBox(root));
	// The occurrence of Mon, Nov 23 is the one that didn't come, so the item's last day is the Sunday before: an
	// off-by-one here would end it on the 23rd (or the 21st) instead.
	const [write, ...rest] = source.reconcileWrites();
	expect(rest).toEqual([]);
	expect(write?.plan.endRecurring).toEqual({ id: "recurring-manicure", on: "2026-11-22" });
	expect(write?.plan.archive).toBe(true);
});

test("the status box and a row show a visible ring when focus lands on them", async () => {
	const { root } = await open();
	await ready();
	for (const el of [statusBox(root), items(root).at(0)]) {
		el?.focus();
		expect(document.activeElement).toBe(el);
		const style = getComputedStyle(el ?? document.body);
		expect(style.outlineStyle).not.toBe("none");
		expect(Number.parseFloat(style.outlineWidth)).toBeGreaterThan(0);
	}
});

test("the last item to go: focus lands on the status box, which says Nothing needs you", async () => {
	const { root } = await open(
		{},
		changed((s) => ({
			...s,
			needsAdmin: { ...s.needsAdmin, didntPost: [], notAtBank: [], amountDiffers: [] },
		})),
	);
	await ready();
	await expect.element(page.getByText("1 item needs you.")).toBeVisible();
	await page.getByRole("button", { name: "Drop this?: Cobweb subscription box, Fri, Nov 20" }).click();
	await page.getByRole("button", { name: "Yes, drop it: Cobweb subscription box, Fri, Nov 20" }).click();
	await expect.element(page.getByText("Dropped. It's archived, not deleted.")).toBeVisible();
	await expect.element(page.getByText("Nothing needs you.")).toBeVisible();
	await expect.poll(() => document.activeElement).toBe(statusBox(root));
});

test("Drop this? asks first: a second explicit choice; No, keep it changes nothing and focus goes back", async () => {
	const { root, source } = await open();
	await ready();
	const drop = page.getByRole("button", { name: "Drop this?: Cobweb subscription box, Fri, Nov 20" });
	await drop.click();
	await expect.element(page.getByText("Drop this? It is archived, not deleted.")).toBeVisible();
	await expect.poll(() => document.activeElement?.textContent).toBe("No, keep it");
	// Nothing has been written yet.
	expect((await source.reconcileSnapshot()).needsAdmin.dropAsks).toHaveLength(1);
	await page.getByRole("button", { name: "No, keep it: Cobweb subscription box, Fri, Nov 20" }).click();
	expect(root.textContent).not.toContain("It is archived, not deleted.");
	await expect
		.poll(() => document.activeElement?.getAttribute("aria-label"))
		.toBe("Drop this?: Cobweb subscription box, Fri, Nov 20");
	expect((await source.reconcileSnapshot()).needsAdmin.dropAsks).toHaveLength(1);
	expect(statusBox(root).textContent).toBe("");
});

test("Drop this? then Yes, drop it: it is archived and gone from the list", async () => {
	const { root, source } = await open();
	await ready();
	await page.getByRole("button", { name: "Drop this?: Cobweb subscription box, Fri, Nov 20" }).click();
	await page.getByRole("button", { name: "Yes, drop it: Cobweb subscription box, Fri, Nov 20" }).click();
	await expect.element(page.getByText("Dropped. It's archived, not deleted.")).toBeVisible();
	expect(labelsOf(root)).not.toContain("Cobweb subscription box");
	expect((await source.reconcileSnapshot()).needsAdmin.dropAsks).toHaveLength(0);
});

test("Yes, drop it refused while the item is still listed: focus goes back to its Drop this? button", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		reconcileAction: () =>
			Promise.resolve({
				kind: "refused" as const,
				message: "That entry is locked, so it can't change here.",
			}),
	}));
	await ready();
	await page.getByRole("button", { name: "Drop this?: Cobweb subscription box, Fri, Nov 20" }).click();
	await page.getByRole("button", { name: "Yes, drop it: Cobweb subscription box, Fri, Nov 20" }).click();
	await expect.element(page.getByText("That entry is locked, so it can't change here.")).toBeVisible();
	expect(labelsOf(root)).toContain("Cobweb subscription box");
	await expect
		.poll(() => document.activeElement?.getAttribute("aria-label"))
		.toBe("Drop this?: Cobweb subscription box, Fri, Nov 20");
});

test("Yes, drop it when the server can't be reached: nothing changes and focus goes back to Drop this?", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		reconcileAction: () => Promise.reject(new DataSourceError("Can't reach the server right now.")),
	}));
	await ready();
	await page.getByRole("button", { name: "Drop this?: Cobweb subscription box, Fri, Nov 20" }).click();
	await page.getByRole("button", { name: "Yes, drop it: Cobweb subscription box, Fri, Nov 20" }).click();
	await expect.element(page.getByText("Nothing changed")).toBeVisible();
	expect(labelsOf(root)).toContain("Cobweb subscription box");
	await expect
		.poll(() => document.activeElement?.getAttribute("aria-label"))
		.toBe("Drop this?: Cobweb subscription box, Fri, Nov 20");
});

test("Yes, drop it refused because the item is gone: focus goes to the status box", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		reconcileAction: () =>
			source
				.reconcileAction({ itemId: "drop-ask:entry-008", action: "drop", requestId: "gone-0001" })
				.then(() => ({
					kind: "refused" as const,
					message: "That item isn't waiting on you any more. Reload the page.",
				})),
	}));
	await ready();
	await page.getByRole("button", { name: "Drop this?: Cobweb subscription box, Fri, Nov 20" }).click();
	await page.getByRole("button", { name: "Yes, drop it: Cobweb subscription box, Fri, Nov 20" }).click();
	await expect
		.element(page.getByText("That item isn't waiting on you any more. Reload the page."))
		.toBeVisible();
	expect(labelsOf(root)).not.toContain("Cobweb subscription box");
	await expect.poll(() => document.activeElement).toBe(statusBox(root));
});

test("in flight: the status says Saving… and presses on the row are ignored until the answer", async () => {
	let release: () => void = () => undefined;
	const { root, source } = await open({}, (inner) => ({
		...inner,
		reconcileAction: (request) =>
			new Promise((resolve) => {
				release = () => {
					resolve(inner.reconcileAction(request));
				};
			}),
	}));
	await ready();
	const spy = vi.spyOn(source, "reconcileAction");
	await page.getByRole("button", { name: "Skip this one: Thing's manicure, Mon, Nov 23" }).click();
	await expect.element(page.getByText("Saving…").first()).toBeVisible();
	const row = items(root).at(0);
	expect(row?.querySelectorAll("button[aria-disabled=true]")).toHaveLength(3);
	await page.getByRole("button", { name: "Ended: Thing's manicure, Mon, Nov 23" }).click({ force: true });
	expect(spy).toHaveBeenCalledTimes(1);
	release();
	await expect.element(page.getByText(/^Skipped\./)).toBeVisible();
});

test("refused: the words say why, in a caution box, and the list is read again", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		reconcileAction: () =>
			Promise.resolve({
				kind: "refused" as const,
				message: "That item isn't waiting on you any more. Reload the page.",
			}),
	}));
	await ready();
	await page.getByRole("button", { name: "Skip this one: Thing's manicure, Mon, Nov 23" }).click();
	await expect
		.element(page.getByText("That item isn't waiting on you any more. Reload the page."))
		.toBeVisible();
	expect(statusBox(root).querySelector(".hb-banner--caution")).not.toBeNull();
	// It is still there (the mock didn't change it), and its buttons work again.
	expect(labelsOf(root)).toContain("Thing's manicure");
	await expect
		.element(page.getByRole("button", { name: "Skip this one: Thing's manicure, Mon, Nov 23" }))
		.not.toHaveAttribute("aria-disabled", "true");
});

test("can't reach the server: nothing changes, the words say so, and a retry of the same press writes once", async () => {
	let attempts = 0;
	const ids: string[] = [];
	const { root, source } = await open({}, (inner) => ({
		...inner,
		reconcileAction: (request) => {
			attempts += 1;
			ids.push(request.requestId);
			return attempts === 1
				? Promise.reject(new DataSourceError("Can't reach the server right now."))
				: inner.reconcileAction(request);
		},
	}));
	await ready();
	const skip = page.getByRole("button", { name: "Skip this one: Thing's manicure, Mon, Nov 23" });
	await skip.click();
	await expect.element(page.getByText("Nothing changed")).toBeVisible();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	expect(statusBox(root).querySelector(".hb-banner--bad")).not.toBeNull();
	expect(labelsOf(root)).toContain("Thing's manicure");
	await skip.click();
	await expect.element(page.getByText(/^Skipped\./)).toBeVisible();
	expect(ids[1]).toBe(ids[0]);
	expect((await source.reconcileSnapshot()).needsAdmin.didntPost).toHaveLength(1);
});

test("the button worked but the list can't be read again: it says so and offers Try again", async () => {
	let reads = 0;
	const { root } = await open({}, (inner) => ({
		...inner,
		reconcileSnapshot: () => {
			reads += 1;
			return reads === 2 ? Promise.reject(new DataSourceError("Offline.")) : inner.reconcileSnapshot();
		},
	}));
	await ready();
	await page.getByRole("button", { name: "Skip this one: Thing's manicure, Mon, Nov 23" }).click();
	await expect.element(page.getByText("Couldn't update the list")).toBeVisible();
	expect(statusBox(root).textContent).toContain("The list below may be out of date.");
	expect(labelsOf(root)).toContain("Thing's manicure");
	await page.getByRole("button", { name: "Try again" }).click();
	await expect.poll(() => labelsOf(root)).not.toContain("Thing's manicure");
	expect(root.textContent).not.toContain("Couldn't update the list");
});

test("a Member who somehow gets the page's data is refused by the source, and the page shows the error", async () => {
	await page.viewport(1280, 900);
	const source = createMockDataSource({ as: "member" });
	mount(<ReconcilePage role="admin" source={source} />);
	await expect.element(page.getByText("Couldn't load the page")).toBeVisible();
	await expect.element(page.getByText("Only the admin can use the Reconcile page.")).toBeVisible();
});

test("keyboard only: Tab reaches the filter, every button and Show more in reading order, and nothing hidden is reachable", async () => {
	const { root } = await open();
	await ready();
	const tabbable = (): string[] =>
		[...root.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, [tabindex]")]
			.filter((el) => el.tabIndex >= 0 && el.checkVisibility({ checkVisibilityCSS: true }))
			.map(
				(el) =>
					el.getAttribute("aria-label") ??
					(el instanceof HTMLInputElement ? el.labels?.[0]?.textContent : el.textContent)?.trim() ??
					el.tagName,
			);
	const order = tabbable();
	// The five groups' buttons, the filter's radios (one stop: arrow keys move inside), then the pulls table's region.
	expect(order.some((name) => name.startsWith("Back to"))).toBe(false);
	const buttons = order.filter((name) => /^(Still coming|Skip this one|Ended|Drop this\?):/.test(name));
	expect(buttons).toEqual([
		"Still coming: Thing's manicure, Mon, Nov 23",
		"Skip this one: Thing's manicure, Mon, Nov 23",
		"Ended: Thing's manicure, Mon, Nov 23",
		"Still coming: Gomez's dividends, Wed, Nov 25",
		"Skip this one: Gomez's dividends, Wed, Nov 25",
		"Ended: Gomez's dividends, Wed, Nov 25",
		"Drop this?: Cobweb subscription box, Fri, Nov 20",
	]);
	const at = (needle: RegExp) => order.findIndex((name) => needle.test(name));
	expect(at(/^Still coming: Thing/)).toBeGreaterThan(0);
	expect(at(/^Drop this\?:/)).toBeGreaterThan(at(/^Ended: Gomez/));
	// Reading order: the groups of "Needs you", then the history (the filter), then the pulls table.
	expect(at(/^All runs/)).toBeGreaterThan(at(/^Drop this\?:/));
	// Nothing on the way is a hidden or negative tab stop, and no item row but the items' own buttons takes a Tab.
	for (const li of items(root)) expect(li.tabIndex).toBe(-1);
});

test("every button, radio and link on the page is a 44px target, with the drop question open too", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: /^Drop this\?: Cobweb/ }).click();
	await expect.element(page.getByRole("button", { name: /^Yes, drop it/ })).toBeVisible();
	const small = [...root.querySelectorAll<HTMLElement>("a[href], button, input[type='radio'], .hb-choice")]
		.filter((el) => el.checkVisibility({ checkVisibilityCSS: true }))
		.map((el) => ({ el, box: el.getBoundingClientRect() }))
		.filter(({ box }) => box.width < 44 || box.height < 44)
		.map(({ el, box }) => `${el.textContent.trim().slice(0, 30)} ${String(box.width)}x${String(box.height)}`);
	expect(small).toEqual([]);
});

test("with text at 200% nothing scrolls sideways and the history table scrolls inside its own region", async () => {
	const { root } = await open();
	await ready();
	document.documentElement.style.setProperty("font-size", "32px", "important");
	try {
		await expect
			.poll(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
			.toBe(true);
		// The pulls table has its own focusable region, so a wide table never pushes the page.
		const region = root.querySelector<HTMLElement>(".rec-table-wrap");
		expect(region?.tabIndex).toBe(0);
		expect(region?.getAttribute("role")).toBe("region");
	} finally {
		document.documentElement.style.removeProperty("font-size");
	}
});

test("on a phone (402px at 200% text, 320px at 300%) a failed pull, the buttons and the opened history stay readable: no sideways scroll, 44px targets", async () => {
	for (const [width, fontPx] of [
		[402, 32],
		[320, 48],
	] as const) {
		await page.viewport(width, 874);
		const source = createMockDataSource({ as: "admin", scenario: "failedpull" });
		const root = mount(<ReconcilePage role="admin" source={source} />);
		await ready();
		document.documentElement.style.setProperty("font-size", `${String(fontPx)}px`, "important");
		try {
			await expect
				.poll(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
				.toBe(true);
			// The failure is in words in the Last run card and marked with the alert icon in the history.
			expect(root.querySelector(".rec-last")?.textContent).toContain("The latest bank pull failed.");
			root.querySelector<HTMLElement>("details.rec-history summary")?.click();
			await expect.element(page.getByRole("radio", { name: /^Failed runs/ })).toBeVisible();
			expect(root.querySelector(".rec-run-failed .hb-icon")).not.toBeNull();
			const small = [...root.querySelectorAll<HTMLElement>("button, input[type='radio'], .hb-choice")]
				.filter((el) => el.checkVisibility({ checkVisibilityCSS: true }))
				.filter((el) => el.getBoundingClientRect().height < 44)
				.map((el) => el.textContent.trim());
			expect(small).toEqual([]);
		} finally {
			document.documentElement.style.removeProperty("font-size");
			root.remove();
		}
	}
});

// ---------------------------------------------------------------------------------------------------------------
// Pull now

const pullButton = () => page.getByRole("button", { name: /^Pull now/ });

test("Pull now: in live the button says so, a press says it pulled and saved, and the page is read again", async () => {
	const { root, source } = await open();
	await ready();
	const reads = vi.spyOn(source, "reconcileSnapshot");
	const pull = vi.spyOn(source, "pullNow");
	await page.getByRole("button", { name: "Pull now", exact: true }).click();
	await expect.element(page.getByText(/^Pulled and saved\./)).toBeVisible();
	expect(pull).toHaveBeenCalledTimes(1);
	expect(reads).toHaveBeenCalledTimes(1);
	expect(pullStatusBox(root).querySelector(".hb-banner--good")).not.toBeNull();
	await expect.poll(() => document.activeElement).toBe(pullStatusBox(root));
});

test("Pull now: in dry-run the button and the answer both say dry run, so it is never mistaken for a live pull", async () => {
	const { root } = await open({}, (source) => ({
		...changed((s) => ({ ...s, mode: "dry-run" }))(source),
		pullNow: () =>
			Promise.resolve({
				kind: "done" as const,
				mode: "dry-run" as const,
				message: pullNowDoneWords("dry-run", "Checked 3 bank lines."),
			}),
	}));
	await ready();
	await page.getByRole("button", { name: "Pull now (dry run)" }).click();
	await expect.element(page.getByText(/^Dry run done: nothing was added/)).toBeVisible();
	expect(pullStatusBox(root).querySelector(".hb-banner--good")).not.toBeNull();
});

test("Pull now: with pulls off the button says why it can't work, and a press does nothing", async () => {
	const { root, source } = await open(
		{},
		changed((s) => ({ ...s, mode: "off" })),
	);
	await ready();
	const pull = vi.spyOn(source, "pullNow");
	const button = pullButton();
	await expect.element(button).toHaveAttribute("aria-disabled", "true");
	await expect.element(page.getByText("Pulls are off in Settings.")).toBeVisible();
	await button.click({ force: true });
	expect(pull).not.toHaveBeenCalled();
	expect(pullStatusBox(root).textContent).toBe("");
});

test("Pull now: in flight the status says Pulling the bank…, the buttons are busy, and a second press is ignored", async () => {
	let release: () => void = () => undefined;
	const { root, source } = await open({}, (inner) => ({
		...inner,
		pullNow: () =>
			new Promise((resolve) => {
				release = () => {
					resolve(inner.pullNow());
				};
			}),
	}));
	await ready();
	const pull = vi.spyOn(source, "pullNow");
	await page.getByRole("button", { name: "Pull now", exact: true }).click();
	await expect.element(page.getByText("Pulling the bank…")).toBeVisible();
	await expect.element(pullButton()).toHaveAttribute("aria-disabled", "true");
	expect(items(root).at(0)?.querySelectorAll("button[aria-disabled=true]")).toHaveLength(3);
	await pullButton().click({ force: true });
	expect(pull).toHaveBeenCalledTimes(1);
	release();
	await expect.element(page.getByText(/^Pulled and saved\./)).toBeVisible();
	await expect.element(pullButton()).not.toHaveAttribute("aria-disabled", "true");
});

test("Pull now: a refusal is a caution in words", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		pullNow: () =>
			Promise.resolve({
				kind: "refused" as const,
				reason: "busy" as const,
				message: "A pull started less than a minute ago, so this one didn't start.",
			}),
	}));
	await ready();
	await page.getByRole("button", { name: "Pull now", exact: true }).click();
	await expect.element(page.getByText(/^A pull started less than a minute ago/)).toBeVisible();
	expect(pullStatusBox(root).querySelector(".hb-banner--caution")).not.toBeNull();
});

test("Pull now: a failed pull says in words that nothing changed, in a red box", async () => {
	const { root } = await open({}, (source) => ({
		...source,
		pullNow: () =>
			Promise.resolve({ kind: "failed" as const, message: "The bank didn't answer, so nothing changed." }),
	}));
	await ready();
	await page.getByRole("button", { name: "Pull now", exact: true }).click();
	await expect.element(page.getByText("The bank didn't answer, so nothing changed.")).toBeVisible();
	expect(pullStatusBox(root).querySelector(".hb-banner--bad")).not.toBeNull();
	expect(statusBox(root).textContent).toBe("");
});

test("Pull now: when the server can't be reached nothing changed, and the button works again", async () => {
	await open({}, (source) => ({
		...source,
		pullNow: () => Promise.reject(new DataSourceError("Can't reach the server right now.")),
	}));
	await ready();
	await page.getByRole("button", { name: "Pull now", exact: true }).click();
	await expect.element(page.getByText("Nothing changed")).toBeVisible();
	await expect.element(page.getByText("Can't reach the server right now.")).toBeVisible();
	await expect.element(pullButton()).not.toHaveAttribute("aria-disabled", "true");
});

test("on a phone the last run and Pull now lead, and the history is one closed disclosure that opens on a press; from 40rem it is a card with a heading", async () => {
	await page.viewport(402, 874);
	const source = createMockDataSource({ as: "admin", scenario: "failedpull" });
	const root = mount(<ReconcilePage role="admin" source={source} />);
	await ready();
	const fold = root.querySelector<HTMLDetailsElement>("details.rec-history");
	if (fold === null) throw new Error("no history disclosure");
	expect(fold.open).toBe(false);
	expect(root.querySelector("section.rec-history")).toBeNull();
	// The last run (with its failure) and Pull now come before the history and are in view without opening it.
	const order = [".rec-mode", ".rec-last", "details.rec-history"].map(
		(sel) => root.querySelector(sel)?.getBoundingClientRect().top ?? -1,
	);
	expect(order[0]).toBeLessThan(order[1] ?? 0);
	expect(order[1]).toBeLessThan(order[2] ?? 0);
	expect(root.querySelector(".rec-last")?.textContent).toContain("The latest bank pull failed.");
	// The summary is a 44px target and says what is inside.
	const summary = fold.querySelector("summary");
	expect(summary?.textContent).toContain("History");
	expect(summary?.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
	await page.getByText(/^History: every run/).click();
	expect(fold.open).toBe(true);
	await expect.element(page.getByText("The latest bank pull failed.", { exact: true }).last()).toBeVisible();
	root.remove();
	await page.viewport(1280, 900);
	const wide = mount(<ReconcilePage role="admin" source={createMockDataSource({ as: "admin" })} />);
	await ready();
	expect(wide.querySelector("details.rec-history")).toBeNull();
	await expect.element(page.getByRole("heading", { level: 2, name: "History" })).toBeVisible();
});

test("the history folds below 40rem and is a card from it (639px against 640px)", async () => {
	for (const [width, folded] of [
		[639, true],
		[640, false],
	] as const) {
		await page.viewport(width, 900);
		const root = mount(<ReconcilePage role="admin" source={createMockDataSource({ as: "admin" })} />);
		await ready();
		expect(root.querySelector("details.rec-history") !== null).toBe(folded);
		root.remove();
	}
});

test("the folded history says '1 run' for one run and keeps the Bank pulls heading in a group named History", async () => {
	await page.viewport(402, 874);
	const root = mount(
		<ReconcilePage
			role="admin"
			source={changed((s) => ({ ...s, runs: s.runs.slice(0, 1) }))(createMockDataSource({ as: "admin" }))}
		/>,
	);
	await ready();
	expect(root.querySelector("details.rec-history summary")?.textContent).toContain("(1 run)");
	expect(root.querySelector("details.rec-history [role=group][aria-label=History] h3")?.textContent).toBe(
		"Bank pulls",
	);
});

test("Pull now: the answer sits right under the button on a phone, 402px and 320px, and the page doesn't scroll sideways", async () => {
	for (const width of [402, 320]) {
		await page.viewport(width, 874);
		const source = createMockDataSource({ as: "admin", scenario: "failedpull" });
		const root = mount(<ReconcilePage role="admin" source={source} />);
		await ready();
		const button = root.querySelector<HTMLElement>(".rec-mode .hb-button");
		if (button === null) throw new Error("no Pull now button");
		// A full-width target of at least 44px, on a line of its own.
		const box = button.getBoundingClientRect();
		expect(box.height).toBeGreaterThanOrEqual(44);
		expect(box.width).toBeGreaterThan(width * 0.8);
		await page.getByRole("button", { name: "Pull now", exact: true }).click();
		await expect.element(page.getByText(/^Pulled and saved\./)).toBeVisible();
		const answer = pullStatusBox(root).getBoundingClientRect();
		// Under the button and above the Last run card: not a screen away in Needs you.
		expect(answer.top).toBeGreaterThanOrEqual(box.bottom);
		expect(answer.top - box.bottom).toBeLessThan(24);
		expect(root.querySelector(".rec-last")?.getBoundingClientRect().top).toBeGreaterThanOrEqual(
			answer.bottom,
		);
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
		root.remove();
	}
});

test("Pull now: pressing an item's button clears the pull answer, and Pull now clears the item's answer", async () => {
	const { root } = await open();
	await ready();
	await page.getByRole("button", { name: "Pull now", exact: true }).click();
	await expect.element(page.getByText(/^Pulled and saved\./)).toBeVisible();
	await page.getByRole("button", { name: /^Skip this one: Thing/ }).click();
	await expect.poll(() => statusBox(root).textContent).not.toBe("");
	expect(pullStatusBox(root).textContent).toBe("");
	await page.getByRole("button", { name: "Pull now", exact: true }).click();
	await expect.element(page.getByText(/^Pulled and saved\./)).toBeVisible();
	expect(statusBox(root).textContent).toBe("");
});

test("Pull now: a Member's source refuses with 403, and the Member never sees the button", async () => {
	await page.viewport(1280, 900);
	const member = createMockDataSource({ as: "member" });
	await expect(member.pullNow()).rejects.toMatchObject({ status: 403 });
	const root = mount(<ReconcilePage role="member" source={member} />);
	expect(root.textContent).not.toContain("Pull now");
});
