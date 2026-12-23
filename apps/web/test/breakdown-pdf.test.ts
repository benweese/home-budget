import { inflateSync } from "node:zlib";
import { parseIsoDate, type BreakdownLine } from "@home-budget/core";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { breakdownPdf, type BreakdownPdfInput } from "../src/pages/breakdown/breakdown-pdf.ts";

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
	const { bytes, pages } = await breakdownPdf(input(over));
	return { bytes, pages, texts: textsOf(bytes) };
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
