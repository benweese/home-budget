import { describe, expect, it } from "vitest";
import type { MovementRow } from "../../src/index.ts";
import { buildImportPlan, makeSheet, type Cell, type Sheet } from "../../src/import.ts";

const num = (value: number, note?: string): Cell => ({ kind: "number", value, ...(note ? { note } : {}) });

/** A one-row month tab: the day numbers, the balance rows the grid finds, and the entries given. */
function month(entries: readonly [number, number, Cell][]): Sheet {
	const out: [number, number, Cell][] = [];
	for (let day = 1; day <= 28; day++) {
		out.push([1, day, num(day)]);
		out.push([9, day, { kind: "number", value: 0, formula: `A2+SUMIF(A3:A7,">0")` }]);
		out.push([10, day, { kind: "number", value: 0, formula: `SUMIF(A3:A7,"<0")` }]);
		out.push([11, day, { kind: "number", value: 0, formula: "A9+A10" }]);
	}
	return makeSheet("March 2026", [...out, ...entries]);
}

const rows: readonly MovementRow[] = [
	{ match: "#cousin", moneyOut: "family loan payback" },
	{ match: "Fester loan", moneyIn: "family loan in", moneyOut: "family loan payback" },
];
const read = (cells: readonly [number, number, Cell][], moneyMovements: readonly MovementRow[] = rows) =>
	buildImportPlan({
		workbook: { sheets: [month(cells)] },
		household: { people: [], moneyMovements },
		existing: { people: [], envelopes: [] },
	}).entries;

describe("the import reads a note's #tag as a money movement word", () => {
	it("a Venmo charge tagged with the loan word is the family loan payback, with no envelope", () => {
		const [entry] = read([[2, 2, num(-20, "Venmo - birthday #cousin")]]);
		expect(entry).toMatchObject({
			movementKind: "family loan payback",
			merchant: "family loan payback",
			parts: [],
		});
	});

	it("only the right way round: the same tag on money in is not a movement", () => {
		const [entry] = read([[2, 2, num(20, "Venmo - birthday #cousin")]]);
		expect(entry?.movementKind).toBeUndefined();
	});

	it("an entry with no rows in the table is no movement at all", () => {
		const [entry] = read([[2, 2, num(-20, "Venmo - birthday #cousin")]], []);
		expect(entry?.movementKind).toBeUndefined();
	});

	it("a plain-words row still reads a plain note", () => {
		const [entry] = read([[2, 2, num(20, "Fester loan")]]);
		expect(entry?.movementKind).toBe("family loan in");
	});
});
