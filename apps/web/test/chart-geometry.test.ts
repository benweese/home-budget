import { parseIsoDate } from "@home-budget/core";
import { describe, expect, it } from "vitest";
import {
	bandSpan,
	belowZeroArea,
	belowZeroRuns,
	boxesOverlap,
	chartRem,
	clampCentre,
	frameFor,
	grow,
	labelPx,
	linePath,
	lineHitsBox,
	makeScale,
	moneyTick,
	monthTicks,
	niceTicks,
	placeLabel,
	plotArea,
	round2,
	segmentHitsBox,
	textWidth,
	thinLabels,
	type LabelSpec,
} from "../src/pages/dashboard/chart-geometry.ts";

const plot = { left: 50, top: 40, right: 350, bottom: 240, width: 300, height: 200 };

describe("frameFor", () => {
	it("is about half as tall as wide, within 15rem and 26rem", () => {
		expect(frameFor(1000, 16)).toEqual({ width: 1000, height: 416, rem: 16 });
		expect(frameFor(342, 16)).toEqual({ width: 342, height: 240, rem: 16 });
		expect(frameFor(600, 16)).toEqual({ width: 600, height: 330, rem: 16 });
	});
	it("grows with the root font size", () => {
		expect(frameFor(342, 32).height).toBe(480);
	});
});

describe("text sizes", () => {
	it("labels are 13px at a 16px root and follow it", () => {
		expect(labelPx(16)).toBe(13);
		expect(labelPx(32)).toBe(26);
	});
	it("stops growing at 200% text, for the labels and the height", () => {
		expect(chartRem(48)).toBe(32);
		expect(chartRem(20)).toBe(20);
		expect(labelPx(49.6)).toBe(26);
		expect(frameFor(342, 49.6).height).toBe(480);
	});
	it("estimates a width from the length", () => {
		expect(textWidth("$5,000", 10)).toBe(36);
		expect(textWidth("", 10)).toBe(0);
	});
	it("rounds to two decimals", () => {
		expect(round2(1.005 + 1.1111)).toBe(2.12);
	});
});

describe("moneyTick", () => {
	it("is core's money without .00", () => {
		expect(moneyTick(500_000)).toBe("$5,000");
		expect(moneyTick(0)).toBe("$0");
		expect(moneyTick(-50_000)).toBe("−$500");
		expect(moneyTick(150)).toBe("$1.50");
	});
});

describe("niceTicks", () => {
	it("steps on 1, 2 or 5 times a power of ten dollars and includes zero", () => {
		expect(niceTicks(-162_496, 2_193_686, 5)).toEqual([0, 1_000_000, 2_000_000]);
		expect(niceTicks(-100_000, 100_000, 5)).toEqual([-100_000, -50_000, 0, 50_000, 100_000]);
		expect(niceTicks(0, 1_000, 3)).toEqual([0, 500, 1_000]);
	});
	it("never gives more ticks than asked for", () => {
		for (const count of [2, 3, 4, 5, 6, 8]) {
			expect(niceTicks(-162_496, 2_193_686, count).length).toBeLessThanOrEqual(count);
			expect(niceTicks(-3_001, 7_777, count).length).toBeLessThanOrEqual(count);
		}
	});
	it("keeps every tick inside the range, ascending, whole cents", () => {
		const ticks = niceTicks(-1_234, 98_765, 6);
		expect(ticks).toEqual([...ticks].sort((a, b) => a - b));
		for (const t of ticks) {
			expect(t).toBeGreaterThanOrEqual(-1_234);
			expect(t).toBeLessThanOrEqual(98_765);
			expect(Number.isInteger(t)).toBe(true);
		}
	});
	it("handles a flat or reversed range and a tiny count", () => {
		expect(niceTicks(500, 500, 5)).toEqual([500]);
		expect(niceTicks(500, 100, 5)).toEqual([]);
		expect(niceTicks(0, 1_000, 1)).toEqual([]);
		expect(niceTicks(0, 1_000, 2)).toEqual([0, 1_000]);
	});
	it("uses steps of at least a dollar", () => {
		expect(niceTicks(0, 3, 5)).toEqual([0]);
	});
});

describe("plotArea", () => {
	const frame = { width: 342, height: 240, rem: 16 };
	it("leaves room for the widest label, two rows above and the months below", () => {
		const p = plotArea(frame, ["$0", "$20,000"]);
		expect(p.left).toBe(Math.ceil(textWidth("$20,000", 13) + 13 * 0.9));
		expect(p.top).toBe(44.2);
		expect(p.bottom).toBe(211.4);
		expect(p.right).toBe(326.4);
		expect(p.width).toBe(round2(p.right - p.left));
		expect(p.height).toBe(round2(p.bottom - p.top));
	});
	it("has no label width without labels", () => {
		expect(plotArea(frame, []).left).toBe(12);
	});
	it("never has a negative width or height, however small the box", () => {
		const p = plotArea({ width: 60, height: 50, rem: 16 }, ["$20,000"]);
		expect(p.width).toBe(0);
		expect(p.height).toBe(0);
	});
	it("a bigger root font takes more room", () => {
		const small = plotArea(frame, ["$20,000"]);
		const big = plotArea({ ...frame, rem: 32 }, ["$20,000"]);
		expect(big.left).toBeGreaterThan(small.left);
		expect(big.top).toBeGreaterThan(small.top);
	});
});

describe("makeScale", () => {
	const scale = makeScale(plot, 91, -1_000, 9_000);
	it("puts the first day on the left edge and the last on the right", () => {
		expect(scale.x(0)).toBe(50);
		expect(scale.x(90)).toBe(350);
		expect(scale.x(45)).toBe(200);
		expect(scale.dayWidth).toBeCloseTo(3.33, 2);
	});
	it("puts the top of the domain at the top and the bottom at the bottom", () => {
		expect(scale.y(9_000)).toBe(40);
		expect(scale.y(-1_000)).toBe(240);
		expect(scale.y(0)).toBe(220);
		expect(scale.y(4_000)).toBe(140);
	});
	it("centres a single day and a flat domain", () => {
		const one = makeScale(plot, 1, 0, 10);
		expect(one.x(0)).toBe(200);
		expect(one.dayWidth).toBe(0);
		expect(makeScale(plot, 2, 5, 5).y(5)).toBe(140);
	});
});

describe("linePath", () => {
	it("moves to the first point and lines to the rest", () => {
		expect(
			linePath([
				{ x: 1, y: 2 },
				{ x: 3.5, y: 4 },
				{ x: 5, y: 6 },
			]),
		).toBe("M1,2 L3.5,4 L5,6");
		expect(linePath([])).toBe("");
	});
});

describe("belowZeroRuns", () => {
	it("finds each stretch of days under zero, and zero itself is not under", () => {
		expect(belowZeroRuns([5, -1, -2, 0, -3, 4, -1])).toEqual([
			{ first: 1, last: 2 },
			{ first: 4, last: 4 },
			{ first: 6, last: 6 },
		]);
		expect(belowZeroRuns([1, 2, 0])).toEqual([]);
		expect(belowZeroRuns([])).toEqual([]);
	});
});

describe("belowZeroArea", () => {
	const s = makeScale({ ...plot, left: 0, right: 40, width: 40 }, 5, -100, 100);
	// Days 0..4 at x 0, 10, 20, 30, 40; zero at y 140.
	it("closes along the zero line between the crossings", () => {
		const cents = [100, -100, -100, 100, 100];
		// Crossing halfway on each side: x 5 and 25.
		expect(belowZeroArea({ first: 1, last: 2 }, cents, s)).toBe("M5,140 L10,240 L20,240 L25,140 Z");
	});
	it("starts at the first day's x when the run touches the edge", () => {
		const cents = [-100, -100, 100, 100, -50];
		expect(belowZeroArea({ first: 0, last: 1 }, cents, s)).toBe("M0,140 L0,240 L10,240 L15,140 Z");
		expect(belowZeroArea({ first: 4, last: 4 }, cents, s)).toBe("M36.67,140 L40,190 L40,140 Z");
	});
	it("crosses at the right fraction for uneven days", () => {
		const cents = [30, -10, 0, 0, 0];
		expect(belowZeroArea({ first: 1, last: 1 }, cents, s)).toMatch(/^M7\.5,140 L10,/);
	});
});

describe("bandSpan", () => {
	const s = makeScale(plot, 91, 0, 100);
	it("spans half a day beyond the first and last day", () => {
		const b = bandSpan(10, 12, s, plot);
		expect(b.x).toBe(81.66);
		expect(b.width).toBe(10);
	});
	it("stays inside the plot", () => {
		expect(bandSpan(0, 0, s, plot)).toEqual({ x: 50, width: 1.67 });
		expect(bandSpan(90, 90, s, plot)).toEqual({ x: 348.33, width: 1.67 });
	});
});

describe("monthTicks", () => {
	const dates = ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-02-01"].map(parseIsoDate);
	it("labels the first day and each first of the month, with the year on a January", () => {
		expect(monthTicks(dates)).toEqual([
			{ index: 0, label: "Dec" },
			{ index: 2, label: "Jan 2027" },
			{ index: 4, label: "Feb" },
		]);
	});
	it("a first day that is the 1st of January is just Jan", () => {
		expect(monthTicks([parseIsoDate("2027-01-01"), parseIsoDate("2027-01-02")])).toEqual([
			{ index: 0, label: "Jan" },
		]);
	});
	it("is empty without days", () => {
		expect(monthTicks([])).toEqual([]);
	});
});

describe("thinLabels", () => {
	it("drops a label that is too close to the one before", () => {
		const labels = [{ x: 0 }, { x: 100 }, { x: 120 }, { x: 300 }];
		expect(thinLabels(labels, 50)).toEqual([{ x: 0 }, { x: 100 }, { x: 300 }]);
	});
	it("lets the second label replace a first one it crowds", () => {
		expect(thinLabels([{ x: 0 }, { x: 20 }, { x: 100 }], 50)).toEqual([{ x: 20 }, { x: 100 }]);
	});
	it("keeps a label exactly the gap away", () => {
		expect(thinLabels([{ x: 0 }, { x: 50 }], 50)).toEqual([{ x: 0 }, { x: 50 }]);
	});
	it("is empty without labels", () => {
		expect(thinLabels([], 10)).toEqual([]);
	});
});

describe("clampCentre", () => {
	it("keeps a label inside the range", () => {
		expect(clampCentre(100, 40, 0, 300)).toBe(100);
		expect(clampCentre(5, 40, 0, 300)).toBe(20);
		expect(clampCentre(295, 40, 0, 300)).toBe(280);
	});
	it("pins to the left when the label is wider than the range", () => {
		expect(clampCentre(50, 500, 0, 300)).toBe(250);
	});
});

describe("segmentHitsBox", () => {
	const box = { x: 10, y: 10, width: 20, height: 10 };
	it("hits when the segment passes through, starts inside or ends inside", () => {
		expect(segmentHitsBox({ x: 0, y: 15 }, { x: 40, y: 15 }, box)).toBe(true);
		expect(segmentHitsBox({ x: 15, y: 12 }, { x: 18, y: 14 }, box)).toBe(true);
		expect(segmentHitsBox({ x: 0, y: 0 }, { x: 15, y: 15 }, box)).toBe(true);
		expect(segmentHitsBox({ x: 25, y: 15 }, { x: 60, y: 90 }, box)).toBe(true);
	});
	it("hits on a slant that crosses a corner region, and misses one that goes round it", () => {
		expect(segmentHitsBox({ x: 5, y: 17 }, { x: 15, y: 7 }, box)).toBe(true);
		expect(segmentHitsBox({ x: 5, y: 17 }, { x: 15, y: 27 }, box)).toBe(false);
		expect(segmentHitsBox({ x: 40, y: 0 }, { x: 50, y: 30 }, box)).toBe(false);
	});
	it("misses a segment above, below, left or right of it", () => {
		expect(segmentHitsBox({ x: 0, y: 5 }, { x: 40, y: 5 }, box)).toBe(false);
		expect(segmentHitsBox({ x: 0, y: 25 }, { x: 40, y: 25 }, box)).toBe(false);
		expect(segmentHitsBox({ x: 5, y: 0 }, { x: 5, y: 40 }, box)).toBe(false);
		expect(segmentHitsBox({ x: 35, y: 0 }, { x: 35, y: 40 }, box)).toBe(false);
	});
	it("counts a segment that only touches an edge", () => {
		expect(segmentHitsBox({ x: 0, y: 10 }, { x: 40, y: 10 }, box)).toBe(true);
		expect(segmentHitsBox({ x: 30, y: 0 }, { x: 30, y: 40 }, box)).toBe(true);
	});
	it("counts a segment that ends exactly on an edge, from outside, on every side", () => {
		expect(segmentHitsBox({ x: 0, y: 15 }, { x: 10, y: 15 }, box)).toBe(true);
		expect(segmentHitsBox({ x: 40, y: 15 }, { x: 30, y: 15 }, box)).toBe(true);
		expect(segmentHitsBox({ x: 20, y: 0 }, { x: 20, y: 10 }, box)).toBe(true);
		expect(segmentHitsBox({ x: 20, y: 40 }, { x: 20, y: 20 }, box)).toBe(true);
		expect(segmentHitsBox({ x: 0, y: 20 }, { x: 40, y: 20 }, box)).toBe(true);
		expect(segmentHitsBox({ x: 10, y: 0 }, { x: 10, y: 40 }, box)).toBe(true);
	});
	it("counts a slant that touches only a corner, from each direction", () => {
		expect(segmentHitsBox({ x: 0, y: 0 }, { x: 10, y: 10 }, box)).toBe(true);
		expect(segmentHitsBox({ x: 40, y: 30 }, { x: 30, y: 20 }, box)).toBe(true);
		expect(segmentHitsBox({ x: 40, y: 10 }, { x: 20, y: 30 }, box)).toBe(true);
		expect(segmentHitsBox({ x: 0, y: 30 }, { x: 20, y: 10 }, box)).toBe(true);
	});
	it("misses a slant that passes just outside a corner, whichever way it runs", () => {
		// Over the top-right corner, down-right; then the same path mirrored and reversed.
		expect(segmentHitsBox({ x: 25, y: 0 }, { x: 60, y: 20 }, box)).toBe(false);
		expect(segmentHitsBox({ x: 60, y: 20 }, { x: 25, y: 0 }, box)).toBe(false);
		expect(segmentHitsBox({ x: 15, y: 0 }, { x: -20, y: 20 }, box)).toBe(false);
		expect(segmentHitsBox({ x: 25, y: 30 }, { x: 60, y: 10 }, box)).toBe(false);
		expect(segmentHitsBox({ x: 15, y: 30 }, { x: -20, y: 10 }, box)).toBe(false);
	});
	it("handles a point (a segment of no length) and vertical and horizontal segments", () => {
		expect(segmentHitsBox({ x: 15, y: 15 }, { x: 15, y: 15 }, box)).toBe(true);
		expect(segmentHitsBox({ x: 5, y: 5 }, { x: 5, y: 5 }, box)).toBe(false);
		expect(segmentHitsBox({ x: 15, y: 0 }, { x: 15, y: 30 }, box)).toBe(true);
		expect(segmentHitsBox({ x: 0, y: 12 }, { x: 9.5, y: 12 }, box)).toBe(false);
	});
});

describe("lineHitsBox, boxesOverlap and grow", () => {
	const box = { x: 10, y: 10, width: 20, height: 10 };
	it("a polyline hits when any of its segments does, and a single point is no line", () => {
		expect(
			lineHitsBox(
				[
					{ x: 0, y: 0 },
					{ x: 5, y: 0 },
					{ x: 15, y: 15 },
				],
				box,
			),
		).toBe(true);
		expect(
			lineHitsBox(
				[
					{ x: 0, y: 0 },
					{ x: 5, y: 0 },
					{ x: 9, y: 5 },
				],
				box,
			),
		).toBe(false);
		expect(lineHitsBox([{ x: 15, y: 15 }], box)).toBe(false);
		expect(lineHitsBox([], box)).toBe(false);
	});
	it("boxes overlap only when they share area (a shared edge is not an overlap)", () => {
		expect(boxesOverlap(box, { x: 25, y: 15, width: 10, height: 10 })).toBe(true);
		expect(boxesOverlap(box, { x: 30, y: 10, width: 10, height: 10 })).toBe(false);
		expect(boxesOverlap(box, { x: 10, y: 20, width: 10, height: 10 })).toBe(false);
		expect(boxesOverlap(box, { x: 0, y: 0, width: 10, height: 10 })).toBe(false);
		expect(boxesOverlap(box, { x: 12, y: 12, width: 2, height: 2 })).toBe(true);
	});
	it("a shared edge is no overlap on any side, even where the other axis overlaps", () => {
		expect(boxesOverlap(box, { x: 0, y: 12, width: 10, height: 3 })).toBe(false); // left of it
		expect(boxesOverlap(box, { x: 30, y: 12, width: 5, height: 3 })).toBe(false); // right of it
		expect(boxesOverlap(box, { x: 12, y: 0, width: 3, height: 10 })).toBe(false); // above it
		expect(boxesOverlap(box, { x: 12, y: 20, width: 3, height: 5 })).toBe(false); // below it
		expect(boxesOverlap({ x: 0, y: 12, width: 10.5, height: 3 }, box)).toBe(true);
	});
	it("grow adds the same room on every side", () => {
		expect(grow(box, 2)).toEqual({ x: 8, y: 8, width: 24, height: 14 });
	});
});

describe("placeLabel", () => {
	const area = { left: 50, top: 40, right: 350, bottom: 240, width: 300, height: 200 };
	const spec: LabelSpec = {
		width: 80,
		height: 18,
		plot: area,
		near: { from: 100, to: 140 },
		anchorY: 150,
		margin: 2,
		stepX: 5,
		stepY: 5,
	};
	const flat = (y: number) => [
		{ x: area.left, y },
		{ x: area.right, y },
	];

	it("with nothing in the way it sits on its run, as near the anchor line as it can get", () => {
		const { box, clear } = placeLabel(spec, [], []);
		expect(clear).toBe(true);
		// Over the run's x range (any start that overlaps it costs nothing) and centred at the anchor, to a step.
		expect(box.x + box.width).toBeGreaterThanOrEqual(100);
		expect(box.x).toBeLessThanOrEqual(140);
		expect(Math.abs(box.y + box.height / 2 - 150)).toBeLessThanOrEqual(2.5);
		expect(box.width).toBe(80);
		expect(box.height).toBe(18);
	});

	it("moves off a line through its first choice, above or below it, and never touches that line", () => {
		const { box, clear } = placeLabel(spec, [flat(150)], []);
		expect(clear).toBe(true);
		expect(lineHitsBox(flat(150), grow(box, spec.margin))).toBe(false);
		// Right next to the line, not across the plot.
		expect(Math.abs(box.y + box.height / 2 - 150)).toBeLessThan(18);
	});

	it("keeps clear of a slanted balance line and of the lines either side of it", () => {
		const balance = [
			{ x: 50, y: 200 },
			{ x: 120, y: 160 },
			{ x: 200, y: 100 },
			{ x: 350, y: 60 },
		];
		const lines = [balance, flat(150)];
		const { box, clear } = placeLabel(spec, lines, []);
		expect(clear).toBe(true);
		for (const line of lines) expect(lineHitsBox(line, grow(box, spec.margin))).toBe(false);
	});

	it("keeps clear of boxes already taken (other labels), and stays inside the plot", () => {
		const taken = [{ x: 100, y: 141, width: 80, height: 18 }];
		const { box, clear } = placeLabel(spec, [], taken);
		expect(clear).toBe(true);
		expect(boxesOverlap(grow(box, spec.margin), taken[0] ?? box)).toBe(false);
		expect(box.x).toBeGreaterThanOrEqual(area.left);
		expect(box.x + box.width).toBeLessThanOrEqual(area.right);
		expect(box.y).toBeGreaterThanOrEqual(area.top);
		expect(box.y + box.height).toBeLessThanOrEqual(area.bottom);
	});

	it("prefers the spot nearer its run when two are free", () => {
		const left = placeLabel({ ...spec, near: { from: 55, to: 60 } }, [], []).box;
		const right = placeLabel({ ...spec, near: { from: 330, to: 340 } }, [], []).box;
		expect(left.x).toBeLessThan(right.x);
		expect(left.x).toBeLessThanOrEqual(60);
		expect(right.x + right.width).toBeGreaterThanOrEqual(330);
	});

	it("weighs the distance to the anchor line more than the distance along it", () => {
		// A wall from the plot's top to its bottom on the run: going round it along the row costs 70 px, going up
		// to the free rows above it costs about 70 px of height (centred 79), and height counts more.
		const wall = [{ x: 60, y: 90, width: 130, height: 150 }];
		const { box, clear } = placeLabel({ ...spec, near: { from: 100, to: 120 } }, [], wall);
		expect(clear).toBe(true);
		expect(box.x).toBeGreaterThanOrEqual(190);
		expect(Math.abs(box.y + box.height / 2 - 150)).toBeLessThan(8);
	});

	it("a label on the far side of its run costs the distance from the run's end", () => {
		const { box } = placeLabel({ ...spec, near: { from: 300, to: 340 } }, [], []);
		// Its right edge has to reach the run (not its left edge): the first x whose right edge is at 300.
		expect(box.x).toBe(221);
		const toTheLeft = placeLabel({ ...spec, near: { from: 55, to: 60 } }, [], []).box;
		expect(toTheLeft.x).toBe(51);
	});

	it("only counts the gap past the run's end, so any spot over a wide run is as good", () => {
		// The row nearest the anchor is walled off up to x 230; a long run (60-300) makes every x equal, so the
		// nearer row wins even though its spot is far from where the run begins.
		const wall = [{ x: 0, y: 130, width: 230, height: 40 }];
		const { box } = placeLabel({ ...spec, near: { from: 60, to: 300 }, rows: [100, 140] }, [], wall);
		expect(box.y).toBe(140);
		expect(box.x).toBeGreaterThanOrEqual(232);
	});

	it("can use the plot's very last column and row, and keeps a pixel clear of its edges", () => {
		const bottomRight = placeLabel(
			{ ...spec, near: { from: 349, to: 349 }, anchorY: 236, stepX: 1, stepY: 1 },
			[],
			[],
		).box;
		expect(bottomRight.x + bottomRight.width).toBe(area.right - 1);
		expect(bottomRight.y + bottomRight.height).toBe(area.bottom - 1);
		const topLeft = placeLabel({ ...spec, near: { from: 50, to: 55 }, anchorY: 40, stepX: 1 }, [], []).box;
		expect(topLeft.x).toBe(area.left + 1);
		expect(topLeft.y).toBe(area.top + 1);
	});

	it("never goes past the plot's right edge, even when that is the only clear spot", () => {
		// A line just inside the edge: only a label poking out beyond the plot would clear it.
		const wall = [
			{ x: 267.5, y: area.top },
			{ x: 267.5, y: area.bottom },
		];
		const { box, clear } = placeLabel({ ...spec, near: { from: 349, to: 349 }, stepX: 1 }, [wall], []);
		expect(clear).toBe(true);
		expect(box.x + box.width).toBeLessThanOrEqual(area.right - 1);
		// The nearest clear spot is the one just left of the line: its padded right edge (2 px of margin) stays left of
		// 267.5, and no spot to the right of the line is on offer (that would poke out of the plot).
		expect(box.x).toBe(185);
	});

	it("when nothing is free it reports so, and picks the spot that touches the fewest", () => {
		const walls = [flat(60), flat(100), flat(140), flat(180), flat(220)];
		const { clear } = placeLabel({ ...spec, width: 80, height: 60 }, walls, []);
		expect(clear).toBe(false);
		const one = placeLabel({ ...spec, height: 18 }, [flat(100)], [{ x: 50, y: 40, width: 300, height: 200 }]);
		expect(one.clear).toBe(false);
	});

	it("only tries the rows it is given", () => {
		const { box } = placeLabel({ ...spec, rows: [60, 200] }, [], []);
		expect([60, 200]).toContain(box.y);
		// Nearer the anchor (150): 200 + 9 = 209 is 59 away, 60 + 9 = 69 is 81 away.
		expect(box.y).toBe(200);
	});

	it("keeps a given row inside the plot", () => {
		expect(placeLabel({ ...spec, rows: [-500] }, [], []).box.y).toBe(41);
		expect(placeLabel({ ...spec, rows: [900] }, [], []).box.y).toBe(221);
	});

	it("a plot too small for the label still answers, pinned to its corner", () => {
		const tiny = { left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10 };
		const { box, clear } = placeLabel({ ...spec, plot: tiny }, [flat(5)], []);
		expect(box).toEqual({ x: 1, y: 1, width: 80, height: 18 });
		expect(clear).toBe(false);
	});

	it("of two spots that cost the same, the first (higher) one wins", () => {
		// Rows 136 and 146 are both 2.5 px from this anchor; 141 would be too but is walled off.
		const { box } = placeLabel({ ...spec, anchorY: 147.5, near: { from: 51, to: 400 } }, [], []);
		expect(box.y).toBe(136);
	});

	it("a step of nothing, or less, is a pixel (the search always ends)", () => {
		const { box, clear } = placeLabel({ ...spec, stepX: 0, stepY: -5, near: { from: 349, to: 349 } }, [], []);
		expect(clear).toBe(true);
		expect(box.x).toBe(269);
		expect(box.y + box.height / 2).toBeCloseTo(150, 0);
		expect(placeLabel({ ...spec, stepX: 0.2, stepY: 0.2 }, [], []).box.x).toBe(51);
	});

	it("answers the same every time (the first of equal spots wins)", () => {
		expect(placeLabel(spec, [flat(150)], [])).toEqual(placeLabel(spec, [flat(150)], []));
	});
});
