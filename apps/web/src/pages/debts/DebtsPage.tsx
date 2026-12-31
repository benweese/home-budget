import {
	DEBT_KIND_WORDS,
	DEBT_KINDS,
	formatDay,
	isPlanKind,
	midSentence,
	monthsText,
	PLAN_ROLLOVER_ORDERS,
	PLAN_ROLLOVER_WORDS,
	type Debt,
	type DebtFact,
	type DebtPlanSection,
	type IsoDate,
	type DebtRow,
	type DebtsPage as DebtsPageView,
	type PayoffPlan,
	type PromoReminder,
} from "@home-budget/core";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { Chip } from "../../components/Chip.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { DateField } from "../../components/DateField.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { Money } from "../../components/Money.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { SummaryList } from "../../components/SummaryList.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource } from "../../data/data-source.ts";
import {
	createDebtsController,
	type DebtForm,
	type DebtsController,
	type FocusTarget,
	type LinkOption,
	type Notice,
	type PlanForm,
} from "./debts-controller.ts";
import { DEBT_FORM_FIELDS, kindsFor } from "./debts-form.ts";
import { DEBTS_WORDS as W, REMINDER_STAGE_WORDS } from "./debts-words.ts";
import { ADD_PULL } from "./plan-form.ts";

/** What the view shows besides the list, and what a press does. */
export interface DebtsUi {
	readonly form: DebtForm | undefined;
	readonly links: readonly LinkOption[] | "unread" | undefined;
	readonly saving: boolean;
	readonly notice: Notice | undefined;
	readonly confirmingPaidOff: string | undefined;
	readonly changing: string | undefined;
	readonly stale: boolean;
	readonly extraText: string;
	readonly extraProblem: string | undefined;
	/** What the plan's status line last told a screen reader. */
	readonly announced: string;
	readonly onExtraDone: () => void;
	readonly onExtra: (text: string) => void;
	readonly onAdd: () => void;
	readonly onEdit: (id: string) => void;
	readonly onField: DebtsController["setField"];
	readonly onSave: () => void;
	readonly onCancel: () => void;
	readonly onGoToField: (field: string) => void;
	readonly onAskPaidOff: (id: string) => void;
	readonly onCancelPaidOff: (id: string) => void;
	readonly onPaidOff: (id: string) => void;
	readonly onRefresh: () => void;
	/** The debt management plan's form, the end question and the presses in flight. */
	readonly planForm: PlanForm | undefined;
	readonly planSaving: boolean;
	readonly planChanging: boolean;
	readonly confirmingEndPlan: boolean;
	readonly onPlanSetUp: () => void;
	readonly onPlanChange: () => void;
	readonly onPlanField: DebtsController["setPlanField"];
	readonly onPlanSave: () => void;
	readonly onPlanCancel: () => void;
	readonly onAskEndPlan: () => void;
	readonly onCancelEndPlan: () => void;
	readonly onEndPlan: () => void;
}

const NOTICE_TONE: Readonly<Record<Notice["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	refused: "caution",
	gone: "caution",
	stale: "caution",
	problem: "bad",
};

/** A debt's figure for a fact the row words as plain money: drawn through Money (what is owed and what is paid are money out). */
export function factValue(fact: DebtFact, debt: Debt | undefined) {
	if (debt === undefined) return fact.text;
	if (fact.id === "owed") return <Money cents={-debt.balanceCents} />;
	if (fact.id === "payment" && debt.minimumCents > 0)
		return (
			<>
				<Money cents={-debt.minimumCents} /> a month
			</>
		);
	if (fact.id === "deferred_interest") return <Money cents={-debt.deferredInterestCents} />;
	return fact.text;
}

function ReminderCard({ reminder }: { reminder: PromoReminder }) {
	const headingId = useId();
	return (
		<li class="card debts-reminder" aria-labelledby={headingId} data-stage={reminder.stage}>
			<h3 id={headingId} class="debts-name">
				{reminder.name}
			</h3>
			<div class="debts-chips">
				<Chip tone={reminder.stage === "sixty" ? "neutral" : "caution"} icon="alert">
					{REMINDER_STAGE_WORDS[reminder.stage]}
				</Chip>
			</div>
			<p class="debts-line">{reminder.text}</p>
			{reminder.neededPerPaycheckCents !== undefined && (
				<p class="debts-line">
					<strong>{W.perPaycheck}:</strong> <Money cents={-reminder.neededPerPaycheckCents} />
				</p>
			)}
		</li>
	);
}

function Reminders({ reminders }: { reminders: readonly PromoReminder[] }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	if (reminders.length === 0) return null;
	return (
		<section class="debts-section" aria-labelledby={labelledBy}>
			<h2 id={headingId}>{W.remindersHeading}</h2>
			<ul class="debts-list">
				{reminders.map((reminder) => (
					<ReminderCard key={reminder.debtId} reminder={reminder} />
				))}
			</ul>
		</section>
	);
}

function Glance({ view, today }: { view: DebtsPageView; today: IsoDate | undefined }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	return (
		<section class="card debts-glance" aria-labelledby={labelledBy}>
			<h2 id={headingId}>{W.glance}</h2>
			<SummaryList
				items={[
					{ term: W.totalOwed, value: <Money cents={-view.totals.balanceCents} /> },
					{ term: W.totalPayments, value: <Money cents={-view.totals.minimumCents} /> },
				]}
			/>
			{today !== undefined && <p class="debts-muted">{`${W.asOf} ${formatDay(today)}.`}</p>}
		</section>
	);
}

/** The debt management plan: one monthly payment, the debts in it and when it is paid off (both people); the buttons are the admin's. */
function PlanSectionView({ view, ui }: { view: DebtsPageView; ui: DebtsUi }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	const debtsId = useId();
	const askId = useId();
	const plan: DebtPlanSection | null = view.plan;
	if (plan === null) {
		if (!view.canEdit) return null;
		return (
			<section class="card debts-plan" aria-labelledby={labelledBy}>
				<h2 id={headingId}>{W.planSectionHeading}</h2>
				<p class="debts-line">{W.planWhat}</p>
				<div class="debts-actions" data-debts-focus="plan-set-up">
					<Button onPress={ui.onPlanSetUp}>{W.planSetUp}</Button>
				</div>
			</section>
		);
	}
	return (
		<section class="card debts-plan" aria-labelledby={labelledBy} data-state={plan.state}>
			<h2 id={headingId}>{W.planSectionHeading}</h2>
			<SummaryList
				items={[
					{ term: W.planTermName, value: plan.name },
					{
						term: W.planTermPayment,
						value: (
							<>
								<Money cents={-plan.paymentCents} /> a month
							</>
						),
					},
					{ term: W.planTermBill, value: plan.billText },
					...(plan.pulls.length === 0
						? []
						: [
								{
									term: W.planTermPulls,
									value: (
										<>
											{plan.pulls.map((pull, i) => (
												<span key={i} class="debts-pull">
													<Money cents={-pull.cents} />, {pull.text}
												</span>
											))}
										</>
									),
								},
							]),
					{ term: W.planTermRollover, value: PLAN_ROLLOVER_WORDS[plan.rolloverOrder].label },
					...(plan.state === "none"
						? []
						: [
								{
									term: W.planTermFree,
									value: plan.debtFreeDate === undefined ? W.planNoDate : formatDay(plan.debtFreeDate),
								},
								...(plan.state === "paid_off"
									? [
											{ term: W.planTermLeft, value: monthsText(plan.months) },
											{ term: W.planTermInterest, value: <Money cents={-plan.totalInterestCents} /> },
										]
									: []),
							]),
				]}
			/>
			<p class="debts-headline" data-testid="debts-plan-headline">
				{plan.headline}
			</p>
			{plan.interestText !== "" && <p class="debts-line debts-muted">{plan.interestText}</p>}
			<div class="debts-plan-debts" role="group" aria-labelledby={debtsId}>
				<h3 id={debtsId}>{W.planDebtsHeading}</h3>
				{plan.debts.length === 0 ? (
					<p class="debts-line">
						{W.planNoDebts} {view.canEdit ? W.planNoDebtsHelp(plan.name) : ""}
					</p>
				) : (
					<ul class="debts-list">
						{plan.debts.map((line) => (
							<li key={line.debtId} class="card debts-plan-debt" data-status={line.status}>
								<h4 class="debts-name">{line.name}</h4>
								<SummaryList
									items={[
										{ term: W.planRateTerm, value: line.rateText },
										{
											term: W.planAmountTerm,
											value: (
												<>
													<Money cents={-line.monthlyCents} /> a month
												</>
											),
										},
										{ term: W.planPayoffTerm, value: line.payoffText },
										...(line.agencyDayText === ""
											? []
											: [{ term: W.planAgencyDayTerm, value: line.agencyDayText }]),
										...(line.agencyPayoffText === ""
											? []
											: [{ term: W.planAgencyPayoffTerm, value: line.agencyPayoffText }]),
									]}
								/>
							</li>
						))}
					</ul>
				)}
			</div>
			<p class="debts-line debts-muted">{plan.outsideNote}</p>
			{view.canEdit &&
				(ui.confirmingEndPlan ? (
					<div class="debts-confirm" role="group" aria-labelledby={askId}>
						<p>
							<strong id={askId}>{W.planEndAsk}</strong> {W.planEndWords}
						</p>
						<div class="debts-actions">
							<span data-debts-focus="plan-end-keep">
								<Button variant="secondary" onPress={ui.onCancelEndPlan}>
									{W.planEndKeep}
								</Button>
							</span>
							<Button variant="danger" busy={ui.planChanging} onPress={ui.onEndPlan}>
								{W.planEndYes(plan.name)}
							</Button>
						</div>
					</div>
				) : (
					<div class="debts-actions">
						<span data-debts-focus="plan-change">
							<Button variant="secondary" onPress={ui.onPlanChange}>
								{W.planChange}
							</Button>
						</span>
						<span data-debts-focus="plan-end">
							<Button
								variant="secondary"
								onPress={ui.onAskEndPlan}
								{...(plan.canEnd ? {} : { unavailableReason: plan.endHint })}
							>
								{W.planEnd}
							</Button>
						</span>
					</div>
				))}
		</section>
	);
}

const PULL_SLOTS = [
	{
		select: "recurring",
		amount: "pullAmount1",
		day: "pullDay1",
		pull: "pull1",
		amountKey: "amount1",
		dayKey: "day1",
	},
	{
		select: "recurring2",
		amount: "pullAmount2",
		day: "pullDay2",
		pull: "pull2",
		amountKey: "amount2",
		dayKey: "day2",
	},
] as const;

/** One pull from checking (MR-508): which bill, or the amount and day of one to add. */
function PullFields({
	ui,
	form,
	slot,
	links,
	idOf,
}: {
	ui: DebtsUi;
	form: PlanForm;
	slot: 0 | 1;
	links: readonly LinkOption[];
	idOf: (field: string) => string;
}) {
	const names = PULL_SLOTS[slot];
	const pull = form.pulls[slot];
	const linked = links.find((l) => l.id === pull.choice);
	// A bill removed on the Recurring page is still the plan's link until it is picked away.
	const gone = pull.choice !== "" && pull.choice !== ADD_PULL && linked === undefined;
	return (
		<>
			<div data-debts-focus={`field:plan-${names.select}`}>
				<SelectField
					id={idOf(names.select)}
					label={W.pullLabel[slot]}
					hint={slot === 0 ? W.pullHint : W.pullHintSecond}
					value={pull.choice}
					error={form.errors[names.select]}
					options={[
						{ value: "", label: W.pullNone },
						{ value: ADD_PULL, label: W.pullAdd },
						...links.map((l) => ({ value: l.id, label: l.name })),
						...(gone ? [{ value: pull.choice, label: W.pullGone }] : []),
					]}
					onChange={(value) => {
						ui.onPlanField(names.pull, value);
					}}
				/>
			</div>
			{linked !== undefined && (
				<p class="debts-muted">
					<Money cents={linked.amountCents} />, {midSentence(linked.when)}. {W.pullChange}
				</p>
			)}
			{pull.choice === ADD_PULL && (
				<>
					<div data-debts-focus={`field:plan-${names.amount}`}>
						<TextField
							id={idOf(names.amount)}
							label={W.pullAmountLabel[slot]}
							hint={W.pullAmountHint}
							value={pull.amountText}
							inputMode="decimal"
							error={form.errors[names.amount]}
							onInput={(value) => {
								ui.onPlanField(names.amountKey, value);
							}}
						/>
					</div>
					<div data-debts-focus={`field:plan-${names.day}`}>
						<TextField
							id={idOf(names.day)}
							label={W.pullDayLabel[slot]}
							hint={W.pullDayHint}
							value={pull.dayText}
							maxLength={2}
							inputMode="numeric"
							error={form.errors[names.day]}
							onInput={(value) => {
								ui.onPlanField(names.dayKey, value);
							}}
						/>
					</div>
				</>
			)}
		</>
	);
}

/** The form that sets up or changes the plan: its name and what the agency takes from checking. */
function PlanFormView({ ui }: { ui: DebtsUi }) {
	const form = ui.planForm;
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	if (form === undefined) return null;
	const editing = form.mode === "edit";
	const idOf = (field: string): string => `${titleId}-${field}`;
	const items = (
		["name", "recurring", "pullAmount1", "pullDay1", "recurring2", "pullAmount2", "pullDay2"] as const
	).flatMap((field) => {
		const message = form.errors[field];
		return message === undefined ? [] : [{ key: `plan-${field}`, fieldId: idOf(field), message }];
	});
	const links = ui.links;
	return (
		<section class="card card--form debts-form" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-debts-focus="plan-form-heading">
				{editing ? W.planChangeHeading : W.planSetUpHeading}
			</h2>
			{!editing && <p class="debts-muted">{W.planSetUpHelp}</p>}
			<form
				class="debts-fields"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onPlanSave();
				}}
			>
				<ErrorSummary
					level={3}
					items={items}
					onPick={ui.onGoToField}
					focusAttrs={{ "data-debts-focus": "summary" }}
				/>
				<div data-debts-focus="field:plan-name">
					<TextField
						id={idOf("name")}
						label={W.planName}
						hint={W.planNameHint}
						value={form.name}
						maxLength={60}
						error={form.errors.name}
						onInput={(value) => {
							ui.onPlanField("name", value);
						}}
					/>
				</div>
				<div data-debts-focus="field:plan-rollover">
					<SelectField
						id={idOf("rollover")}
						label={W.planRollover}
						hint={W.planRolloverHint}
						value={form.rolloverOrder}
						options={PLAN_ROLLOVER_ORDERS.map((o) => ({ value: o, label: PLAN_ROLLOVER_WORDS[o].label }))}
						onChange={(value) => {
							ui.onPlanField("rolloverOrder", value);
						}}
					/>
				</div>
				{links === "unread" ? (
					<p class="debts-muted">{W.planBillUnread}</p>
				) : (
					links !== undefined && (
						<>
							<PullFields ui={ui} form={form} slot={0} links={links} idOf={idOf} />
							<PullFields ui={ui} form={form} slot={1} links={links} idOf={idOf} />
							{editing && <p class="debts-muted">{W.pullUnlink}</p>}
						</>
					)
				)}
				<div class="debts-actions">
					<Button submit busy={ui.planSaving}>
						{editing ? W.planSaveChanges : W.planSave}
					</Button>
					<Button variant="secondary" onPress={ui.onPlanCancel}>
						{W.cancel}
					</Button>
				</div>
			</form>
		</section>
	);
}

/** One way of paying, in plain words and figures. */
function PlanBlock({ title, words, plan }: { title: string; words: string; plan: PayoffPlan }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	const items =
		plan.status === "paid_off"
			? [
					...(plan.debtFreeDate === undefined
						? []
						: [{ term: W.paidOffBy, value: formatDay(plan.debtFreeDate) }]),
					{ term: W.months, value: monthsText(plan.months) },
					{ term: W.interest, value: <Money cents={-plan.totalInterestCents} /> },
					...(plan.order.length > 1
						? [{ term: W.order, value: plan.order.map((c) => c.name).join(", ") }]
						: []),
				]
			: [{ term: W.noDate, value: W.neverPays }];
	return (
		<section class="card debts-plan-block" aria-labelledby={labelledBy}>
			<h4 id={headingId}>{title}</h4>
			<p class="debts-muted">{words}</p>
			<SummaryList items={items} />
		</section>
	);
}

function PayoffSection({ view, ui }: { view: DebtsPageView; ui: DebtsUi }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	const inputId = useId();
	const payoff = view.payoff;
	if (payoff === null) return null;
	const compare = payoff.state !== "none";
	return (
		<section class="card debts-payoff" aria-labelledby={labelledBy} data-state={payoff.state}>
			<h2 id={headingId}>{W.planHeading}</h2>
			<div
				data-debts-focus="extra"
				onFocusOut={() => {
					ui.onExtraDone();
				}}
			>
				<TextField
					id={inputId}
					label={W.extraLabel}
					hint={W.extraHint}
					value={ui.extraText}
					inputMode="decimal"
					error={ui.extraProblem === undefined ? undefined : `${ui.extraProblem} ${W.extraProblem}`}
					onInput={ui.onExtra}
				/>
			</div>
			<p class="debts-headline" data-testid="debts-headline">
				{payoff.headline}
			</p>
			<p class="visually-hidden" role="status">
				{ui.announced}
			</p>
			{payoff.lines.map((line) => (
				<p key={line} class="debts-line">
					{line}
				</p>
			))}
			{payoff.warnings.length > 0 && (
				<div class="debts-warnings">
					<h3>{W.warningsHeading}</h3>
					<ul>
						{payoff.warnings.map((warning) => (
							<li key={warning}>{warning}</li>
						))}
					</ul>
				</div>
			)}
			{compare && (
				<div class="debts-compare">
					<h3>{W.compareHeading}</h3>
					<div class="debts-compare-grid">
						<PlanBlock title={W.avalancheTitle} words={W.avalancheWords} plan={payoff.plan} />
						<PlanBlock title={W.snowballTitle} words={W.snowballWords} plan={payoff.snowball} />
					</div>
				</div>
			)}
		</section>
	);
}

/** What the bank account and the agency's estimate say about one debt (MR-620 to MR-623). Words and an icon, never colour alone. */
function DebtWatch({ watch }: { watch: DebtRow["watch"] }) {
	const chargesId = useId();
	return (
		<>
			{(watch.paymentState === "missing" || watch.missedText !== "") && (
				<div class="debts-chips">
					<Chip tone="caution" icon="alert">
						{W.paymentMissing}
					</Chip>
				</div>
			)}
			{watch.paymentText !== "" && <p class="debts-line">{watch.paymentText}</p>}
			{watch.missedText !== "" && <p class="debts-line">{watch.missedText}</p>}
			{watch.newCharges.length > 0 && (
				<div class="debts-warnings">
					<p id={chargesId} class="debts-line">
						<strong>{W.newCharges}</strong>
					</p>
					<ul aria-labelledby={chargesId}>
						{watch.newCharges.map((charge, i) => (
							<li key={i} class="debts-line">
								{charge}
							</li>
						))}
					</ul>
				</div>
			)}
			{watch.progressText !== "" && <p class="debts-line">{watch.progressText}</p>}
			{watch.chargesText !== "" && <p class="debts-line debts-muted">{watch.chargesText}</p>}
		</>
	);
}

/** One debt: what it is, what is owed and paid, its dates and its buttons (the admin's only). */
function DebtCard({
	row,
	debt,
	canEdit,
	ui,
}: {
	row: DebtRow;
	debt: Debt | undefined;
	canEdit: boolean;
	ui: DebtsUi;
}) {
	const headingId = useId();
	const askId = useId();
	const busy = ui.changing === row.id;
	const confirming = ui.confirmingPaidOff === row.id;
	const active = row.status === "active";
	return (
		<li class="card debts-card" aria-labelledby={headingId} data-kind={row.kind} data-status={row.status}>
			<h3 id={headingId} class="debts-name">
				{row.name}
			</h3>
			<div class="debts-chips">
				<Chip>{row.kindLabel}</Chip>
				{row.status === "paid_off" && <Chip icon="check">{W.paidOffHeading}</Chip>}
				{active && row.promoNear && (
					<Chip tone="caution" icon="alert">
						{row.promoText}
					</Chip>
				)}
			</div>
			{row.summary !== row.kindLabel && <p class="debts-line debts-muted">{row.summary}</p>}
			{row.asOfText !== "" && <p class="debts-line debts-muted">{row.asOfText}</p>}
			{row.planText !== "" && <p class="debts-line debts-in-plan">{row.planText}</p>}
			{row.agencyText !== "" && <p class="debts-line">{row.agencyText}</p>}
			<DebtWatch watch={row.watch} />
			{row.tagText !== "" && (
				<>
					<p class="debts-line debts-tag">
						{W.tagLabel}: {row.tagText}
					</p>
					<p class="debts-line debts-muted">{row.tagHelp}</p>
				</>
			)}
			<dl class="debts-facts">
				{row.facts.map((fact) => (
					<div key={fact.term} class="debts-fact">
						<dt>{fact.term}</dt>
						<dd>{factValue(fact, debt)}</dd>
					</div>
				))}
			</dl>
			{active && row.promoText !== "" && !row.promoNear && <p class="debts-line">{row.promoText}</p>}
			{canEdit &&
				active &&
				(confirming ? (
					<div class="debts-confirm" role="group" aria-labelledby={askId}>
						<p>
							<strong id={askId}>{W.paidOffAsk}</strong> {W.paidOffWords}
						</p>
						<div class="debts-actions">
							<span data-debts-focus={`keep:${row.id}`}>
								<Button
									variant="secondary"
									onPress={() => {
										ui.onCancelPaidOff(row.id);
									}}
								>
									{W.paidOffKeep}
								</Button>
							</span>
							<Button
								variant="danger"
								busy={busy}
								onPress={() => {
									ui.onPaidOff(row.id);
								}}
							>
								{W.paidOffYes(row.name)}
							</Button>
						</div>
					</div>
				) : (
					<div class="debts-actions">
						<span data-debts-focus={`edit:${row.id}`}>
							<Button
								variant="secondary"
								label={`${W.edit} ${row.name}`}
								onPress={() => {
									ui.onEdit(row.id);
								}}
							>
								{W.edit}
							</Button>
						</span>
						<span data-debts-focus={`paid:${row.id}`}>
							<Button
								variant="secondary"
								label={`${W.markPaidOff}: ${row.name}`}
								onPress={() => {
									ui.onAskPaidOff(row.id);
								}}
							>
								{W.markPaidOff}
							</Button>
						</span>
					</div>
				))}
		</li>
	);
}

/** The add / change form: only the fields the kind has. */
function DebtFormView({ ui, plan }: { ui: DebtsUi; plan: DebtPlanSection | null }) {
	const form = ui.form;
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	if (form === undefined) return null;
	const editing = form.mode.kind === "edit";
	const { input, errors } = form;
	const shows = DEBT_FORM_FIELDS[input.kind];
	const idOf = (field: string): string => `${titleId}-${field}`;
	const items = (
		[
			"name",
			"kind",
			"plan",
			"planName",
			"balance",
			"last4",
			"apr",
			"minimum",
			"agencyDay",
			"agencyPayoffDate",
			"endDate",
			"promoDeadline",
			"deferredInterest",
			"tag",
			"familyLoan",
			"recurring",
		] as const
	).flatMap((field) => {
		const message = errors[field];
		return message === undefined ? [] : [{ key: field, fieldId: idOf(field), message }];
	});
	const links = ui.links;
	return (
		<section class="card card--form debts-form" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-debts-focus="form-heading">
				{editing ? W.editHeading : W.addHeading}
			</h2>
			<form
				class="debts-fields"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSave();
				}}
			>
				<ErrorSummary
					level={3}
					items={items}
					onPick={ui.onGoToField}
					focusAttrs={{ "data-debts-focus": "summary" }}
				/>
				<div data-debts-focus="field:name">
					<TextField
						id={idOf("name")}
						label={W.name}
						hint={W.nameHint}
						value={input.name}
						maxLength={60}
						error={errors.name}
						onInput={(value) => {
							ui.onField("name", value);
						}}
					/>
				</div>
				<div data-debts-focus="field:kind">
					<SelectField
						id={idOf("kind")}
						label={W.kind}
						hint={DEBT_KIND_WORDS[input.kind].help}
						value={input.kind}
						error={errors.kind}
						options={kindsFor(input.inPlan).map((kind) => ({
							value: kind,
							label: DEBT_KIND_WORDS[kind].label,
						}))}
						onChange={(value) => {
							const kind = DEBT_KINDS.find((k) => k === value);
							if (kind !== undefined) ui.onField("kind", kind);
						}}
					/>
				</div>
				{(plan !== null || input.inPlan || isPlanKind(input.kind)) && (
					<div data-debts-focus="field:plan">
						<CheckboxField
							id={idOf("plan")}
							label={plan === null ? W.managed : W.inPlan(plan.name)}
							hint={plan === null ? W.managedHint : W.inPlanHint}
							error={errors.plan}
							checked={input.inPlan}
							onChange={(checked) => {
								ui.onField("inPlan", checked);
							}}
						/>
					</div>
				)}
				{plan === null && input.inPlan && form.namingPlan === true && (
					<div data-debts-focus="field:planName">
						<TextField
							id={idOf("planName")}
							label={W.newPlanName}
							hint={W.newPlanNameHint}
							value={input.planName}
							maxLength={60}
							error={errors.planName}
							onInput={(value) => {
								ui.onField("planName", value);
							}}
						/>
					</div>
				)}
				<div data-debts-focus="field:balance">
					<TextField
						id={idOf("balance")}
						label={W.balance}
						hint={
							input.last4.trim() !== ""
								? W.balanceHintBank
								: !editing || input.tag.trim() === ""
									? W.balanceHint
									: input.tracksFamilyLoan
										? W.balanceHintFamilyTagged
										: W.balanceHintTagged
						}
						value={input.balanceText}
						inputMode="decimal"
						error={errors.balance}
						onInput={(value) => {
							ui.onField("balanceText", value);
						}}
					/>
				</div>
				{shows.bank && (
					<div data-debts-focus="field:last4">
						<TextField
							id={idOf("last4")}
							label={W.last4}
							hint={W.last4Hint}
							value={input.last4}
							maxLength={4}
							inputMode="numeric"
							error={errors.last4}
							onInput={(value) => {
								ui.onField("last4", value);
							}}
						/>
					</div>
				)}
				{shows.apr !== "none" && (
					<div data-debts-focus="field:apr">
						<TextField
							id={idOf("apr")}
							label={input.inPlan ? W.aprInPlan : W.apr}
							hint={
								input.inPlan
									? W.aprInPlanHint
									: input.kind === "promo_purchase"
										? W.aprHintPromo
										: shows.apr === "required"
											? W.aprHint
											: W.aprHintOptional
							}
							value={input.aprText}
							inputMode="decimal"
							error={errors.apr}
							onInput={(value) => {
								ui.onField("aprText", value);
							}}
						/>
					</div>
				)}
				<div data-debts-focus="field:minimum">
					<TextField
						id={idOf("minimum")}
						label={input.inPlan ? W.minimumInPlan : W.minimum}
						hint={
							input.inPlan
								? W.minimumInPlanHint
								: shows.paymentRequired
									? W.minimumHint
									: W.minimumHintOptional
						}
						value={input.minimumText}
						inputMode="decimal"
						error={errors.minimum}
						onInput={(value) => {
							ui.onField("minimumText", value);
						}}
					/>
				</div>
				{input.inPlan && (
					<>
						<div data-debts-focus="field:agencyDay">
							<TextField
								id={idOf("agencyDay")}
								label={W.agencyDay}
								hint={W.agencyDayHint}
								value={input.agencyDayText}
								maxLength={2}
								inputMode="numeric"
								error={errors.agencyDay}
								onInput={(value) => {
									ui.onField("agencyDayText", value);
								}}
							/>
						</div>
						<div data-debts-focus="field:agencyPayoffDate">
							<DateField
								id={idOf("agencyPayoffDate")}
								label={W.agencyPayoffDate}
								hint={W.agencyPayoffDateHint}
								value={input.agencyPayoffDate}
								error={errors.agencyPayoffDate}
								onInput={(value) => {
									ui.onField("agencyPayoffDate", value);
								}}
							/>
						</div>
					</>
				)}
				{shows.endDate !== "none" && (
					<div data-debts-focus="field:endDate">
						<DateField
							id={idOf("endDate")}
							label={W.endDate}
							{...(shows.endDate === "optional" ? { hint: W.endDateHintOptional } : {})}
							value={input.endDate}
							error={errors.endDate}
							onInput={(value) => {
								ui.onField("endDate", value);
							}}
						/>
					</div>
				)}
				{shows.promoDeadline && (
					<div data-debts-focus="field:promoDeadline">
						<DateField
							id={idOf("promoDeadline")}
							label={W.promoDeadline}
							hint={W.promoDeadlineHint}
							value={input.promoDeadline}
							error={errors.promoDeadline}
							onInput={(value) => {
								ui.onField("promoDeadline", value);
							}}
						/>
					</div>
				)}
				{shows.deferred && (
					<div data-debts-focus="field:deferredInterest">
						<TextField
							id={idOf("deferredInterest")}
							label={W.deferred}
							hint={W.deferredHint}
							value={input.deferredText}
							inputMode="decimal"
							error={errors.deferredInterest}
							onInput={(value) => {
								ui.onField("deferredText", value);
							}}
						/>
					</div>
				)}
				<div data-debts-focus="field:tag">
					<TextField
						id={idOf("tag")}
						label={W.tag}
						hint={input.inPlan ? W.tagHintInPlan : W.tagHint}
						value={input.tag}
						maxLength={31}
						verbatim
						error={errors.tag}
						onInput={(value) => {
							ui.onField("tag", value);
						}}
					/>
				</div>
				{shows.familyLoan && (
					<div data-debts-focus="field:familyLoan">
						<CheckboxField
							id={idOf("familyLoan")}
							label={W.familyLoan}
							hint={W.familyLoanHint}
							error={errors.familyLoan}
							checked={input.tracksFamilyLoan}
							onChange={(checked) => {
								ui.onField("tracksFamilyLoan", checked);
							}}
						/>
					</div>
				)}
				{input.inPlan ? (
					<p class="debts-muted">{W.recurringInPlan}</p>
				) : links === "unread" ? (
					<p class="debts-muted">{W.recurringUnread}</p>
				) : (
					links !== undefined && (
						<div data-debts-focus="field:recurring">
							<SelectField
								id={idOf("recurring")}
								label={W.recurring}
								hint={W.recurringHint}
								value={input.recurringId}
								error={errors.recurring}
								options={[
									{ value: "", label: W.recurringNone },
									...links.map((l) => ({ value: l.id, label: l.name })),
								]}
								onChange={(value) => {
									ui.onField("recurringId", value);
								}}
							/>
						</div>
					)
				)}
				<div class="debts-actions">
					<Button submit busy={ui.saving}>
						{editing ? W.saveChanges : W.save}
					</Button>
					<Button variant="secondary" onPress={ui.onCancel}>
						{W.cancel}
					</Button>
				</div>
			</form>
		</section>
	);
}

function Lists({ view, debts, ui }: { view: DebtsPageView; debts: readonly Debt[]; ui: DebtsUi }) {
	const listId = useId();
	const paidId = useId();
	const listBy = useLabelledBy(listId);
	const paidBy = useLabelledBy(paidId);
	const byId = new Map(debts.map((d) => [d.id, d]));
	return (
		<>
			<section class="debts-section" aria-labelledby={listBy}>
				<h2 id={listId} tabIndex={-1} data-debts-focus="list-heading">
					{W.yourDebts}
				</h2>
				<p class="debts-muted">{view.countText}</p>
				{view.canEdit ? (
					<div data-debts-focus="add" class="debts-add">
						<Button onPress={ui.onAdd}>{W.add}</Button>
					</div>
				) : (
					<p class="debts-muted">{W.memberNote}</p>
				)}
				{view.empty ? (
					<div class="card debts-empty">
						<h3>{W.emptyTitle}</h3>
						<p>{view.emptyText}</p>
					</div>
				) : (
					<ul class="debts-list">
						{view.active.map((row) => (
							<DebtCard key={row.id} row={row} debt={byId.get(row.id)} canEdit={view.canEdit} ui={ui} />
						))}
					</ul>
				)}
			</section>
			{view.paidOff.length > 0 && (
				<section class="debts-section" aria-labelledby={paidBy}>
					<h2 id={paidId}>{W.paidOffHeading}</h2>
					<ul class="debts-list">
						{view.paidOff.map((row) => (
							<DebtCard key={row.id} row={row} debt={byId.get(row.id)} canEdit={false} ui={ui} />
						))}
					</ul>
				</section>
			)}
		</>
	);
}

/** What the Debts page is drawn from. */
export interface DebtsViewProps {
	readonly state: "loading" | "error" | "ready";
	readonly message: string;
	readonly view: DebtsPageView | undefined;
	readonly debts: readonly Debt[];
	readonly today: IsoDate | undefined;
	readonly ui: DebtsUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function DebtsView({ state, message, view, debts, today, ui, focus, onRetry }: DebtsViewProps) {
	const root = useRef<HTMLDivElement>(null);
	const focusOn = (name: string): boolean => {
		const target = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-debts-focus]") ?? []).find(
			(el) => el.dataset["debtsFocus"] === name,
		);
		if (target === undefined) return false;
		const own = target.hasAttribute("tabindex") || target.tagName === "BUTTON" || target.tagName === "INPUT";
		(own ? target : (target.querySelector<HTMLElement>("input, select, button, textarea") ?? target)).focus();
		return true;
	};
	useLayoutEffect(() => {
		if (focus.seq === 0) return;
		const fallbacks = /^(edit|add|keep|paid):|^add$/.test(focus.id)
			? ["list-heading"]
			: /^field:plan-|^plan-form-heading$/.test(focus.id)
				? ["plan-form-heading"]
				: /^plan-/.test(focus.id)
					? ["status"]
					: /^field:|^summary$/.test(focus.id)
						? ["form-heading", "plan-form-heading"]
						: [];
		[focus.id, ...fallbacks].some(focusOn);
	}, [focus.id, focus.seq]);
	const covering = ui.form !== undefined || ui.planForm !== undefined;
	return (
		<div class="debts-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<>
					<div tabIndex={-1} role="status" class="debts-notice-box" data-debts-focus="status">
						{ui.notice !== undefined && (
							<NoticeBanner notice={ui.notice} tones={NOTICE_TONE} workingClass="debts-working" />
						)}
					</div>
					{ui.stale && (
						<div class="debts-stale">
							<Banner tone="caution" title={W.staleList} />
							<Button variant="secondary" onPress={ui.onRefresh}>
								{W.readAgain}
							</Button>
						</div>
					)}
					{ui.form !== undefined && <DebtFormView ui={ui} plan={view.plan} />}
					{ui.planForm !== undefined && <PlanFormView ui={ui} />}
					<div class="debts-main" hidden={covering}>
						<Reminders reminders={view.reminders} />
						{!view.empty && <Glance view={view} today={today} />}
						<PlanSectionView view={view} ui={ui} />
						<PayoffSection view={view} ui={ui} />
						<Lists view={view} debts={debts} ui={ui} />
					</div>
				</>
			)}
		</div>
	);
}

/** The view wired to the page's controller. */
export function DebtsBody({ ctrl }: { ctrl: DebtsController }) {
	const state = ctrl.load.value;
	const ready = state.kind === "ready" ? state.response : undefined;
	return (
		<DebtsView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ctrl.page()}
			debts={ready?.snapshot.debts ?? []}
			today={ready?.snapshot.today}
			focus={ctrl.focusTarget.value}
			ui={{
				form: ctrl.form.value,
				links: ctrl.linkOptions.value,
				saving: ctrl.saving.value,
				notice: ctrl.notice.value,
				confirmingPaidOff: ctrl.confirmingPaidOff.value,
				changing: ctrl.changing.value,
				stale: ctrl.staleList.value,
				extraText: ctrl.extraText.value,
				extraProblem: ctrl.extraProblem.value,
				announced: ctrl.announced.value,
				onExtraDone: ctrl.announce,
				onExtra: ctrl.setExtra,
				onAdd: ctrl.openAdd,
				onEdit: ctrl.openEdit,
				onField: ctrl.setField,
				onSave: () => {
					void ctrl.save();
				},
				onCancel: ctrl.cancel,
				onGoToField: ctrl.goToField,
				onAskPaidOff: ctrl.askPaidOff,
				onCancelPaidOff: ctrl.cancelPaidOff,
				onPaidOff: (id) => {
					void ctrl.markPaidOff(id);
				},
				onRefresh: () => {
					void ctrl.refresh();
				},
				planForm: ctrl.planForm.value,
				planSaving: ctrl.planSaving.value,
				planChanging: ctrl.planChanging.value,
				confirmingEndPlan: ctrl.confirmingEndPlan.value,
				onPlanSetUp: ctrl.openPlanSetUp,
				onPlanChange: ctrl.openPlanEdit,
				onPlanField: ctrl.setPlanField,
				onPlanSave: () => {
					void ctrl.savePlan();
				},
				onPlanCancel: ctrl.cancelPlanForm,
				onAskEndPlan: ctrl.askEndPlan,
				onCancelEndPlan: ctrl.cancelEndPlan,
				onEndPlan: () => {
					void ctrl.endPlan();
				},
			}}
			onRetry={() => {
				void ctrl.start();
			}}
		/>
	);
}

/** Debts: both people read the household's list; only the admin changes it. Every figure and sentence comes from core. */
export function DebtsPage({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createDebtsController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="debts">
			<h1 class="page-title">{W.title}</h1>
			<DebtsBody ctrl={ctrl} />
		</div>
	);
}
