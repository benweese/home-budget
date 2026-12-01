/**
 * Reads a spreadsheet download (.xlsx) into the import's `Workbook`: every tab in file order, each cell's value
 * (shared strings, numbers, booleans, dates by their number format), its formula, its note (the file's comments) and
 * its look (fill colour, underline, italic, bold, font colour). Colours are read when the file gives them as RGB;
 * theme and indexed colours aren't resolved (the cell reads as having no colour).
 */

import { columnNumber, makeSheet, type Cell, type Sheet, type Workbook } from "@home-budget/core/import";
import { readZip, type ZipFiles } from "./zip.ts";
import { kid, kids, parseXml, textOf, type XmlNode } from "./xml.ts";

interface Xf {
	readonly numFmtId: number;
	readonly fontId: number;
	readonly fillId: number;
}
interface Font {
	readonly bold: boolean;
	readonly italic: boolean;
	readonly underline: boolean;
	readonly color?: string;
}

/** A list item by a position read from the file (a missing or odd position gives nothing). */
const at = <T>(list: readonly T[], i: number): T | undefined =>
	Number.isInteger(i) && i >= 0 ? list.at(i) : undefined;

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

/** True for a number format code that shows a date or a time (not text inside quotes, brackets or escapes). */
export function isDateFormat(code: string): boolean {
	const bare = code
		.replace(/"[^"]*"/g, "")
		.replace(/\[[^\]]*\]/g, "")
		.replace(/\\./g, "");
	return /[ymdhs]/i.test(bare);
}

function xmlOf(files: ZipFiles, name: string): XmlNode | undefined {
	const buf = files.get(name);
	return buf ? parseXml(buf.toString("utf8")) : undefined;
}

const rgbOf = (n: XmlNode | undefined): string | undefined => {
	const rgb = n?.attrs["rgb"];
	return rgb !== undefined && /^[0-9A-Fa-f]{6,8}$/.test(rgb) ? rgb.slice(-6).toUpperCase() : undefined;
};

function resolve(base: string, target: string): string {
	if (target.startsWith("/")) return target.slice(1);
	const parts = base.split("/").slice(0, -1);
	for (const seg of target.split("/")) {
		if (seg === "..") parts.pop();
		else if (seg !== ".") parts.push(seg);
	}
	return parts.join("/");
}

function readRels(files: ZipFiles, part: string): Map<string, { target: string; type: string }> {
	const dir = part.slice(0, part.lastIndexOf("/") + 1);
	const root = xmlOf(files, `${dir}_rels/${part.slice(dir.length)}.rels`);
	const out = new Map<string, { target: string; type: string }>();
	for (const r of kids(root, "Relationship")) {
		out.set(r.attrs["Id"] ?? "", {
			target: resolve(part, r.attrs["Target"] ?? ""),
			type: r.attrs["Type"] ?? "",
		});
	}
	return out;
}

function readSharedStrings(files: ZipFiles): string[] {
	const root = xmlOf(files, "xl/sharedStrings.xml");
	return kids(root, "si").map((si) => {
		// Phonetic runs (rPh) are readings, not text.
		return si.children.map((c) => (typeof c === "string" ? c : c.name === "rPh" ? "" : textOf(c))).join("");
	});
}

function readStyles(files: ZipFiles): {
	xfs: Xf[];
	fonts: Font[];
	fills: (string | undefined)[];
	dateXf: (i: number) => boolean;
} {
	const root = xmlOf(files, "xl/styles.xml");
	const formats = new Map<number, string>();
	for (const f of kids(kid(root, "numFmts"), "numFmt"))
		formats.set(Number(f.attrs["numFmtId"]), f.attrs["formatCode"] ?? "");
	const fonts: Font[] = kids(kid(root, "fonts"), "font").map((f) => {
		const u = kid(f, "u");
		const color = rgbOf(kid(f, "color"));
		return {
			bold: kid(f, "b") !== undefined && kid(f, "b")?.attrs["val"] !== "0",
			italic: kid(f, "i") !== undefined && kid(f, "i")?.attrs["val"] !== "0",
			underline: u !== undefined && u.attrs["val"] !== "none",
			...(color === undefined ? {} : { color }),
		};
	});
	const fills = kids(kid(root, "fills"), "fill").map((f) => {
		const pattern = kid(f, "patternFill");
		return pattern?.attrs["patternType"] === "solid" ? rgbOf(kid(pattern, "fgColor")) : undefined;
	});
	const xfs: Xf[] = kids(kid(root, "cellXfs"), "xf").map((x) => ({
		numFmtId: Number(x.attrs["numFmtId"] ?? 0),
		fontId: Number(x.attrs["fontId"] ?? 0),
		fillId: Number(x.attrs["fillId"] ?? 0),
	}));
	const dateXf = (i: number): boolean => {
		const xf = at(xfs, i);
		if (!xf) return false;
		const code = formats.get(xf.numFmtId);
		return code === undefined ? BUILTIN_DATE_FORMATS.has(xf.numFmtId) : isDateFormat(code);
	};
	return { xfs, fonts, fills, dateXf };
}

/** Notes of one tab, by cell address. A leading bold "Author:" line (the Excel way) is dropped. */
function readComments(files: ZipFiles, sheetPart: string): Map<string, string> {
	const out = new Map<string, string>();
	for (const rel of readRels(files, sheetPart).values()) {
		if (!rel.type.endsWith("/comments")) continue;
		for (const c of kids(kid(xmlOf(files, rel.target), "commentList"), "comment")) {
			const text = kid(c, "text");
			const runs = kids(text, "r");
			const first = runs[0];
			let note = textOf(text);
			const bold = first !== undefined && kid(kid(first, "rPr"), "b") !== undefined;
			const lead = textOf(first);
			if (bold && /:\s*\n?$/.test(lead) && runs.length > 1)
				note = runs
					.slice(1)
					.map((r) => textOf(r))
					.join("");
			out.set(c.attrs["ref"] ?? "", note.replace(/^\n/, ""));
		}
	}
	return out;
}

function readSheet(
	files: ZipFiles,
	name: string,
	part: string,
	shared: readonly string[],
	styles: ReturnType<typeof readStyles>,
): Sheet {
	const root = xmlOf(files, part);
	if (!root) throw new Error(`The file lists a tab "${name}" but has no data for it.`);
	const notes = readComments(files, part);
	const cells: [number, number, Cell][] = [];
	const seen = new Set<string>();
	const sharedFormulas = new Map<string, string>();
	for (const row of kids(kid(root, "sheetData"), "row")) {
		for (const c of kids(row, "c")) {
			const ref = c.attrs["r"] ?? "";
			const m = /^([A-Z]+)(\d+)$/.exec(ref);
			if (!m) continue;
			const col = columnNumber(m[1] ?? "");
			const r = Number(m[2]);
			const style = Number(c.attrs["s"] ?? 0);
			const xf = at(styles.xfs, style);
			const font = xf ? at(styles.fonts, xf.fontId) : undefined;
			const fill = xf ? at(styles.fills, xf.fillId) : undefined;
			const f = kid(c, "f");
			let formula: string | undefined;
			if (f) {
				const text = textOf(f);
				const si = f.attrs["si"];
				if (text !== "") {
					formula = text;
					if (f.attrs["t"] === "shared" && si !== undefined) sharedFormulas.set(si, text);
				} else if (si !== undefined) formula = sharedFormulas.get(si);
			}
			const t = c.attrs["t"] ?? "n";
			const v = textOf(kid(c, "v"));
			const inline = kid(c, "is");
			let kind: Cell["kind"] | undefined;
			let value: number | string = "";
			if (t === "s") {
				kind = "text";
				value = shared[Number(v)] ?? "";
			} else if (t === "inlineStr") {
				kind = "text";
				value = textOf(inline);
			} else if (t === "str") {
				kind = "text";
				value = v;
			} else if (t === "b") {
				kind = "bool";
				value = v === "1" ? 1 : 0;
			} else if (t === "e") {
				kind = "error";
				value = v;
			} else if (t === "d") {
				kind = "text";
				value = v;
			} else if (v !== "") {
				const n = Number(v);
				if (Number.isFinite(n)) {
					kind = styles.dateXf(style) ? "date" : "number";
					value = n;
				}
			}
			const note = notes.get(ref);
			if (kind === undefined && note === undefined) continue;
			seen.add(ref);
			cells.push([
				r,
				col,
				{
					kind: kind ?? "text",
					value,
					...(formula === undefined ? {} : { formula }),
					...(note === undefined ? {} : { note }),
					...(fill === undefined ? {} : { fill }),
					...(font?.underline ? { underline: true } : {}),
					...(font?.italic ? { italic: true } : {}),
					...(font?.bold ? { bold: true } : {}),
					...(font?.color === undefined || font.color === "000000" ? {} : { fontColor: font.color }),
				},
			]);
		}
	}
	for (const [ref, note] of notes) {
		if (seen.has(ref)) continue;
		const m = /^([A-Z]+)(\d+)$/.exec(ref);
		if (m) cells.push([Number(m[2]), columnNumber(m[1] ?? ""), { kind: "text", value: "", note }]);
	}
	return makeSheet(name, cells);
}

/** Reads the bytes of an .xlsx file. Throws a plain-words Error when it isn't one. */
export function readWorkbook(buf: Buffer): Workbook {
	const files = readZip(buf);
	const book = xmlOf(files, "xl/workbook.xml");
	if (!book) throw new Error("This zip has no xl/workbook.xml: it isn't a spreadsheet download.");
	const rels = readRels(files, "xl/workbook.xml");
	const shared = readSharedStrings(files);
	const styles = readStyles(files);
	const sheets: Sheet[] = [];
	for (const s of kids(kid(book, "sheets"), "sheet")) {
		const rel = rels.get(s.attrs["r:id"] ?? "");
		if (!rel) throw new Error(`The tab "${s.attrs["name"] ?? ""}" has no data part in the file.`);
		sheets.push(readSheet(files, s.attrs["name"] ?? "", rel.target, shared, styles));
	}
	const core = xmlOf(files, "docProps/core.xml");
	const modified = textOf(kids(core, "modified")[0]).trim();
	const d1904 = kid(book, "workbookPr")?.attrs["date1904"];
	return {
		sheets,
		...(modified === "" ? {} : { savedAt: modified }),
		...(d1904 === "1" || d1904 === "true" ? { dates1904: true } : {}),
	};
}
