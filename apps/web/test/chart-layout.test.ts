import { addDays, parseIsoDate, type BalanceChart } from "@home-budget/core";
import { describe, expect, it } from "vitest";
import { boxesOverlap, frameFor, lineHitsBox, type Box } from "../src/pages/dashboard/chart-geometry.ts";
import { layoutOf, placeCushion } from "../src/pages/dashboard/chart-layout.ts";

const start = parseIsoDate("2026-12-03");

/** A chart of made-up balances (in cents), one per day from Dec 3, with a $500 cushion. */
function chartOf(balances: readonly number[], cushionCents = 50_000): BalanceChart {
	const all = [...balances, 0, cushionCents];
	const pad = Math.round((Math.max(...all) - Math.min(...all)) * 0.1);
	return {
		points: balances.map((cents, i) => ({
			date: addDays(start, i),
			cents,
			belowZero: cents < 0,
			underCushion: cents < cushionCents,
		})),
		bands: [],
		paydays: [],
		todayIndex: 0,
		cushionCents,
		yMinCents: Math.min(...all) - pad,
		yMaxCents: Math.max(...all) + pad,
		summary: "",
		stats: [],
	};
}

/** Money coming in, then a long dip, then back: one stretch below zero. */
const oneDip = chartOf(
	Array.from({ length: 90 }, (_, i) => (i < 20 ? 400_000 : i < 50 ? -300_000 : 600_000)),
);
/** The balance swinging from the top of the plot to the bottom every day: no free spot anywhere. */
const sawtooth = chartOf(Array.from({ length: 90 }, (_, i) => (i % 2 === 0 ? 900_000 : -900_000)));

const phone = frameFor(342, 16);

const insidePlot = (box: Box, plot: { left: number; right: number; top: number; bottom: number }) =>
	box.x >= plot.left &&
	box.x + box.width <= plot.right &&
	box.y >= plot.top &&
	box.y + box.height <= plot.bottom;

describe("layoutOf", () => {
	it("puts one label with words on each stretch below zero, clear of every line and inside the plot", () => {
		const layout = layoutOf(oneDip, phone);
		expect(layout.runs).toHaveLength(1);
		expect(layout.runLabels).toHaveLength(1);
		const [label] = layout.runLabels;
		expect(label?.withText).toBe(true);
		expect(label?.run).toEqual(layout.runs[0]);
		expect(insidePlot(label?.box ?? { x: 0, y: 0, width: 0, height: 0 }, layout.plot)).toBe(true);
		for (const line of layout.lines)
			expect(lineHitsBox(line, label?.box ?? { x: 0, y: 0, width: 0, height: 0 })).toBe(false);
	});

	it("keeps labels of different stretches apart", () => {
		const two = chartOf(
			Array.from({ length: 90 }, (_, i) =>
				i < 10 ? 400_000 : i < 30 ? -300_000 : i < 50 ? 400_000 : i < 70 ? -300_000 : 500_000,
			),
		);
		const { runLabels, runs } = layoutOf(two, frameFor(1000, 16));
		expect(runs).toHaveLength(2);
		expect(runLabels).toHaveLength(2);
		const [a, b] = runLabels;
		expect(
			boxesOverlap(
				a?.box ?? { x: 0, y: 0, width: 0, height: 0 },
				b?.box ?? { x: 0, y: 0, width: 0, height: 0 },
			),
		).toBe(false);
	});

	it("leaves a label off when no free spot is big enough even for its cross, and the cushion's words too", () => {
		const layout = layoutOf(sawtooth, phone);
		expect(layout.runs.length).toBeGreaterThan(0);
		expect(layout.runLabels).toEqual([]);
		expect(layout.cushionLabel).toBeUndefined();
	});

	it("drops the words and keeps the cross where only a cross-sized spot is free, and leaves off a label with no spot at all", () => {
		// The balance swings across the whole plot every 7 days: the gaps between swings are slivers.
		const choppy = chartOf(Array.from({ length: 90 }, (_, i) => (i % 14 < 7 ? 900_000 : -900_000)));
		const layout = layoutOf(choppy, frameFor(342, 16));
		expect(layout.runs).toHaveLength(6);
		expect(layout.runLabels.length).toBeGreaterThan(0);
		expect(layout.runLabels.length).toBeLessThan(layout.runs.length);
		for (const label of layout.runLabels) {
			expect(label.withText).toBe(false);
			expect(label.box.width).toBeLessThan(layout.font * 2);
			for (const line of layout.lines) expect(lineHitsBox(line, label.box)).toBe(false);
		}
		// With more room the same chart keeps all its labels, and the cushion falls back to its amount alone.
		const roomy = layoutOf(choppy, frameFor(600, 16));
		expect(roomy.runLabels).toHaveLength(6);
		expect(roomy.cushionLabel?.text).toBe("$500");
	});

	it("the cushion's words stay clear of the lines and hug the cushion line", () => {
		const layout = layoutOf(oneDip, phone);
		const words = layout.cushionLabel;
		expect(words?.text).toBe("Cushion $500");
		const box = words?.box ?? { x: 0, y: 0, width: 0, height: 0 };
		for (const line of layout.lines) expect(lineHitsBox(line, box)).toBe(false);
		expect(Math.abs(box.y + box.height / 2 - layout.cushionY)).toBeLessThan(layout.font * 2);
	});

	it("each label sits beside its own stretch and hugs the zero line (a wide plot with room either side)", () => {
		const layout = layoutOf(oneDip, frameFor(1000, 16));
		const box = layout.runLabels[0]?.box ?? { x: 0, y: 0, width: 0, height: 0 };
		const run = layout.runs[0] ?? { first: 0, last: 0 };
		// Beside the stretch's own x range (not the far end of the plot), and close to the zero line.
		const gap = Math.max(
			0,
			layout.scale.x(run.first) - (box.x + box.width),
			box.x - layout.scale.x(run.last),
		);
		expect(gap).toBeLessThan(layout.font * 3);
		expect(Math.abs(box.y + box.height / 2 - layout.zeroY)).toBeLessThan(layout.font * 3);
	});

	it("the cushion's words are in the right part of their line (a wide plot with room)", () => {
		const layout = layoutOf(oneDip, frameFor(1000, 16));
		const box = layout.cushionLabel?.box ?? { x: 0, y: 0, width: 0, height: 0 };
		expect(layout.cushionLabel?.text).toBe("Cushion $500");
		expect(box.x + box.width).toBeGreaterThan(layout.plot.left + layout.plot.width * 0.75);
	});

	it("keeps a little room (a fifth of the text size for a stretch's label, a tenth for the cushion's words) round every label, whatever the balance does", () => {
		for (const period of [9, 11, 13, 17, 21, 26, 33, 41]) {
			for (const width of [342, 600, 1000]) {
				const swings = chartOf(
					Array.from({ length: 90 }, (_, i) => (i % period < period / 2 ? 400_000 : -300_000)),
				);
				const layout = layoutOf(swings, frameFor(width, 16));
				const pad = (box: Box, by: number): Box => ({
					x: box.x - by,
					y: box.y - by,
					width: box.width + 2 * by,
					height: box.height + 2 * by,
				});
				for (const { box } of layout.runLabels)
					for (const line of layout.lines)
						expect(
							lineHitsBox(line, pad(box, layout.font * 0.2)),
							`period ${String(period)} at ${String(width)}`,
						).toBe(false);
				if (layout.cushionLabel !== undefined)
					for (const line of layout.lines)
						expect(
							lineHitsBox(line, pad(layout.cushionLabel.box, layout.font * 0.1)),
							`cushion, period ${String(period)} at ${String(width)}`,
						).toBe(false);
			}
		}
	});

	it("is the same for the same inputs", () => {
		const { scale: a, ...first } = layoutOf(oneDip, phone);
		const { scale: b, ...second } = layoutOf(oneDip, phone);
		expect(second).toEqual(first);
		expect(b.x(10)).toBe(a.x(10));
	});
});

describe("placeCushion", () => {
	const spot = (clear: boolean) => ({ box: { x: 1, y: 2, width: 3, height: 4 }, clear });
	it("takes the first text that has a clear spot, and tries no more once one does", () => {
		const tried: number[] = [];
		const label = placeCushion(
			["Cushion $500", "$500"],
			(width) => {
				tried.push(width);
				return spot(true);
			},
			(text) => text.length,
		);
		expect(label).toEqual({ text: "Cushion $500", box: { x: 1, y: 2, width: 3, height: 4 } });
		expect(tried).toEqual([12]);
	});
	it("falls back to the amount when the words have no room, and to nothing when neither has", () => {
		const onlyShort = placeCushion(
			["Cushion $500", "$500"],
			(w) => spot(w < 10),
			(t) => t.length,
		);
		expect(onlyShort?.text).toBe("$500");
		expect(
			placeCushion(
				["Cushion $500", "$500"],
				() => spot(false),
				(t) => t.length,
			),
		).toBeUndefined();
		expect(
			placeCushion(
				[],
				() => spot(true),
				() => 0,
			),
		).toBeUndefined();
	});
});
