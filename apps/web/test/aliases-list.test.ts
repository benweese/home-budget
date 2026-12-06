import { aliasesPage, type AliasesSnapshot } from "@home-budget/core";
import { aliasesSnapshot } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import { aliasesList } from "../src/pages/aliases/aliases-list.ts";

const withProblems = (): AliasesSnapshot => aliasesSnapshot("problems");
const plain = (): AliasesSnapshot => aliasesSnapshot("list");
const empty = (): AliasesSnapshot => aliasesSnapshot("empty");

describe("the list the page draws", () => {
	it("shows every row and core's count under Show: All", () => {
		const snapshot = plain();
		const page = aliasesPage(snapshot, "");
		const list = aliasesList(page, "all", snapshot.aliases.length);
		expect(list.kind).toBe("rows");
		expect(list.rows).toBe(page.rows);
		expect(list.countText).toBe("7 aliases.");
	});

	it("narrows to the rows that need fixing under Show: Needs fixing, and says how many of the whole list", () => {
		const snapshot = withProblems();
		const page = aliasesPage(snapshot, "");
		const list = aliasesList(page, "fixing", snapshot.aliases.length);
		expect(list.kind).toBe("rows");
		expect(list.rows).toHaveLength(3);
		expect(list.rows.every((row) => row.problems.length > 0)).toBe(true);
		expect(list.countText).toBe("Showing 3 of 10.");
		// The whole-list line is core's and never narrowed.
		expect(page.problemText).toBe("3 need fixing.");
	});

	it("keeps a search and Show: Needs fixing together", () => {
		const snapshot = withProblems();
		const page = aliasesPage(snapshot, "cobweb");
		const list = aliasesList(page, "fixing", snapshot.aliases.length);
		expect(list.rows.length).toBeLessThanOrEqual(page.rows.length);
		expect(list.rows.every((row) => row.problems.length > 0)).toBe(true);
	});

	it("says none of them need fixing when the table is fine, not that the search found nothing", () => {
		const snapshot = plain();
		const list = aliasesList(aliasesPage(snapshot, ""), "fixing", snapshot.aliases.length);
		expect(list).toMatchObject({ kind: "none-fixing", rows: [], countText: "Showing 0 of 7." });
	});

	it("tells an empty table from a search that finds nothing, whatever Show says", () => {
		const none = empty();
		expect(aliasesList(aliasesPage(none, ""), "fixing", 0).kind).toBe("empty");
		const snapshot = plain();
		const hidden = aliasesList(aliasesPage(snapshot, "zzzz"), "fixing", snapshot.aliases.length);
		expect(hidden.kind).toBe("no-match");
		expect(hidden.rows).toHaveLength(0);
	});
});
