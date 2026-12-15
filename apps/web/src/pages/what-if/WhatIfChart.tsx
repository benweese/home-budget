import { formatDay, signedMoney, type WhatIfPoint } from "@home-budget/core";
import { useId } from "preact/hooks";
import { linePath, makeScale, round2, type Plot } from "../dashboard/chart-geometry.ts";
import { WHAT_IF_WORDS as W } from "./what-if-words.ts";

const WIDTH = 600;
const HEIGHT = 240;
const PAD = 12;
const PLOT: Plot = {
	left: PAD,
	top: PAD,
	right: WIDTH - PAD,
	bottom: HEIGHT - PAD,
	width: WIDTH - 2 * PAD,
	height: HEIGHT - 2 * PAD,
};

/**
 * The balance line now (dashed) and with the changes (solid), drawn from the numbers alone: no text in the picture (its words are
 * the facts above it, the legend and the table), so the text size never touches it. The zero line is in the picture whenever the
 * balance comes near it. Different dashes, never colour alone.
 */
export function WhatIfChart({
	points,
	lowNow,
	lowWith,
}: {
	points: readonly WhatIfPoint[];
	lowNow: number;
	lowWith: number;
}) {
	const titleId = useId();
	const all = points.flatMap((p) => [p.baselineCents, p.scenarioCents]);
	const top = Math.max(0, ...all);
	const bottom = Math.min(0, ...all);
	const room = Math.max(1, Math.round((top - bottom) * 0.08));
	const scale = makeScale(PLOT, points.length, bottom - room, top + room);
	const path = (pick: (p: WhatIfPoint) => number): string =>
		linePath(points.map((p, i) => ({ x: scale.x(i), y: scale.y(pick(p)) })));
	const zero = round2(scale.y(0));
	return (
		<svg
			class="whatif-chart"
			viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`}
			role="img"
			aria-labelledby={titleId}
			focusable="false"
		>
			<title id={titleId}>{W.chartSummary(signedMoney(lowNow).text, signedMoney(lowWith).text)}</title>
			<line class="whatif-zero" x1={PLOT.left} x2={PLOT.right} y1={zero} y2={zero} />
			<path class="whatif-line whatif-line--now" d={path((p) => p.baselineCents)} fill="none" />
			<path class="whatif-line whatif-line--with" d={path((p) => p.scenarioCents)} fill="none" />
		</svg>
	);
}

/** The first and last day under the picture, in words. */
export function chartDays(points: readonly WhatIfPoint[]): string {
	const first = points.at(0);
	const last = points.at(-1);
	return first === undefined || last === undefined
		? ""
		: `${formatDay(first.date)} to ${formatDay(last.date)}`;
}
