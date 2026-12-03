import type { BalanceChart as ChartData } from "@home-budget/core";
import {
	belowZeroRuns,
	clampCentre,
	labelPx,
	makeScale,
	moneyTick,
	monthTicks,
	niceTicks,
	placeLabel,
	plotArea,
	round2,
	textWidth,
	thinLabels,
	type Box,
	type Frame,
	type Point,
} from "./chart-geometry.ts";

/** One "Below zero" label: its plate (with the cross), and whether the words fit beside the cross. */
export interface RunLabel {
	readonly run: { readonly first: number; readonly last: number };
	readonly box: Box;
	readonly withText: boolean;
}

/** The cushion's words: the full words, or just the amount when there is no room for more. */
export interface CushionLabel {
	readonly text: string;
	readonly box: Box;
}

/**
 * Everything the picture is drawn from, as numbers: the plot, the scale, the lines, and where each label goes. Pure
 * (no DOM), so the label rules are tested without a browser.
 *
 * Each "Below zero" label goes where it touches nothing (not the balance line, the zero, cushion or today lines, or
 * another label), nearest its run. When no free spot is big enough for the words, the cross alone is tried; when even
 * that has no free spot the label is left off, and the hatched area, the red line, the legend, the caption and the
 * table still say the balance is below zero. The cushion's words hug their line, above it or just below, at the right
 * end unless something is in the way; when they have no room the amount alone is tried, and then nothing.
 */
export function layoutOf(chart: ChartData, frame: Frame) {
	const font = labelPx(frame.rem);
	const cents = chart.points.map((p) => p.cents);
	// Ticks first (their labels decide the left margin), then the plot, then the scale.
	const roomy = Math.max(2, Math.floor((frame.height - font * 5.6) / (font * 2.6)));
	const ticks = niceTicks(chart.yMinCents, chart.yMaxCents, Math.min(roomy, 6));
	const plot = plotArea(frame, ticks.map(moneyTick));
	const scale = makeScale(plot, chart.points.length, chart.yMinCents, chart.yMaxCents);
	const zeroY = scale.y(0);
	const cushionY = scale.y(chart.cushionCents);
	const cushionText = `Cushion ${moneyTick(chart.cushionCents)}`;
	const todayX = scale.x(chart.todayIndex);
	const todayY = scale.y(cents.at(chart.todayIndex) ?? 0);

	const months = thinLabels(
		monthTicks(chart.points.map((p) => p.date)).map((t) => ({
			label: t.label,
			x: clampCentre(scale.x(t.index), textWidth(t.label, font), 0, frame.width),
			at: scale.x(t.index),
		})),
		font * 5,
	);

	const runs = belowZeroRuns(cents);
	const balance: Point[] = cents.map((c, i) => ({ x: scale.x(i), y: scale.y(c) }));
	const lines: Point[][] = [
		balance,
		[
			{ x: plot.left, y: zeroY },
			{ x: plot.right, y: zeroY },
		],
		[
			{ x: plot.left, y: cushionY },
			{ x: plot.right, y: cushionY },
		],
		[
			{ x: todayX, y: plot.top },
			{ x: todayX, y: plot.bottom },
		],
	];
	const taken: Box[] = [];
	const labelWidth = textWidth("Below zero", font) + font * 1.4;
	const runLabels = runs.flatMap((run): RunLabel[] => {
		const spec = {
			plot,
			near: { from: scale.x(run.first), to: scale.x(run.last) },
			anchorY: zeroY,
			margin: round2(font * 0.2),
			stepX: round2(font * 0.5),
			stepY: round2(font * 0.5),
			height: round2(font * 1.4),
		};
		const full = placeLabel({ ...spec, width: round2(labelWidth + font * 0.2) }, lines, taken);
		const placed = full.clear ? full : placeLabel({ ...spec, width: round2(font * 1.0) }, lines, taken);
		if (!placed.clear) return [];
		taken.push(placed.box);
		return [{ run, box: placed.box, withText: full.clear }];
	});

	const cushionHeight = round2(font * 1.3);
	const cushionLabel = placeCushion(
		[cushionText, moneyTick(chart.cushionCents)],
		(width) =>
			placeLabel(
				{
					plot,
					width,
					height: cushionHeight,
					near: { from: plot.right - width, to: plot.right },
					anchorY: cushionY,
					margin: round2(font * 0.1),
					stepX: round2(font * 0.5),
					stepY: round2(font * 0.5),
					rows: [round2(cushionY - cushionHeight - font * 0.15), round2(cushionY + font * 0.15)],
				},
				lines,
				taken,
			),
		(text) => textWidth(text, font),
	);

	return {
		font,
		lines,
		cents,
		ticks,
		plot,
		scale,
		zeroY,
		cushionY,
		todayX,
		todayY,
		months,
		runs,
		runLabels,
		cushionLabel,
	};
}

/** The first of `texts` (longest first) that has a clear spot, with its box; none when none does. */
export function placeCushion(
	texts: readonly string[],
	place: (width: number) => { readonly box: Box; readonly clear: boolean },
	widthOf: (text: string) => number,
): CushionLabel | undefined {
	for (const text of texts) {
		const spot = place(widthOf(text));
		if (spot.clear) return { text, box: spot.box };
	}
	return undefined;
}
