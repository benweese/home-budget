/**
 * The balance chart's geometry, as pure functions: whole cents and day indexes in, pixel numbers and path strings
 * out. No page, no DOM, and no money rules: the view model already decided what is below zero, which days are
 * weekends and where the y-domain ends. This only turns those facts into places on a canvas.
 *
 * The canvas is sized from what the page measures (its width and the root font size), so the chart's text is real
 * text at the reader's text size and the picture keeps its proportions. Every number is rounded to two decimals so
 * the SVG attributes stay short and the tests can compare them.
 */

import { signedMoney, type IsoDate } from "@home-budget/core";

/** The canvas the chart is drawn on: its size in px and the size of 1rem in px (what Dynamic Type changes). */
export interface Frame {
	readonly width: number;
	readonly height: number;
	readonly rem: number;
}

/** Where the lines go: the plot's edges in px, and its size. */
export interface Plot {
	readonly left: number;
	readonly top: number;
	readonly right: number;
	readonly bottom: number;
	readonly width: number;
	readonly height: number;
}

/** Rounds to two decimals (an SVG attribute never needs more). */
export const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * The chart follows the reader's text size up to 200% (a 32px root), as WCAG asks, then stops growing: past that
 * its labels would leave no room for the picture, and the caption, the legend and the table under it keep growing.
 */
export const chartRem = (rem: number): number => Math.min(rem, 32);

/** Labels in the chart are this big (13px at a 16px root), so they grow with the text size (up to 200%). */
export const labelPx = (rem: number): number => round2(chartRem(rem) * 0.8125);

/** A rough width of `text` set at `fontPx` (digits and letters average about 0.6em). Enough to leave room. */
export const textWidth = (text: string, fontPx: number): number => round2(text.length * fontPx * 0.6);

/**
 * The canvas for a measured width: about half as tall as wide, never shorter than 15rem (so the line has room on a
 * phone) and never taller than 26rem (so it does not become a wall on a big screen).
 */
export function frameFor(width: number, rem: number): Frame {
	const r = chartRem(rem);
	const height = Math.min(Math.max(width * 0.55, 15 * r), 26 * r);
	return { width: round2(width), height: round2(height), rem };
}

/** Whole cents → the label for a y tick: "$5,000", "−$500", "$0"; core's money rule, without ".00". */
export function moneyTick(cents: number): string {
	return signedMoney(cents).text.replace(/\.00$/, "");
}

/** Round steps in cents, from a dollar up: 1, 2, 5 × 10^k dollars. */
function stepsFrom(minStep: number): number {
	let magnitude = 100;
	for (;;) {
		for (const m of [1, 2, 5]) if (m * magnitude >= minStep) return m * magnitude;
		magnitude *= 10;
	}
}

/**
 * Round-number ticks (whole cents, ascending) inside `[min, max]`: at most `maxCount` of them, on multiples of a
 * 1/2/5 × 10^k dollar step, so zero is a tick whenever the range holds it.
 */
export function niceTicks(min: number, max: number, maxCount: number): number[] {
	const span = max - min;
	if (span <= 0 || maxCount < 2) return span === 0 ? [min] : [];
	const step = stepsFrom(span / (maxCount - 1));
	const ticks: number[] = [];
	// `+ 0` turns -0 into 0.
	for (let t = Math.ceil(min / step) * step + 0; t <= max; t += step) ticks.push(t);
	return ticks;
}

/** The plot's edges: room on the left for the widest tick label, two rows on top (Today, paydays), one below for months. */
export function plotArea(frame: Frame, tickLabels: readonly string[]): Plot {
	const font = labelPx(frame.rem);
	const widest = Math.max(0, ...tickLabels.map((l) => textWidth(l, font)));
	const left = Math.ceil(widest + font * 0.9);
	const right = round2(frame.width - font * 1.2);
	const top = round2(font * 3.4);
	const bottom = round2(frame.height - font * 2.2);
	// A box too small for its margins has no plot rather than a negative one.
	return {
		left,
		top,
		right,
		bottom,
		width: Math.max(0, round2(right - left)),
		height: Math.max(0, round2(bottom - top)),
	};
}

/** Maps day indexes and cents to pixels. */
export interface Scale {
	readonly x: (index: number) => number;
	readonly y: (cents: number) => number;
	/** The width of one day in px. */
	readonly dayWidth: number;
}

/** `count` days spread across the plot's width (a single day sits in the middle); cents run bottom to top. */
export function makeScale(plot: Plot, count: number, yMinCents: number, yMaxCents: number): Scale {
	const dayWidth = count > 1 ? plot.width / (count - 1) : 0;
	const span = yMaxCents - yMinCents;
	return {
		dayWidth,
		x: (index) => round2(count > 1 ? plot.left + index * dayWidth : plot.left + plot.width / 2),
		y: (cents) =>
			round2(span === 0 ? plot.top + plot.height / 2 : plot.top + ((yMaxCents - cents) / span) * plot.height),
	};
}

/** "M x,y L x,y …" through the given pixel points. */
export function linePath(points: readonly { readonly x: number; readonly y: number }[]): string {
	return points.map((p, i) => `${i === 0 ? "M" : "L"}${String(p.x)},${String(p.y)}`).join(" ");
}

/** A run of consecutive days, by index (inclusive). */
export interface Run {
	readonly first: number;
	readonly last: number;
}

/** The runs of consecutive days that end below zero. */
export function belowZeroRuns(cents: readonly number[]): Run[] {
	const runs: Run[] = [];
	cents.forEach((c, index) => {
		if (c >= 0) return;
		const open = runs.at(-1);
		if (open !== undefined && open.last === index - 1)
			runs[runs.length - 1] = { first: open.first, last: index };
		else runs.push({ first: index, last: index });
	});
	return runs;
}

/** Where the line crosses zero between two neighbouring days, as a fraction of the way from the first to the second. */
function crossing(from: number, to: number): number {
	return from === to ? 0 : -from / (to - from);
}

/**
 * The hatched area under zero for one run: from where the line dips below the zero line to where it climbs back
 * (or to the plot's edge when the run touches the first or last day), down along the line. A closed path.
 */
export function belowZeroArea(run: Run, cents: readonly number[], scale: Scale): string {
	const zero = scale.y(0);
	const at = (i: number): number => cents.at(i) ?? 0;
	const startX =
		run.first === 0
			? scale.x(0)
			: round2(
					scale.x(run.first - 1) +
						crossing(at(run.first - 1), at(run.first)) * (scale.x(run.first) - scale.x(run.first - 1)),
				);
	const endX =
		run.last === cents.length - 1
			? scale.x(run.last)
			: round2(
					scale.x(run.last) +
						crossing(at(run.last), at(run.last + 1)) * (scale.x(run.last + 1) - scale.x(run.last)),
				);
	const line: { x: number; y: number }[] = [];
	for (let i = run.first; i <= run.last; i++) line.push({ x: scale.x(i), y: scale.y(at(i)) });
	return `${linePath([{ x: startX, y: zero }, ...line, { x: endX, y: zero }])} Z`;
}

/** The x range of a band of days (inclusive), a half day wider on each side, kept inside the plot. */
export function bandSpan(
	first: number,
	last: number,
	scale: Scale,
	plot: Plot,
): { readonly x: number; readonly width: number } {
	const x0 = Math.max(plot.left, scale.x(first) - scale.dayWidth / 2);
	const x1 = Math.min(plot.right, scale.x(last) + scale.dayWidth / 2);
	return { x: round2(x0), width: round2(Math.max(0, x1 - x0)) };
}

/** A month label under the balance chart. */
export interface MonthTick {
	readonly index: number;
	readonly label: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/**
 * The x-axis labels: the first day shown, and every first of the month after it. A January also says its year
 * ("Jan 2027"), since the chart can cross a new year.
 */
export function monthTicks(dates: readonly IsoDate[]): MonthTick[] {
	const ticks: MonthTick[] = [];
	dates.forEach((date, index) => {
		if (index !== 0 && date.slice(8, 10) !== "01") return;
		const month = Number(date.slice(5, 7));
		const name = MONTHS.at(month - 1) ?? "";
		ticks.push({ index, label: month === 1 && index !== 0 ? `${name} ${date.slice(0, 4)}` : name });
	});
	return ticks;
}

/** Keeps the labels that have room: each must start at least `minGap` px after the one before it. The first always stays. */
export function thinLabels<T extends { readonly x: number }>(labels: readonly T[], minGap: number): T[] {
	const kept: T[] = [];
	for (const label of labels) {
		const before = kept.at(-1);
		if (before === undefined || label.x - before.x >= minGap) kept.push(label);
		else if (kept.length === 1) {
			// The very first label (the starting month) yields to the next month's label rather than the other way round.
			kept[0] = label;
		}
	}
	return kept;
}

/** A label centred on `centre` but kept inside `[min, max]` (its width estimated); the x for text-anchor "middle". */
export function clampCentre(centre: number, width: number, min: number, max: number): number {
	const half = width / 2;
	return round2(Math.min(Math.max(centre, min + half), Math.max(min + half, max - half)));
}

// ---------------------------------------------------------------------------------------------------------------
// Where a label goes: the "Below zero" label must never sit on the balance line, a reference line or another label.

/** A place on the chart, in px. */
export interface Point {
	readonly x: number;
	readonly y: number;
}

/** A rectangle in px: its top-left corner and size. */
export interface Box {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

/** Whether the segment `a`-`b` touches `box` (Liang-Barsky clipping; a segment that only grazes an edge counts). */
export function segmentHitsBox(a: Point, b: Point, box: Box): boolean {
	// Quick no: the segment's own bounding box is clear of the box (most segments of a long line are).
	if (Math.max(a.x, b.x) < box.x || Math.min(a.x, b.x) > box.x + box.width) return false;
	if (Math.max(a.y, b.y) < box.y || Math.min(a.y, b.y) > box.y + box.height) return false;
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	let t0 = 0;
	let t1 = 1;
	const sides: readonly (readonly [number, number])[] = [
		[-dx, a.x - box.x],
		[dx, box.x + box.width - a.x],
		[-dy, a.y - box.y],
		[dy, box.y + box.height - a.y],
	];
	for (const [p, q] of sides) {
		if (p === 0) {
			if (q < 0) return false;
		} else {
			const t = q / p;
			if (p < 0) {
				if (t > t1) return false;
				t0 = Math.max(t0, t);
			} else {
				if (t < t0) return false;
				t1 = Math.min(t1, t);
			}
		}
	}
	return true;
}

/** Whether any segment of the polyline touches `box`. */
export function lineHitsBox(line: readonly Point[], box: Box): boolean {
	return line.some((p, i) => {
		const next = line.at(i + 1);
		return next !== undefined && segmentHitsBox(p, next, box);
	});
}

/** Whether two boxes overlap (boxes that only share an edge do not). */
export function boxesOverlap(a: Box, b: Box): boolean {
	return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** A box grown by `pad` on every side. */
export function grow(box: Box, pad: number): Box {
	return {
		x: round2(box.x - pad),
		y: round2(box.y - pad),
		width: round2(box.width + pad * 2),
		height: round2(box.height + pad * 2),
	};
}

/** What has to be known to find room for a chart label. */
export interface LabelSpec {
	/** The label's size in px (its plate, with a little room round the words). */
	readonly width: number;
	readonly height: number;
	/** Where it may go: the plot's edges. */
	readonly plot: Plot;
	/** The run it belongs to: its x range in px; the nearer the label is to it, the better. */
	readonly near: { readonly from: number; readonly to: number };
	/** The y of the line the label hangs from (the zero line); the nearer, the better. */
	readonly anchorY: number;
	/** Room kept clear round the label, in px. */
	readonly margin: number;
	/** The search steps in px. */
	readonly stepX: number;
	readonly stepY: number;
	/** Only these tops (y, in px) are tried, instead of every row of the plot: a label that must hug its line. */
	readonly rows?: readonly number[];
}

/** Where a chart label ended up. */
export interface Placed {
	readonly box: Box;
	/** Nothing touches it: no line, no box. */
	readonly clear: boolean;
}

/**
 * The best place for a label inside the plot: the spot touching none of the `lines` (the balance, zero, cushion and
 * today lines) or `boxes` (other labels, the cushion words), nearest to its run and to the zero line, else the spot
 * touching the fewest. Ties go to the first spot found (top to bottom, left to right), so the answer never flickers.
 */
export function placeLabel(
	spec: LabelSpec,
	lines: readonly (readonly Point[])[],
	boxes: readonly Box[],
): Placed {
	const { plot, width, height, margin } = spec;
	// A step of nothing (or less) would never end: a pixel is the finest the search goes.
	const stepX = Math.max(spec.stepX, 1);
	const stepY = Math.max(spec.stepY, 1);
	const minX = plot.left + 1;
	const maxX = Math.max(minX, plot.right - width - 1);
	const minY = plot.top + 1;
	const maxY = Math.max(minY, plot.bottom - height - 1);
	const ys: number[] = [];
	if (spec.rows === undefined) for (let y = minY; y <= maxY + 0.001; y += stepY) ys.push(y);
	else ys.push(...spec.rows.map((y) => Math.min(Math.max(y, minY), maxY)));
	let best: { box: Box; hits: number; cost: number } | undefined;
	for (const y of ys) {
		for (let x = minX; x <= maxX + 0.001; x += stepX) {
			const box: Box = { x: round2(x), y: round2(y), width, height };
			const padded = grow(box, margin);
			const hits =
				lines.filter((line) => lineHitsBox(line, padded)).length +
				boxes.filter((other) => boxesOverlap(padded, other)).length;
			const gapX = Math.max(0, spec.near.from - (x + width), x - spec.near.to);
			const cost = gapX + Math.abs(y + height / 2 - spec.anchorY) * 1.5;
			if (best === undefined || hits < best.hits || (hits === best.hits && cost < best.cost - 1e-9))
				best = { box, hits, cost };
		}
	}
	const box = best?.box ?? { x: minX, y: minY, width, height };
	return { box, clear: best !== undefined && best.hits === 0 };
}
