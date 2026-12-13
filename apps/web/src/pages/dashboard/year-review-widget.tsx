/**
 * The Year in review dashboard card (MR-301): the year in three lines, from the same core view the Year in review page reads
 * (`yearReviewCard`: the year's total, the leak finder or the hours it cost, and the runway). Each line is core's own sentence, so
 * this file only draws. It is not on by default (it waits under "Add a widget"), and it asks the controller for the review only once
 * it is on the page, so a dashboard without it asks for nothing. It has no link: the Account page is the one way to the page.
 * States: loading, an error with Try again, not enough history yet, and the lines.
 */

import { widgetTitle, yearReviewCard } from "@home-budget/core";
import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { YEAR_CARD_WORDS } from "../year-review/year-review-words.ts";
import type { DashboardController, YearReviewState } from "./dashboard-controller.ts";

/** The card for a state: the pure view (the gallery draws each state with it; the dashboard gives it the controller's read). */
export function YearReviewCardView({
	state,
	onRetry,
}: {
	readonly state: YearReviewState;
	readonly onRetry: () => void;
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const box = useRef<HTMLDivElement>(null);
	const pressed = useRef(false);
	// When Try again is pressed its button goes away: focus moves to the status box, which then says "Loading…".
	useLayoutEffect(() => {
		if (pressed.current && state.kind === "loading") {
			box.current?.focus();
			pressed.current = false;
		}
	}, [state.kind]);
	const card = state.kind === "ready" ? yearReviewCard(state.view) : undefined;
	return (
		<section class="card dash-insight dash-insight--year-review" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{widgetTitle("year-review")}</h2>
			<div ref={box} tabIndex={-1} role="status" class="load-status dash-in-status">
				{(state.kind === "loading" || state.kind === "idle") && <p>{YEAR_CARD_WORDS.loading}</p>}
				{state.kind === "error" && (
					<Banner tone="bad" title={YEAR_CARD_WORDS.loadErrorTitle}>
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
			{card?.state === "not-enough-history" && (
				<div class="dash-in-empty">
					<p>{card.text}</p>
				</div>
			)}
			{card?.state === "figures" && (
				<>
					<ul class="dash-sentences" role="list">
						{card.lines.map((line) => (
							<li key={line.id}>
								<span class="dash-yr-label">{line.label}</span>
								<span>{line.text}</span>
							</li>
						))}
					</ul>
					<p class="dash-yr-more">{YEAR_CARD_WORDS.more}</p>
				</>
			)}
		</section>
	);
}

/** The card on the dashboard. It asks the controller for the review when it appears (the first ask reads, the rest wait). */
export function YearReviewWidget({ ctrl }: { readonly ctrl: DashboardController }) {
	useLayoutEffect(() => {
		void ctrl.loadYearReview();
	}, [ctrl]);
	return (
		<YearReviewCardView
			state={ctrl.yearReview.value}
			onRetry={() => {
				void ctrl.loadYearReview(true);
			}}
		/>
	);
}
