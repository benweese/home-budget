import { aliasesPage, type AliasesSnapshot } from "@home-budget/core";
import { aliasesSnapshot } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import {
	aliasesList,
	coversList,
	editorFocusTarget,
	editorOpen,
	tryStartsOpen,
} from "../src/pages/aliases/aliases-list.ts";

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
		expect(list.rows.map((row) => row.match)).toEqual(["Cobweb"]);
		expect(list.countText).toBe("Showing 1 of 10.");
		expect(list.searching).toBe(true);
		// A search that keeps more rows than the ones that need fixing: only those are left.
		const ravens = aliasesList(aliasesPage(snapshot, "ravens"), "fixing", snapshot.aliases.length);
		expect(ravens.rows.map((row) => row.match)).toEqual(["ravens roost"]);
		expect(aliasesPage(snapshot, "ravens").rows.map((row) => row.match)).toEqual([
			"ravens roost",
			"Ravens Roost",
		]);
	});

	it("says none of them need fixing when the table is fine, not that the search found nothing", () => {
		const snapshot = plain();
		const list = aliasesList(aliasesPage(snapshot, ""), "fixing", snapshot.aliases.length);
		expect(list).toMatchObject({
			kind: "none-fixing",
			rows: [],
			countText: "Showing 0 of 7.",
			searching: false,
		});
	});

	it("knows when a search narrows the list, so 'nothing needs fixing' can say it is about the ones that match", () => {
		const snapshot = plain();
		const list = aliasesList(aliasesPage(snapshot, "fuel"), "fixing", snapshot.aliases.length);
		expect(list).toMatchObject({ kind: "none-fixing", rows: [], searching: true });
		// A search that keeps every row narrows nothing.
		const all = aliasesList(aliasesPage(snapshot, ""), "all", snapshot.aliases.length);
		expect(all.searching).toBe(false);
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

describe("where the editor goes (F62, R46)", () => {
	const none = { editing: undefined, ask: undefined, merging: undefined, mergeAsk: undefined };

	it("is open for a form, a question, the merge panel or the merge question, and closed for none of them", () => {
		expect(editorOpen(none)).toBe(false);
		expect(editorOpen({ ...none, editing: { kind: "new" } })).toBe(true);
		expect(editorOpen({ ...none, editing: { kind: "edit", id: "a-1" } })).toBe(true);
		expect(editorOpen({ ...none, ask: {} })).toBe(true);
		expect(editorOpen({ ...none, merging: {} })).toBe(true);
		expect(editorOpen({ ...none, mergeAsk: {} })).toBe(true);
	});

	it("covers the list only on a phone and only while an editor is open", () => {
		expect(coversList(false, true)).toBe(true);
		expect(coversList(false, false)).toBe(false);
		// From 56rem the editor sits beside or under the table and the list stays.
		expect(coversList(true, true)).toBe(false);
		expect(coversList(true, false)).toBe(false);
	});

	it("sends focus to the question first, then the merge panel, then the form, always to a heading or the question itself", () => {
		expect(editorFocusTarget(none)).toBeUndefined();
		expect(editorFocusTarget({ ...none, editing: { kind: "new" } })).toBe("form-heading");
		expect(editorFocusTarget({ ...none, merging: {} })).toBe("merge-heading");
		expect(editorFocusTarget({ ...none, ask: {} })).toBe("ask");
		expect(editorFocusTarget({ ...none, mergeAsk: {} })).toBe("ask");
		// The question wins over the panel it came from.
		expect(editorFocusTarget({ ...none, editing: { kind: "new" }, ask: {} })).toBe("ask");
		expect(editorFocusTarget({ ...none, merging: {}, mergeAsk: {} })).toBe("ask");
		expect(editorFocusTarget({ ...none, merging: {}, editing: { kind: "new" } })).toBe("merge-heading");
	});

	it("has the Try a bank line fold open only when something was typed or answered", () => {
		expect(tryStartsOpen("", false)).toBe(false);
		expect(tryStartsOpen("Purchase 12/01", false)).toBe(true);
		expect(tryStartsOpen("", true)).toBe(true);
	});
});
