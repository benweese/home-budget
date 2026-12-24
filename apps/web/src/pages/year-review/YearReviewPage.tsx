import {
	formatDay,
	hoursText,
	weeksText,
	type DriftFigures,
	type HonestyFigures,
	type LeakFigures,
	type RunwayFigures,
	type SubscriptionFigures,
	type TrueHourlyFigures,
	type WeekGroup,
	type WeeksFigures,
	type YearInsight,
	type YearReviewView,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useState } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { Money } from "../../components/Money.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { DataSource } from "../../data/data-source.ts";
import { createYearReviewController, type LoadState } from "./year-review-controller.ts";
import { YEAR_REVIEW_WORDS as W } from "./year-review-words.ts";

/** One figure: its label, then the figure (money through `Money`, spending as money out). */
function Figure({ label, children }: { readonly label: string; readonly children: ComponentChildren }) {
	return (
		<div class="yr-figure">
			<dt>{label}</dt>
			<dd>{children}</dd>
		</div>
	);
}

/** A name with its amount beside it, and a line of words under: the shape of every ranked row. */
function Row({
	name,
	children,
	note,
}: {
	readonly name: string;
	readonly children: ComponentChildren;
	readonly note?: string | undefined;
}) {
	return (
		<li class="yr-row">
			<span class="yr-row-name">{name}</span>
			<span class="yr-row-amount">{children}</span>
			{note !== undefined && <span class="yr-row-note">{note}</span>}
		</li>
	);
}

/** Money spent (a positive size) is money out, red with its minus. */
const Spent = ({ cents }: { readonly cents: number }) => <Money cents={-cents} />;

// ---------------------------------------------------------------------------------------------------------------------
// The seven insights: the sentence first (core's), then the figures it is made from
// ---------------------------------------------------------------------------------------------------------------------

function HourlyFigures({ figures }: { readonly figures: TrueHourlyFigures }) {
	return (
		<>
			<dl class="yr-figures">
				<Figure label={W.hourly.perHour}>
					<Money cents={figures.perHourCents} />
				</Figure>
				<Figure label={W.hourly.spendHours}>{hoursText(figures.spendHoursTenths)}</Figure>
			</dl>
			{figures.envelopes.length > 0 && (
				<>
					<p class="yr-sub">{W.hourly.biggest}</p>
					<ul class="yr-rows">
						{figures.envelopes.map((e) => (
							<Row key={e.id} name={e.name} note={hoursText(e.hoursTenths)}>
								<Spent cents={e.cents} />
							</Row>
						))}
					</ul>
				</>
			)}
		</>
	);
}

function LeakFiguresView({ figures }: { readonly figures: LeakFigures }) {
	return (
		<>
			<dl class="yr-figures">
				<Figure label={W.leak.inAll}>
					<Spent cents={figures.totalCents} />
				</Figure>
				{figures.perYearCents !== undefined && (
					<Figure label={W.leak.year}>
						<Spent cents={figures.perYearCents} />
					</Figure>
				)}
			</dl>
			{figures.stores.length > 0 && (
				<>
					<p class="yr-sub">{W.leak.stores}</p>
					<ul class="yr-rows">
						{figures.stores.map((s) => (
							<Row key={s.key} name={s.name} note={W.leak.purchases(s.count)}>
								<Spent cents={s.cents} />
							</Row>
						))}
					</ul>
				</>
			)}
			{figures.privateCount > 0 && (
				<dl class="yr-figures">
					<Figure label={W.leak.private}>
						<Spent cents={figures.privateCents} />{" "}
						<span class="yr-muted">({W.leak.purchases(figures.privateCount)})</span>
					</Figure>
				</dl>
			)}
		</>
	);
}

function SubscriptionFiguresView({ figures }: { readonly figures: SubscriptionFigures }) {
	return (
		<>
			<p class="yr-sub">{W.subscriptions.items}</p>
			<ul class="yr-rows">
				{figures.items.map((item) => (
					<Row key={item.id} name={item.name}>
						<Spent cents={item.yearCents} />
					</Row>
				))}
			</ul>
			<dl class="yr-figures">
				<Figure label={W.subscriptions.total}>
					<Spent cents={figures.totalYearCents} />
				</Figure>
			</dl>
		</>
	);
}

function RunwayFiguresView({ figures }: { readonly figures: RunwayFigures }) {
	return (
		<dl class="yr-figures">
			<Figure label={W.runway.spendable}>
				<Money cents={figures.spendableCents} />
			</Figure>
			<Figure label={W.runway.weekly}>
				<Spent cents={figures.weeklySpendCents} />
				<span class="yr-muted"> ({W.runway.days(figures.daysCovered)})</span>
			</Figure>
			<Figure label={W.runway.lasts}>{weeksText(figures.weeksTenths)}</Figure>
		</dl>
	);
}

function DriftFiguresView({ figures }: { readonly figures: DriftFigures }) {
	return (
		<dl class="yr-figures">
			<Figure label={W.drift.first}>
				<Money cents={figures.firstAvgCents} />
			</Figure>
			<Figure label={W.drift.second}>
				<Money cents={figures.secondAvgCents} />
			</Figure>
			<Figure label={W.drift.raise}>
				<Money cents={figures.raiseCents} />{" "}
				<span class="yr-muted">({W.drift.percent(figures.raisePercent)})</span>
			</Figure>
			{figures.savingsRiseCents !== undefined && (
				<Figure label={W.drift.toSavings}>
					<Money cents={figures.savingsRiseCents} />
					{figures.savingsSharePercent !== undefined && (
						<span class="yr-muted"> ({W.drift.percentOf(figures.savingsSharePercent)})</span>
					)}
				</Figure>
			)}
			{figures.spendRiseCents !== undefined && (
				<Figure label={W.drift.toSpending}>
					<Spent cents={figures.spendRiseCents} />
					{figures.spendSharePercent !== undefined && (
						<span class="yr-muted"> ({W.drift.percentOf(figures.spendSharePercent)})</span>
					)}
				</Figure>
			)}
		</dl>
	);
}

function HonestyFiguresView({ figures }: { readonly figures: HonestyFigures }) {
	return (
		<ul class="yr-rows yr-rows--stack">
			{figures.rows.map((row) => (
				<li key={row.id} class="yr-block">
					<p class="yr-row-name">
						<strong>{row.name}</strong>: {W.honesty.months(row.monthsOver, row.monthsCounted)}
					</p>
					<p class="yr-muted">{row.sentence}</p>
					<dl class="yr-figures">
						<Figure label={W.honesty.typical}>
							<Spent cents={row.typicalMonthCents} />
						</Figure>
						<Figure label={W.honesty.budget}>
							<Money cents={row.budgetMonthCents} plain />
						</Figure>
					</dl>
				</li>
			))}
		</ul>
	);
}

function WeekGroupView({ title, group }: { readonly title: string; readonly group: WeekGroup }) {
	return (
		<div class="yr-block">
			<h4 class="yr-sub">{title}</h4>
			<dl class="yr-figures">
				<Figure label={W.weeks.average}>
					<Spent cents={group.averageCents} />
				</Figure>
				<Figure label={W.weeks.purchases}>{String(group.purchaseCount)}</Figure>
				<Figure label={W.weeks.small}>{String(group.smallCount)}</Figure>
			</dl>
			<p class="yr-muted">{W.weeks.weekOf(group.weekStarts.map((day) => formatDay(day)).join("; "))}</p>
		</div>
	);
}

function WeeksFiguresView({ figures }: { readonly figures: WeeksFigures }) {
	const diff = figures.biggestDifference;
	return (
		<>
			<div class="yr-pair">
				<WeekGroupView title={W.weeks.cheap} group={figures.cheap} />
				<WeekGroupView title={W.weeks.costly} group={figures.costly} />
			</div>
			{diff !== undefined && (
				<>
					<p class="yr-sub">{W.weeks.differed}</p>
					<ul class="yr-rows">
						<Row name={diff.name}>
							<span class="yr-pair-amounts">
								<span>
									{W.weeks.inCheap}: <Spent cents={diff.cheapCents} />
								</span>
								<span>
									{W.weeks.inCostly}: <Spent cents={diff.costlyCents} />
								</span>
							</span>
						</Row>
					</ul>
				</>
			)}
		</>
	);
}

/** The figures under an insight's sentence; only in the state `figures`. */
function InsightFigures({ insight }: { readonly insight: YearInsight }) {
	switch (insight.id) {
		case "true-hourly-cost":
			return insight.figures === undefined ? null : <HourlyFigures figures={insight.figures} />;
		case "leak-finder":
			return insight.figures === undefined ? null : <LeakFiguresView figures={insight.figures} />;
		case "annualized-subscriptions":
			return insight.figures === undefined ? null : <SubscriptionFiguresView figures={insight.figures} />;
		case "runway":
			return insight.figures === undefined ? null : <RunwayFiguresView figures={insight.figures} />;
		case "paycheck-drift":
			return insight.figures === undefined ? null : <DriftFiguresView figures={insight.figures} />;
		case "envelope-honesty":
			return insight.figures === undefined ? null : <HonestyFiguresView figures={insight.figures} />;
		case "best-and-worst-weeks":
			return insight.figures === undefined ? null : <WeeksFiguresView figures={insight.figures} />;
	}
}

/** One insight as a card: a labeled heading, the sentence first, then what it needs or the figures under it. */
function InsightCard({ insight }: { readonly insight: YearInsight }) {
	const titleId = useId();
	const title = W.insightTitles[insight.id];
	const stateWords = W.stateWords[insight.state];
	return (
		<li>
			<article class={`card yr-card yr-card--${insight.state}`} aria-labelledby={useLabelledBy(titleId)}>
				<h3 id={titleId}>{title}</h3>
				{stateWords !== "" && <p class="yr-state">{stateWords}</p>}
				<p class="yr-sentence">{insight.sentence}</p>
				{insight.state === "needs-setting" && (
					<>
						<p class="yr-muted">{W.needsSettingHow}</p>
						<p class="yr-muted">{W.needsSettingWho}</p>
					</>
				)}
				{insight.state === "not-enough-history" && <p class="yr-muted">{W.notEnoughHow}</p>}
				{insight.state === "figures" && <InsightFigures insight={insight} />}
			</article>
		</li>
	);
}

// ---------------------------------------------------------------------------------------------------------------------
// The totals
// ---------------------------------------------------------------------------------------------------------------------

function Headline({ view }: { readonly view: YearReviewView }) {
	const titleId = useId();
	return (
		<section class="card yr-section" aria-labelledby={useLabelledBy(titleId)}>
			<h2 id={titleId}>{W.headlineHeading}</h2>
			<dl class="yr-figures yr-figures--big">
				<Figure label={W.spent(view.period.label)}>
					<Spent cents={view.totalCents} />
				</Figure>
				<Figure label={W.perMonth}>
					{view.perMonthCents === undefined ? (
						<span class="yr-muted yr-plain">{W.perMonthNeeds}</span>
					) : (
						<Spent cents={view.perMonthCents} />
					)}
				</Figure>
				<Figure label={W.purchases}>{W.purchaseCount(view.count)}</Figure>
			</dl>
			<p class="yr-muted">{W.headlineHint}</p>
		</section>
	);
}

function Envelopes({ view }: { readonly view: YearReviewView }) {
	const titleId = useId();
	return (
		<section class="card yr-section" aria-labelledby={useLabelledBy(titleId)}>
			<h2 id={titleId}>{W.envelopesHeading}</h2>
			<p class="yr-muted">{W.envelopesNote}</p>
			{view.byEnvelope.length === 0 ? (
				<p>{W.envelopesEmpty}</p>
			) : (
				<ul class="yr-rows">
					{view.byEnvelope.map((row) => (
						<Row
							key={row.id}
							name={row.name}
							note={`${W.share(row.sharePercent)}, ${W.purchaseCount(row.count)}`}
						>
							<Spent cents={row.cents} />
						</Row>
					))}
				</ul>
			)}
		</section>
	);
}

function Stores({ view }: { readonly view: YearReviewView }) {
	const titleId = useId();
	const { merchants } = view;
	return (
		<section class="card yr-section" aria-labelledby={useLabelledBy(titleId)}>
			<h2 id={titleId}>{W.storesHeading}</h2>
			<p class="yr-muted">{W.storesNote}</p>
			{merchants.rows.length === 0 && merchants.privateCount === 0 && merchants.unnamedCount === 0 ? (
				<p>{W.storesEmpty}</p>
			) : (
				<ul class="yr-rows">
					{merchants.rows.map((row) => (
						<Row
							key={row.key}
							name={row.name}
							note={`${W.share(row.sharePercent)}, ${W.purchaseCount(row.count)}`}
						>
							<Spent cents={row.cents} />
						</Row>
					))}
					{merchants.privateCount > 0 && (
						<Row name={W.privateStores} note={W.purchaseCount(merchants.privateCount)}>
							<Spent cents={merchants.privateCents} />
						</Row>
					)}
					{merchants.unnamedCount > 0 && (
						<Row name={W.unnamedStores} note={W.purchaseCount(merchants.unnamedCount)}>
							<Spent cents={merchants.unnamedCents} />
						</Row>
					)}
				</ul>
			)}
		</section>
	);
}

function Funds({ view }: { readonly view: YearReviewView }) {
	const titleId = useId();
	const { funds } = view;
	return (
		<section class="card yr-section" aria-labelledby={useLabelledBy(titleId)}>
			<h2 id={titleId}>{W.fundsHeading}</h2>
			<p class="yr-sentence">{funds.sentence}</p>
			{funds.rows.length === 0 ? (
				<p>{W.fundsEmpty}</p>
			) : (
				<>
					<ul class="yr-rows yr-rows--stack">
						{funds.rows.map((fund) => (
							<li key={fund.id} class="yr-block">
								<h3 class="yr-sub">{fund.name}</h3>
								<dl class="yr-figures">
									<Figure label={W.fund.putIn}>
										<Money cents={fund.putInCents} />
									</Figure>
									<Figure label={W.fund.spent}>
										<Spent cents={fund.spentCents} />
									</Figure>
									<Figure label={W.fund.returned}>
										<Spent cents={fund.returnedCents} />
									</Figure>
									{fund.paidBackCents > 0 && (
										<Figure label={W.fund.paidBack}>
											<Money cents={fund.paidBackCents} />
										</Figure>
									)}
									<Figure label={W.fund.net}>
										<Money cents={fund.netCents} />
									</Figure>
								</dl>
							</li>
						))}
					</ul>
					<div class="yr-block">
						<h3 class="yr-sub">{W.allFunds}</h3>
						<dl class="yr-figures">
							<Figure label={W.fund.putIn}>
								<Money cents={funds.putInCents} />
							</Figure>
							<Figure label={W.fund.spent}>
								<Spent cents={funds.spentCents} />
							</Figure>
							<Figure label={W.fund.returned}>
								<Spent cents={funds.returnedCents} />
							</Figure>
							<Figure label={W.fund.net}>
								<Money cents={funds.netCents} />
							</Figure>
						</dl>
						<p class="yr-muted">{W.fund.paidBackNote}</p>
					</div>
				</>
			)}
		</section>
	);
}

/** Money pulled from savings, by the reason written on each line; left out when none came out. */
function SavingsReasons({ view }: { readonly view: YearReviewView }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const { savingsReasons: s } = view;
	if (s.count === 0) return null;
	return (
		<section class="card yr-section" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{W.savingsHeading}</h2>
			<p class="yr-sentence">{s.sentence}</p>
			<ul class="yr-rows">
				{s.rows.map((row) => (
					<Row key={row.reason} name={row.reason} note={W.savingsTimes(row.count)}>
						<Money cents={row.cents} />
					</Row>
				))}
				{s.otherCount > 0 && (
					<Row name={W.savingsOther} note={W.savingsTimes(s.otherCount)}>
						<Money cents={s.otherCents} />
					</Row>
				)}
				{s.noReasonCount > 0 && (
					<Row name={W.savingsNoReason} note={W.savingsTimes(s.noReasonCount)}>
						<Money cents={s.noReasonCents} />
					</Row>
				)}
				{s.privateCount > 0 && (
					<Row name={W.savingsPrivate} note={W.savingsTimes(s.privateCount)}>
						<Money cents={s.privateCents} />
					</Row>
				)}
			</ul>
		</section>
	);
}

// ---------------------------------------------------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------------------------------------------------

/** What the pure view takes: the state and what a person can do. `/gallery` and the tests draw every state from these. */
export interface YearReviewViewProps {
	readonly state: LoadState;
	/** The years that may be picked, newest first; left empty until a review has come. */
	readonly years: readonly number[];
	/** The year the picker shows. */
	readonly selected: number | undefined;
	/** What a screen reader is told about the load (a polite status). */
	readonly status: string;
	readonly onYear: (year: number) => void;
	readonly onRetry: () => void;
}

function YearPicker({ years, selected, onYear }: Pick<YearReviewViewProps, "years" | "selected" | "onYear">) {
	if (years.length < 2) return null;
	const current = years.at(0);
	const options = years.map((year) => ({
		value: String(year),
		label: W.yearOption(year, year === current),
	}));
	return (
		<div class="yr-year">
			<SelectField
				label={W.yearLabel}
				hint={W.yearHint}
				value={selected === undefined ? "" : String(selected)}
				options={options}
				onChange={(value) => {
					const year = Number(value);
					if (Number.isInteger(year)) onYear(year);
				}}
			/>
		</div>
	);
}

/** The review of one year: the state note, then the numbers, the seven insights and the three totals. */
function Review({ view }: { readonly view: YearReviewView }) {
	const insightsId = useId();
	const empty = view.history.state === "empty";
	return (
		<>
			{empty && (
				<Banner tone="info" title={W.emptyTitle}>
					<p>{W.emptyBody(view.history.coverText)}</p>
				</Banner>
			)}
			{view.history.state === "partial" && (
				<Banner tone="info" title={W.partialTitle}>
					<p>
						{W.partialBody(view.history.sinceText === "" ? view.history.coverText : view.history.sinceText)}
					</p>
				</Banner>
			)}
			{!empty && <Headline view={view} />}
			<section class="yr-insights" aria-labelledby={useLabelledBy(insightsId)}>
				<h2 id={insightsId}>{W.insightsHeading}</h2>
				<p class="yr-muted">{W.insightsIntro}</p>
				<ol class="yr-cards">
					{view.insights.map((insight) => (
						<InsightCard key={insight.id} insight={insight} />
					))}
				</ol>
			</section>
			{!empty && <Envelopes view={view} />}
			{!empty && <Stores view={view} />}
			{!empty && <Funds view={view} />}
			{!empty && <SavingsReasons view={view} />}
		</>
	);
}

/** The page, pure: loading, an error with Try again, or one year's review. */
export function YearReviewView({ state, years, selected, status, onYear, onRetry }: YearReviewViewProps) {
	return (
		<div class="yr">
			<h1 class="page-title">{W.title}</h1>
			<p class="yr-intro">{W.intro}</p>
			<YearPicker years={years} selected={selected} onYear={onYear} />
			<p class="visually-hidden yr-status" role="status">
				{status}
			</p>
			{state.kind === "ready" ? (
				<Review view={state.view} />
			) : (
				<LoadStatus
					state={state.kind}
					title={W.loadErrorTitle}
					message={state.kind === "error" ? state.message : W.loadErrorBody}
					onRetry={onRetry}
				/>
			)}
		</div>
	);
}

/** The page: reads this year on opening, and another when one is picked. */
export function YearReviewPage({ source }: { readonly source: DataSource }) {
	const [ctrl] = useState(() => createYearReviewController(source));
	useEffect(() => {
		void ctrl.load();
	}, [ctrl]);
	const state = ctrl.state.value;
	const years = ctrl.years.value;
	const selected = state.kind === "ready" ? state.view.period.year : (ctrl.asked.value ?? years.at(0));
	return (
		<YearReviewView
			state={state}
			years={years}
			selected={selected}
			status={ctrl.status.value}
			onYear={(year) => {
				void ctrl.pickYear(year);
			}}
			onRetry={() => {
				void ctrl.retry();
			}}
		/>
	);
}
