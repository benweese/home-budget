import { inflateSync } from "node:zlib";
import { parseIsoDate, type BreakdownLine } from "@home-budget/core";
import { degrees, PDFDocument, PDFName, PDFNumber } from "pdf-lib";
import { describe, expect, it } from "vitest";
import {
	breakdownPdf,
	type BreakdownPdfInput,
	type BreakdownPdfReceipt,
} from "../src/pages/breakdown/breakdown-pdf.ts";

/** Every piece of text the PDF draws, in order: pdf-lib writes each as a hex string before `Tj`, in compressed streams. */
function textsOf(bytes: Uint8Array): string[] {
	const raw = Buffer.from(bytes);
	const out: string[] = [];
	let at = 0;
	for (;;) {
		const start = raw.indexOf("stream\n", at);
		if (start < 0) return out;
		const end = raw.indexOf("endstream", start);
		at = end + "endstream".length;
		let content: string;
		try {
			content = inflateSync(raw.subarray(start + "stream\n".length, end)).toString("latin1");
		} catch {
			continue;
		}
		for (const match of content.matchAll(/<([0-9A-F]*)> Tj/g)) {
			out.push(Buffer.from(match[1] ?? "", "hex").toString("latin1"));
		}
	}
}

const line = (n: number, over: Partial<BreakdownLine> = {}): BreakdownLine => ({
	id: String(n),
	date: parseIsoDate("2026-11-05"),
	dayText: "Nov 5, 2026",
	name: `Shop ${String(n)}`,
	kind: "spent",
	amountCents: -4_500,
	partOfLarger: false,
	...over,
});

const input = (over: Partial<BreakdownPdfInput> = {}): BreakdownPdfInput => ({
	title: "Sample fund",
	periodText: "Nov 1, 2026 to Dec 3, 2026",
	madeText: "Dec 3, 2026",
	figures: [
		{ label: "Started with", cents: 25_000 },
		{ label: "Left", cents: 20_500 },
	],
	lines: [line(1)],
	includeNotes: false,
	...over,
});

const made = async (over: Partial<BreakdownPdfInput> = {}) => {
	const { bytes, pages, unopened } = await breakdownPdf(input(over));
	return { bytes, pages, unopened, texts: textsOf(bytes) };
};

describe("the breakdown PDF", () => {
	it("draws the heading, the period, the day made, the totals and each line, and names itself", async () => {
		const { bytes, pages, texts } = await made();
		expect(pages).toBe(1);
		expect(texts).toEqual([
			"Sample fund",
			"Nov 1, 2026 to Dec 3, 2026",
			"Made Dec 3, 2026",
			"Started with",
			"$250.00",
			"Left",
			"$205.00",
			"Date",
			"What",
			"Spent",
			"Nov 5, 2026",
			"$45.00",
			"Shop 1",
			"Page 1 of 1",
		]);
		expect((await PDFDocument.load(bytes)).getTitle()).toBe("Sample fund");
	});

	it("has a note only when asked, says a share is part of a purchase, and explains a minus", async () => {
		const lines = [line(1, { note: "Winter coat", partOfLarger: true }), line(2, { amountCents: 500 })];
		const without = await made({ lines });
		expect(without.texts).not.toContain("Winter coat");
		expect(without.texts).toContain("(Part of a larger purchase)");
		expect(without.texts).toContain("-$5.00");
		expect(without.texts).toContain("A minus sign takes away from what was spent.");
		expect((await made({ lines, includeNotes: true })).texts).toContain("Winter coat");
		expect((await made()).texts).not.toContain("A minus sign takes away from what was spent.");
	});

	it("says which lines aren't purchases, so a check back never reads as one", async () => {
		const { texts } = await made({
			lines: [
				line(1),
				line(2, { kind: "returned", amountCents: 2_000, name: "For camp" }),
				line(3, { kind: "back", amountCents: 500, name: "Refund" }),
			],
		});
		expect(texts.filter((t) => t === "(Given back)")).toHaveLength(1);
		expect(texts.filter((t) => t === "(Money back)")).toHaveLength(1);
		expect(texts.indexOf("(Given back)")).toBeGreaterThan(texts.indexOf("For camp"));
	});

	it("draws what the font can't as a question mark, and never fails on it", async () => {
		const { texts } = await made({
			title: "Fête \u{1F388} fund\nsecond",
			lines: [line(1, { name: "Ω shop \u2212 café" })],
		});
		expect(texts).toContain("Fête ? fund second");
		expect(texts).toContain("? shop - café");
	});

	it("wraps a long name, cutting a word wider than the column", async () => {
		const long = "x".repeat(200);
		const { texts } = await made({ lines: [line(1, { name: `${"word ".repeat(40)}${long}` })] });
		const rows = texts.filter((t) => t.startsWith("word"));
		expect(rows.length).toBeGreaterThan(1);
		expect(texts.join("").replace(/[^x]/g, "")).toContain(long);
	});

	it("carries a long list over pages, with the columns and a number on each, and loses no line", async () => {
		const lines = Array.from({ length: 100 }, (_, i) => line(i + 1));
		const { pages, texts } = await made({ lines });
		expect(pages).toBeGreaterThan(1);
		expect(texts.filter((t) => t === "Date")).toHaveLength(pages);
		expect(texts).toContain(`Page ${String(pages)} of ${String(pages)}`);
		for (const l of lines) expect(texts).toContain(l.name);
	});

	it("carries a note longer than a page over the next one", async () => {
		const { pages, texts } = await made({
			includeNotes: true,
			lines: [line(1, { note: "word ".repeat(1_500) })],
		});
		expect(pages).toBeGreaterThan(1);
		expect(texts.join(" ").match(/word/g)).toHaveLength(1_500);
	});

	it("has totals and no table when there is nothing to list", async () => {
		const { texts } = await made({ lines: [] });
		expect(texts).toContain("Started with");
		expect(texts).not.toContain("Date");
	});
});

/** One white pixel, as each kind of picture. */
const PNG =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const JPEG =
	"/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";
const bytesOf = (base64: string): Uint8Array => new Uint8Array(Buffer.from(base64, "base64"));

async function twoPagePdf(): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	for (const angle of [0, 90]) {
		const page = doc.addPage([200, 400]);
		page.drawText("shop", { x: 20, y: 300 });
		page.setRotation(degrees(angle));
	}
	return doc.save();
}

const receipt = (over: Partial<BreakdownPdfReceipt> = {}): BreakdownPdfReceipt => ({
	lineId: "1",
	name: "Shop 1",
	dayText: "Nov 5, 2026",
	amountCents: -4_500,
	type: "image/png",
	data: bytesOf(PNG),
	...over,
});

describe("the receipts in the PDF", () => {
	it("puts each photo on its own page after the lines, numbered, and marks the line", async () => {
		const lines = [line(1), line(2)];
		const { pages, texts, unopened } = await made({
			lines,
			receipts: [receipt(), receipt({ type: "image/jpeg", data: bytesOf(JPEG) })],
		});
		expect(unopened).toEqual([]);
		expect(pages).toBe(3);
		expect(texts).toContain("(Receipt 1, 2)");
		expect(texts).toContain("Receipt 1 of 2: Shop 1");
		expect(texts).toContain("Receipt 2 of 2: Shop 1");
		expect(texts).toContain("Nov 5, 2026, $45.00 in this report");
		expect(texts).toContain("Page 3 of 3");
	});

	it("copies every page of a PDF receipt, a turned one too", async () => {
		const { pages, texts, unopened } = await made({
			receipts: [receipt({ type: "application/pdf", data: await twoPagePdf() })],
		});
		expect(unopened).toEqual([]);
		expect(pages).toBe(3);
		expect(texts).toContain("Page 1 of 2 of this receipt");
		expect(texts).toContain("Page 2 of 2 of this receipt");
	});

	const pdfOf = async (
		build: (doc: PDFDocument) => void,
		over: Partial<BreakdownPdfReceipt> = {},
	): Promise<BreakdownPdfReceipt> => {
		const doc = await PDFDocument.create();
		build(doc);
		return receipt({ type: "application/pdf", data: await doc.save({ addDefaultPage: false }), ...over });
	};
	const drawn = (doc: PDFDocument) => {
		const page = doc.addPage([200, 400]);
		page.drawText("shop", { x: 20, y: 300 });
		return page;
	};
	const annotate = (doc: PDFDocument, subtype: string) => {
		const page = drawn(doc);
		const note = doc.context.register(
			doc.context.obj({ Type: "Annot", Subtype: subtype, Rect: [0, 0, 50, 50] }),
		);
		page.node.set(PDFName.of("Annots"), doc.context.obj([note]));
	};

	it.each(["Square", "Redact", "Ink", "Widget", "FreeText"])(
		"leaves out a PDF with a %s on it, since copying the page would drop what may be covering something",
		async (subtype) => {
			const { pages, unopened } = await made({
				receipts: [
					await pdfOf((doc) => {
						annotate(doc, subtype);
					}),
				],
			});
			expect(unopened).toEqual(["Shop 1 (Nov 5, 2026)"]);
			expect(pages).toBe(1);
		},
	);

	it("leaves out a PDF whose list of marks can't be read", async () => {
		const { unopened } = await made({
			receipts: [
				await pdfOf((doc) => {
					drawn(doc).node.set(PDFName.of("Annots"), PDFNumber.of(1));
				}),
			],
		});
		expect(unopened).toEqual(["Shop 1 (Nov 5, 2026)"]);
	});

	it("keeps a PDF whose only marks are links", async () => {
		const { pages, unopened } = await made({
			receipts: [
				await pdfOf((doc) => {
					annotate(doc, "Link");
				}),
			],
		});
		expect(unopened).toEqual([]);
		expect(pages).toBe(2);
	});

	it("copies only what a cropped page shows", async () => {
		const { bytes } = await made({
			receipts: [
				await pdfOf((doc) => {
					drawn(doc).setCropBox(10, 250, 120, 100);
				}),
			],
		});
		const out = await PDFDocument.load(bytes);
		const boxes = out.context.enumerateIndirectObjects().flatMap(([, object]) => {
			const text = object.toString();
			const found = /\/BBox \[ ([\d. ]+) \]/.exec(text)?.[1];
			return found === undefined ? [] : [found];
		});
		expect(boxes).toContain("10 250 130 350");
	});

	it("skips a blank page, and says so about a PDF with nothing on any page", async () => {
		const some = await made({
			receipts: [
				await pdfOf((doc) => {
					drawn(doc);
					doc.addPage([200, 400]);
				}),
			],
		});
		expect(some.unopened).toEqual([]);
		expect(some.pages).toBe(2);
		for (const build of [
			(doc: PDFDocument) => {
				doc.addPage([200, 400]);
			},
			() => undefined,
		]) {
			const none = await made({ receipts: [await pdfOf(build)] });
			expect(none.unopened).toEqual(["Shop 1 (Nov 5, 2026)"]);
			expect(none.pages).toBe(1);
			expect(none.texts).not.toContain("(Receipt 1)");
		}
	});

	it("still makes the PDF when one page of a receipt can't be copied", async () => {
		const { pages, unopened } = await made({
			receipts: [
				await pdfOf((doc) => {
					drawn(doc);
					drawn(doc).node.set(PDFName.of("Contents"), PDFNumber.of(7));
				}),
				receipt({ name: "Shop 2" }),
			],
		});
		expect(unopened).toEqual(["Shop 1 (Nov 5, 2026)"]);
		expect(pages).toBe(2);
	});

	it("leaves out a file it can't open, says which, and numbers the rest without a hole", async () => {
		const { pages, texts, unopened } = await made({
			lines: [line(1), line(2)],
			receipts: [
				receipt({ name: "Broken", type: "application/pdf", data: new Uint8Array([1, 2, 3]) }),
				receipt({ lineId: "2", name: "Shop 2" }),
			],
		});
		expect(unopened).toEqual(["Broken (Nov 5, 2026)"]);
		expect(pages).toBe(2);
		expect(texts).toContain("Receipt 1 of 1: Shop 2");
		expect(texts).not.toContain("(Receipt 2)");
	});
});
