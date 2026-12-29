/**
 * The Net worth dashboard card (MR-640 to MR-643): today's total, what it is made of, how it moved, and each month end. Every figure
 * and sentence is core's (`netWorthView`), so this file only draws. The trend is a list, each month with its amount in words and a
 * bar that only repeats it (hidden from a screen reader), so nothing depends on seeing the bar or its colour.
 * States: loading, an error with Try again, nothing to add up, and the figures.
 */

import { widgetTitle, type NetWorthView } from "@home-budget/core";
import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { Money } from "../../components/Money.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { DashboardController, NetWorthState } from "./dashboard-controller.ts";
import { NET_WORTH_WORDS } from "./net-worth-words.ts";

/** A bar as wide as this total is beside the largest one. Drawn with an attribute: the app's CSP allows no `style`. */
function Bar({ percent, below }: { readonly percent: number; readonly below: boolean }) {
	return (
		<svg
			class="dash-nw-bar"
			viewBox="0 0 100 8"
			preserveAspectRatio="none"
			aria-hidden="true"
			focusable="false"
		>
			<rect class="dash-nw-bar-track" width="100" height="8" />
			<rect class={below ? "dash-nw-bar-below" : "dash-nw-bar-fill"} width={percent} height="8" />
		</svg>
	);
}

function Figures({ view }: { readonly view: NetWorthView }) {
	return (
		<>
			<p class="dash-widget-value">
				<Money cents={view.totalCents} />
			</p>
			<p class="dash-widget-sub">{NET_WORTH_WORDS.what}</p>
			{view.change !== undefined && (
				<p class="dash-nw-change">
					{NET_WORTH_WORDS.since(view.change.sinceLabel)}: <Money cents={view.change.cents} />
				</p>
			)}
			{view.change?.leftOut !== undefined && <p class="dash-widget-sub">{view.change.leftOut}</p>}
			<dl class="dash-nw-groups">
				{view.groups.map((group) => (
					<div key={group.group}>
						<dt>{group.label}</dt>
						<dd class="hb-amount">
							<Money cents={group.cents} />
						</dd>
					</div>
				))}
			</dl>
			{view.missing !== undefined && <p class="dash-nw-note">{view.missing}</p>}
			{view.old !== undefined && <p class="dash-nw-note">{view.old}</p>}
			<h3 class="dash-nw-trend-title">{NET_WORTH_WORDS.trend}</h3>
			<ul class="dash-nw-points" role="list">
				{view.points.map((point) => (
					<li key={point.day}>
						<span class="dash-nw-when">{point.label}</span>
						<span class="hb-amount dash-nw-amount">
							<Money cents={point.totalCents} />
						</span>
						<Bar percent={point.barPercent} below={point.totalCents < 0} />
						{point.note !== undefined && <span class="dash-nw-point-note">{point.note}</span>}
					</li>
				))}
			</ul>
			{view.points.length < 2 && <p class="dash-widget-sub">{NET_WORTH_WORDS.notYet}</p>}
		</>
	);
}

/** The card for a state: the pure view (the gallery and the tests draw each state with it). */
export function NetWorthCardView({
	state,
	onRetry,
}: {
	readonly state: NetWorthState;
	readonly onRetry: () => void;
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const box = useRef<HTMLDivElement>(null);
	return (
		<section class="card dash-nw" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{widgetTitle("net-worth")}</h2>
			<div ref={box} tabIndex={-1} role="status" class="load-status dash-in-status">
				{(state.kind === "loading" || state.kind === "idle") && <p>{NET_WORTH_WORDS.loading}</p>}
				{state.kind === "error" && (
					<Banner tone="bad" title={NET_WORTH_WORDS.loadErrorTitle}>
						<p>{state.message}</p>
						<Button
							onPress={() => {
								// The button is about to go away: focus stays on the status box, which says what happens next.
								box.current?.focus();
								onRetry();
							}}
						>
							Try again
						</Button>
					</Banner>
				)}
			</div>
			{state.kind === "ready" &&
				(state.view.state === "empty" ? (
					<div class="dash-in-empty">
						<p>{NET_WORTH_WORDS.empty}</p>
						{state.view.missing !== undefined && <p>{state.view.missing}</p>}
					</div>
				) : (
					<Figures view={state.view} />
				))}
		</section>
	);
}

/** The card on the dashboard. It asks the controller for the figures when it appears (the first ask reads, the rest wait). */
export function NetWorthWidget({ ctrl }: { readonly ctrl: DashboardController }) {
	useLayoutEffect(() => {
		void ctrl.loadNetWorth();
	}, [ctrl]);
	return (
		<NetWorthCardView
			state={ctrl.netWorth.value}
			onRetry={() => {
				void ctrl.loadNetWorth(true);
			}}
		/>
	);
}
