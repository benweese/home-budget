import { formatMoney, type BalanceChart as ChartData, type ChartStat } from "@home-budget/core";
import type { RefObject } from "preact";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import {
	bandSpan,
	belowZeroArea,
	frameFor,
	linePath,
	moneyTick,
	round2,
	type Frame,
} from "./chart-geometry.ts";
import { layoutOf } from "./chart-layout.ts";
import { dayRows } from "./chart-rows.ts";

/** Until the page has measured itself (and where there is no layout at all) the chart is drawn at a phone's width. */
const FIRST_FRAME = { width: 342, rem: 16 };

/**
 * The size the chart is drawn at: the width of its box and the size of 1rem in px (a hidden 1rem square is
 * observed, so a change of text size redraws it). The picture is drawn pixel for pixel, so its labels are real text
 * at the reader's text size.
 */
function useFrame(): {
	box: RefObject<HTMLDivElement | null>;
	probe: RefObject<HTMLSpanElement | null>;
	frame: Frame;
} {
	const box = useRef<HTMLDivElement>(null);
	const probe = useRef<HTMLSpanElement>(null);
	const [size, setSize] = useState(FIRST_FRAME);
	useLayoutEffect(() => {
		const measure = (): void => {
			const width = box.current?.clientWidth ?? 0;
			const rem = probe.current?.getBoundingClientRect().height ?? 0;
			if (width <= 0 || rem <= 0) return;
			setSize((before) => (before.width === width && before.rem === rem ? before : { width, rem }));
		};
		measure();
		const observer = new ResizeObserver(measure);
		if (box.current !== null) observer.observe(box.current);
		if (probe.current !== null) observer.observe(probe.current);
		return () => {
			observer.disconnect();
		};
	}, []);
	return { box, probe, frame: frameFor(size.width, size.rem) };
}

/** The day columns of the picture: bands, grid, zero, cushion, line, markers, labels. */
function Picture({ chart, frame, id }: { chart: ChartData; frame: Frame; id: string }) {
	// The label search is the costly part and depends only on the data and the size, so a re-render keeps its answer.
	const { width, height, rem } = frame;
	const layout = useMemo(() => layoutOf(chart, { width, height, rem }), [chart, width, height, rem]);
	const {
		font,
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
	} = layout;

	return (
		<>
			<defs>
				<pattern
					id={`${id}-hatch`}
					width="6"
					height="6"
					patternUnits="userSpaceOnUse"
					patternTransform="rotate(45)"
				>
					<rect width="6" height="6" class="dash-hatch-bg" />
					<line x1="0" y1="0" x2="0" y2="6" class="dash-hatch-line" stroke-width="2.5" />
				</pattern>
			</defs>

			{chart.bands.map((band) => {
				const span = bandSpan(band.firstIndex, band.lastIndex, scale, plot);
				return (
					<g key={band.from} class={`dash-band dash-band--${band.kind}`}>
						<title>{band.kind === "holiday" ? `Bank holiday: ${band.name}` : band.name}</title>
						<rect x={span.x} y={plot.top} width={span.width} height={plot.height} class="dash-band-fill" />
						<rect
							x={span.x}
							y={round2(plot.bottom - font * (band.kind === "holiday" ? 0.55 : 0.3))}
							width={span.width}
							height={round2(font * (band.kind === "holiday" ? 0.55 : 0.3))}
							class={`dash-band-flag dash-band-flag--${band.kind}`}
						/>
					</g>
				);
			})}

			{ticks.map((t) => (
				<line key={t} x1={plot.left} x2={plot.right} y1={scale.y(t)} y2={scale.y(t)} class="dash-grid" />
			))}

			{runs.map((run) => (
				<path
					key={run.first}
					d={belowZeroArea(run, cents, scale)}
					fill={`url(#${id}-hatch)`}
					class="dash-below-area"
				/>
			))}

			<line x1={plot.left} x2={plot.right} y1={zeroY} y2={zeroY} class="dash-zero" />
			<line
				x1={plot.left}
				x2={plot.right}
				y1={cushionY}
				y2={cushionY}
				class="dash-cushion"
				stroke-dasharray="6 4"
			/>
			{cushionLabel !== undefined && (
				<text
					x={round2(cushionLabel.box.x + cushionLabel.box.width)}
					y={round2(cushionLabel.box.y + font * 0.95)}
					text-anchor="end"
					font-size={font}
					class="dash-text dash-text--cushion"
					paint-order="stroke"
				>
					{cushionLabel.text}
				</text>
			)}

			{chart.paydays.map((p) => (
				<g key={p.date} class="dash-payday">
					<line
						x1={scale.x(p.index)}
						x2={scale.x(p.index)}
						y1={plot.top}
						y2={plot.bottom}
						class="dash-payday-line"
						stroke-dasharray="1 4"
					/>
					<path
						d={`M${String(round2(scale.x(p.index) - font * 0.4))},${String(round2(plot.top - font * 0.85))} L${String(round2(scale.x(p.index) + font * 0.4))},${String(round2(plot.top - font * 0.85))} L${String(scale.x(p.index))},${String(round2(plot.top - font * 0.1))} Z`}
						class={p.mortgage ? "dash-payday-mark dash-payday-mark--mortgage" : "dash-payday-mark"}
					/>
				</g>
			))}

			{/* The plate hides the hatching behind the words; it is placed clear of every line (see placeLabel). */}
			{runLabels.map(({ run, box, withText }) => (
				<g key={run.first} class="dash-below-label">
					<rect
						x={box.x}
						y={box.y}
						width={box.width}
						height={box.height}
						rx={round2(font * 0.25)}
						class="dash-label-plate"
					/>
					<path
						d={`M${String(round2(box.x + font * 0.2))},${String(round2(box.y + font * 0.45))} l${String(round2(font * 0.6))},${String(round2(font * 0.6))} m${String(round2(-font * 0.6))},0 l${String(round2(font * 0.6))},${String(round2(-font * 0.6))}`}
						class="dash-below-cross"
					/>
					{withText && (
						<text
							x={round2(box.x + font * 1.2)}
							y={round2(box.y + font * 1.0)}
							font-size={font}
							class="dash-text dash-text--below"
							paint-order="stroke"
						>
							Below zero
						</text>
					)}
				</g>
			))}

			<path
				d={linePath(chart.points.map((_, i) => ({ x: scale.x(i), y: scale.y(cents.at(i) ?? 0) })))}
				class="dash-line"
			/>
			{runs.map((run) => (
				<path
					key={run.first}
					d={linePath(
						Array.from({ length: run.last - run.first + 1 }, (_, k) => ({
							x: scale.x(run.first + k),
							y: scale.y(cents.at(run.first + k) ?? 0),
						})),
					)}
					class="dash-line dash-line--below"
				/>
			))}

			<line x1={todayX} x2={todayX} y1={plot.top - font * 1.3} y2={plot.bottom} class="dash-today-line" />
			<circle cx={todayX} cy={todayY} r={round2(font * 0.32)} class="dash-today-dot" />
			<text
				x={todayX}
				y={round2(plot.top - font * 1.5)}
				font-size={font}
				class="dash-text dash-text--today"
				paint-order="stroke"
			>
				Today
			</text>

			{ticks.map((t) => (
				<text
					key={t}
					x={round2(plot.left - font * 0.75)}
					y={scale.y(t)}
					text-anchor="end"
					dominant-baseline="central"
					font-size={font}
					class="dash-text dash-text--axis"
				>
					{moneyTick(t)}
				</text>
			))}
			{months.map((m) => (
				<g key={m.label}>
					<line
						x1={m.at}
						x2={m.at}
						y1={plot.bottom}
						y2={round2(plot.bottom + font * 0.3)}
						class="dash-axis-tick"
					/>
					<text
						x={m.x}
						y={round2(plot.bottom + font * 1.45)}
						text-anchor="middle"
						font-size={font}
						class="dash-text dash-text--axis"
					>
						{m.label}
					</text>
				</g>
			))}
		</>
	);
}

/** U+2212, the drawn minus: the app's money rule shows money out with it (a hyphen is too short beside digits). */
const MINUS = "\u2212";

/**
 * A balance in the money colours: below zero red with a minus, above zero green with no sign, zero plain. The sign and the
 * words carry the meaning, never the colour alone; a screen reader hears "minus" (it doesn't reliably speak U+2212).
 */
function StatMoney({ cents }: { cents: number }) {
	const out = cents < 0;
	return (
		<span class={`hb-amount dash-money dash-money--${out ? "out" : cents > 0 ? "in" : "zero"}`}>
			{out && <span aria-hidden="true">{MINUS}</span>}
			{out && <span class="visually-hidden">minus </span>}
			{formatMoney(Math.abs(cents))}
		</span>
	);
}

/** The chart's facts as a list of term and value (a native `dl`), so the numbers are read, not decoded from a paragraph. */
function ChartStats({ stats }: { stats: readonly ChartStat[] }) {
	return (
		<dl class="dash-stats">
			{stats.map((stat) => (
				<div key={stat.key} class={`dash-stat dash-stat--${stat.key}`}>
					<dt>{stat.term}</dt>
					{"cents" in stat ? (
						<dd>
							<StatMoney cents={stat.cents} />
							<span class="visually-hidden">, </span>
							<span class="dash-stat-day">{stat.day}</span>
						</dd>
					) : (
						<dd class={stat.flagged ? "dash-stat-count dash-stat-count--flagged" : "dash-stat-count"}>
							{stat.count}
						</dd>
					)}
				</div>
			))}
		</dl>
	);
}

const LEGEND: readonly { readonly key: string; readonly label: string }[] = [
	{ key: "line", label: "Balance at the end of the day" },
	{ key: "cushion", label: "Cushion" },
	{ key: "weekend", label: "Weekend" },
	{ key: "holiday", label: "Bank holiday" },
	{ key: "payday", label: "Payday" },
	{ key: "mortgage", label: "Mortgage payday" },
	{ key: "below", label: "Below zero" },
];

/**
 * The balance chart: a hand-drawn SVG (no library; geometry only through SVG attributes, so the strict CSP holds)
 * of the 90-day forecast. It is an image named by the view model's summary (what it is and its range). The facts a
 * person asks for (today, lowest, highest, days below zero and under the cushion) are a list above it, and the same
 * days are a real table under "Show the numbers". Weekends, bank holidays, paydays, today, the cushion and below-zero stretches all
 * differ by shape, pattern or words, never colour alone.
 */
export function BalanceChart({ chart }: { chart: ChartData }) {
	const id = useId();
	const captionId = `${id}-caption`;
	const { box, probe, frame } = useFrame();
	return (
		<figure class="dash-figure">
			<figcaption id={captionId} class="dash-caption" aria-hidden="true">
				{chart.summary}
			</figcaption>
			<ChartStats stats={chart.stats} />
			<div ref={box} class="dash-chart-box">
				<span ref={probe} class="dash-chart-probe" aria-hidden="true" />
				<svg
					role="img"
					aria-labelledby={captionId}
					viewBox={`0 0 ${String(frame.width)} ${String(frame.height)}`}
					width={frame.width}
					height={frame.height}
					class="dash-chart"
					focusable="false"
				>
					<Picture chart={chart} frame={frame} id={id} />
				</svg>
			</div>
			<ul class="dash-legend" aria-label="What the chart shows">
				{LEGEND.map((item) => (
					<li key={item.key}>
						{item.key === "payday" || item.key === "mortgage" ? (
							<svg
								class="dash-sw-mark"
								width="16"
								height="14"
								viewBox="0 0 16 14"
								aria-hidden="true"
								focusable="false"
							>
								<path
									d="M2,2 L14,2 L8,12 Z"
									class={
										item.key === "mortgage"
											? "dash-payday-mark dash-payday-mark--mortgage"
											: "dash-payday-mark"
									}
								/>
							</svg>
						) : (
							<span class={`dash-sw dash-sw--${item.key}`} aria-hidden="true" />
						)}
						{item.label}
					</li>
				))}
			</ul>
		</figure>
	);
}

/** "Show the numbers": every day of the chart as a table (the picture's words), behind a native details control. */
export function ChartNumbers({ chart }: { chart: ChartData }) {
	const rows = dayRows(chart);
	return (
		<details class="dash-numbers">
			<summary>Show the numbers</summary>
			<table class="dash-table">
				<caption>Checking balance at the end of each day</caption>
				<thead>
					<tr>
						<th scope="col">Day</th>
						<th scope="col">Ends at</th>
						<th scope="col">Notes</th>
					</tr>
				</thead>
				<tbody>
					{rows.map((row) => (
						<tr key={row.date} class={row.belowZero ? "dash-row--below" : undefined}>
							<th scope="row">{row.day}</th>
							<td class="hb-amount">{row.balance}</td>
							<td>{row.notes.join(", ")}</td>
						</tr>
					))}
				</tbody>
			</table>
		</details>
	);
}
