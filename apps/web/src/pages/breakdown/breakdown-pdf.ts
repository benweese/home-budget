/**
 * The breakdown as a PDF, made in the browser (nothing is uploaded). It draws only what it is given, so what the page shows is
 * all that leaves. The PDF's built-in fonts hold Western European letters only: anything else (an emoji) is drawn as "?".
 * pdf-lib is loaded only when this file is (the page imports it when the button is pressed).
 */

import {
	breakdownAmountText,
	formatMoney,
	type BreakdownFigure,
	type BreakdownLine,
	type ReceiptFileType,
} from "@home-budget/core";
import {
	degrees,
	PDFArray,
	PDFDict,
	PDFDocument,
	PDFName,
	StandardFonts,
	type PageBoundingBox,
	type PDFEmbeddedPage,
	type PDFFont,
	type PDFImage,
	type PDFPage,
} from "pdf-lib";
import { BREAKDOWN_PAGE_WORDS } from "./breakdown-words.ts";

const W = BREAKDOWN_PAGE_WORDS.pdf;

/** Everything that goes into the PDF; nothing outside it is drawn. */
export interface BreakdownPdfInput {
	readonly title: string;
	readonly periodText: string;
	/** "Dec 3, 2026": the day it was made. */
	readonly madeText: string;
	readonly figures: readonly BreakdownFigure[];
	readonly lines: readonly BreakdownLine[];
	readonly includeNotes: boolean;
	/** The receipts to attach after the lines, in order. */
	readonly receipts?: readonly BreakdownPdfReceipt[];
}

/** A receipt to put after the report's lines. */
export interface BreakdownPdfReceipt {
	readonly lineId: string;
	readonly name: string;
	readonly dayText: string;
	/** The line's share in the report, signed. */
	readonly amountCents: number;
	readonly type: ReceiptFileType;
	readonly data: Uint8Array;
}

/** The made PDF, and which receipts had to be left out. */
export interface BreakdownPdf {
	readonly bytes: Uint8Array<ArrayBuffer>;
	readonly pages: number;
	/** "Name (day)" of each receipt that couldn't be added (locked, damaged, marked up or empty): it isn't in the PDF. */
	readonly unopened: readonly string[];
}

/** US Letter, in points. */
const WIDTH = 612;
const HEIGHT = 792;
const MARGIN = 54;
const RIGHT = WIDTH - MARGIN;
const WHAT_X = MARGIN + 82;
const AMOUNT_WIDTH = 80;
const WHAT_WIDTH = RIGHT - AMOUNT_WIDTH - WHAT_X;
const SIZE = 10;
const LEADING = 14;

/** One receipt's picture or pages, ready to draw. */
type Sheet =
	| { readonly image: PDFImage }
	| { readonly pages: readonly { readonly page: PDFEmbeddedPage; readonly angle: number }[] };

/**
 * Whether anything is laid over a page besides links: a mark, a box, a filled form field. Copying a page takes only what is
 * printed on it, so a box covering a card number would be gone and the number sent.
 */
function marked(page: PDFPage): boolean {
	const notes = page.node.lookup(PDFName.of("Annots"));
	if (notes === undefined) return false;
	if (!(notes instanceof PDFArray)) return true;
	return notes.asArray().some((ref) => {
		const note = page.doc.context.lookup(ref);
		return !(note instanceof PDFDict && note.get(PDFName.of("Subtype")) === PDFName.of("Link"));
	});
}

/** The part of a page a reader is shown: its crop box, kept inside the sheet. */
function shownBox(page: PDFPage): PageBoundingBox {
	const media = page.getMediaBox();
	const crop = page.getCropBox();
	return {
		left: Math.max(crop.x, media.x),
		bottom: Math.max(crop.y, media.y),
		right: Math.min(crop.x + crop.width, media.x + media.width),
		top: Math.min(crop.y + crop.height, media.y + media.height),
	};
}

async function copyPages(into: PDFDocument, pages: readonly PDFPage[]) {
	const out = [];
	for (const page of pages) {
		const copy = await into.embedPage(page, shownBox(page));
		// Now, not at save, so a page that can't be copied drops this receipt and not the whole PDF.
		await copy.embed();
		const angle = page.getRotation().angle;
		out.push({ page: copy, angle: ((angle % 360) + 360) % 360 });
	}
	return out;
}

/** The file as something to draw; undefined when it can't be added whole and safely. */
async function sheetOf(
	doc: PDFDocument,
	type: ReceiptFileType,
	data: Uint8Array,
): Promise<Sheet | undefined> {
	try {
		if (type === "image/jpeg") return { image: await doc.embedJpg(data) };
		if (type === "image/png") return { image: await doc.embedPng(data) };
		const source = await PDFDocument.load(data);
		const all = source.getPages();
		if (all.some(marked)) return undefined;
		// A page with nothing on it (the back of a scan) has nothing to copy.
		const pages = all.filter((page) => page.node.Contents() !== undefined);
		if (pages.length === 0) return undefined;
		// A trial run elsewhere: a page that fails half way would stay in `doc` and break its save.
		await copyPages(await PDFDocument.create(), pages);
		return { pages: await copyPages(doc, pages) };
	} catch {
		return undefined;
	}
}

/** Draws the receipt as large as fits the box whose top is `top`, never larger than it is, turned the way its file says. */
function drawSheet(
	page: PDFPage,
	sheet: PDFImage | { page: PDFEmbeddedPage; angle: number },
	top: number,
): void {
	const content = "page" in sheet ? sheet.page : sheet;
	const angle = "page" in sheet ? sheet.angle : 0;
	const sideways = angle === 90 || angle === 270;
	const across = sideways ? content.height : content.width;
	const down = sideways ? content.width : content.height;
	const scale = Math.min(1, (RIGHT - MARGIN) / across, (top - MARGIN) / down);
	const width = content.width * scale;
	const height = content.height * scale;
	const bottom = top - down * scale;
	if (!("page" in sheet)) {
		page.drawImage(sheet, { x: MARGIN, y: bottom, width, height });
		return;
	}
	// A turn swings the page around its bottom left corner, so that corner is put where the turned page will fit the box.
	const x = angle === 180 || angle === 270 ? MARGIN + across * scale : MARGIN;
	const y = angle === 90 || angle === 180 ? bottom + down * scale : bottom;
	page.drawPage(sheet.page, { x, y, width, height, rotate: degrees(-angle) });
}

/** The text with every character the font can't draw replaced, and every run of space made one. */
function drawable(font: PDFFont): (text: string) => string {
	const known = new Set(font.getCharacterSet());
	return (text) =>
		Array.from(text.replace(/\u2212/g, "-").replace(/\s+/g, " "), (c) =>
			known.has(c.codePointAt(0) ?? 0) ? c : "?",
		).join("");
}

/** The text broken into rows no wider than `width`; a word wider than a row is cut. */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
	const fits = (s: string): boolean => font.widthOfTextAtSize(s, size) <= width;
	const rows: string[] = [];
	let row = "";
	for (const word of text.split(" ")) {
		const joined = row === "" ? word : `${row} ${word}`;
		if (fits(joined)) {
			row = joined;
			continue;
		}
		if (row !== "") rows.push(row);
		row = "";
		for (const char of word) {
			if (row !== "" && !fits(row + char)) {
				rows.push(row);
				row = "";
			}
			row += char;
		}
	}
	if (row !== "" || rows.length === 0) rows.push(row);
	return rows;
}

/** Lays the report and its receipts out as a PDF, on the device. */
export async function breakdownPdf(input: BreakdownPdfInput): Promise<BreakdownPdf> {
	const doc = await PDFDocument.create();
	const plain = await doc.embedFont(StandardFonts.Helvetica);
	const bold = await doc.embedFont(StandardFonts.HelveticaBold);
	const clean = drawable(plain);
	doc.setTitle(input.title);
	const attached: { readonly receipt: BreakdownPdfReceipt; readonly sheet: Sheet }[] = [];
	const unopened: string[] = [];
	for (const receipt of input.receipts ?? []) {
		const sheet = await sheetOf(doc, receipt.type, receipt.data);
		if (sheet === undefined) unopened.push(`${receipt.name} (${receipt.dayText})`);
		else attached.push({ receipt, sheet });
	}
	const numbersOf = (lineId: string): string =>
		attached.flatMap((a, i) => (a.receipt.lineId === lineId ? [String(i + 1)] : [])).join(", ");

	let page: PDFPage = doc.addPage([WIDTH, HEIGHT]);
	let y = HEIGHT - MARGIN;
	const text = (value: string, x: number, font: PDFFont = plain, size = SIZE): void => {
		page.drawText(value, { x, y, size, font });
	};
	const right = (value: string, font: PDFFont = plain): void => {
		text(value, RIGHT - font.widthOfTextAtSize(value, SIZE), font);
	};
	const rule = (): void => {
		page.drawLine({ start: { x: MARGIN, y: y + 10 }, end: { x: RIGHT, y: y + 10 }, thickness: 0.5 });
	};
	const columns = (): void => {
		text(W.date, MARGIN, bold);
		text(W.what, WHAT_X, bold);
		right(W.spent, bold);
		y -= LEADING + 4;
		rule();
	};

	for (const row of wrap(clean(input.title), bold, 16, RIGHT - MARGIN)) {
		y -= 16;
		text(row, MARGIN, bold, 16);
		y -= 4;
	}
	y -= LEADING;
	text(clean(input.periodText), MARGIN);
	y -= LEADING;
	text(W.made(input.madeText), MARGIN);
	y -= LEADING * 2;
	for (const figure of input.figures) {
		text(clean(figure.label), MARGIN, bold);
		const amount = formatMoney(figure.cents);
		text(amount, MARGIN + 260 - plain.widthOfTextAtSize(amount, SIZE));
		y -= LEADING;
	}
	if (input.lines.length === 0) return finish();
	y -= LEADING;
	columns();

	for (const line of input.lines) {
		const what = [
			...wrap(clean(line.name), plain, SIZE, WHAT_WIDTH),
			...(line.kind === "returned" || line.kind === "back" ? [`(${W[line.kind]})`] : []),
			...(input.includeNotes && line.note !== undefined
				? wrap(clean(line.note), plain, SIZE, WHAT_WIDTH)
				: []),
			...(line.partOfLarger ? [`(${BREAKDOWN_PAGE_WORDS.part})`] : []),
			...(numbersOf(line.id) === "" ? [] : [W.receipts(numbersOf(line.id))]),
		];
		if (y - what.length * LEADING < MARGIN + LEADING) {
			page = doc.addPage([WIDTH, HEIGHT]);
			y = HEIGHT - MARGIN - LEADING;
			columns();
		}
		text(line.dayText, MARGIN);
		right(breakdownAmountText(line.amountCents));
		for (const row of what) {
			// A single line taller than a page (a very long note) carries on over the next one.
			if (y < MARGIN + LEADING) {
				page = doc.addPage([WIDTH, HEIGHT]);
				y = HEIGHT - MARGIN - LEADING;
				columns();
			}
			text(row, WHAT_X);
			y -= LEADING;
		}
		y -= 4;
	}
	if (input.lines.some((l) => l.amountCents > 0)) {
		if (y < MARGIN + LEADING) {
			page = doc.addPage([WIDTH, HEIGHT]);
			y = HEIGHT - MARGIN - LEADING;
		}
		text(W.cameBack, MARGIN);
	}
	return finish();

	/** Each receipt on its own pages after the lines, headed with the line it proves. */
	function receiptPages(): void {
		attached.forEach(({ receipt, sheet }, n) => {
			const sheets = "image" in sheet ? [sheet.image] : sheet.pages;
			sheets.forEach((content, i) => {
				page = doc.addPage([WIDTH, HEIGHT]);
				y = HEIGHT - MARGIN - 12;
				for (const row of wrap(
					clean(W.receipt(n + 1, attached.length, receipt.name)),
					bold,
					12,
					RIGHT - MARGIN,
				)) {
					text(row, MARGIN, bold, 12);
					y -= LEADING + 2;
				}
				text(W.amount(receipt.dayText, breakdownAmountText(receipt.amountCents)), MARGIN);
				y -= LEADING;
				if (sheets.length > 1) {
					text(W.receiptPage(i + 1, sheets.length), MARGIN);
					y -= LEADING;
				}
				drawSheet(page, content, y);
			});
		});
	}

	async function finish(): Promise<BreakdownPdf> {
		receiptPages();
		const pages = doc.getPages();
		pages.forEach((p, i) => {
			const words = W.page(i + 1, pages.length);
			p.drawText(words, {
				x: RIGHT - plain.widthOfTextAtSize(words, 8),
				y: MARGIN - 24,
				size: 8,
				font: plain,
			});
		});
		return { bytes: new Uint8Array(await doc.save()), pages: pages.length, unopened };
	}
}
