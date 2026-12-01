import { describe, expect, it } from "vitest";
import { parseIsoDate } from "../../src/dates.ts";
import {
	addressOf,
	cellAt,
	classifyFill,
	columnLetters,
	columnNumber,
	dateToSerial,
	daysInMonth,
	isBlank,
	isMonthTab,
	makeSheet,
	monthDay,
	monthOfTabName,
	readMonthTab,
	serialToDate,
	sheetExtent,
	textOf,
	toCents,
	type Cell,
} from "../../src/import.ts";

describe("workbook helpers", () => {
	it("turns column numbers into letters and back", () => {
		expect([1, 26, 27, 52, 53, 702, 703].map(columnLetters)).toEqual([
			"A",
			"Z",
			"AA",
			"AZ",
			"BA",
			"ZZ",
			"AAA",
		]);
		expect(["A", "Z", "AA", "az", "ZZ", "AAA"].map(columnNumber)).toEqual([1, 26, 27, 52, 702, 703]);
		expect(addressOf(3, 28)).toBe("AB3");
	});

	it("reads and builds cells by row and column, and finds the extent", () => {
		const s = makeSheet("T", [
			[2, 3, { kind: "number", value: 5 }],
			[7, 1, { kind: "text", value: "x" }],
		]);
		expect(cellAt(s, 2, 3)?.value).toBe(5);
		expect(cellAt(s, 3, 2)).toBeUndefined();
		expect(sheetExtent(s)).toEqual({ rows: 7, cols: 3 });
		expect(sheetExtent(makeSheet("E", []))).toEqual({ rows: 0, cols: 0 });
	});

	it("says what is blank: nothing, spaces, but not a note, a number or a zero", () => {
		expect(isBlank(undefined)).toBe(true);
		expect(isBlank({ kind: "text", value: "   " })).toBe(true);
		expect(isBlank({ kind: "text", value: "", note: " " })).toBe(true);
		expect(isBlank({ kind: "text", value: "", note: "n" })).toBe(false);
		expect(isBlank({ kind: "text", value: "x" })).toBe(false);
		expect(isBlank({ kind: "number", value: 0 })).toBe(false);
	});

	it("writes a cell's text: trimmed text, numbers as written, dates as days", () => {
		expect(textOf(undefined)).toBe("");
		expect(textOf({ kind: "text", value: "  hi " })).toBe("hi");
		expect(textOf({ kind: "number", value: 12.5 })).toBe("12.5");
		expect(textOf({ kind: "date", value: dateToSerial(parseIsoDate("2026-03-02")) })).toBe("2026-03-02");
		expect(textOf({ kind: "date", value: 0 })).toBe("0");
	});

	it("converts serial numbers and days both ways, in the 1900 and 1904 systems", () => {
		expect(serialToDate(46083)).toBe("2026-03-02");
		expect(serialToDate(46083.75)).toBe("2026-03-02");
		expect(serialToDate(1)).toBe("1900-01-01");
		expect(serialToDate(59)).toBe("1900-02-28");
		expect(serialToDate(61)).toBe("1900-03-01");
		// Excel's invented 29 February 1900 (serial 60) has no day: it reads as the 28th.
		expect(serialToDate(60)).toBe("1900-02-28");
		expect(dateToSerial(parseIsoDate("1900-01-01"))).toBe(1);
		expect(dateToSerial(parseIsoDate("1900-02-28"))).toBe(59);
		expect(dateToSerial(parseIsoDate("1900-03-01"))).toBe(61);
		expect(dateToSerial(parseIsoDate("2026-03-02"))).toBe(46083);
		expect(serialToDate(0)).toBeUndefined();
		expect(serialToDate(Number.NaN)).toBeUndefined();
		expect(serialToDate(3_000_000)).toBeUndefined();
		expect(serialToDate(2_958_465)).toBe("9999-12-31");
		expect(serialToDate(1462, true)).toBe("1908-01-02");
		for (const d of ["1900-01-01", "1900-03-01", "2026-02-28", "2026-12-31"])
			expect(serialToDate(dateToSerial(parseIsoDate(d)))).toBe(d);
	});

	it("rounds dollars to whole cents", () => {
		expect(toCents(0.1 + 0.2)).toBe(30);
		expect(toCents(-87.4)).toBe(-8740);
		expect(toCents(2.675 * 100)).toBe(26750);
	});
});

describe("month tab names", () => {
	it("reads full and short month names with a year", () => {
		expect(monthOfTabName("December 2026")).toEqual({ year: 2026, monthIndex: 11 });
		expect(monthOfTabName(" dec. 2026 ")).toEqual({ year: 2026, monthIndex: 11 });
		expect(monthOfTabName("Sept 2025")).toEqual({ year: 2025, monthIndex: 8 });
		expect(monthOfTabName("JANUARY 2027")).toEqual({ year: 2027, monthIndex: 0 });
		expect(monthOfTabName("Mar 2026")).toEqual({ year: 2026, monthIndex: 2 });
	});
	it("refuses anything else", () => {
		for (const n of [
			"Settings",
			"Ma 2026",
			"Decemberr 2026",
			"December",
			"December 26",
			"2026 December",
			"Dec 2026 copy",
		]) {
			expect(monthOfTabName(n)).toBeUndefined();
		}
	});
	it("counts days and makes days", () => {
		expect([daysInMonth(2026, 1), daysInMonth(2028, 1), daysInMonth(2026, 11), daysInMonth(2026, 3)]).toEqual(
			[28, 29, 31, 30],
		);
		expect(monthDay(2026, 0, 5)).toBe("2026-01-05");
		expect(monthDay(2026, 11, 31)).toBe("2026-12-31");
	});
});

describe("classifyFill", () => {
	it("reads no fill, white, dark, yellow and other colours", () => {
		expect(classifyFill(undefined)).toBe("none");
		expect(classifyFill("FFFFFF")).toBe("none");
		expect(classifyFill("F9F9F9")).toBe("none");
		expect(classifyFill("333333")).toBe("dark");
		expect(classifyFill("000000")).toBe("dark");
		expect(classifyFill("1155cc")).toBe("dark");
		expect(classifyFill("FFF176")).toBe("yellow");
		expect(classifyFill("FFF2CC")).toBe("yellow");
		expect(classifyFill("FFFF99")).toBe("yellow");
		expect(classifyFill("FFCC80")).toBe("other");
		expect(classifyFill("B3E5FC")).toBe("other");
		expect(classifyFill("CCCCCC")).toBe("other");
		expect(classifyFill("A0A0A0")).toBe("other");
		expect(classifyFill("theme:4")).toBe("other");
		expect(classifyFill("FFF")).toBe("other");
	});
});

/** A month tab with the summary rows found by formula (markers row, then income, expense and balance). */
function tab(
	name: string,
	extra: readonly [number, number, Cell][] = [],
	opts: { days?: number; formulas?: boolean; markers?: boolean } = {},
) {
	const days = opts.days ?? 28;
	const cells: [number, number, Cell][] = [];
	for (let d = 1; d <= days; d++) cells.push([1, d, { kind: "number", value: d }]);
	cells.push([2, 1, { kind: "number", value: 100 }]);
	if (opts.markers !== false) cells.push([8, 1, { kind: "text", value: "Weekend" }]);
	const f = opts.formulas !== false;
	for (let d = 1; d <= days; d++) {
		const c = columnLetters(d);
		cells.push([
			9,
			d,
			{ kind: "number", value: 100, ...(f ? { formula: `${c}2+SUMIF(${c}3:${c}7,">0")` } : {}) },
		]);
		cells.push([10, d, { kind: "number", value: 0, ...(f ? { formula: `SUMIF(${c}3:${c}7,"<0")` } : {}) }]);
		cells.push([11, d, { kind: "number", value: 100 + d }]);
	}
	cells.push(...extra);
	return makeSheet(name, cells);
}

describe("readMonthTab", () => {
	it("finds the summary rows by formula and reads the carried balance and end-of-day balances", () => {
		const t = readMonthTab(
			tab("February 2026", [[3, 2, { kind: "number", value: -12.5, note: "Cafe", fill: "333333" }]]),
		);
		expect(isMonthTab(t)).toBe(true);
		if (!isMonthTab(t)) return;
		expect(t.days).toBe(28);
		expect(t.layout).toMatchObject({
			txStart: 2,
			txEnd: 7,
			markers: 8,
			income: 9,
			expense: 10,
			eod: 11,
			found: "formulas",
		});
		expect(t.openingCents).toBe(10000);
		expect(t.eodCents).toHaveLength(28);
		expect(t.eodCents[0]).toBe(10100);
		expect(t.eodCents[27]).toBe(12800);
		expect(t.cells).toHaveLength(1);
		expect(t.cells[0]).toMatchObject({
			address: "B3",
			row: 3,
			day: 2,
			date: "2026-02-02",
			cents: -1250,
			note: "Cafe",
			fill: "dark",
			underline: false,
			italic: false,
		});
		expect(t.summaryRows).toBe(4);
	});

	it("skips the carry-over cell, blank cells and header-only text, and reads marks", () => {
		const t = readMonthTab(
			tab("February 2026", [
				[2, 3, { kind: "number", value: -5, underline: true, italic: true }],
				[4, 3, { kind: "text", value: "  " }],
				[5, 3, { kind: "number", value: 0, note: "zero" }],
				[6, 3, { kind: "text", value: "", note: "only a note" }],
			]),
		);
		if (!isMonthTab(t)) throw new Error(t.reason);
		expect(t.cells.map((c) => c.address)).toEqual(["C2", "C5", "C6"]);
		expect(t.cells[0]).toMatchObject({ underline: true, italic: true, cents: -500, fill: "none" });
		expect(t.cells[1]?.cents).toBeUndefined();
		expect(t.cells[1]?.note).toBe("zero");
	});

	it("lists cells below the balance row apart from the amounts", () => {
		const t = readMonthTab(tab("February 2026", [[13, 4, { kind: "number", value: -5, note: "overflow" }]]));
		if (!isMonthTab(t)) throw new Error(t.reason);
		expect(t.below.map((c) => c.address)).toEqual(["D13"]);
		expect(t.cells).toEqual([]);
	});

	it("leaves a day's end balance null when blank and counts three summary rows without a markers row", () => {
		const s = tab("February 2026", [], { markers: false });
		const t = readMonthTab(
			makeSheet(
				"February 2026",
				[...s.cells]
					.filter(([k]) => k !== 11 * 100000 + 3)
					.map(([k, c]): [number, number, Cell] => [Math.floor(k / 100000), k % 100000, c]),
			),
		);
		if (!isMonthTab(t)) throw new Error(t.reason);
		expect(t.eodCents[2]).toBeNull();
		expect(t.eodCents[1]).toBe(10200);
		expect(t.layout.markers).toBeUndefined();
		expect(t.layout.txEnd).toBe(8);
		expect(t.summaryRows).toBe(3);
	});

	it("falls back to the old fixed rows when the file kept values only", () => {
		const cells: [number, number, Cell][] = [];
		for (let d = 1; d <= 28; d++) {
			cells.push([1, d, { kind: "number", value: d }]);
			cells.push([20, d, { kind: "number", value: d }]);
		}
		cells.push([3, 5, { kind: "number", value: -9 }]);
		const t = readMonthTab(makeSheet("February 2026", cells));
		if (!isMonthTab(t)) throw new Error(t.reason);
		expect(t.layout).toMatchObject({
			txStart: 2,
			txEnd: 17,
			income: 18,
			expense: 19,
			eod: 20,
			found: "old fixed rows",
		});
		expect(t.cells.map((c) => c.address)).toEqual(["E3"]);
	});

	it("says why a tab can't be read", () => {
		const noHeader = readMonthTab(makeSheet("February 2026", [[1, 1, { kind: "text", value: "Day" }]]));
		expect(noHeader).toEqual({
			tab: "February 2026",
			reason: "row 1 doesn't hold the day numbers 1, 2, 3, … so the grid can't be read",
		});
		const wrongHeader = readMonthTab(
			makeSheet(
				"February 2026",
				[1, 2, 3, 4, 5, 6, 8].map((n, i): [number, number, Cell] => [1, i + 1, { kind: "number", value: n }]),
			),
		);
		expect(isMonthTab(wrongHeader)).toBe(false);
		const bare = readMonthTab(
			makeSheet(
				"February 2026",
				[1, 2, 3, 4, 5, 6, 7].map((n): [number, number, Cell] => [1, n, { kind: "number", value: n }]),
			),
		);
		expect(bare).toMatchObject({ tab: "February 2026" });
		expect("reason" in bare && bare.reason).toContain("summary rows");
		expect(readMonthTab(makeSheet("Settings", []))).toEqual({
			tab: "Settings",
			reason: "the tab name isn't a month",
		});
	});

	it("needs the money out row straight under the money in row", () => {
		const s = tab("February 2026");
		const cells: [number, number, Cell][] = [...s.cells].map(([k, c]) => [
			Math.floor(k / 100000),
			k % 100000,
			c,
		]);
		const moved = cells.map(([r, c, cell]): [number, number, Cell] =>
			r === 10 ? [12, c, cell] : [r, c, cell],
		);
		expect(isMonthTab(readMonthTab(makeSheet("February 2026", moved)))).toBe(false);
	});
});
