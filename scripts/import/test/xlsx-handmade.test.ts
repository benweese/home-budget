import { describe, expect, it } from "vitest";
import { buildImportPlan, cellAt, classifyFill, serialToDate, type Sheet } from "@home-budget/core/import";
import { readWorkbook, tinted } from "../src/xlsx-read.ts";
import { writeZip } from "../src/zip.ts";

/** A small file written by hand the way a spreadsheet program writes one: prefixed names, shared formulas, rich text. */
const NS = 'xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const REL = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

const xlsx = (parts: {
	sheet: string;
	styles?: string;
	shared?: string;
	theme?: string;
	book?: string;
}): Buffer =>
	writeZip(
		[
			[
				"xl/workbook.xml",
				`<?xml version="1.0"?><x:workbook ${NS} ${REL}>${parts.book ?? '<x:workbookPr date1904="1"/>'}<x:sheets><x:sheet name="Hand" sheetId="1" r:id="rId1"/></x:sheets></x:workbook>`,
			],
			[
				"xl/_rels/workbook.xml.rels",
				'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
			],
			[
				"xl/worksheets/sheet1.xml",
				`<?xml version="1.0"?><x:worksheet ${NS}><x:sheetData>${parts.sheet}</x:sheetData></x:worksheet>`,
			],
			["xl/styles.xml", `<?xml version="1.0"?><x:styleSheet ${NS}>${parts.styles ?? ""}</x:styleSheet>`],
			...(parts.shared === undefined
				? []
				: ([["xl/sharedStrings.xml", `<?xml version="1.0"?><x:sst ${NS}>${parts.shared}</x:sst>`]] as const)),
			...(parts.theme === undefined
				? []
				: ([
						[
							"xl/theme/theme1.xml",
							`<?xml version="1.0"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements>${parts.theme}</a:themeElements></a:theme>`,
						],
					] as const)),
		].map(([name, text]) => [name, Buffer.from(text, "utf8")] as const),
	);

const THEME =
	'<a:clrScheme name="t"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>';

const solid = (color: string): string =>
	`<x:fill><x:patternFill patternType="solid"><x:fgColor ${color}/></x:patternFill></x:fill>`;

const STYLES =
	'<x:fonts count="1"><x:font><x:sz val="11"/></x:font></x:fonts>' +
	`<x:fills count="8"><x:fill><x:patternFill patternType="none"/></x:fill><x:fill><x:patternFill patternType="gray125"/></x:fill>` +
	solid('theme="1"') + // 2: dark 1 (black)
	solid('theme="0" tint="-0.0499"') + // 3: white, a hair darker
	solid('theme="4" tint="0.3999"') + // 4: accent 1, lighter
	solid('indexed="13"') + // 5: yellow from the palette
	solid('indexed="99"') + // 6: no such palette entry
	solid('theme="40"') + // 7: no such theme slot
	"</x:fills>" +
	'<x:cellXfs count="9"><x:xf numFmtId="0" fontId="0" fillId="0"/><x:xf numFmtId="14" fontId="0" fillId="0"/>' +
	[2, 3, 4, 5, 6, 7].map((f) => `<x:xf numFmtId="0" fontId="0" fillId="${String(f)}"/>`).join("") +
	'<x:xf numFmtId="0" fontId="0" fillId="0"/></x:cellXfs>';

const at = (sheet: Sheet | undefined, row: number, col: number) =>
	sheet ? cellAt(sheet, row, col) : undefined;

describe("a file written the way a spreadsheet program writes one", () => {
	const sheet =
		'<x:row r="1">' +
		'<x:c r="A1" t="s"><x:v>0</x:v></x:c>' +
		'<x:c r="B1" t="e"><x:v>#REF!</x:v></x:c>' +
		'<x:c r="C1" s="1"><x:v>0</x:v></x:c>' +
		'<x:c r="D1"><x:f t="shared" ref="D1:D2" si="0">SUMIF(A1:A9,"&gt;0")</x:f><x:v>5</x:v></x:c>' +
		'<x:c r="E1" t="inlineStr"><x:is><x:r><x:t>in</x:t></x:r><x:r><x:t>line</x:t></x:r><x:rPh sb="0" eb="1"><x:t>READING</x:t></x:rPh></x:is></x:c>' +
		'<x:c r="F1"><x:f>A1+1</x:f></x:c>' +
		"</x:row>" +
		'<x:row r="2">' +
		'<x:c r="D2"><x:f t="shared" si="0"/><x:v>6</x:v></x:c>' +
		'<x:c r="A2" s="2"><x:v>1</x:v></x:c>' +
		'<x:c r="B2" s="3"><x:v>1</x:v></x:c>' +
		'<x:c r="C2" s="4"><x:v>1</x:v></x:c>' +
		'<x:c r="D3" s="5"><x:v>1</x:v></x:c>' +
		'<x:c r="E3" s="6"><x:v>1</x:v></x:c>' +
		'<x:c r="F3" s="7"><x:v>1</x:v></x:c>' +
		"</x:row>";
	const shared =
		'<x:si><x:r><x:t>Rich </x:t></x:r><x:r><x:rPr><x:b/></x:rPr><x:t>text</x:t></x:r><x:rPh sb="0" eb="2"><x:t>PHONETIC</x:t></x:rPh><x:phoneticPr fontId="1"/></x:si>';
	const wb = readWorkbook(xlsx({ sheet, styles: STYLES, shared, theme: THEME }));
	const s = wb.sheets[0];

	it("reads prefixed element names, rich text without its phonetic runs, inline strings and error cells", () => {
		expect(s?.name).toBe("Hand");
		expect(at(s, 1, 1)).toMatchObject({ kind: "text", value: "Rich text" });
		expect(at(s, 1, 2)).toMatchObject({ kind: "error", value: "#REF!" });
		expect(at(s, 1, 5)).toMatchObject({ kind: "text", value: "inline" });
	});

	it("reads a date in a workbook that counts from 1904, and says so", () => {
		expect(wb.dates1904).toBe(true);
		const c = at(s, 1, 3);
		expect(c?.kind).toBe("date");
		expect(serialToDate(Number(c?.value), wb.dates1904)).toBe("1904-01-01");
	});

	it("gives a shared formula's other cells its text, and counts a formula with no saved value", () => {
		expect(at(s, 1, 4)).toMatchObject({ kind: "number", value: 5, formula: 'SUMIF(A1:A9,">0")' });
		expect(at(s, 2, 4)).toMatchObject({ value: 6, formula: 'SUMIF(A1:A9,">0")' });
		expect(wb.formulasWithoutValues).toBe(1);
	});

	it("resolves theme and indexed fills with their tint, so a cleared cell reads as cleared", () => {
		expect(at(s, 2, 1)?.fill).toBe("000000");
		expect(classifyFill(at(s, 2, 1)?.fill)).toBe("dark");
		expect(at(s, 2, 2)?.fill).toBe("F2F2F2");
		expect(classifyFill(at(s, 2, 2)?.fill)).toBe("other");
		expect(at(s, 2, 3)?.fill).toBe("8FAADC");
		expect(at(s, 3, 4)?.fill).toBe("FFFF00");
		expect(classifyFill(at(s, 3, 4)?.fill)).toBe("yellow");
	});

	it("names a colour it cannot work out, so the review list can say so, and never reads it as a mark", () => {
		expect(at(s, 3, 5)?.fill).toBe("indexed colour 99");
		expect(at(s, 3, 6)?.fill).toBe("theme colour 40");
		expect(classifyFill(at(s, 3, 5)?.fill)).toBe("other");
	});

	it("tells the plan the file has formulas without saved values", () => {
		const plan = buildImportPlan({
			workbook: wb,
			household: { people: [] },
			existing: { people: [], envelopes: [] },
		});
		expect(plan.notices).toContain(
			"The file has formulas without saved values (1 cell): open and re-save it, or the balances can't be read.",
		);
	});
});

describe("tint", () => {
	it("lightens and darkens by lightness, and leaves a zero tint alone", () => {
		expect(tinted("4472C4", 0)).toBe("4472C4");
		expect(tinted("FFFFFF", -0.5)).toBe("808080");
		expect(tinted("000000", 0.5)).toBe("808080");
		expect(tinted("808080", 1)).toBe("FFFFFF");
		expect(tinted("808080", -1)).toBe("000000");
	});
});

describe("a custom palette", () => {
	it("is used for indexed colours in place of the standard one", () => {
		const styles =
			'<x:fonts count="1"><x:font><x:sz val="11"/></x:font></x:fonts><x:fills count="3"><x:fill><x:patternFill patternType="none"/></x:fill><x:fill><x:patternFill patternType="gray125"/></x:fill>' +
			solid('indexed="2"') +
			'</x:fills><x:cellXfs count="2"><x:xf numFmtId="0" fontId="0" fillId="0"/><x:xf numFmtId="0" fontId="0" fillId="2"/></x:cellXfs>' +
			'<x:colors><x:indexedColors><x:rgbColor rgb="FF000000"/><x:rgbColor rgb="FFFFFFFF"/><x:rgbColor rgb="FF123456"/></x:indexedColors></x:colors>';
		const w = readWorkbook(
			xlsx({ sheet: '<x:row r="1"><x:c r="A1" s="1"><x:v>1</x:v></x:c></x:row>', styles }),
		);
		expect(at(w.sheets[0], 1, 1)?.fill).toBe("123456");
	});
});
