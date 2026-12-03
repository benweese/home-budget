import { describe, expect, it } from "vitest";
import { fakeSheetDownload } from "@home-budget/mocks";
import { cellAt, type Workbook } from "@home-budget/core/import";
import { readWorkbook, isDateFormat } from "../src/xlsx-read.ts";
import { writeWorkbook } from "../src/xlsx-write.ts";
import { readZip, writeZip } from "../src/zip.ts";
import { parseXml } from "../src/xml.ts";

const cellsOf = (wb: Workbook): unknown[] =>
	wb.sheets.flatMap((s) => [...s.cells].sort((a, b) => a[0] - b[0]).map(([k, c]) => [s.name, k, c]));

describe("xlsx round trip", () => {
	it("reads back exactly what the builder wrote", () => {
		const wb = fakeSheetDownload();
		const back = readWorkbook(writeWorkbook(wb));
		expect(back.sheets.map((s) => s.name)).toEqual(wb.sheets.map((s) => s.name));
		expect(back.savedAt).toBe("2026-12-03T15:00:00Z");
		expect(cellsOf(back)).toEqual(cellsOf(wb));
	});

	it("keeps the marks, notes, formulas and date cells", () => {
		const back = readWorkbook(writeWorkbook(fakeSheetDownload()));
		const oct = back.sheets.find((s) => s.name === "October 2026");
		expect(oct).toBeDefined();
		if (!oct) return;
		const dark = cellAt(oct, 2, 2);
		expect(dark?.fill).toBe("333333");
		expect(dark?.note).toBe("Graveside Grocer");
		expect(cellAt(oct, 2, 9)?.underline).toBe(true);
		expect(cellAt(oct, 9, 2)?.formula).toContain("SUMIF");
		const recurring = back.sheets.find((s) => s.name === "Recurring");
		expect(recurring && cellAt(recurring, 2, 7)?.kind).toBe("date");
	});

	it("is deterministic", () => {
		const a = writeWorkbook(fakeSheetDownload());
		expect(writeWorkbook(fakeSheetDownload()).equals(a)).toBe(true);
	});
});

describe("zip", () => {
	it("round-trips files", () => {
		const files = readZip(
			writeZip([
				["a.txt", Buffer.from("hello")],
				["b/c.txt", Buffer.alloc(5000, 1)],
			]),
		);
		expect(files.get("a.txt")?.toString()).toBe("hello");
		expect(files.get("b/c.txt")?.length).toBe(5000);
	});
	it("says plainly when a file isn't a zip", () => {
		expect(() => readZip(Buffer.from("name,amount\n"))).toThrow(/isn't a zip/);
	});
	it("says plainly when a zip is cut short or scrambled, never with a technical error", () => {
		const good = writeZip([["a.txt", Buffer.from("hello hello hello hello")]]);
		const cut = good.subarray(0, good.length - 30);
		const scrambled = Buffer.from(good);
		scrambled.fill(0x41, 40, 50);
		for (const bad of [cut, scrambled, good.subarray(0, 10)]) {
			expect(() => readZip(bad)).toThrow(/isn't a zip|cut short or damaged|damaged/);
		}
		expect(() => readZip(good.subarray(0, good.length - 10))).toThrow(/cut short or damaged|isn't a zip/);
	});
	it("refuses a zip that unpacks past a size a spreadsheet could need (100 MB), before unpacking it", () => {
		const good = writeZip([["a.txt", Buffer.from("x")]]);
		const big = Buffer.from(good);
		const central = big.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
		big.writeUInt32LE(101 * 1024 * 1024, central + 24);
		expect(() => readZip(big)).toThrow(/unpacks to far more than a spreadsheet should/);
		big.writeUInt32LE(99 * 1024 * 1024, central + 24);
		// 99 MB declared is under the cap (the entry itself is still read as what it is).
		expect(() => readZip(big)).not.toThrow(/unpacks to far more/);
	});
	it("refuses zip64 and unreasonable sizes", () => {
		const good = writeZip([["a.txt", Buffer.from("x")]]);
		const bad = Buffer.from(good);
		bad.writeUInt16LE(0xffff, bad.length - 22 + 10);
		expect(() => readZip(bad)).toThrow(/zip64/);
	});
});

describe("xml", () => {
	it("reads entities, CDATA and self-closing tags", () => {
		const n = parseXml(
			'<?xml version="1.0"?><a:r x="1 &amp; 2"><t>A &lt; B &#65;&#x42;</t><![CDATA[<raw>]]><e/></a:r>',
		);
		expect(n.name).toBe("r");
		expect(n.attrs["x"]).toBe("1 & 2");
		expect(n.children).toContain("<raw>");
	});
	it("says plainly when a character reference isn't a real character, never with a RangeError", () => {
		for (const bad of ["&#x110000;", "&#1114112;", "&#99999999999;"]) {
			expect(() => parseXml(`<a>${bad}</a>`)).toThrow(/isn't a real character/);
			expect(() => parseXml(`<a x="${bad}"/>`)).toThrow(/isn't a real character/);
		}
		expect(parseXml("<a>&#x10FFFF;</a>").children).toHaveLength(1);
	});
	it("refuses a DOCTYPE and unbalanced tags", () => {
		expect(() => parseXml('<!DOCTYPE x [<!ENTITY a "b">]><x/>')).toThrow(/DOCTYPE/);
		expect(() => parseXml("<a><b></a>")).toThrow();
		expect(() => parseXml("<a>")).toThrow(/never closed/);
	});
});

describe("date formats", () => {
	it("tells dates from money and text", () => {
		expect(isDateFormat("yyyy-mm-dd")).toBe(true);
		expect(isDateFormat("m/d/yyyy h:mm")).toBe(true);
		expect(isDateFormat("$#,##0.00")).toBe(false);
		expect(isDateFormat('"Day" 0')).toBe(false);
		expect(isDateFormat("[Red]0.00")).toBe(false);
	});
});
