import { recurringPage, recurringSummary, recurringUpcoming } from "@home-budget/core";
import { recurringSnapshot } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { firstLineKeys, recurringList } from "../src/pages/recurring/recurring-list.ts";

const listFor = (
	scenario: Parameters<typeof recurringSnapshot>[0],
	show: "all" | "fixing" | "ended",
	options: { filter?: string; showEnded?: boolean } = {},
) => {
	const snapshot = recurringSnapshot(scenario);
	const page = recurringPage(snapshot, options);
	return { page, list: recurringList(page, recurringSummary(snapshot), show, snapshot.items.length) };
};

describe("the grouped list the page draws", () => {
	it("files every row under core's groups, in core's order, and says core's count under Show: All", () => {
		const { list, page } = listFor("list", "all");
		expect(list.kind).toBe("rows");
		expect(list.groups.map((g) => g.group.heading)).toEqual(["Money out", "Money in", "Transfers"]);
		expect(list.groups.map((g) => g.rows.length)).toEqual([5, 2, 1]);
		expect(list.rowCount).toBe(8);
		expect(list.countText).toBe(page.countText);
		expect(list.groups.at(0)?.rows.map((r) => r.name)).toEqual([
			"Mortgage set-aside",
			"Thing's manicure",
			"Electric (Fester's light bulbs)",
			"Crypt insurance",
			"Gargoyle Gazette",
		]);
	});

	it("narrows to the rows that need fixing and says how many of the table", () => {
		const { list, page } = listFor("problems", "fixing");
		expect(list.kind).toBe("rows");
		expect(list.rowCount).toBe(3);
		// The same base as "10 items.": the open items. The ended "Old gym" is drawn too (it has a problem) but isn't one of them.
		expect(list.countText).toBe("Showing 2 of 10.");
		expect(listFor("problems", "all").list.countText).toBe("10 items.");
		// The whole-table line is core's and never narrowed.
		expect(page.problemText).toBe("3 need fixing.");
		// A group keeps its whole-table count and total, whatever rows are drawn.
		expect(list.groups.every((g) => g.rows.length <= g.group.ids.length)).toBe(true);
	});

	it("says none-fixing when the search finds rows and none needs fixing", () => {
		const { list } = listFor("list", "fixing", { filter: "crypt" });
		expect(list.kind).toBe("none-fixing");
		expect(list.searching).toBe(true);
		expect(list.rowCount).toBe(0);
	});

	it("counts against the open items, so hidden ended items don't make a count that disagrees with All", () => {
		const all = listFor("history", "all");
		expect(all.list.countText).toBe("8 items.");
		const fixing = listFor("history", "fixing");
		expect(fixing.list.countText).toBe("Showing 0 of 8.");
		expect(fixing.page.rows).toHaveLength(8);
	});

	it("is not searching when only the ended items are hidden (Show: Needs fixing, no words)", () => {
		const { list } = listFor("history", "fixing");
		expect(list.kind).toBe("none-fixing");
		expect(list.searching).toBe(false);
		// ... and is searching once words leave out some of the open items
		const words = listFor("history", "fixing", { filter: "crypt" });
		expect(words.list.kind).toBe("none-fixing");
		expect(words.list.searching).toBe(true);
	});

	it("is searching under Show: Ended when the words leave out an ended item", () => {
		const shown = listFor("history", "ended", { showEnded: true });
		expect(shown.list.searching).toBe(false);
		const narrowed = listFor("history", "ended", { showEnded: true, filter: "zzzz" });
		expect(narrowed.list.kind).toBe("no-match");
		expect(narrowed.list.searching).toBe(true);
	});

	it("shows only the ended group under Show: Ended, and none-ended when nothing has ended", () => {
		const ended = listFor("history", "ended", { showEnded: true });
		expect(ended.list.groups.map((g) => g.group.id)).toEqual(["ended"]);
		// Against the ended items, not the whole table.
		expect(ended.list.countText).toBe("Showing 1 of 1 ended item.");
		const none = listFor("list", "ended", { showEnded: true });
		expect(none.list.kind).toBe("none-ended");
		expect(none.list.searching).toBe(false);
	});

	it("is empty with no items, and no-match when a search hides every row", () => {
		expect(listFor("empty", "all").list.kind).toBe("empty");
		const none = listFor("list", "all", { filter: "zzzz" });
		expect(none.list.kind).toBe("no-match");
		expect(none.list.searching).toBe(true);
		expect(none.list.groups).toEqual([]);
	});

	it("carries core's filing, so a row's next day is read from it", () => {
		const { list } = listFor("list", "all");
		const row = list.groups.at(0)?.rows.at(0);
		expect(row === undefined ? undefined : list.summary.items[row.id]?.nextText).toBe("Dec 4, tomorrow");
	});
});

describe("which upcoming line takes an item's focus mark", () => {
	it("is the first line of each item, in the order drawn, so a returning focus lands on one Edit button", () => {
		const upcoming = recurringUpcoming(recurringSnapshot());
		const marked = firstLineKeys(upcoming);
		const lines = upcoming.groups.flatMap((g) => g.lines);
		// The weekly allowance falls several times in 30 days: only its first line is marked.
		const allowance = lines.filter((l) => l.name === "Pugsley's allowance");
		expect(allowance.length).toBeGreaterThan(2);
		expect(allowance.map((l) => marked.has(l.key))).toEqual(allowance.map((_, i) => i === 0));
		// One mark for each item that falls at all.
		expect(marked.size).toBe(new Set(lines.map((l) => l.id)).size);
	});

	it("is empty when nothing falls", () => {
		expect(firstLineKeys(recurringUpcoming(recurringSnapshot("empty"))).size).toBe(0);
	});
});
