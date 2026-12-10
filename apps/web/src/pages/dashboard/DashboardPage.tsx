import {
	ARRANGE_WORDS,
	CHART_DAYS,
	formatMoment,
	hiddenCards,
	isMovableWidget,
	spansOf,
	spanWords,
	tilesShown,
	TILE_CHOICES,
	settingsKindOf,
	widgetPlace,
	widgetTitle,
	type ChartDays,
	type DashboardHome,
	type DashboardMode,
	type DashboardWidget,
	type MovableWidgetId,
	type WidgetSpan,
} from "@home-budget/core";
import type { ComponentChild } from "preact";
import { useEffect, useId, useState } from "preact/hooks";
import { AnswerCard } from "../../components/AnswerCard.tsx";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { HelpLinks } from "../../components/HelpLinks.tsx";
import { Icon } from "../../components/Icon.tsx";
import { LinkButton } from "../../components/LinkButton.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { Money, MoneyParts } from "../../components/Money.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { AskBobDock } from "../bob/AskBobDock.tsx";
import type { DataSource } from "../../data/data-source.ts";
import { handleProps, placeProps, stepOfKey } from "../../move/drag-move.ts";
import { PATHS } from "../../paths.ts";
import { WIDE_SCREEN, useMatchMedia } from "../../use-match-media.ts";
import { EnvelopeCards } from "../spend/EnvelopeCards.tsx";
import { updatedLine } from "../spend/words.ts";
import { AddCharge } from "./AddCharge.tsx";
import { BalanceChart, ChartNumbers } from "./BalanceChart.tsx";
import { createDashboardController, type DashboardController } from "./dashboard-controller.ts";

function Verdict({ home }: { home: DashboardHome }) {
	const { verdict } = home;
	return (
		<AnswerCard tone={verdict.tone} heading={verdict.headline} icon={verdict.icon}>
			<p>{verdict.reason}</p>
		</AnswerCard>
	);
}

/** The bank-pull line (words + icon) and the Reconcile link: on for the admin, off with its reason for anyone else. */
function JobHealth({ home }: { home: DashboardHome }) {
	const { jobHealth } = home;
	const { reconcile } = jobHealth;
	return (
		<div class="dash-health">
			<p class={`dash-health-line${jobHealth.ok ? "" : " dash-health-line--warn"}`}>
				<Icon name={jobHealth.icon} />
				<span>{jobHealth.text}</span>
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
function StatusCard({ home, withNote }: { home: DashboardHome; withNote: boolean }) {
	return (
		<div class="card dash-status">
			<JobHealth home={home} />
			{withNote && <NeedsNoteLine home={home} />}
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

/**
 * One widget of the layout. The reserved spots (the hidden flags, Ask Bob) keep their place as an empty `hidden`
 * element: no landmark, no name, not focusable, not announced. A card the person hid isn't in the page at all.
 */
function Widget({
	widget,
	layout,
	mode,
	home,
	ctrl,
}: {
	widget: DashboardWidget;
	layout: readonly DashboardWidget[];
	mode: DashboardMode;
	home: DashboardHome;
	ctrl: DashboardController | undefined;
}) {
	if (!widget.shown) return <div hidden data-reserved={widget.id} />;
	if (widget.hidden) return null;
	const isShown = (id: DashboardWidget["id"]): boolean =>
		layout.some((w) => w.id === id && w.shown && !w.hidden);
	const statusShown = isShown("job-health");
	const noteShown = isShown("needs-note");
	const body = ((): ComponentChild => {
		switch (widget.id) {
			case "verdict":
				return <Verdict home={home} />;
			case "job-health":
				return <StatusCard home={home} withNote={noteShown} />;
			case "needs-note":
				// Shown inside the bank-status card (StatusCard); only when that card is not shown does it get its own.
				return statusShown || home.needsNote.count === 0 ? null : (
					<div class="card dash-status">
						<NeedsNoteLine home={home} />
					</div>
				);
			case "tiles":
				return <Tiles home={home} widget={widget} />;
			case "savings":
				return <Savings home={home} />;
			case "owed-to-family":
				return <Owed home={home} />;
			case "chart":
				return <Chart home={home} widget={widget} />;
			case "envelopes":
				return <Envelopes home={home} />;
			case "add-charge":
				return ctrl === undefined ? null : <AddCharge ctrl={ctrl} form={home.addCharge} />;
			default:
				return null;
		}
	})();
	if (body === null) return null;
	const cls = `dash-w dash-w--${widget.id} dash-span-${String(widget.span)}`;
	// Customizing: each card that is on screen gets a bar to drag it by (and the buttons that do the same) and takes a drop.
	if (ctrl?.arranging.value === true && isMovableWidget(widget.id)) {
		return (
			<ArrangeSlot
				id={widget.id}
				title={widget.id === "owed-to-family" ? home.owedToFamily.title : widgetTitle(widget.id)}
				widget={widget}
				cls={cls}
				layout={layout}
				mode={mode}
				ctrl={ctrl}
			>
				{body}
			</ArrangeSlot>
		);
	}
	return <div class={cls}>{body}</div>;
}

const CHART_CHOICES = CHART_DAYS.map((d) => ({ value: String(d), label: `Next ${String(d)} days` }));

/** What a card may show, as controls: the tiles as checkboxes, the chart's days as a select. Only some cards have any. */
function CardSettings({
	id,
	widget,
	mode,
	ctrl,
}: {
	id: MovableWidgetId;
	widget: DashboardWidget;
	mode: DashboardMode;
	ctrl: DashboardController;
}) {
	const kind = settingsKindOf(id);
	const title = widgetTitle(id);
	// Reading what the last edit said draws the boxes again when an edit is turned down (the last tile), so a box the page
	// didn't take goes back to what it was.
	const said = ctrl.arrangeSay.value;
	if (kind === undefined) return null;
	return (
		<details class="dash-settings">
			<summary>{`Settings, ${title}`}</summary>
			{kind === "tiles" ? (
				<fieldset class="dash-settings-body" data-said={said === "" ? undefined : "yes"}>
					<legend>{`Tiles shown in ${title}`}</legend>
					{TILE_CHOICES.map((tile) => (
						<CheckboxField
							key={tile.id}
							label={tile.label}
							checked={widget.show.tiles.includes(tile.id)}
							onChange={(on) => {
								ctrl.setShow(mode, id, {
									tiles: on
										? [...widget.show.tiles, tile.id]
										: widget.show.tiles.filter((t) => t !== tile.id),
								});
							}}
						/>
					))}
				</fieldset>
			) : (
				<div class="dash-settings-body">
					<SelectField
						label={`Days the balance chart covers`}
						value={String(widget.show.chartDays)}
						options={CHART_CHOICES}
						onChange={(value) => {
							const days = CHART_DAYS.find((d) => String(d) === value);
							if (days !== undefined) ctrl.setShow(mode, id, { chartDays: days satisfies ChartDays });
						}}
					/>
				</div>
			)}
		</details>
	);
}

/**
 * A card while the dashboard is being customized. Its bar is the drag handle and holds the buttons that do the same moves
 * without dragging (SC 2.5.7), so the whole thing works with a keyboard, a switch or a screen reader; Shift with the up or
 * down arrow on a button moves too. The bar tells where the card sits ("3 of 7"), has its width (a wide screen) and Hide.
 */
function ArrangeSlot({
	id,
	title,
	widget,
	cls,
	layout,
	mode,
	ctrl,
	children,
}: {
	id: MovableWidgetId;
	/** The card's name as the card says it: Owed to family reads "Owed to <lender>" when the household names one. */
	title: string;
	widget: DashboardWidget;
	cls: string;
	layout: readonly DashboardWidget[];
	mode: DashboardMode;
	ctrl: DashboardController;
	children: ComponentChild;
}) {
	const place = widgetPlace(layout, id);
	const held = ctrl.drag.dragging.value === id;
	const over = ctrl.drag.over.value === id;
	const target = placeProps(
		ctrl.drag,
		id,
		(heldId) => heldId !== id,
		(heldId, placeId) => {
			ctrl.dropCard(mode, heldId, placeId);
		},
	);
	return (
		<div
			class={`${cls} dash-w--arranging${held ? " dash-w--held" : ""}${over ? " dash-w--drop" : ""}`}
			{...target}
		>
			<div
				class="dash-bar"
				role="group"
				aria-label={`${title}${place === undefined ? "" : `, ${place.words}`}`}
				data-arrange-bar={id}
				{...handleProps(ctrl.drag, id, true)}
				onKeyDown={(event) => {
					const step = stepOfKey(event, "vertical");
					if (step === undefined) return;
					event.preventDefault();
					// Holding the keys down is one move, not a run to the end of the page.
					if (event.repeat) return;
					// Focus goes back to the button that had it (the card has moved in the page).
					const buttons = [...event.currentTarget.querySelectorAll("button")];
					ctrl.moveCard(
						mode,
						id,
						step,
						buttons.findIndex((b) => b === document.activeElement) === 1 ? "down" : "up",
					);
				}}
			>
				<span class="dash-bar-title">
					<Icon name="grip" />
					<span>{title}</span>
					{place !== undefined && <span class="dash-bar-place">{place.words}</span>}
				</span>
				<Button
					variant="secondary"
					label={`Move up, ${title}`}
					onPress={() => {
						ctrl.moveCard(mode, id, -1);
					}}
				>
					Move up
				</Button>
				<Button
					variant="secondary"
					label={`Move down, ${title}`}
					onPress={() => {
						ctrl.moveCard(mode, id, 1);
					}}
				>
					Move down
				</Button>
				{mode === "wide" && (
					<SelectField
						label={`Width of ${title}`}
						value={String(widget.span)}
						options={spansOf(id).map((span) => ({ value: String(span), label: spanWords(span) }))}
						onChange={(value) => {
							const span = spansOf(id).find((s) => String(s) === value);
							if (span !== undefined) ctrl.setSpan(mode, id, span satisfies WidgetSpan);
						}}
					/>
				)}
				<Button
					variant="secondary"
					label={`Hide ${title}`}
					onPress={() => {
						ctrl.hideCard(mode, id);
					}}
				>
					Hide
				</Button>
			</div>
			<CardSettings id={id} widget={widget} mode={mode} ctrl={ctrl} />
			{children}
		</div>
	);
}

/** The cards the person hid: each with an Add button that puts it back at the end. */
function HiddenCards({
	layout,
	mode,
	ctrl,
}: {
	layout: readonly DashboardWidget[];
	mode: DashboardMode;
	ctrl: DashboardController;
}) {
	const titleId = useId();
	const hidden = hiddenCards(layout);
	return (
		<section class="card dash-hidden" aria-labelledby={titleId}>
			<h2 id={titleId}>Hidden cards</h2>
			{hidden.length === 0 ? (
				<p>No hidden cards.</p>
			) : (
				<ul class="dash-hidden-list">
					{hidden.map((card) => (
						<li key={card.id} data-hidden-card={card.id}>
							<span>{card.title}</span>
							<Button
								variant="secondary"
								label={`Add ${card.title}`}
								onPress={() => {
									ctrl.addCard(mode, card.id);
								}}
							>
								Add
							</Button>
						</li>
					))}
				</ul>
			)}
		</section>
	);
}

/** The switch into and out of customizing, the way back to the usual layout, which layout this is, and what the last edit said. */
function ArrangeBar({
	home,
	mode,
	ctrl,
}: {
	home: DashboardHome;
	mode: DashboardMode;
	ctrl: DashboardController;
}) {
	const arranging = ctrl.arranging.value;
	return (
		<div class="dash-arrange">
			<div class="dash-arrange-buttons">
				<Button variant="secondary" onPress={ctrl.toggleArranging}>
					{arranging ? ARRANGE_WORDS.done : ARRANGE_WORDS.open}
				</Button>
				{arranging && (
					<Button
						variant="secondary"
						onPress={() => {
							ctrl.resetLayout(mode);
						}}
						{...(home.customized[mode] ? {} : { unavailableReason: "Already the usual layout." })}
					>
						{ARRANGE_WORDS.reset}
					</Button>
				)}
			</div>
			{arranging && <p class="dash-arrange-hint">{ARRANGE_WORDS.editing[mode]}</p>}
			{arranging && <p class="dash-arrange-hint">{ARRANGE_WORDS.hint}</p>}
			<p class="dash-arrange-say" role="status">
				{ctrl.arrangeSay.value}
			</p>
		</div>
	);
}

/**
 * The page once it has loaded: the widgets of the layout for this screen (a 3-column grid from 56rem, one column below).
 * Without a controller (the gallery shows the states of the numbers, not the form) "Add a charge" is left out.
 */
export function DashboardReady({
	ctrl,
	home,
}: {
	ctrl?: DashboardController | undefined;
	home: DashboardHome;
}) {
	const wide = useMatchMedia(WIDE_SCREEN);
	const mode: DashboardMode = wide ? "wide" : "phone";
	const layout = home.layouts[mode];
	// After an edit that moves a control, focus goes to where it went (the card has moved or gone from the page).
	const focus = ctrl?.arrangeFocus.value;
	useEffect(() => {
		if (focus === undefined) return;
		const where =
			focus.where === "bar"
				? document.querySelector(`[data-arrange-bar="${focus.id}"]`)
				: document.querySelector(`[data-hidden-card="${focus.id}"]`);
		const buttons = [...(where?.querySelectorAll("button") ?? [])];
		(focus.where === "bar" && focus.dir === "down" ? buttons.at(1) : buttons.at(0))?.focus();
	}, [focus]);
	return (
		<>
			{home.banner !== undefined && (
				<Banner tone="caution" title={home.banner.text}>
					<p>The numbers below show the last ones we have.</p>
				</Banner>
			)}
			<p class="page-updated spend-updated">{updatedLine(home.freshness.updated)}</p>
			{ctrl !== undefined && <ArrangeBar home={home} mode={mode} ctrl={ctrl} />}
			{ctrl?.arranging.value === true && <HiddenCards layout={layout} mode={mode} ctrl={ctrl} />}
			<div class="dash-grid-widgets" data-mode={mode}>
				{layout.map((widget) => (
					<Widget key={widget.id} widget={widget} layout={layout} mode={mode} home={home} ctrl={ctrl} />
				))}
			</div>
		</>
	);
}

/**
 * The admin's dashboard: the verdict, the tiles, the 90-day balance chart, the job-health line, Savings, Owed to
 * family (desktop width only), the envelopes and "Add a charge". The Member can open it too and sees the Member
 * variant (the view model leaves the trust's balance out and turns the Reconcile link off). It reads and writes only
 * through the `source` it is given.
 */
export function DashboardPage({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createDashboardController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	const state = ctrl.load.value;
	return (
		<div class="dash">
			<h1 class="page-title">Dashboard</h1>
			<AskBobDock source={source} />
			<LoadStatus
				state={state.kind}
				title="Couldn't load the page"
				message={state.kind === "error" ? state.message : ""}
				onRetry={() => {
					void ctrl.start();
				}}
			/>
			{state.kind === "ready" && <DashboardReady ctrl={ctrl} home={state.home} />}
			<HelpLinks />
		</div>
	);
}
