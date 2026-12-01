/**
 * Reads a spreadsheet download (.xlsx) into the import's `Workbook`: every tab in file order, each cell's value
 * (shared strings, numbers, booleans, dates by their number format), its formula, its note (the file's comments) and
 * its look (fill colour, underline, italic, bold, font colour). Fill colours are worked out to six hex digits: an RGB
 * colour as it is, an indexed colour from the palette (the standard one, or the file's own), a theme colour from the
 * file's theme, each with its tint; a colour that can't be worked out is named in words so the review list says so.
 * (Font colours are read as RGB only.) A cell with no usable address is counted, and a cell far outside anything a
 * budget sheet holds is refused with a message: neither is dropped silently.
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

/** The biggest tab the import will read. A stray far-off cell would make every loop over the tab run for hours. */
const MAX_ROWS = 50_000;
const MAX_COLS = 1_000;

const farCell = (tab: string, ref: string): Error =>
	new Error(
		`The tab "${tab}" has a cell (${ref}) far outside anything a budget sheet holds (past row ${String(MAX_ROWS)} or column ${String(MAX_COLS)}). Clear the stray cell in the spreadsheet (select the empty rows and columns after your data and delete them), then download the file again.`,
	);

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

/** The standard indexed palette (entries 0 to 63 are the 8 basic colours twice, then the other 48; 64 and 65 are the system colours). */
const STANDARD_PALETTE = [
	"000000",
	"FFFFFF",
	"FF0000",
	"00FF00",
	"0000FF",
	"FFFF00",
	"FF00FF",
	"00FFFF",
	"000000",
	"FFFFFF",
	"FF0000",
	"00FF00",
	"0000FF",
	"FFFF00",
	"FF00FF",
	"00FFFF",
	"800000",
	"008000",
	"000080",
	"808000",
	"800080",
	"008080",
	"C0C0C0",
	"808080",
	"9999FF",
	"993366",
	"FFFFCC",
	"CCFFFF",
	"660066",
	"FF8080",
	"0066CC",
	"CCCCFF",
	"000080",
	"FF00FF",
	"FFFF00",
	"00FFFF",
	"800080",
	"800000",
	"008080",
	"0000FF",
	"00CCFF",
	"CCFFFF",
	"CCFFCC",
	"FFFF99",
	"99CCFF",
	"FF99CC",
	"CC99FF",
	"FFCC99",
	"3366FF",
	"33CCCC",
	"99CC00",
	"FFCC00",
	"FF9900",
	"FF6600",
	"666699",
	"969696",
	"003366",
	"339966",
	"003300",
	"333300",
	"993300",
	"993366",
	"333399",
	"333333",
	"000000",
	"FFFFFF",
];

/** Theme colour slots in the order a colour's `theme` number counts them (light 1, dark 1, light 2, dark 2, accents, links). */
const THEME_ORDER = [
	"lt1",
	"dk1",
	"lt2",
	"dk2",
	"accent1",
	"accent2",
	"accent3",
	"accent4",
	"accent5",
	"accent6",
	"hlink",
	"folHlink",
];

function readThemeColors(files: ZipFiles): (string | undefined)[] {
	const scheme = kid(kid(xmlOf(files, "xl/theme/theme1.xml"), "themeElements"), "clrScheme");
	return THEME_ORDER.map((name) => {
		const slot = kid(scheme, name);
		const color = slot?.children.find((c): c is XmlNode => typeof c !== "string");
		if (color === undefined) return undefined;
		const value = color.attrs["lastClr"] ?? color.attrs["val"];
		return value !== undefined && /^[0-9A-Fa-f]{6}$/.test(value) ? value.toUpperCase() : undefined;
	});
}

/** A colour lightened (tint above 0) or darkened (below 0) the way a spreadsheet does it, in HSL lightness. */
export function tinted(rgb: string, tint: number): string {
	if (tint === 0) return rgb;
	const r = parseInt(rgb.slice(0, 2), 16) / 255;
	const g = parseInt(rgb.slice(2, 4), 16) / 255;
	const b = parseInt(rgb.slice(4, 6), 16) / 255;
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	let l = (max + min) / 2;
	let h = 0;
	let sat = 0;
	if (max !== min) {
		const d = max - min;
		sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
		if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
		else if (max === g) h = (b - r) / d + 2;
		else h = (r - g) / d + 4;
		h /= 6;
	}
	l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
	const hue = (p: number, q: number, t0: number): number => {
		const t = t0 < 0 ? t0 + 1 : t0 > 1 ? t0 - 1 : t0;
		if (t < 1 / 6) return p + (q - p) * 6 * t;
		if (t < 1 / 2) return q;
		if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
		return p;
	};
	let out: [number, number, number];
	if (sat === 0) out = [l, l, l];
	else {
		const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat;
		const p = 2 * l - q;
		out = [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)];
	}
	return out
		.map((v) =>
			Math.round(Math.min(1, Math.max(0, v)) * 255)
				.toString(16)
				.padStart(2, "0"),
		)
		.join("")
		.toUpperCase();
}

/**
 * A fill colour as six hex digits: an rgb colour as it is, an indexed one from the palette, a theme one from the
 * theme file, each with its tint. A colour that can't be worked out (an index or theme slot that isn't there) gives
 * a description in words (never six hex digits), so the review list names it. No colour at all gives undefined.
 */
function colorOf(
	n: XmlNode | undefined,
	theme: readonly (string | undefined)[],
	palette: readonly string[],
): string | undefined {
	if (n === undefined || n.attrs["auto"] === "1") return undefined;
	const rgb = rgbOf(n);
	if (rgb !== undefined) return rgb;
	const tint = Number(n.attrs["tint"] ?? 0);
	const tintBy = Number.isFinite(tint) ? tint : 0;
	const indexed = n.attrs["indexed"];
	if (indexed !== undefined) {
		const base = at(palette, Number(indexed));
		return base === undefined ? `indexed colour ${indexed}` : tinted(base, tintBy);
	}
	const themed = n.attrs["theme"];
	if (themed !== undefined) {
		const base = at(theme, Number(themed));
		return base === undefined ? `theme colour ${themed}` : tinted(base, tintBy);
	}
	return undefined;
}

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

/** The text of a string item, runs joined; phonetic runs (rPh) are readings, not text. */
function richText(n: XmlNode | undefined): string {
	if (n === undefined) return "";
	return n.children
		.map((c) => (typeof c === "string" ? c : c.name === "rPh" || c.name === "phoneticPr" ? "" : richText(c)))
		.join("");
}

function readSharedStrings(files: ZipFiles): string[] {
	const root = xmlOf(files, "xl/sharedStrings.xml");
	return kids(root, "si").map((si) => richText(si));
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
	const theme = readThemeColors(files);
	const custom = kids(kid(kid(root, "colors"), "indexedColors"), "rgbColor").map((c) => rgbOf(c));
	const palette =
		custom.length > 0 ? custom.map((c, i) => c ?? STANDARD_PALETTE.at(i) ?? "000000") : STANDARD_PALETTE;
	const fills = kids(kid(root, "fills"), "fill").map((f) => {
		const pattern = kid(f, "patternFill");
		return pattern?.attrs["patternType"] === "solid"
			? colorOf(kid(pattern, "fgColor"), theme, palette)
			: undefined;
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
	counters: { formulasWithoutValues: number; cellsWithoutAddress: number },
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
			if (!m) {
				counters.cellsWithoutAddress++;
				continue;
			}
			const col = columnNumber(m[1] ?? "");
			const r = Number(m[2]);
			if (r > MAX_ROWS || col > MAX_COLS) throw farCell(name, ref);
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
			if (f && v === "" && t !== "inlineStr") counters.formulasWithoutValues++;
			const inline = kid(c, "is");
			let kind: Cell["kind"] | undefined;
			let value: number | string = "";
			if (t === "s") {
				kind = "text";
				value = shared[Number(v)] ?? "";
			} else if (t === "inlineStr") {
				kind = "text";
				value = richText(inline);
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
		if (!m) {
			counters.cellsWithoutAddress++;
			continue;
		}
		const r = Number(m[2]);
		const col = columnNumber(m[1] ?? "");
		if (r > MAX_ROWS || col > MAX_COLS) throw farCell(name, ref);
		cells.push([r, col, { kind: "text", value: "", note }]);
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
	const counters = { formulasWithoutValues: 0, cellsWithoutAddress: 0 };
	for (const s of kids(kid(book, "sheets"), "sheet")) {
		const rel = rels.get(s.attrs["r:id"] ?? "");
		if (!rel) throw new Error(`The tab "${s.attrs["name"] ?? ""}" has no data part in the file.`);
		sheets.push(readSheet(files, s.attrs["name"] ?? "", rel.target, shared, styles, counters));
	}
	const core = xmlOf(files, "docProps/core.xml");
	const modified = textOf(kids(core, "modified")[0]).trim();
	const d1904 = kid(book, "workbookPr")?.attrs["date1904"];
	return {
		sheets,
		...(modified === "" ? {} : { savedAt: modified }),
		...(counters.formulasWithoutValues > 0 ? { formulasWithoutValues: counters.formulasWithoutValues } : {}),
		...(counters.cellsWithoutAddress > 0 ? { cellsWithoutAddress: counters.cellsWithoutAddress } : {}),
		...(d1904 === "1" || d1904 === "true" ? { dates1904: true } : {}),
	};
}
