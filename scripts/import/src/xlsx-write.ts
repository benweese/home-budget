/**
 * Writes a `Workbook` as a real .xlsx file: shared strings, styles (fills, fonts, date format), formulas with cached
 * values, notes as comments. It exists to build the fictional download for the tests and the demo run, through the
 * same cell model the reader fills, so the reader is tested on a file it did not make up in memory.
 */

import { columnLetters, sheetExtent, type Cell, type Workbook } from "@home-budget/core/import";
import { writeZip } from "./zip.ts";
import { esc } from "./xml.ts";

interface StyleKey {
	readonly fill: string;
	readonly bold: boolean;
	readonly italic: boolean;
	readonly underline: boolean;
	readonly color: string;
	readonly date: boolean;
}

const keyOf = (c: Cell): StyleKey => ({
	fill: c.fill ?? "",
	bold: c.bold === true,
	italic: c.italic === true,
	underline: c.underline === true,
	color: c.fontColor ?? "",
	date: c.kind === "date",
});

export function writeWorkbook(wb: Workbook): Buffer {
	const strings: string[] = [];
	const stringIndex = new Map<string, number>();
	const sst = (s: string): number => {
		const known = stringIndex.get(s);
		if (known !== undefined) return known;
		stringIndex.set(s, strings.length);
		strings.push(s);
		return strings.length - 1;
	};
	const styles: StyleKey[] = [
		{ fill: "", bold: false, italic: false, underline: false, color: "", date: false },
	];
	const styleId = (k: StyleKey): number => {
		const found = styles.findIndex((s) => JSON.stringify(s) === JSON.stringify(k));
		if (found !== -1) return found;
		styles.push(k);
		return styles.length - 1;
	};

	const files: [string, Buffer][] = [];
	const put = (name: string, text: string): void => {
		files.push([name, Buffer.from(text, "utf8")]);
	};
	const header = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

	wb.sheets.forEach((sheet, i) => {
		const rows = new Map<number, [number, Cell][]>();
		for (const [key, cell] of sheet.cells) {
			const r = Math.floor(key / 100_000);
			rows.set(r, [...(rows.get(r) ?? []), [key % 100_000, cell]]);
		}
		const body: string[] = [];
		const comments: string[] = [];
		for (const r of [...rows.keys()].sort((a, b) => a - b)) {
			const cs = (rows.get(r) ?? []).sort((a, b) => a[0] - b[0]);
			const cellsXml = cs.map(([col, c]) => {
				const ref = `${columnLetters(col)}${String(r)}`;
				if (c.note !== undefined)
					comments.push(
						`<comment ref="${ref}" authorId="0"><text><r><t xml:space="preserve">${esc(c.note)}</t></r></text></comment>`,
					);
				const s = styleId(keyOf(c));
				const f = c.formula === undefined ? "" : `<f>${esc(c.formula)}</f>`;
				if (c.kind === "number" || c.kind === "date")
					return `<c r="${ref}" s="${String(s)}">${f}<v>${String(c.value)}</v></c>`;
				if (c.kind === "bool") return `<c r="${ref}" s="${String(s)}" t="b"><v>${String(c.value)}</v></c>`;
				if (c.kind === "error")
					return `<c r="${ref}" s="${String(s)}" t="e"><v>${esc(String(c.value))}</v></c>`;
				if (String(c.value) === "" && c.note !== undefined) return `<c r="${ref}" s="${String(s)}"/>`;
				if (c.formula !== undefined)
					return `<c r="${ref}" s="${String(s)}" t="str">${f}<v>${esc(String(c.value))}</v></c>`;
				return `<c r="${ref}" s="${String(s)}" t="s"><v>${String(sst(String(c.value)))}</v></c>`;
			});
			body.push(`<row r="${String(r)}">${cellsXml.join("")}</row>`);
		}
		const extent = sheetExtent(sheet);
		put(
			`xl/worksheets/sheet${String(i + 1)}.xml`,
			`${header}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${columnLetters(Math.max(extent.cols, 1))}${String(Math.max(extent.rows, 1))}"/><sheetData>${body.join("")}</sheetData></worksheet>`,
		);
		if (comments.length > 0) {
			put(
				`xl/worksheets/_rels/sheet${String(i + 1)}.xml.rels`,
				`${header}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="../comments${String(i + 1)}.xml"/></Relationships>`,
			);
			put(
				`xl/comments${String(i + 1)}.xml`,
				`${header}<comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><authors><author>fixture</author></authors><commentList>${comments.join("")}</commentList></comments>`,
			);
		}
	});

	const fills = [
		'<fill><patternFill patternType="none"/></fill>',
		'<fill><patternFill patternType="gray125"/></fill>',
	];
	const fonts = ['<font><sz val="10"/><name val="Arial"/></font>'];
	const xfs = styles.map((k) => {
		let fillId = 0;
		if (k.fill !== "") {
			fills.push(
				`<fill><patternFill patternType="solid"><fgColor rgb="FF${k.fill}"/><bgColor indexed="64"/></patternFill></fill>`,
			);
			fillId = fills.length - 1;
		}
		let fontId = 0;
		if (k.bold || k.italic || k.underline || k.color !== "") {
			fonts.push(
				`<font>${k.bold ? "<b/>" : ""}${k.italic ? "<i/>" : ""}${k.underline ? "<u/>" : ""}<sz val="10"/>${k.color === "" ? "" : `<color rgb="FF${k.color}"/>`}<name val="Arial"/></font>`,
			);
			fontId = fonts.length - 1;
		}
		return `<xf numFmtId="${k.date ? "14" : "0"}" fontId="${String(fontId)}" fillId="${String(fillId)}" borderId="0" xfId="0"/>`;
	});
	put(
		"xl/styles.xml",
		`${header}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="${String(fonts.length)}">${fonts.join("")}</fonts><fills count="${String(fills.length)}">${fills.join("")}</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${String(xfs.length)}">${xfs.join("")}</cellXfs></styleSheet>`,
	);
	put(
		"xl/sharedStrings.xml",
		`${header}<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${String(strings.length)}" uniqueCount="${String(strings.length)}">${strings.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join("")}</sst>`,
	);
	put(
		"xl/workbook.xml",
		`${header}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${wb.sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${String(i + 1)}" r:id="rId${String(i + 1)}"/>`).join("")}</sheets></workbook>`,
	);
	const n = wb.sheets.length;
	put(
		"xl/_rels/workbook.xml.rels",
		`${header}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wb.sheets.map((_, i) => `<Relationship Id="rId${String(i + 1)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${String(i + 1)}.xml"/>`).join("")}<Relationship Id="rId${String(n + 1)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId${String(n + 2)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
	);
	put(
		"_rels/.rels",
		`${header}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
	);
	put(
		"docProps/core.xml",
		`${header}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${wb.savedAt === undefined ? "" : `<dcterms:modified xsi:type="dcterms:W3CDTF">${esc(wb.savedAt)}</dcterms:modified>`}</cp:coreProperties>`,
	);
	put(
		"[Content_Types].xml",
		`${header}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`,
	);
	return writeZip(files);
}
