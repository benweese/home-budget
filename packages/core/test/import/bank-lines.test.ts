import { describe, expect, it } from "vitest";
import { parseBankLines, parseCsv } from "../../src/import.ts";

describe("parseCsv", () => {
	it("splits fields and rows, and skips blank lines", () => {
		expect(parseCsv("a,b,c\n1,2,3\n\n4,5,6\n")).toEqual([
			["a", "b", "c"],
			["1", "2", "3"],
			["4", "5", "6"],
		]);
	});
	it("reads quotes, doubled quotes, commas and line breaks inside quotes", () => {
		expect(parseCsv('x,"a, b","say ""hi""","two\nlines"\n')).toEqual([
			["x", "a, b", 'say "hi"', "two\nlines"],
		]);
	});
	it("reads CRLF and lone CR line ends, a missing final newline and a byte-order mark", () => {
		expect(parseCsv("﻿a,b\r\n1,2\r3,4")).toEqual([
			["a", "b"],
			["1", "2"],
			["3", "4"],
		]);
	});
	it("keeps empty fields", () => {
		expect(parseCsv("a,,c\n")).toEqual([["a", "", "c"]]);
	});
	it("gives no rows for nothing", () => {
		expect(parseCsv("")).toEqual([]);
		expect(parseCsv(" \n,\n")).toEqual([]);
	});
});

describe("parseBankLines", () => {
	const header = "date,description,amount,status\n";

	it("needs a header with date, description and amount", () => {
		const r = parseBankLines("when,what,how much\n2026-01-01,x,1\n");
		expect(r.items).toEqual([]);
		expect(r.problems).toEqual(["The bank lines file needs a header row with date, description and amount."]);
		expect(parseBankLines("").problems).toHaveLength(1);
		for (const header of ["description,amount", "date,amount", "date,description"]) {
			expect(parseBankLines(`${header}\n1,2\n`).problems, header).toEqual([
				"The bank lines file needs a header row with date, description and amount.",
			]);
		}
	});

	it("reads columns by header in any order, ignoring case and spaces", () => {
		const r = parseBankLines(" Amount , DESCRIPTION ,Date\n-12.50,Crypt Cafe,2026-03-02\n");
		expect(r.problems).toEqual([]);
		expect(r.items).toEqual([
			{ id: "bank-1", amountCents: -1250, description: "Crypt Cafe", posted: "2026-03-02", pending: false },
		]);
	});

	it("reads ISO and US dates, rejecting impossible ones", () => {
		const r = parseBankLines(
			`${header}3/2/2026,a,-1,\n2026-03-04,b,-2,\n2/30/2026,c,-3,\n03-04-2026,d,-4,\n`,
		);
		expect(r.items.map((i) => i.posted)).toEqual(["2026-03-02", "2026-03-04"]);
		expect(r.problems).toHaveLength(2);
		expect(r.problems[0]).toBe('Bank lines row 4: the date "2/30/2026" isn\'t YYYY-MM-DD or MM/DD/YYYY.');
		expect(r.problems[1]).toContain("row 5");
	});

	it("reads signed, parenthesised, dollar-signed and comma amounts as whole cents", () => {
		const csv = `${header}2026-01-01,a,"$1,234.50",\n2026-01-01,b,(20.00),\n2026-01-01,c,-0.5,\n2026-01-01,d,-$3,\n2026-01-01,e,7.05,\n`;
		expect(parseBankLines(csv).items.map((i) => i.amountCents)).toEqual([123450, -2000, -50, -300, 705]);
	});

	it("refuses a decimal comma and a comma list instead of reading them as thousands", () => {
		const r = parseBankLines(
			`${header}2026-01-01,a,"12,50",\n2026-01-01,b,"1,2,3",\n2026-01-01,c,"1,234",\n2026-01-01,d,"(-5)",\n`,
		);
		expect(r.items.map((i) => i.amountCents)).toEqual([123400]);
		expect(r.problems).toHaveLength(3);
		expect(r.problems[0]).toContain('the amount "12,50" isn\'t a non-zero number');
		expect(r.problems[1]).toContain('"1,2,3"');
	});

	it("rejects zero, three-decimal, empty and text amounts with the line number", () => {
		const csv = `${header}2026-01-01,a,0,\n2026-01-01,b,1.234,\n2026-01-01,c,,\n2026-01-01,d,abc,\n`;
		const r = parseBankLines(csv);
		expect(r.items).toEqual([]);
		expect(r.problems.map((p) => p.slice(0, 15))).toEqual([
			"Bank lines row ",
			"Bank lines row ",
			"Bank lines row ",
			"Bank lines row ",
		]);
		expect(r.problems[0]).toContain("row 2");
		expect(r.problems[3]).toContain("row 5");
	});

	it("rejects a missing description and a status that is neither posted nor pending, naming every reason", () => {
		const r = parseBankLines(`${header}2026-01-01,,-5,cleared\n`);
		expect(r.problems).toEqual([
			'Bank lines row 2: no description; the status "cleared" isn\'t posted or pending.',
		]);
	});

	it("treats a pending line as having no posted day, and a blank status as posted", () => {
		const r = parseBankLines(
			`${header}2026-01-02,Pending thing,-5,Pending\n2026-01-02,Posted thing,-6,\n2026-01-03,Posted too,-7,posted\n`,
		);
		expect(r.items[0]).toEqual({
			id: "bank-1",
			amountCents: -500,
			description: "Pending thing",
			pending: true,
		});
		expect(r.items[1]?.posted).toBe("2026-01-02");
		expect(r.items[1]?.pending).toBe(false);
		expect(r.items[2]?.posted).toBe("2026-01-03");
	});

	it("uses an id column when given, and falls back to a numbered id for a repeat", () => {
		const r = parseBankLines(
			"id,date,description,amount\nA1,2026-01-01,a,-1\nA1,2026-01-01,b,-2\n,2026-01-01,c,-3\n",
		);
		expect(r.items.map((i) => i.id)).toEqual(["A1", "bank-2", "bank-3"]);
	});

	it("never gives two lines the same id: a numbered fallback skips ids the file names itself", () => {
		const r = parseBankLines(
			"id,date,description,amount\n,2026-01-01,a,-1\nbank-1,2026-01-01,b,-2\nbank-3,2026-01-01,c,-3\nbank-3,2026-01-01,d,-4\n,2026-01-01,e,-5\n",
		);
		const ids = r.items.map((i) => i.id);
		expect(new Set(ids).size).toBe(ids.length);
		expect(ids.slice(1, 3)).toEqual(["bank-1", "bank-3"]);
		expect(r.problems).toEqual([]);
	});

	it("says when a quote is never closed, names the row it opened on, and does not load what it swallowed", () => {
		const r = parseBankLines(`${header}2026-01-01,a,-1,\n2026-01-02,"b,-2,\n2026-01-03,c,-3,\n`);
		expect(r.items.map((i) => i.description)).toEqual(["a"]);
		expect(r.problems).toEqual([
			"Bank lines row 3: a quote opened here is never closed, so this row and everything after it was not read.",
		]);
	});

	it("reads a US date with a lone CR line end and rejects a three-digit day", () => {
		expect(parseBankLines("date,description,amount\r2/3/2026,a,-1\r").items[0]?.posted).toBe("2026-02-03");
		expect(parseBankLines("date,description,amount\n2/003/2026,a,-1\n").items).toEqual([]);
	});

	it("keeps going after a bad line", () => {
		const r = parseBankLines(`${header}nope,a,-1,\n2026-01-01,b,-2,\n`);
		expect(r.items).toHaveLength(1);
		expect(r.items[0]?.id).toBe("bank-2");
	});
});
