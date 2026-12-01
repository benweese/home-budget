import { describe, expect, it } from "vitest";
import {
	classifyFill,
	columnLetters,
	isMonthTab,
	makeSheet,
	readMonthTab,
	type Cell,
} from "../../src/import.ts";

describe("classifyFill edges", () => {
	it("near-white is no fill from F5 up, and F4 is another colour", () => {
		expect(classifyFill("F5F5F5")).toBe("none");
		expect(classifyFill("F4F4F4")).toBe("other");
	});
	it("dark is below 40% brightness", () => {
		expect(classifyFill("656565")).toBe("dark");
		expect(classifyFill("676767")).toBe("other");
	});
	it("yellow needs red and green both at D0 or more and red at least 30 above blue", () => {
		expect(classifyFill("D0D0A0")).toBe("yellow");
		expect(classifyFill("D0D0A1")).toBe("other");
		expect(classifyFill("CFE080")).toBe("other");
		expect(classifyFill("E0CF80")).toBe("other");
		expect(classifyFill("E0D080")).toBe("yellow");
		expect(classifyFill("D0E080")).toBe("yellow");
		expect(classifyFill("FFF176")).toBe("yellow");
		expect(classifyFill("90FFA0")).toBe("other");
		expect(classifyFill("00FF00")).toBe("other");
		expect(classifyFill("FF8000")).toBe("other");
	});
});

const num = (value: number, extra: Partial<Cell> = {}): Cell => ({ kind: "number", value, ...extra });

function tab(
	opts: {
		name?: string;
		days?: number;
		header?: (d: number) => Cell | undefined;
		income?: number;
		markerCol?: number;
		extra?: [number, number, Cell][];
		amountRows?: number;
	} = {},
) {
	const days = opts.days ?? 28;
	const income = opts.income ?? 9;
	const cells: [number, number, Cell][] = [];
	for (let d = 1; d <= days; d++) {
		const h = opts.header ? opts.header(d) : num(d);
		if (h) cells.push([1, d, h]);
		const c = columnLetters(d);
		cells.push([income, d, num(0, { formula: `${c}2+SUMIF(${c}3:${c}7,">0")` })]);
		cells.push([income + 1, d, num(0, { formula: `SUMIF(${c}3:${c}7,"<0")` })]);
		cells.push([income + 2, d, num(d)]);
	}
	cells.push([2, 1, num(100)]);
	if (opts.markerCol !== undefined)
		cells.push([income - 1, opts.markerCol, { kind: "text", value: "Weekend" }]);
	cells.push(...(opts.extra ?? []));
	return makeSheet(opts.name ?? "February 2026", cells);
}

describe("month tab edges", () => {
	it("finds the markers row from text in any of the first seven columns, and not from the eighth", () => {
		for (let c = 1; c <= 7; c++) {
			const t = readMonthTab(tab({ markerCol: c }));
			if (!isMonthTab(t)) throw new Error(t.reason);
			expect(t.layout.markers, `column ${String(c)}`).toBe(8);
			expect(t.layout.txEnd).toBe(7);
		}
		const none = readMonthTab(tab({ markerCol: 8 }));
		if (!isMonthTab(none)) throw new Error(none.reason);
		expect(none.layout.markers).toBeUndefined();
		expect(none.layout.txEnd).toBe(8);
	});

	it("reads a tab with one amount row (money in on row 3), and refuses one with none", () => {
		const one = readMonthTab(tab({ income: 3 }));
		if (!isMonthTab(one)) throw new Error(one.reason);
		expect(one.layout).toMatchObject({ txStart: 2, txEnd: 2, income: 3, expense: 4, eod: 5 });
		expect(isMonthTab(readMonthTab(tab({ income: 2 })))).toBe(false);
	});

	it("takes a markers row on row 3 when money in is on row 4", () => {
		const t = readMonthTab(tab({ income: 4, markerCol: 1 }));
		if (!isMonthTab(t)) throw new Error(t.reason);
		expect(t.layout).toMatchObject({ txStart: 2, txEnd: 2, markers: 3, income: 4, expense: 5, eod: 6 });
	});

	it("takes the first money-in and money-out formulas, and ignores formulas that aren't both a SUMIF and the right test", () => {
		const decoys: [number, number, Cell][] = [
			[4, 2, num(0, { formula: 'COUNTIF(A3:A7,">0")' })],
			[5, 2, num(0, { formula: 'COUNTIF(A3:A7,"<0")' })],
			[6, 2, num(0, { formula: 'SUMIF(A3:A7,"=0")' })],
			[12, 2, num(0, { formula: 'SUMIF(A3:A7,">0")' })],
			[13, 2, num(0, { formula: 'SUMIF(A3:A7,"<0")' })],
		];
		const t = readMonthTab(tab({ extra: decoys }));
		if (!isMonthTab(t)) throw new Error(t.reason);
		expect(t.layout).toMatchObject({ income: 9, expense: 10, eod: 11, found: "formulas" });
	});

	it("reads amounts in the last amount row and in the row just under the balance, and skips blank cells there", () => {
		const t = readMonthTab(
			tab({
				markerCol: 1,
				extra: [
					[7, 5, num(-3, { note: "last row" })],
					[12, 6, num(-4, { note: "just below" })],
					[12, 7, { kind: "text", value: "  " }],
					[13, 7, { kind: "text", value: "" }],
					[3, 9, { kind: "text", value: "TBD" }],
				],
			}),
		);
		if (!isMonthTab(t)) throw new Error(t.reason);
		expect(t.cells.map((c) => c.address)).toEqual(["E7", "I3"]);
		expect(t.cells[0]?.cents).toBe(-300);
		expect(t.cells[1]?.cents).toBeUndefined();
		expect(t.below.map((c) => c.address)).toEqual(["F12"]);
	});

	it("needs the day numbers across the whole month, and at least seven of them", () => {
		const reason = (t: ReturnType<typeof readMonthTab>): string => ("reason" in t ? t.reason : "");
		const dayHeader = "row 1 doesn't hold the day numbers 1, 2, 3, … so the grid can't be read";
		expect(reason(readMonthTab(tab({ header: (d) => (d === 28 ? num(29) : num(d)) })))).toBe(dayHeader);
		expect(reason(readMonthTab(tab({ header: (d) => (d === 7 ? num(8) : num(d)) })))).toBe(dayHeader);
		expect(reason(readMonthTab(tab({ header: (d) => (d <= 6 ? num(d) : undefined) })))).toBe(dayHeader);
		expect(isMonthTab(readMonthTab(tab({ header: (d) => (d <= 7 ? num(d) : undefined) })))).toBe(true);
		expect(
			reason(readMonthTab(tab({ header: (d) => (d === 3 ? { kind: "text", value: "x" } : num(d)) }))),
		).toBe(dayHeader);
	});

	it("reads the old fixed rows only when about half the days have a balance", () => {
		const old = (filled: number) => {
			const cells: [number, number, Cell][] = [];
			for (let d = 1; d <= 28; d++) cells.push([1, d, num(d)]);
			for (let d = 1; d <= filled; d++) cells.push([20, d, num(d)]);
			return readMonthTab(makeSheet("February 2026", cells));
		};
		expect(isMonthTab(old(14))).toBe(true);
		expect(isMonthTab(old(13))).toBe(false);
		expect(isMonthTab(old(28))).toBe(true);
	});
});
