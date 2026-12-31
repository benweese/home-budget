/**
 * The dashboard's widget registry. Each widget is a card a person can place on the grid: its facts (id, title, who may
 * have it, how many columns and rows it takes, whether it starts hidden on a phone) live in core's widget table
 * (`MOVABLE_WIDGETS`, which the Worker checks a saved layout against); this file adds what only the page knows: how to draw
 * it, and its settings if it has any. `WIDGET_VIEWS` is a `Record` over every id in that table, so a widget added there
 * is a type error here until it has a view, and `widgetRegistry` joins the two for the page to read in one place.
 *
 * A new widget (flags, the inbox, insights, ...): add its id to `DashboardWidgetId` and a row to `MOVABLE_WIDGETS`
 * (core/src/dashboard-widgets.ts), then one `WIDGET_VIEWS` entry here. Nothing else changes: the grid, the edit controls,
 * saving, a member's audience and the gallery read the registry.
 */

import {
	CHART_DAYS,
	MOVABLE_WIDGETS,
	TILE_CHOICES,
	TREND_MONTHS,
	isMovableWidget,
	formatMoment,
	tilesShown,
	widgetTitle,
	TODO_POINTER_TEXT,
	type ChartDays,
	type DashboardHome,
	type DashboardMode,
	type DashboardWidget,
	type MovableWidgetId,
	type TrendMonths,
	type WidgetSpec,
} from "@home-budget/core";
import type { ComponentChild } from "preact";
import { useId } from "preact/hooks";
import { AnswerCard } from "../../components/AnswerCard.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { Icon } from "../../components/Icon.tsx";
import { LinkButton } from "../../components/LinkButton.tsx";
import { Money, MoneyParts } from "../../components/Money.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { PATHS } from "../../paths.ts";
import { FlagsCard } from "../flags/FlagsCard.tsx";
import { EnvelopeCards } from "../spend/EnvelopeCards.tsx";
import { AddCharge } from "./AddCharge.tsx";
import { BalanceChart, ChartNumbers } from "./BalanceChart.tsx";
import type { DashboardController } from "./dashboard-controller.ts";
import { InsightsWidget, type InsightsWidgetId } from "./insights-widgets.tsx";
import { NetWorthWidget } from "./net-worth-widget.tsx";
import { WeekAheadCardView } from "./week-ahead-widget.tsx";
import { YearReviewWidget } from "./year-review-widget.tsx";

/** What a widget's view is given. `ctrl` is missing where the page is shown without a form (the gallery). */
export interface WidgetContext {
	readonly home: DashboardHome;
	readonly widget: DashboardWidget;
	readonly ctrl: DashboardController | undefined;
	/** The most months any Last few months card on this screen is set to (0 when there is none): the Insights read covers them all at once. */
	readonly insightsMonths: number;
}

/** What a widget settings control is given: the context, the layout it edits and the controller that saves. */
export interface SettingsContext {
	readonly id: MovableWidgetId;
	readonly widget: DashboardWidget;
	readonly mode: DashboardMode;
	readonly ctrl: DashboardController;
}

/** What the page adds to a widget's facts. */
export interface WidgetView {
	/** The card's content, or null when it draws nothing now. */
	readonly render: (
		ctx: WidgetContext & { readonly noteInStatus: boolean; readonly todoShown: boolean },
	) => ComponentChild;
	/** The name the card shows, when it isn't the table's (Owed to family reads "Owed to <lender>"). */
	readonly titleFor?: (home: DashboardHome) => string;
	/** The controls for what the card shows, when it has any (`settings` in the table says which kind). */
	readonly settingsView?: (ctx: SettingsContext) => ComponentChild;
}

function Verdict({ home }: { home: DashboardHome }) {
	const { verdict } = home;
	return (
		<AnswerCard tone={verdict.tone} heading={verdict.headline} icon={verdict.icon}>
			<p>{verdict.reason}</p>
		</AnswerCard>
	);
}

/** The bank-pull line (words + icon) and the Reconcile link: on for the admin, off with its reason for anyone else. */
function JobHealth({ home, onTodo }: { home: DashboardHome; onTodo: boolean }) {
	const { jobHealth } = home;
	const { reconcile } = jobHealth;
	// The admin's warnings are a row of the To do card while it is shown, so they are not said twice.
	const pointer = onTodo && home.viewer.isAdmin && !jobHealth.ok;
	return (
		<div class="dash-health">
			<p class={`dash-health-line${jobHealth.ok ? "" : " dash-health-line--warn"}`}>
				<Icon name={jobHealth.icon} />
				<span>{pointer ? TODO_POINTER_TEXT : jobHealth.text}</span>
			</p>
			{reconcile.enabled ? (
				<LinkButton href={PATHS.reconcile} internal>
					{reconcile.label}
				</LinkButton>
			) : (
				<Button variant="secondary" unavailableReason={reconcile.disabledReason ?? ""}>
					{reconcile.label}
				</Button>
			)}
		</div>
	);
}

/**
 * One outlined card for the two status lines under the verdict: the bank pull (with the Reconcile button) and, when
 * there are any, the payments that need a note. Every fact and state is still there; only the box is shared.
 */
function StatusCard({ home, withNote, onTodo }: { home: DashboardHome; withNote: boolean; onTodo: boolean }) {
	return (
		<div class="card dash-status">
			<JobHealth home={home} onTodo={onTodo} />
			{withNote && !onTodo && <NeedsNoteLine home={home} />}
		</div>
	);
}

/** "2 Venmo payments need a note": nothing at all when there are none. */
function NeedsNoteLine({ home }: { home: DashboardHome }) {
	if (home.needsNote.count === 0) return null;
	return (
		<p class="dash-needs-note">
			<Icon name="info" />
			<span>{home.needsNote.text}</span>
		</p>
	);
}

/**
 * "At a glance": one outlined card holding the four raised tiles, each a label, a value and a small line. The words
 * carry the lock; the icon only repeats it.
 */
function Tiles({ home, widget }: { home: DashboardHome; widget: DashboardWidget }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card dash-glance" aria-labelledby={labelledBy}>
			<h2 id={titleId}>At a glance</h2>
			{home.freshness.asOfText !== undefined && <p class="dash-asof">{home.freshness.asOfText}</p>}
			<dl class="dash-tiles">
				{tilesShown(home.tiles, widget.show).map((tile) => (
					<div key={tile.id} class={`dash-tile${tile.dimmed ? " dash-tile--dimmed" : ""}`}>
						<dt>{tile.label}</dt>
						<dd class="hb-amount dash-tile-value">
							{tile.icon === "lock" && <Icon name="lock" />}
							<MoneyParts parts={tile.valueParts} />
						</dd>
						{tile.sub !== "" && (
							<dd class="dash-tile-sub hb-amount">
								<MoneyParts parts={tile.subParts} />
							</dd>
						)}
					</div>
				))}
			</dl>
		</section>
	);
}

function Savings({ home }: { home: DashboardHome }) {
	const { savings } = home;
	return (
		<section class="card dash-savings">
			<h2>Savings</h2>
			{savings.cents === undefined || savings.asOf === undefined ? (
				<p>Not set up yet.</p>
			) : (
				<>
					<p class="dash-widget-value">
						<Money cents={savings.cents} />
					</p>
					<p class="dash-widget-sub">As of {formatMoment(savings.asOf)}</p>
				</>
			)}
			{savings.backup !== undefined && savings.backup.state !== "no-target" && (
				<div class="dash-backup">
					<p class="dash-backup-text">{savings.backup.text}</p>
					{savings.backup.state !== "no-savings" && (
						<progress
							class="dash-backup-bar"
							max={100}
							value={savings.backup.percent}
							aria-label="Backup fund progress"
							aria-valuetext={`${String(savings.backup.percent)} percent of the target`}
						/>
					)}
				</div>
			)}
		</section>
	);
}

function Owed({ home }: { home: DashboardHome }) {
	const { owedToFamily } = home;
	return (
		<section class="card dash-owed">
			<h2>{owedToFamily.title}</h2>
			{owedToFamily.balanceCents === undefined ? (
				<p>Not set up yet.</p>
			) : (
				<p class="dash-widget-value">
					<Money cents={owedToFamily.balanceCents} />
				</p>
			)}
		</section>
	);
}

function Chart({ home, widget }: { home: DashboardHome; widget: DashboardWidget }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const chart = home.charts[widget.show.chartDays];
	return (
		<section class="card dash-chart-card" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{`Checking balance, next ${String(chart.points.length)} days`}</h2>
			<BalanceChart chart={chart} />
			<ChartNumbers chart={chart} />
		</section>
	);
}

function Envelopes({ home }: { home: DashboardHome }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card dash-envelopes" aria-labelledby={labelledBy}>
			<EnvelopeCards home={home} titleId={titleId} />
		</section>
	);
}

const CHART_CHOICES = CHART_DAYS.map((d) => ({ value: String(d), label: `Next ${String(d)} days` }));

/** At a glance: the tiles as checkboxes. */
function TileSettings({ id, widget, mode, ctrl }: SettingsContext) {
	const title = widgetTitle(id);
	// Reading what the last edit said draws the boxes again when an edit is turned down (the last tile), so a box the page
	// didn't take goes back to what it was.
	const said = ctrl.arrangeSay.value;
	return (
		<fieldset class="dash-settings-body" data-said={said === "" ? undefined : "yes"}>
			<legend>{`Tiles shown in ${title}`}</legend>
			{TILE_CHOICES.map((tile) => (
				<CheckboxField
					key={tile.id}
					label={tile.label}
					checked={widget.show.tiles.includes(tile.id)}
					onChange={(on) => {
						ctrl.setShow(mode, id, {
							tiles: on ? [...widget.show.tiles, tile.id] : widget.show.tiles.filter((t) => t !== tile.id),
						});
					}}
				/>
			))}
		</fieldset>
	);
}

/** The balance chart: how many days it covers. */
function ChartSettings({ id, widget, mode, ctrl }: SettingsContext) {
	return (
		<div class="dash-settings-body">
			<SelectField
				label="Days the balance chart covers"
				value={String(widget.show.chartDays)}
				options={CHART_CHOICES}
				onChange={(value) => {
					const days = CHART_DAYS.find((d) => String(d) === value);
					if (days !== undefined) ctrl.setShow(mode, id, { chartDays: days satisfies ChartDays });
				}}
			/>
		</div>
	);
}

const MONTH_CHOICES = TREND_MONTHS.map((m) => ({ value: String(m), label: `Last ${String(m)} months` }));

/** Last few months: how many months it shows (saved per person and per screen, like the chart's days). */
function MonthsSettings({ id, widget, mode, ctrl }: SettingsContext) {
	return (
		<div class="dash-settings-body">
			<SelectField
				label="Months Last few months shows"
				value={String(widget.show.months)}
				options={MONTH_CHOICES}
				onChange={(value) => {
					const months = TREND_MONTHS.find((m) => String(m) === value);
					if (months !== undefined) ctrl.setShow(mode, id, { months: months satisfies TrendMonths });
				}}
			/>
		</div>
	);
}

/** An Insights card (MR-230): it reads the dashboard controller's one shared read, so with no controller (the gallery's dashboard states) it draws nothing. */
const insights = (id: InsightsWidgetId, settingsView?: WidgetView["settingsView"]): WidgetView => ({
	render: ({ ctrl, widget, insightsMonths }) =>
		ctrl === undefined ? null : (
			<InsightsWidget id={id} ctrl={ctrl} months={widget.show.months} pageMonths={insightsMonths} />
		),
	...(settingsView === undefined ? {} : { settingsView }),
});

/** Every widget's view. A new id in the core table is a type error here until it has one. */
export const WIDGET_VIEWS: Readonly<Record<MovableWidgetId, WidgetView>> = {
	verdict: { render: ({ home }) => <Verdict home={home} /> },
	"job-health": {
		render: ({ home, noteInStatus, todoShown }) => (
			<StatusCard home={home} withNote={noteInStatus} onTodo={todoShown} />
		),
	},
	// The To do card (MR-475) reads on its own (the dashboard controller's `flags`); without one (the gallery's plain views) it draws nothing.
	flags: {
		render: ({ home, ctrl }) =>
			ctrl?.flags === undefined ? null : (
				<FlagsCard
					flags={ctrl.flags}
					health={home.jobHealth}
					reconcileNeeds={home.reconcileNeeds}
					needsNote={home.needsNote.text}
					isAdmin={home.viewer.isAdmin}
				/>
			),
	},
	tiles: { render: ({ home, widget }) => <Tiles home={home} widget={widget} />, settingsView: TileSettings },
	"week-ahead": { render: ({ home }) => <WeekAheadCardView card={home.week} /> },
	savings: { render: ({ home }) => <Savings home={home} /> },
	"owed-to-family": {
		render: ({ home }) => <Owed home={home} />,
		titleFor: (home) => home.owedToFamily.title,
	},
	chart: { render: ({ home, widget }) => <Chart home={home} widget={widget} />, settingsView: ChartSettings },
	envelopes: { render: ({ home }) => <Envelopes home={home} /> },
	"add-charge": {
		render: ({ home, ctrl }) => (ctrl === undefined ? null : <AddCharge ctrl={ctrl} form={home.addCharge} />),
	},
	"insights-highlights": insights("insights-highlights"),
	"insights-month": insights("insights-month"),
	"insights-envelopes": insights("insights-envelopes"),
	"insights-stores": insights("insights-stores"),
	"insights-trend": insights("insights-trend", MonthsSettings),
	"insights-tags": insights("insights-tags"),
	// The Year in review card reads on its own (the controller's `yearReview`); with no controller (the gallery's plain views) it draws nothing.
	"year-review": { render: ({ ctrl }) => (ctrl === undefined ? null : <YearReviewWidget ctrl={ctrl} />) },
	// Net worth reads on its own too.
	"net-worth": { render: ({ ctrl }) => (ctrl === undefined ? null : <NetWorthWidget ctrl={ctrl} />) },
};

/** One widget as the page reads it: the table's facts and the page's view together. */
export type RegisteredWidget = WidgetSpec & WidgetView;

/** Every widget, table and view joined. */
export const widgetRegistry: readonly RegisteredWidget[] = MOVABLE_WIDGETS.map((spec) => ({
	...spec,
	...WIDGET_VIEWS[spec.id],
}));

/** The name a widget goes by on this page (the lender's name for Owed to family). */
export const titleOf = (id: MovableWidgetId, home: DashboardHome): string =>
	WIDGET_VIEWS[id].titleFor?.(home) ?? widgetTitle(id);

/**
 * What one layout entry draws: its widget's view, or for the "needs a note" entry (which belongs to no widget) its own
 * card when the bank-status card isn't there to hold it. The reserved spots and a card the person hid draw nothing.
 * Null: nothing is drawn for it.
 */
export function cardBody(
	widget: DashboardWidget,
	layout: readonly DashboardWidget[],
	home: DashboardHome,
	ctrl: DashboardController | undefined,
): ComponentChild {
	if (!widget.shown || widget.hidden) return null;
	const isShown = (id: DashboardWidget["id"]): boolean =>
		layout.some((w) => w.id === id && w.shown && !w.hidden);
	// Whether the To do card is on this page: it then carries the bank problems and the notes.
	const todoShown = ctrl?.flags !== undefined && isShown("flags");
	if (widget.id === "needs-note") {
		// On the To do card when that is shown; else inside the bank-status card; only without both does it get its own.
		return todoShown || isShown("job-health") || home.needsNote.count === 0 ? null : (
			<div class="card dash-status">
				<NeedsNoteLine home={home} />
			</div>
		);
	}
	if (!isMovableWidget(widget.id)) return null;
	// Every Insights card asks for the same read, wide enough for the widest Last few months card on this screen, so a page with
	// Highlights and a twelve-month card makes one request (six, then twelve, would be two).
	const insightsMonths = layout.reduce(
		(most, w) => (w.id === "insights-trend" && w.shown && !w.hidden ? Math.max(most, w.show.months) : most),
		0,
	);
	return WIDGET_VIEWS[widget.id].render({
		home,
		widget,
		ctrl,
		insightsMonths,
		noteInStatus: isShown("needs-note"),
		todoShown,
	});
}
