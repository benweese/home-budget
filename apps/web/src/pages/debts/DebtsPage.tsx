import {
	DEBT_KIND_WORDS,
	DEBT_KINDS,
	formatDay,
	monthsText,
	type Debt,
	type DebtFact,
	type IsoDate,
	type DebtRow,
	type DebtsPage as DebtsPageView,
	type PayoffPlan,
	type PromoReminder,
} from "@home-budget/core";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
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
} from "./debts-controller.ts";
import { DEBT_FORM_FIELDS } from "./debts-form.ts";
import { DEBTS_WORDS as W, REMINDER_STAGE_WORDS } from "./debts-words.ts";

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
}

const NOTICE_TONE: Readonly<Record<Notice["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	refused: "caution",
	gone: "caution",
	stale: "caution",
	problem: "bad",
};

function NoticeBanner({ notice }: { notice: Notice }) {
	const tone = NOTICE_TONE[notice.kind];
	if (tone === undefined) return <p class="debts-working">{notice.title}</p>;
	return (
		<Banner tone={tone} title={notice.title}>
			{notice.lines.map((line) => (
				<p key={line}>{line}</p>
			))}
		</Banner>
	);
}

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
function DebtFormView({ ui }: { ui: DebtsUi }) {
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
			["name", W.name],
			["kind", W.kind],
			["balance", W.balance],
			["apr", W.apr],
			["minimum", W.minimum],
			["endDate", W.endDate],
			["promoDeadline", W.promoDeadline],
			["deferredInterest", W.deferred],
			["familyLoan", W.familyLoan],
			["recurring", W.recurring],
		] as const
	).flatMap(([field]) => {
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
						options={DEBT_KINDS.map((kind) => ({ value: kind, label: DEBT_KIND_WORDS[kind].label }))}
						onChange={(value) => {
							const kind = DEBT_KINDS.find((k) => k === value);
							if (kind !== undefined) ui.onField("kind", kind);
						}}
					/>
				</div>
				<div data-debts-focus="field:balance">
					<TextField
						id={idOf("balance")}
						label={W.balance}
						hint={W.balanceHint}
						value={input.balanceText}
						inputMode="decimal"
						error={errors.balance}
						onInput={(value) => {
							ui.onField("balanceText", value);
						}}
					/>
				</div>
				{shows.apr !== "none" && (
					<div data-debts-focus="field:apr">
						<TextField
							id={idOf("apr")}
							label={W.apr}
							hint={
								input.kind === "promo_purchase"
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
						label={W.minimum}
						hint={shows.paymentRequired ? W.minimumHint : W.minimumHintOptional}
						value={input.minimumText}
						inputMode="decimal"
						error={errors.minimum}
						onInput={(value) => {
							ui.onField("minimumText", value);
						}}
					/>
				</div>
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
				{shows.familyLoan && (
					<div data-debts-focus="field:familyLoan">
						<CheckboxField
							label={W.familyLoan}
							hint={errors.familyLoan ?? W.familyLoanHint}
							checked={input.tracksFamilyLoan}
							onChange={(checked) => {
								ui.onField("tracksFamilyLoan", checked);
							}}
						/>
					</div>
				)}
				{links === "unread" ? (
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
			: /^field:|^summary$/.test(focus.id)
				? ["form-heading"]
				: [];
		[focus.id, ...fallbacks].some(focusOn);
	}, [focus.id, focus.seq]);
	const covering = ui.form !== undefined;
	return (
		<div class="debts-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<>
					<div tabIndex={-1} role="status" class="debts-notice-box" data-debts-focus="status">
						{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
					</div>
					{ui.stale && (
						<div class="debts-stale">
							<Banner tone="caution" title={W.staleList} />
							<Button variant="secondary" onPress={ui.onRefresh}>
								{W.readAgain}
							</Button>
						</div>
					)}
					{covering && <DebtFormView ui={ui} />}
					<div class="debts-main" hidden={covering}>
						<Reminders reminders={view.reminders} />
						{!view.empty && <Glance view={view} today={today} />}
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
