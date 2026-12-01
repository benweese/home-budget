/**
 * The balance chart's geometry, as pure functions: whole cents and day indexes in, pixel numbers and path strings
 * out. No page, no DOM, and no money rules: the view model already decided what is below zero, which days are
 * weekends and where the y-domain ends. This only turns those facts into places on a canvas.
 *
 * The canvas is sized from what the page measures (its width and the root font size), so the chart's text is real
 * text at the reader's text size and the picture keeps its proportions. Every number is rounded to two decimals so
 * the SVG attributes stay short and the tests can compare them.
 */

import { formatMoney, type IsoDate } from "@home-budget/core";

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

/** Whole cents → the label for a y tick: "$5,000", "-$500", "$0"; core's formatter, without ".00". */
export function moneyTick(cents: number): string {
	return formatMoney(cents).replace(/\.00$/, "");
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
