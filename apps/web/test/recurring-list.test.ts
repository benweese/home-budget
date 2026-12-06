import { recurringPage, recurringSummary } from "@home-budget/core";
import { recurringSnapshot } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { recurringList } from "../src/pages/recurring/recurring-list.ts";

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
		expect(list.groups.map((g) => g.rows.length)).toEqual([4, 2, 1]);
		expect(list.rowCount).toBe(7);
		expect(list.countText).toBe(page.countText);
		expect(list.groups.at(0)?.rows.map((r) => r.name)).toEqual([
			"Mortgage set-aside",
			"Thing's manicure",
			"Electric (Fester's light bulbs)",
			"Crypt insurance",
		]);
	});

	it("narrows to the rows that need fixing and says how many of the table", () => {
		const { list, page } = listFor("problems", "fixing");
		expect(list.kind).toBe("rows");
		expect(list.rowCount).toBe(3);
		expect(list.countText).toBe("Showing 3 of 10.");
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

	it("shows only the ended group under Show: Ended, and none-ended when nothing has ended", () => {
		const ended = listFor("history", "ended", { showEnded: true });
		expect(ended.list.groups.map((g) => g.group.id)).toEqual(["ended"]);
		expect(ended.list.countText).toBe("Showing 1 of 8.");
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
