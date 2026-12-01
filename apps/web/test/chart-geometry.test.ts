import { parseIsoDate } from "@home-budget/core";
import { describe, expect, it } from "vitest";
import {
	bandSpan,
	belowZeroArea,
	belowZeroRuns,
	chartRem,
	clampCentre,
	frameFor,
	labelPx,
	linePath,
	makeScale,
	moneyTick,
	monthTicks,
	niceTicks,
	plotArea,
	round2,
	textWidth,
	thinLabels,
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
		expect(moneyTick(-50_000)).toBe("-$500");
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
