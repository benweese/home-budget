import type { CategoryRowView, ChristmasPageView } from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { Money } from "../../components/Money.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { ChristmasUi } from "./christmas-ui.ts";
import { CHRISTMAS_WORDS as W } from "./christmas-words.ts";

function Tile({ label, value }: { label: string; value: ComponentChildren }) {
	return (
		<div class="card christmas-tile">
			<dt>{label}</dt>
			<dd>{value}</dd>
		</div>
	);
}

/** Budget beside actual, as two columns. The figures are written under it, so the drawing is decoration. */
function ColumnChart({ view }: { view: ChristmasPageView }) {
	const id = useId();
	const labelledBy = useLabelledBy(id);
	return (
		<section class="card christmas-chart" aria-labelledby={labelledBy}>
			<h3 id={id}>{W.chartHeading}</h3>
			<svg class="christmas-columns" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
				{view.dashboard.columns.map((bar, i) => (
					<rect
						key={bar.key}
						class={`christmas-column--${bar.key}`}
						x={i === 0 ? 14 : 56}
						y={100 - bar.percent}
						width="30"
						height={bar.percent}
					/>
				))}
			</svg>
			<ul class="christmas-figure-list">
				{view.dashboard.columns.map((bar) => (
					<li key={bar.key}>
						<span class={`christmas-swatch christmas-swatch--${bar.key}`} aria-hidden="true" />
						{bar.label} <Money plain cents={bar.cents} />
					</li>
				))}
			</ul>
		</section>
	);
}

/** What was spent by each buyer: a bar beside each figure. */
function SpendingChart({ view }: { view: ChristmasPageView }) {
	const id = useId();
	const labelledBy = useLabelledBy(id);
	return (
		<section class="card christmas-chart" aria-labelledby={labelledBy}>
			<h3 id={id}>{W.spendingHeading}</h3>
			<ul class="christmas-bars">
				{view.dashboard.spending.map((bar) => (
					<li key={bar.key}>
						<span>
							{bar.label} <Money plain cents={bar.cents} />
						</span>
						<svg class="christmas-bar" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
							<rect class="christmas-bar-track" width="100" height="4" />
							<rect class="christmas-bar-fill" width={bar.percent} height="4" />
						</svg>
					</li>
				))}
			</ul>
		</section>
	);
}

/** Where "spent" comes from, when a Ledger tag is set: the larger of the two counts, so a gift and its charge count once. */
function SpentFrom({ bought, tagged }: { bought: number; tagged: number }) {
	return (
		<p class="christmas-figures">
			<span>
				{W.giftsBought} <Money plain cents={bought} />
			</span>
			<span>
				{W.taggedInLedger} <Money plain cents={tagged} />
			</span>
		</p>
	);
}

/** One buyer's row: the budget in words and what was bought against it. */
function CategoryCard({ row }: { row: CategoryRowView }) {
	const headingId = useId();
	return (
		<li class="card christmas-category" aria-labelledby={headingId} data-state={row.state}>
			<h3 id={headingId}>{row.label}</h3>
			{row.removed && <p class="christmas-muted">{W.removedBuyer}</p>}
			<p class="christmas-line">
				<strong>{row.text}</strong>
			</p>
			<p class="christmas-figures">
				<span>
					{row.taggedCents === undefined ? W.spent : W.spentEither} <Money plain cents={row.spentCents} />
				</span>
				{row.budgetCents !== undefined && (
					<span>
						{W.budget} <Money plain cents={row.budgetCents} />
					</span>
				)}
			</p>
			{row.taggedCents !== undefined && <SpentFrom bought={row.boughtCents} tagged={row.taggedCents} />}
			<p class="christmas-muted">{row.detailText}</p>
		</li>
	);
}

function BudgetFormView({
	ui,
	buyerOptions,
}: {
	ui: ChristmasUi;
	buyerOptions: ChristmasPageView["buyerOptions"];
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const { budget } = ui;
	return (
		<section class="card christmas-budget-form" aria-labelledby={labelledBy}>
			<h3 id={titleId}>{W.setBudgetHeading}</h3>
			<form
				class="christmas-fields"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSaveBudget();
				}}
			>
				<div data-christmas-focus="field:budget-buyer">
					<SelectField
						label={W.budgetBuyer}
						value={budget.buyer}
						options={[{ value: "", label: W.budgetBuyerPick }, ...buyerOptions]}
						error={budget.buyerError}
						onChange={ui.onBudgetBuyer}
					/>
				</div>
				<div data-christmas-focus="field:budget-amount">
					<TextField
						label={W.budgetAmount}
						hint={W.budgetAmountHint}
						value={budget.amountText}
						inputMode="decimal"
						error={budget.amountError}
						onInput={ui.onBudgetAmount}
					/>
				</div>
				<div class="christmas-actions">
					<Button submit busy={ui.saving}>
						{W.saveBudget}
					</Button>
				</div>
			</form>
		</section>
	);
}

function CloseSection({ view, ui }: { view: ChristmasPageView; ui: ChristmasUi }) {
	const id = useId();
	const labelledBy = useLabelledBy(id);
	if (!view.canClose) return null;
	return (
		<section class="card christmas-close" aria-labelledby={labelledBy}>
			<h2 id={id}>{W.closeHeading}</h2>
			<p>{W.closeWords}</p>
			{ui.confirmingClose ? (
				<div class="christmas-confirm">
					<p>
						<strong>{W.closeAsk}</strong>
					</p>
					<div class="christmas-actions">
						<span data-christmas-focus="close-keep">
							<Button variant="secondary" onPress={ui.onCancelClose}>
								{W.closeKeep}
							</Button>
						</span>
						<Button variant="danger" busy={ui.closing} onPress={ui.onClose}>
							{W.closeYes}
						</Button>
					</div>
				</div>
			) : (
				<div class="christmas-actions" data-christmas-focus="close">
					<Button variant="secondary" onPress={ui.onAskClose}>
						{W.closeButton}
					</Button>
				</div>
			)}
		</section>
	);
}

/** The Christmas page's overview section: the season at a glance and its budget. */
export function Dashboard({ view, ui }: { view: ChristmasPageView; ui: ChristmasUi }) {
	const headingId = useId();
	const heading = useLabelledBy(headingId);
	const budgetId = useId();
	const budgetLabel = useLabelledBy(budgetId);
	const d = view.dashboard;
	return (
		<>
			<section class="christmas-section" aria-labelledby={heading}>
				<h2 id={headingId}>{W.dashboardHeading}</h2>
				<div class="card christmas-summary">
					{view.daysText !== undefined && <p class="christmas-days">{view.daysText}</p>}
					<p class="christmas-line">{view.progressText}</p>
					{view.closedText !== undefined && <Banner tone="info" title={view.closedText} />}
				</div>
				<dl class="christmas-tiles">
					{d.daysUntil !== undefined && <Tile label={W.daysTile} value={d.daysUntil} />}
					<Tile label={W.budgetTile} value={<Money plain cents={d.budgetCents} />} />
					<Tile label={W.spentTile} value={<Money plain cents={d.spentCents} />} />
					<Tile label={d.leftLabel} value={d.leftText} />
					<Tile label={W.boughtTile} value={d.purchasedCount} />
					<Tile label={W.wrappedTile} value={d.wrappedCount} />
				</dl>
				{d.taggedCents !== undefined && <SpentFrom bought={d.boughtCents} tagged={d.taggedCents} />}
				<div class="christmas-charts">
					<ColumnChart view={view} />
					<SpendingChart view={view} />
				</div>
			</section>
			<section class="christmas-section" aria-labelledby={budgetLabel}>
				<h2 id={budgetId}>{W.budgetHeading}</h2>
				<p class="christmas-muted">{W.budgetNote}</p>
				<ul class="christmas-list">
					{view.categories.map((row) => (
						<CategoryCard key={row.buyer} row={row} />
					))}
				</ul>
				{view.canEdit && <BudgetFormView ui={ui} buyerOptions={view.buyerOptions} />}
			</section>
			<CloseSection view={view} ui={ui} />
		</>
	);
}
