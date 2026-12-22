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
} from "@home-budget/core";
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { BREAKDOWN_PAGE_WORDS } from "./breakdown-words.ts";

const W = BREAKDOWN_PAGE_WORDS.pdf;

export interface BreakdownPdfInput {
	readonly title: string;
	readonly periodText: string;
	/** "Dec 3, 2026": the day it was made. */
	readonly madeText: string;
	readonly figures: readonly BreakdownFigure[];
	readonly lines: readonly BreakdownLine[];
	readonly includeNotes: boolean;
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

export async function breakdownPdf(
	input: BreakdownPdfInput,
): Promise<{ readonly bytes: Uint8Array<ArrayBuffer>; readonly pages: number }> {
	const doc = await PDFDocument.create();
	const plain = await doc.embedFont(StandardFonts.Helvetica);
	const bold = await doc.embedFont(StandardFonts.HelveticaBold);
	const clean = drawable(plain);
	doc.setTitle(input.title);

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

	async function finish(): Promise<{ bytes: Uint8Array<ArrayBuffer>; pages: number }> {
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
		return { bytes: new Uint8Array(await doc.save()), pages: pages.length };
	}
}
