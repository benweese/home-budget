import { describe, expect, it } from "vitest";
import { parseIsoDate } from "../../src/dates.ts";
import {
	buildImportPlan,
	reviewList,
	serialToDate,
	oneTimeCheck,
	exactCents,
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

describe("amounts that aren't amounts", () => {
	const plan = (extra: [number, number, Cell][], name = "February 2026") =>
		buildImportPlan({
			workbook: { sheets: [tab({ name, extra })] },
			household: { people: [] },
			existing: { people: [], envelopes: [] },
			asOf: parseIsoDate("2026-02-20"),
		});

	it("says so, in the plan, the check and the review list, when a fill colour isn't read as a mark", () => {
		const p = plan([
			[3, 2, num(-5, { note: "a", fill: "theme colour 99" })],
			[4, 2, num(-5, { note: "b", fill: "theme colour 99" })],
			[5, 2, num(-5, { note: "c", fill: "B3E5FC" })],
			[6, 2, num(-5, { note: "d", fill: "333333" })],
		]);
		const sentence =
			"3 amount cells have a fill colour (2 colours) that the import doesn't read as cleared or as changed to the bank's: they load with no mark, so a cell the Sheet showed as cleared would load as charged. The review list names them.";
		expect(p.notices).toContain(sentence);
		expect(oneTimeCheck(p).notes).toEqual([sentence]);
		expect(
			reviewList(p, { people: [] })
				.sections.find((x) => x.id === "other")
				?.items.map((i) => i.text),
		).toEqual([
			"2 cells have a fill colour (theme colour 99) that is neither cleared nor changed; the import ignored it",
			"1 cell has a fill colour (B3E5FC) that is neither cleared nor changed; the import ignored it",
		]);
		const one = plan([[3, 2, num(-5, { note: "a", fill: "B3E5FC" })]]);
		expect(one.notices.at(-1)).toContain("1 amount cell has a fill colour (1 colour)");
		expect(one.notices.at(-1)).toContain("it loads with no mark");
		expect(oneTimeCheck(plan([])).notes).toEqual([]);
	});

	it("takes whole cents only, and nothing too big to count", () => {
		expect(exactCents(12.34)).toBe(1234);
		expect(exactCents(-0.07)).toBe(-7);
		expect(exactCents(1.005)).toBeUndefined();
		expect(exactCents(0.1 + 0.2)).toBe(30);
		expect(exactCents(1e20)).toBeUndefined();
		expect(exactCents(Number.NaN)).toBeUndefined();
		expect(exactCents(9e13)).toBe(9e15);
	});

	it("rejects an amount with a fraction of a cent or a huge one, naming the cell", () => {
		const p = plan([
			[3, 2, num(1.005, { note: "half" })],
			[4, 2, num(1e20, { note: "huge" })],
			[5, 2, num(-2.5, { note: "fine" })],
		]);
		expect(p.entries.map((e) => e.cents)).toEqual([-250]);
		expect(p.rejected.map((r) => [r.label, r.reason])).toEqual([
			["B3 (2026-02-02)", "1.005 isn't an amount in whole cents (a fraction of a cent, or too big)"],
			[
				"B4 (2026-02-02)",
				"100000000000000000000 isn't an amount in whole cents (a fraction of a cent, or too big)",
			],
		]);
	});

	it("counts a cell past the last day of the month, in the amount rows or below the totals, and rejects it", () => {
		const p = plan([
			[3, 29, num(-5, { note: "day 29 of February" })],
			[3, 40, num(-5)],
			[12, 31, num(-5, { note: "below" })],
			[3, 3, num(-1, { note: "fine" })],
		]);
		const t = p.tabs.find((x) => x.tab === "February 2026");
		expect(t).toMatchObject({ inFile: 4, loaded: 1, rejected: 3, skipped: 0 });
		expect(p.rejected.map((r) => [r.label, r.reason])).toEqual([
			["AC3", "outside the grid: column AC is past the last day of the month (28)"],
			["AE12", "outside the grid: column AE is past the last day of the month (28)"],
			["AN3", "outside the grid: column AN is past the last day of the month (28)"],
		]);
		expect(oneTimeCheck(p).counts[0]).toMatchObject({ inFile: 4, accounted: 4, ok: true });
	});

	it("counts the amounts the sheet really has, not just the ones it read", () => {
		const t = readMonthTab(
			tab({
				extra: [
					[3, 5, num(-1)],
					[4, 5, num(-1)],
					[3, 90, num(-1)],
					[3, 6, { kind: "text", value: " " }],
				],
			}),
		);
		if (!isMonthTab(t)) throw new Error(t.reason);
		expect(t.rawCells).toBe(3);
		expect(t.outside.map((o) => o.address)).toEqual(["CL3"]);
	});

	it("gives a cell that isn't an amount no cents, only the reason", () => {
		const t = readMonthTab(tab({ extra: [[3, 2, num(1.005)]] }));
		if (!isMonthTab(t)) throw new Error(t.reason);
		expect(t.cells[0]?.cents).toBeUndefined();
		expect(t.cells[0]?.problem).toContain("whole cents");
	});

	it("reads a balance that isn't whole cents as no balance", () => {
		const t = readMonthTab(tab({ extra: [[11, 3, num(1.005)]] }));
		if (!isMonthTab(t)) throw new Error(t.reason);
		expect(t.eodCents[2]).toBeNull();
	});
});

describe("date serials", () => {
	it("reads serial 0 in the 1904 system as its first day, and none in the 1900 system", () => {
		expect(serialToDate(0, true)).toBe("1904-01-01");
		expect(serialToDate(0)).toBeUndefined();
		expect(serialToDate(-1, true)).toBeUndefined();
	});
	it("takes a day a hair short of the next one as the next one", () => {
		expect(serialToDate(46000)).toBe(serialToDate(46000 - 1e-9));
		expect(serialToDate(46000 - 1e-6)).toBe(serialToDate(45999));
	});
});
