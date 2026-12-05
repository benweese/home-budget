import { formatMoment, formatMoney, type DashboardHome, type DashboardWidget } from "@home-budget/core";
import type { ComponentChild } from "preact";
import { useEffect, useId, useState } from "preact/hooks";
import { AnswerCard } from "../../components/AnswerCard.tsx";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { HelpLinks } from "../../components/HelpLinks.tsx";
import { Icon } from "../../components/Icon.tsx";
import { LayoutLink } from "../../components/LayoutLink.tsx";
import { LinkButton } from "../../components/LinkButton.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { DataSource } from "../../data/data-source.ts";
import { PATHS } from "../../paths.ts";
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
function Tiles({ home }: { home: DashboardHome }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card dash-glance" aria-labelledby={labelledBy}>
			<h2 id={titleId}>At a glance</h2>
			{home.freshness.asOfText !== undefined && <p class="dash-asof">{home.freshness.asOfText}</p>}
			<dl class="dash-tiles">
				{home.tiles.map((tile) => (
					<div key={tile.id} class={`dash-tile${tile.dimmed ? " dash-tile--dimmed" : ""}`}>
						<dt>{tile.label}</dt>
						<dd class="hb-amount dash-tile-value">
							{tile.icon === "lock" && <Icon name="lock" />}
							{tile.value}
						</dd>
						{tile.sub !== "" && <dd class="dash-tile-sub hb-amount">{tile.sub}</dd>}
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
					<p class="hb-amount dash-widget-value">{formatMoney(savings.cents)}</p>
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
			<h2>Owed to family</h2>
			{owedToFamily.cents === undefined ? (
				<p>Not set up yet.</p>
			) : (
				<p class="hb-amount dash-widget-value">{formatMoney(owedToFamily.cents)}</p>
			)}
		</section>
	);
}

function Chart({ home }: { home: DashboardHome }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card dash-chart-card" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{`Checking balance, next ${String(home.chart.points.length)} days`}</h2>
			<BalanceChart chart={home.chart} />
			<ChartNumbers chart={home.chart} />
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
 * element: no landmark, no name, not focusable, not announced.
 */
function Widget({
	widget,
	home,
	ctrl,
}: {
	widget: DashboardWidget;
	home: DashboardHome;
	ctrl: DashboardController | undefined;
}) {
	if (!widget.shown) return <div hidden data-reserved={widget.id} />;
	const isShown = (id: DashboardWidget["id"]): boolean => home.layout.some((w) => w.id === id && w.shown);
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
				return <Tiles home={home} />;
			case "savings":
				return <Savings home={home} />;
			case "owed-to-family":
				return <Owed home={home} />;
			case "chart":
				return <Chart home={home} />;
			case "envelopes":
				return <Envelopes home={home} />;
			case "add-charge":
				return ctrl === undefined ? null : <AddCharge ctrl={ctrl} form={home.addCharge} />;
			default:
				return null;
		}
	})();
	if (body === null) return null;
	return <div class={`dash-w dash-w--${widget.id}${widget.mobile ? "" : " dash-desktop-only"}`}>{body}</div>;
}

/**
 * The page once it has loaded: every widget of the layout. Without a controller (the gallery shows the states of the
 * numbers, not the form) "Add a charge" is left out.
 */
export function DashboardReady({
	ctrl,
	home,
}: {
	ctrl?: DashboardController | undefined;
	home: DashboardHome;
}) {
	return (
		<>
			<LayoutLink href={PATHS.spend}>Open Can I spend this?</LayoutLink>
			{home.banner !== undefined && (
				<Banner tone="caution" title={home.banner.text}>
					<p>The numbers below show the last ones we have.</p>
				</Banner>
			)}
			<p class="page-updated spend-updated">{updatedLine(home.freshness.updated)}</p>
			<div class="dash-grid-widgets">
				{home.layout.map((widget) => (
					<Widget key={widget.id} widget={widget} home={home} ctrl={ctrl} />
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
