/**
 * The Insights widgets (MR-230): Highlights, This month vs last month, Spend by envelope, Top stores, Last few months and Tag totals.
 * Each is a card the dashboard's grid places like any other. They all read ONE `InsightsView` (core's `buildInsights`, summed on
 * the server), shared through the dashboard controller, so five widgets are one request. This file only draws: every figure, every
 * sentence, every percent and every bar width comes from core (`barPercents`, `changeText`, the highlight words).
 *
 * How a figure is drawn: the amount is always written (the `Money` component; spending is money out, red with a minus, never
 * colour alone), and a bar beside it is only a picture of the same number (`aria-hidden`, CSS width, no animation, no canvas).
 * The reading order is a list: name, amount, what changed. Every widget has four states: loading, an error with Try again, "not
 * enough history yet" (and what to do), and the figures.
 */

import {
	barPercents,
	changeText,
	COMPARE_GAP_WORDS,
	EMPTY_WORDS,
	TAG_TOTALS_PRIVATE,
	trendWindow,
	usualMonths,
	widgetTitle,
	type InsightsView,
	type MovableWidgetId,
} from "@home-budget/core";
import type { ComponentChild } from "preact";
import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { Money } from "../../components/Money.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { DashboardController, InsightsState } from "./dashboard-controller.ts";

/** The ids of the Insights widgets: every id in core's widget table that starts with `insights-`. */
export type InsightsWidgetId = Extract<MovableWidgetId, `insights-${string}`>;

/** Whether a widget id is one of the five. */
export const isInsightsWidget = (id: string): id is InsightsWidgetId => id.startsWith("insights-");

const ERROR_TITLE = "Couldn't load the insights";

/** One row of a bar list: the name and the amount written, the bar a picture of the same amount, and a line of words under. */
function BarRow({
	name,
	cents,
	percent,
	notes = [],
	dim = false,
}: {
	readonly name: string;
	/** Money spent (a positive size); it is drawn as money out. */
	readonly cents: number;
	/** The bar's width, whole percent (core's `barPercents`). */
	readonly percent: number;
	readonly notes?: readonly string[];
	readonly dim?: boolean;
}) {
	return (
		<li class={`dash-bar${dim ? " dash-bar--dim" : ""}`}>
			<span class="dash-bar-name">{name}</span>
			<Money cents={-cents} class="dash-bar-amount" />
			<span class="dash-bar-track" aria-hidden="true">
				<span class="dash-bar-fill" style={{ "--dash-bar": `${String(percent)}%` }} />
			</span>
			{notes.map((note) => (
				<span key={note} class="dash-bar-note">
					{note}
				</span>
			))}
		</li>
	);
}

/** A list of bars: the biggest sets the scale. */
function Bars({
	children,
	labelledBy,
}: {
	readonly children: ComponentChild;
	/** The id of the heading that names the list, where there is one. */
	readonly labelledBy?: string;
}) {
	// A native list with an explicit role: some browsers drop a list's meaning when its bullets are removed.
	return (
		<ul class="dash-bars" role="list" aria-labelledby={labelledBy}>
			{children}
		</ul>
	);
}

const purchases = (count: number): string => (count === 1 ? "1 purchase" : `${String(count)} purchases`);

// ---------------------------------------------------------------------------------------------------------------
// The five bodies

function HighlightsBody({ view }: { view: InsightsView }) {
	return (
		<ul class="dash-sentences" role="list">
			{view.highlights.map((highlight) => (
				<li key={highlight.kind}>{highlight.text}</li>
			))}
		</ul>
	);
}

function MonthBody({ view }: { view: InsightsView }) {
	const { compare } = view;
	const scale = barPercents([compare.thisCents, compare.available ? compare.lastLikeForLikeCents : 0]);
	return (
		<>
			<p class="dash-in-sub">{compare.available ? compare.rangeText : `${compare.thisLabel}, so far`}</p>
			<Bars>
				<BarRow name={`${compare.thisLabel}, so far`} cents={compare.thisCents} percent={scale.at(0) ?? 0} />
				{compare.available && (
					<BarRow
						name={`${compare.lastLabel}, same days`}
						cents={compare.lastLikeForLikeCents}
						percent={scale.at(1) ?? 0}
						dim
					/>
				)}
			</Bars>
			{compare.available ? (
				<>
					<p class="dash-in-change">{changeText(compare.thisCents, compare.lastLikeForLikeCents)}</p>
					<p class="dash-in-whole">
						All of {compare.lastLabel}: <Money cents={-compare.lastFullCents} />
					</p>
				</>
			) : (
				compare.gap !== undefined && <p class="dash-in-gap">{COMPARE_GAP_WORDS[compare.gap]}</p>
			)}
		</>
	);
}

function EnvelopesBody({ view }: { view: InsightsView }) {
	const rows = view.byEnvelope;
	const scale = barPercents(rows.map((row) => row.thisCents));
	return (
		<>
			<p class="dash-in-sub">{view.compare.thisLabel}, so far</p>
			{rows.length === 0 ? (
				<p>Nothing has been spent from an envelope yet this month.</p>
			) : (
				<Bars>
					{rows.map((row, i) => (
						<BarRow
							key={row.id}
							name={row.kind === "fund" ? `${row.name} (a fund)` : row.name}
							cents={row.thisCents}
							percent={scale.at(i) ?? 0}
							notes={[
								...(row.changeText === "" ? [] : [row.changeText]),
								`${String(row.sharePercent)}% of this month's spending`,
							]}
						/>
					))}
				</Bars>
			)}
			<p class="dash-in-whole">
				All spending: <Money cents={-view.compare.thisCents} />
			</p>
		</>
	);
}

function StoreList({
	rows,
	total,
	headingId,
}: {
	readonly rows: InsightsView["topStores"]["thisMonth"];
	readonly total: number;
	readonly headingId: string;
}) {
	const scale = barPercents([...rows.map((row) => row.cents), total]);
	return rows.length === 0 ? (
		<p>No named stores yet.</p>
	) : (
		<Bars labelledBy={headingId}>
			{rows.map((row, i) => (
				<BarRow
					key={row.key}
					name={row.name}
					cents={row.cents}
					percent={scale.at(i) ?? 0}
					notes={[`${purchases(row.count)}, ${String(row.sharePercent)}% of spending`]}
				/>
			))}
		</Bars>
	);
}

function StoresBody({ view }: { view: InsightsView }) {
	const first = useId();
	const second = useId();
	const { topStores } = view;
	const privateNote = (cents: number): ComponentChild =>
		cents > 0 && (
			<p class="dash-in-private">
				Private purchases, names hidden: <Money cents={-cents} />
			</p>
		);
	return (
		<div class="dash-in-columns">
			<div class="dash-in-part">
				<h3 id={first}>{view.compare.thisLabel}, so far</h3>
				<StoreList rows={topStores.thisMonth} total={0} headingId={first} />
				{privateNote(topStores.privateThisCents)}
			</div>
			<div class="dash-in-part">
				<h3 id={second}>{`Over ${topStores.threeMonthsText}`}</h3>
				<StoreList rows={topStores.lastThreeMonths} total={0} headingId={second} />
				{privateNote(topStores.privateLastThreeCents)}
			</div>
		</div>
	);
}

const monthName = (m: InsightsView["months"][number]): string =>
	`${m.short}${m.current ? " (so far)" : ""}${m.coverage === "from-mid-month" ? " (history began part-way)" : ""}`;

/** How many envelopes Last few months lists before the rest wait under "Other envelopes" (a phone's card stays short). */
const TREND_ENVELOPES_SHOWN = 3;

function TrendList({
	rows,
	months,
}: {
	readonly rows: ReturnType<typeof trendWindow>["rows"];
	readonly months: ReturnType<typeof trendWindow>["months"];
}) {
	return (
		<ul class="dash-trend" role="list">
			{rows.map((row) => {
				const scale = barPercents(row.cents);
				return (
					<li key={row.id} class="dash-trend-item">
						<p class="dash-trend-head">
							<span class="dash-bar-name">{row.kind === "fund" ? `${row.name} (a fund)` : row.name}</span>
							<span>
								In all: <Money cents={-row.totalCents} />
							</span>
						</p>
						<Bars>
							{months.map((m, i) => (
								<BarRow
									key={m.month}
									name={monthName(m)}
									cents={row.cents.at(i) ?? 0}
									percent={scale.at(i) ?? 0}
									dim={!m.current}
								/>
							))}
						</Bars>
					</li>
				);
			})}
		</ul>
	);
}

function TrendBody({ view, months = usualMonths("wide") }: { view: InsightsView; months?: number }) {
	const first = useId();
	const second = useId();
	// Only the months the card is set to: core cuts the view (and each envelope's row) to the same last few.
	const shown = trendWindow(view, months);
	const totals = barPercents(shown.months.map((m) => m.totalCents));
	return (
		<>
			<p class="dash-in-showing">
				{shown.showing}
				{shown.note === undefined ? "" : ` ${shown.note}`}
			</p>
			<div class="dash-in-part">
				<h3 id={first}>All spending</h3>
				<Bars labelledBy={first}>
					{shown.months.map((m, i) => (
						<BarRow
							key={m.month}
							name={monthName(m)}
							cents={m.totalCents}
							percent={totals.at(i) ?? 0}
							notes={[purchases(m.count)]}
						/>
					))}
				</Bars>
			</div>
			<div class="dash-in-part">
				<h3 id={second}>By envelope</h3>
				{shown.rows.length === 0 ? (
					<p>No envelope has had spending yet.</p>
				) : (
					<>
						<TrendList rows={shown.rows.slice(0, TREND_ENVELOPES_SHOWN)} months={shown.months} />
						{shown.rows.length > TREND_ENVELOPES_SHOWN && (
							<details class="dash-trend-more">
								<summary>{`Other envelopes (${String(shown.rows.length - TREND_ENVELOPES_SHOWN)})`}</summary>
								<TrendList rows={shown.rows.slice(TREND_ENVELOPES_SHOWN)} months={shown.months} />
							</details>
						)}
					</>
				)}
			</div>
		</>
	);
}

/**
 * Tag totals (MR-276): this month's lines by tag from the household's list. Every figure and sentence comes from core's
 * `tagTotalsView`; a line the viewer may not read is one row called Private, with no tag in it. A row is a list item, name first.
 */
function TagsBody({ view }: { view: InsightsView }) {
	const totals = view.tagTotals;
	if (totals === undefined) return <p>Tag totals aren't available right now.</p>;
	return (
		<>
			<p class="dash-in-sub">{totals.rangeText}</p>
			{totals.state === "empty" ? (
				<p>{totals.emptyText}</p>
			) : (
				<ul class="dash-tags" role="list">
					{totals.rows.map((row) => (
						<li key={row.tagId} class="dash-tag-row">
							<span class="dash-bar-name">{row.label}</span> <span class="dash-tag-figures">{row.text}</span>
						</li>
					))}
					{totals.private !== undefined && (
						<li class="dash-tag-row dash-tag-row--private">
							<span class="dash-bar-name">{TAG_TOTALS_PRIVATE}</span>{" "}
							<span class="dash-tag-figures">{totals.private.text}</span>
						</li>
					)}
				</ul>
			)}
			{totals.moreCount > 0 && (
				<p class="dash-in-whole">{`${String(totals.moreCount)} more tags not shown.`}</p>
			)}
			<p class="dash-in-whole">
				{`${String(totals.untaggedCount)} ${totals.untaggedCount === 1 ? "line has" : "lines have"} no tag from the list.`}
			</p>
			{totals.unlistedCount > 0 && (
				<p class="dash-in-whole">
					{`${String(totals.unlistedCount)} ${totals.unlistedCount === 1 ? "word is" : "words are"} used in notes but not on the tag list.`}
				</p>
			)}
			<p class="dash-in-gap">A line with two tags counts under each, so add up one row, never the rows.</p>
		</>
	);
}

const BODIES: Readonly<Record<InsightsWidgetId, (view: InsightsView, months: number) => ComponentChild>> = {
	"insights-highlights": (view) => <HighlightsBody view={view} />,
	"insights-month": (view) => <MonthBody view={view} />,
	"insights-envelopes": (view) => <EnvelopesBody view={view} />,
	"insights-stores": (view) => <StoresBody view={view} />,
	"insights-trend": (view, months) => <TrendBody view={view} months={months} />,
	"insights-tags": (view) => <TagsBody view={view} />,
};

// ---------------------------------------------------------------------------------------------------------------
// The card and its states

/** "Not enough history yet", what it means and what to do about it. */
function EmptyState() {
	return (
		<div class="dash-in-empty">
			<h3>{EMPTY_WORDS.title}</h3>
			<p>{EMPTY_WORDS.message}</p>
			<p>{EMPTY_WORDS.action}</p>
		</div>
	);
}

/**
 * The card's body for the state the shared read is in. The box is always in the page (a polite status region that exists before
 * its words do, so they are announced), and when Try again is pressed its button goes away: focus moves to the box, which then
 * says "Loading…", so it is never lost. Only the widget whose button was pressed takes the focus (the others are not asked).
 */
function Status({
	state,
	onRetry,
	children,
}: {
	readonly state: InsightsState;
	readonly onRetry: () => void;
	readonly children: (view: InsightsView) => ComponentChild;
}) {
	const box = useRef<HTMLDivElement>(null);
	const pressed = useRef(false);
	useLayoutEffect(() => {
		if (pressed.current && state.kind === "loading") {
			box.current?.focus();
			pressed.current = false;
		}
	}, [state.kind]);
	return (
		<>
			<div ref={box} tabIndex={-1} role="status" class="load-status dash-in-status">
				{(state.kind === "loading" || state.kind === "idle") && <p>Loading…</p>}
				{state.kind === "error" && (
					<Banner tone="bad" title={ERROR_TITLE}>
						<p>{state.message}</p>
						<Button
							onPress={() => {
								pressed.current = true;
								onRetry();
							}}
						>
							Try again
						</Button>
					</Banner>
				)}
			</div>
			{state.kind === "ready" &&
				(state.view.history.state === "empty" ? <EmptyState /> : children(state.view))}
		</>
	);
}

/**
 * One Insights card for a state: the pure view (the gallery draws each state with it; the dashboard gives it the shared read).
 * The name comes from core's widget table, so the edit controls and the card agree.
 */
export function InsightsWidgetView({
	id,
	state,
	onRetry,
	months = usualMonths("wide"),
}: {
	readonly id: InsightsWidgetId;
	readonly state: InsightsState;
	readonly onRetry: () => void;
	/** How many months Last few months shows (the card's own setting; the other four ignore it). */
	readonly months?: number;
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class={`card dash-insight dash-insight--${id}`} aria-labelledby={labelledBy}>
			<h2 id={titleId}>{widgetTitle(id)}</h2>
			<Status state={state} onRetry={onRetry}>
				{(view) => BODIES[id](view, months)}
			</Status>
		</section>
	);
}

/**
 * An Insights card on the dashboard. It asks the controller for the insights when it appears (the first ask reads, the rest wait for
 * the same answer), so a dashboard with none of them asks for nothing and one with five asks once.
 */
export function InsightsWidget({
	id,
	ctrl,
	months = usualMonths("wide"),
	pageMonths = 0,
}: {
	readonly id: InsightsWidgetId;
	readonly ctrl: DashboardController;
	/** How many months Last few months shows: the read covers at least that many (twelve is a wider read than the usual six). */
	readonly months?: number;
	/** The most months any Last few months card on the page shows: every card asks for that, so the page makes one read. */
	readonly pageMonths?: number;
}) {
	// Only Last few months needs more than the usual read for itself; the others ask for what the page's widest card needs.
	const needs = Math.max(pageMonths, id === "insights-trend" ? months : 0);
	useLayoutEffect(() => {
		void ctrl.loadInsights(false, needs);
	}, [ctrl, needs]);
	// While a wider read is on its way the old view stays, so the card shows what that view covers (and does not say "only 6
	// months so far" about a read that is still going); once the wider one lands it shows what it was set to.
	const read = ctrl.insightsRead.value;
	return (
		<InsightsWidgetView
			id={id}
			state={ctrl.insights.value}
			months={Math.min(months, read)}
			onRetry={() => {
				void ctrl.loadInsights(true, needs);
			}}
		/>
	);
}
