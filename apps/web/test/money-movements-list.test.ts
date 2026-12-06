import { movementsPage, type MovementRowView, type MovementsSnapshot } from "@home-budget/core";
import { movementsSnapshot } from "@home-budget/mocks";
import { describe, expect, it } from "vitest";
import {
	movementFacts,
	movementsList,
	outCell,
	outSideOf,
	personFact,
} from "../src/pages/money-movements/money-movements-list.ts";

const withProblems = (): MovementsSnapshot => movementsSnapshot("problems");
const plain = (): MovementsSnapshot => movementsSnapshot("list");
const empty = (): MovementsSnapshot => movementsSnapshot("empty");

describe("the list the page draws", () => {
	it("shows every row and core's count under Show: All", () => {
		const snapshot = plain();
		const page = movementsPage(snapshot, "");
		const list = movementsList(page, "all", snapshot.movements.length);
		expect(list.kind).toBe("rows");
		expect(list.rows).toBe(page.rows);
		expect(list.countText).toBe("7 money movements.");
		expect(list.searching).toBe(false);
	});

	it("narrows to the rows that need fixing under Show: Needs fixing, and says how many of the whole list", () => {
		const snapshot = withProblems();
		const page = movementsPage(snapshot, "");
		const list = movementsList(page, "fixing", snapshot.movements.length);
		expect(list.kind).toBe("rows");
		expect(list.rows).toHaveLength(3);
		expect(list.rows.every((row) => row.problems.length > 0)).toBe(true);
		expect(list.countText).toBe("Showing 3 of 10.");
		// The whole-list line is core's and never narrowed.
		expect(page.problemText).toBe("3 need fixing.");
	});

	it("keeps a search and Show: Needs fixing together", () => {
		const snapshot = withProblems();
		const page = movementsPage(snapshot, "trust");
		const list = movementsList(page, "fixing", snapshot.movements.length);
		expect(list.rows.map((row) => row.match)).toEqual(["To Trust"]);
		expect(list.countText).toBe("Showing 1 of 10.");
		expect(list.searching).toBe(true);
		// The search keeps more rows than the ones that need fixing: only those are left.
		expect(page.rows.map((row) => row.match)).toEqual(["from trust", "To Trust", "to trust"]);
	});

	it("says none of them need fixing when the table is fine, not that the search found nothing", () => {
		const snapshot = plain();
		const list = movementsList(movementsPage(snapshot, ""), "fixing", snapshot.movements.length);
		expect(list).toMatchObject({
			kind: "none-fixing",
			rows: [],
			countText: "Showing 0 of 7.",
			searching: false,
		});
	});

	it("knows when a search narrows the list, so 'nothing needs fixing' can say it is about the ones that match", () => {
		const snapshot = plain();
		const list = movementsList(movementsPage(snapshot, "trust"), "fixing", snapshot.movements.length);
		expect(list).toMatchObject({ kind: "none-fixing", rows: [], searching: true });
	});

	it("tells an empty table from a search that finds nothing, whatever Show says", () => {
		const none = empty();
		expect(movementsList(movementsPage(none, ""), "fixing", 0).kind).toBe("empty");
		const snapshot = plain();
		const hidden = movementsList(movementsPage(snapshot, "zzzz"), "fixing", snapshot.movements.length);
		expect(hidden.kind).toBe("no-match");
		expect(hidden.rows).toHaveLength(0);
	});
});

const row = (over: Partial<MovementRowView>): MovementRowView => ({
	id: "m-1",
	match: "to trust",
	moneyInLabel: "Not used",
	moneyOutLabel: "Hobby transfer",
	personLabel: "",
	allowance: false,
	problems: [],
	catchesText: "",
	...over,
});

describe("a row's facts", () => {
	it("reads 'In: <side> · Out: <side>'", () => {
		expect(movementFacts(row({}))).toBe("In: Not used · Out: Hobby transfer");
		expect(movementFacts(row({ moneyInLabel: "Savings in", moneyOutLabel: "Savings out" }))).toBe(
			"In: Savings in · Out: Savings out",
		);
	});

	it("names the person an allowance is for", () => {
		const allowance = row({ moneyOutLabel: "Allowance", allowance: true, personLabel: "Pugsley" });
		expect(outSideOf(allowance)).toBe("Allowance for Pugsley");
		expect(movementFacts(allowance)).toBe("In: Not used · Out: Allowance for Pugsley");
	});

	it("says just 'Allowance' while no person is named, and names no person for another kind", () => {
		expect(outSideOf(row({ moneyOutLabel: "Allowance", allowance: true }))).toBe("Allowance");
		expect(outSideOf(row({ personLabel: "Pugsley" }))).toBe("Hobby transfer");
	});

	it("does not call an allowance on the IN side an out-going allowance, and still shows the person", () => {
		const inSide = row({
			moneyInLabel: "Allowance",
			moneyOutLabel: "Savings out",
			allowance: true,
			personLabel: "Pugsley",
		});
		expect(outSideOf(inSide)).toBe("Savings out");
		expect(personFact(inSide)).toBe("For: Pugsley");
		expect(movementFacts(inSide)).toBe("In: Allowance · Out: Savings out · For: Pugsley");
	});

	it("shows a person on a row that has no allowance, so a row that needs fixing says who it names", () => {
		const stray = row({ personLabel: "Pugsley" });
		expect(personFact(stray)).toBe("For: Pugsley");
		expect(outCell(stray)).toBe("Hobby transfer · For: Pugsley");
		expect(movementFacts(stray)).toBe("In: Not used · Out: Hobby transfer · For: Pugsley");
	});

	it("says the person once for an out-going allowance", () => {
		const allowance = row({ moneyOutLabel: "Allowance", allowance: true, personLabel: "Pugsley" });
		expect(personFact(allowance)).toBe("");
		expect(outCell(allowance)).toBe("Allowance for Pugsley");
	});
});
