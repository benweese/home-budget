import {
	COLLEGE_GOAL_LABELS,
	COLLEGE_GOALS,
	COLLEGE_MONTH_NAMES,
	COLLEGE_SOURCE_WORDS,
	COLLEGE_UNDECIDED_WORDS,
	currentSchoolYear,
	schoolYearLabel,
	type CollegeKidRow,
	type CollegeOutlook,
	type CollegePage as CollegePageView,
	type CollegeSpan,
	type CollegeYearRow,
	type IsoDate,
} from "@home-budget/core";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { BankLines } from "../../components/BankLines.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { Chip } from "../../components/Chip.tsx";
import { DateField } from "../../components/DateField.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { Money, MoneyParts } from "../../components/Money.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { SummaryList, type SummaryItem } from "../../components/SummaryList.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource } from "../../data/data-source.ts";
import {
	createCollegeController,
	type AssumptionsForm,
	type CollegeController,
	type FocusTarget,
	type KidForm,
	type Notice,
} from "./college-controller.ts";
import { workedStartYear } from "./college-form.ts";
import { COLLEGE_WORDS as W } from "./college-words.ts";

/** What the view shows besides the figures, and what a press does. */
export interface CollegeUi {
	readonly kidForm: KidForm | undefined;
	readonly assumptionsForm: AssumptionsForm | undefined;
	readonly saving: boolean;
	readonly removing: string | undefined;
	readonly confirmingRemove: string | undefined;
	readonly notice: Notice | undefined;
	readonly stale: boolean;
	readonly onAdd: () => void;
	readonly onEdit: (id: string) => void;
	readonly onAssumptions: () => void;
	readonly onKidField: CollegeController["setKidField"];
	readonly onAssumptionField: CollegeController["setAssumptionField"];
	readonly onSaveKid: () => void;
	readonly onSaveAssumptions: () => void;
	readonly onCancel: () => void;
	readonly onGoToField: (field: string) => void;
	readonly onAskRemove: (id: string) => void;
	readonly onCancelRemove: (id: string) => void;
	readonly onRemove: (id: string) => void;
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

/** Two ends of a range, smaller first ("$1.00 to $2.00"); one figure when they are the same. */
function Range({ from, to }: { from: number; to: number }) {
	if (from === to) return <Money cents={from} plain />;
	return (
		<>
			<Money cents={from} plain />
			{W.to}
			<Money cents={to} plain />
		</>
	);
}

const statusTone = (outlook: CollegeOutlook | undefined): "neutral" | "caution" =>
	outlook === undefined || outlook === "covered" ? "neutral" : "caution";

/** A kid's figures: only what there is to say (nothing is "still to pay" when every rate covers it, and so on). */
function kidFacts(row: CollegeKidRow): SummaryItem[] {
	const { totalCents, saved, covered, short, leftOver, neededParts } = row;
	return [
		...(totalCents === undefined ? [] : [{ term: W.totalTerm, value: <Money cents={totalCents} plain /> }]),
		...(saved === undefined
			? []
			: [{ term: W.savedTerm, value: <Range from={saved.low} to={saved.high} /> }]),
		...(covered === undefined
			? []
			: [{ term: W.coveredTerm, value: <Range from={covered.low} to={covered.high} /> }]),
		// Growth that is higher leaves less to pay, so the high rate's figure is the smaller end.
		...(short === undefined || short.low === 0
			? []
			: [{ term: W.shortTerm, value: <Range from={short.high} to={short.low} /> }]),
		...(leftOver === undefined || leftOver.high === 0
			? []
			: [{ term: W.leftTerm, value: <Range from={leftOver.low} to={leftOver.high} /> }]),
		...(neededParts.length === 0 ? [] : [{ term: W.neededTerm, value: <MoneyParts parts={neededParts} /> }]),
	];
}

function KidCard({ row, canEdit, ui }: { row: CollegeKidRow; canEdit: boolean; ui: CollegeUi }) {
	const headingId = useId();
	const askId = useId();
	const confirming = ui.confirmingRemove === row.id;
	return (
		<li class="card college-card" aria-labelledby={headingId} data-phase={row.phase}>
			<h3 id={headingId} class="college-name">
				{row.name}
			</h3>
			<div class="college-chips">
				<Chip>{row.goalLabel}</Chip>
				<Chip tone={statusTone(row.outlook)} icon={statusTone(row.outlook) === "caution" ? "alert" : "check"}>
					{row.statusText}
				</Chip>
			</div>
			{row.goalNote !== "" && <p class="college-line">{row.goalNote}</p>}
			<p class="college-line college-muted">{`${row.bornText}. ${row.whenText}`}</p>
			<SummaryList items={kidFacts(row)} />
			<p class="college-line">
				<MoneyParts parts={row.savingParts} />
			</p>
			{row.depositsText !== "" && <p class="college-line college-muted">{row.depositsText}</p>}
			<BankLines name={row.name} lines={row.bankLines} />
			<p class="college-line college-muted">
				<MoneyParts parts={row.costParts} />
			</p>
			{row.notes.map((note) => (
				<p key={note} class="college-line college-muted">
					{note}
				</p>
			))}
			{canEdit &&
				(confirming ? (
					<div class="college-confirm" role="group" aria-labelledby={askId}>
						<p>
							<strong id={askId}>{W.removeAsk(row.name)}</strong> {W.removeWords}
						</p>
						<div class="college-actions">
							<span data-college-focus={`keep:${row.id}`}>
								<Button
									variant="secondary"
									onPress={() => {
										ui.onCancelRemove(row.id);
									}}
								>
									{W.removeKeep}
								</Button>
							</span>
							<Button
								variant="danger"
								busy={ui.removing === row.id}
								onPress={() => {
									ui.onRemove(row.id);
								}}
							>
								{W.removeYes(row.name)}
							</Button>
						</div>
					</div>
				) : (
					<div class="college-actions">
						<span data-college-focus={`edit:${row.id}`}>
							<Button
								variant="secondary"
								label={`${W.change} ${row.name}`}
								onPress={() => {
									ui.onEdit(row.id);
								}}
							>
								{W.change}
							</Button>
						</span>
						<span data-college-focus={`remove:${row.id}`}>
							<Button
								variant="secondary"
								label={`${W.remove} ${row.name}`}
								onPress={() => {
									ui.onAskRemove(row.id);
								}}
							>
								{W.remove}
							</Button>
						</span>
					</div>
				))}
		</li>
	);
}

function Summary({ view }: { view: CollegePageView }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	return (
		<section class="card college-summary" aria-labelledby={labelledBy}>
			<h2 id={headingId}>{W.summaryHeading}</h2>
			<p class="college-headline">
				<MoneyParts parts={view.totalParts} />
			</p>
			{view.totalNotes.map((note) => (
				<p key={note} class="college-line">
					{note}
				</p>
			))}
			{view.overlapText !== "" && (
				<p class="college-line college-overlap">
					<strong>{view.overlapText}</strong>
				</p>
			)}
			<p class="college-line college-muted">{view.rangeText}</p>
		</section>
	);
}

function Kids({ view, ui }: { view: CollegePageView; ui: CollegeUi }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	return (
		<section class="college-section" aria-labelledby={labelledBy}>
			<h2 id={headingId} tabIndex={-1} data-college-focus="kids-heading">
				{W.kidsHeading}
			</h2>
			{view.kids.length === 0 ? (
				<div class="card college-empty">
					<p>
						<strong>{W.empty}</strong> {view.canEdit ? W.emptyAdmin : W.emptyMember}
					</p>
				</div>
			) : (
				<ul class="college-list">
					{view.kids.map((row) => (
						<KidCard key={row.id} row={row} canEdit={view.canEdit} ui={ui} />
					))}
				</ul>
			)}
			{view.canEdit && (
				<span class="college-add" data-college-focus="add">
					<Button onPress={ui.onAdd}>{W.add}</Button>
				</span>
			)}
		</section>
	);
}

/** The middle rate's figure, with the range where the three rates differ. */
function AtRate({ span, rate }: { span: CollegeSpan; rate: string }) {
	const least = Math.min(span.low, span.high);
	const most = Math.max(span.low, span.high);
	return (
		<>
			<Money cents={span.mid} plain />
			{W.middle(rate)}
			{least !== most && (
				<span class="college-muted">
					{" ("}
					<Range from={least} to={most} />
					{")"}
				</span>
			)}
		</>
	);
}

function YearCard({ row, rate }: { row: CollegeYearRow; rate: string }) {
	const headingId = useId();
	return (
		<li class="card college-year" aria-labelledby={headingId} data-overlap={row.overlap ? "yes" : "no"}>
			<h3 id={headingId}>{row.label}</h3>
			{row.overlap && (
				<div class="college-chips">
					<Chip tone="caution" icon="alert">
						{W.overlapChip}
					</Chip>
				</div>
			)}
			<p class="college-line">{row.whoText}</p>
			{/* No one in college, or every balance already counts the year: the words say so, with no $0.00 figures. */}
			{row.showFigures && (
				<SummaryList
					items={[
						{ term: W.costTerm, value: <Money cents={row.costCents} plain /> },
						{ term: W.coveredTerm, value: <AtRate span={row.covered} rate={rate} /> },
						{ term: W.toPayTerm, value: <AtRate span={row.toPay} rate={rate} /> },
					]}
				/>
			)}
			{row.note !== "" && <p class="college-line college-muted">{row.note}</p>}
		</li>
	);
}

function Years({ view }: { view: CollegePageView }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	return (
		<section class="college-section" aria-labelledby={labelledBy}>
			<h2 id={headingId}>{W.yearsHeading}</h2>
			{view.years.length === 0 ? (
				<p class="college-line">{view.kids.length === 0 ? W.yearsNone : W.yearsDone}</p>
			) : (
				<ul class="college-list">
					{view.years.map((row) => (
						<YearCard key={row.year} row={row} rate={view.assumptions.growthText} />
					))}
				</ul>
			)}
		</section>
	);
}

function Assumptions({ view, ui }: { view: CollegePageView; ui: CollegeUi }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	const a = view.assumptions;
	return (
		<section class="card college-assumptions" aria-labelledby={labelledBy}>
			<h2 id={headingId} tabIndex={-1} data-college-focus="assumptions-heading">
				{W.assumptionsHeading}
			</h2>
			<SummaryList
				items={[
					{ term: W.growthTerm, value: a.growthText },
					{ term: W.increaseTerm, value: a.increaseText },
					{
						term: W.fourTerm,
						value: (
							<>
								<Money cents={a.fourYearCents} plain />
								{W.inPrices(a.fourYearPriceText)}
							</>
						),
					},
					{
						term: W.twoTerm,
						value: (
							<>
								<Money cents={a.twoYearCents} plain />
								{W.inPrices(a.twoYearPriceText)}
							</>
						),
					},
				]}
			/>
			<p class="college-line college-muted">
				{a.isDefault ? W.startingCosts(COLLEGE_SOURCE_WORDS) : W.ownNumbers(COLLEGE_SOURCE_WORDS)}{" "}
				{view.canEdit ? W.canChange : W.adminCanChange}
			</p>
			{view.canEdit && (
				<span class="college-add" data-college-focus="assumptions">
					<Button variant="secondary" onPress={ui.onAssumptions}>
						{W.changeAssumptions}
					</Button>
				</span>
			)}
		</section>
	);
}

const MONTH_OPTIONS = [
	{ value: "", label: W.birthMonthNone },
	...COLLEGE_MONTH_NAMES.map((label, i) => ({ value: String(i + 1), label })),
];
const GOAL_OPTIONS = COLLEGE_GOALS.map((goal) => ({ value: goal, label: COLLEGE_GOAL_LABELS[goal] }));

function FormActions({ saving, onCancel }: { saving: boolean; onCancel: () => void }) {
	return (
		<div class="college-actions">
			<Button submit busy={saving}>
				{W.save}
			</Button>
			<Button variant="secondary" onPress={onCancel}>
				{W.cancel}
			</Button>
		</div>
	);
}

function KidFormView({ form, today, ui }: { form: KidForm; today: IsoDate; ui: CollegeUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const { input, errors, mode } = form;
	const idOf = (field: string): string => `${titleId}-${field}`;
	const items = Object.entries(errors).map(([key, message]) => ({ key, fieldId: idOf(key), message }));
	const worked = workedStartYear(input);
	const text = (
		field: "name" | "birthYear" | "startYear" | "balance" | "last4" | "monthly" | "yearCost",
		key: "name" | "birthYear" | "startYear" | "balanceText" | "last4" | "monthlyText" | "yearCostText",
		label: string,
		hint: string,
		inputMode: "text" | "numeric" | "decimal",
	) => (
		<div data-college-focus={`field:${field}`}>
			<TextField
				id={idOf(field)}
				label={label}
				hint={hint}
				value={input[key]}
				inputMode={inputMode}
				autoComplete="off"
				{...(field === "name" ? { maxLength: 40 } : field === "last4" ? { maxLength: 4 } : {})}
				error={errors[field]}
				onInput={(value) => {
					ui.onKidField(key, value);
				}}
			/>
		</div>
	);
	return (
		<section class="card card--form college-form" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-college-focus="form-heading">
				{mode.kind === "edit" ? W.editHeading(mode.name) : W.addHeading}
			</h2>
			<form
				class="college-fields"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSaveKid();
				}}
			>
				<ErrorSummary
					level={3}
					items={items}
					onPick={ui.onGoToField}
					focusAttrs={{ "data-college-focus": "summary" }}
				/>
				{text("name", "name", W.name, W.nameHint, "text")}
				<div data-college-focus="field:birthMonth">
					<SelectField
						id={idOf("birthMonth")}
						label={W.birthMonth}
						value={input.birthMonth}
						options={MONTH_OPTIONS}
						error={errors.birthMonth}
						onChange={(value) => {
							ui.onKidField("birthMonth", value);
						}}
					/>
				</div>
				{text("birthYear", "birthYear", W.birthYear, W.birthYearHint, "numeric")}
				<div data-college-focus="field:goal">
					<SelectField
						id={idOf("goal")}
						label={W.goal}
						value={input.goal}
						options={GOAL_OPTIONS}
						{...(input.goal === "undecided" ? { hint: COLLEGE_UNDECIDED_WORDS } : {})}
						error={errors.goal}
						onChange={(value) => {
							ui.onKidField("goal", value);
						}}
					/>
				</div>
				{text(
					"startYear",
					"startYear",
					W.startYear,
					worked === undefined ? W.startYearHint : W.startYearWorked(String(worked)),
					"numeric",
				)}
				{text("balance", "balanceText", W.balance, W.balanceHint, "decimal")}
				{text("last4", "last4", W.last4, W.last4Hint, "numeric")}
				<div data-college-focus="field:balanceAsOf">
					<DateField
						id={idOf("balanceAsOf")}
						label={W.balanceAsOf}
						hint={W.balanceAsOfHint}
						value={input.balanceAsOf}
						max={today}
						error={errors.balanceAsOf}
						onInput={(value) => {
							ui.onKidField("balanceAsOf", value);
						}}
					/>
				</div>
				{text("monthly", "monthlyText", W.monthly, W.monthlyHint, "decimal")}
				{text(
					"yearCost",
					"yearCostText",
					W.yearCost,
					W.yearCostHint(schoolYearLabel(currentSchoolYear(today))),
					"decimal",
				)}
				<FormActions saving={ui.saving} onCancel={ui.onCancel} />
			</form>
		</section>
	);
}

function AssumptionsFormView({ form, today, ui }: { form: AssumptionsForm; today: IsoDate; ui: CollegeUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const { input, errors } = form;
	const idOf = (field: string): string => `${titleId}-${field}`;
	const items = Object.entries(errors).map(([key, message]) => ({ key, fieldId: idOf(key), message }));
	const costHint = W.costHint(schoolYearLabel(currentSchoolYear(today)));
	const fields = [
		["growth", "growthText", W.growth, W.growthHint],
		["increase", "increaseText", W.increase, undefined],
		["fourYear", "fourYearText", W.fourYear, costHint],
		["twoYear", "twoYearText", W.twoYear, costHint],
	] as const;
	return (
		<section class="card card--form college-form" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-college-focus="form-heading">
				{W.assumptionsFormHeading}
			</h2>
			<form
				class="college-fields"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSaveAssumptions();
				}}
			>
				<ErrorSummary
					level={3}
					items={items}
					onPick={ui.onGoToField}
					focusAttrs={{ "data-college-focus": "summary" }}
				/>
				{fields.map(([field, key, label, hint]) => (
					<div key={field} data-college-focus={`field:${field}`}>
						<TextField
							id={idOf(field)}
							label={label}
							{...(hint === undefined ? {} : { hint })}
							value={input[key]}
							inputMode="decimal"
							autoComplete="off"
							error={errors[field]}
							onInput={(value) => {
								ui.onAssumptionField(key, value);
							}}
						/>
					</div>
				))}
				<FormActions saving={ui.saving} onCancel={ui.onCancel} />
			</form>
		</section>
	);
}

/** What the College page is drawn from. */
export interface CollegeViewProps {
	readonly state: "loading" | "error" | "ready";
	readonly message: string;
	readonly view: CollegePageView | undefined;
	readonly today: IsoDate | undefined;
	readonly ui: CollegeUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function CollegeView({ state, message, view, today, ui, focus, onRetry }: CollegeViewProps) {
	const root = useRef<HTMLDivElement>(null);
	const focusOn = (name: string): boolean => {
		const target = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-college-focus]") ?? []).find(
			(el) => el.dataset["collegeFocus"] === name,
		);
		if (target === undefined) return false;
		const own = target.hasAttribute("tabindex") || target.tagName === "BUTTON" || target.tagName === "INPUT";
		(own ? target : (target.querySelector<HTMLElement>("input, select, button, textarea") ?? target)).focus();
		return true;
	};
	useLayoutEffect(() => {
		if (focus.seq === 0) return;
		const fallbacks = /^(edit|remove|keep):|^add$/.test(focus.id)
			? ["kids-heading"]
			: focus.id === "assumptions"
				? ["assumptions-heading"]
				: /^field:|^summary$/.test(focus.id)
					? ["form-heading"]
					: [];
		[focus.id, ...fallbacks].some(focusOn);
	}, [focus.id, focus.seq]);
	const covering = ui.kidForm !== undefined || ui.assumptionsForm !== undefined;
	return (
		<div class="college-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && today !== undefined && (
				<>
					<div tabIndex={-1} role="status" class="college-notice-box" data-college-focus="status">
						{ui.notice !== undefined && (
							<NoticeBanner notice={ui.notice} tones={NOTICE_TONE} workingClass="college-working" />
						)}
					</div>
					{ui.stale && (
						<div class="college-stale">
							<Banner tone="caution" title={W.staleList} />
							<Button variant="secondary" onPress={ui.onRefresh}>
								{W.readAgain}
							</Button>
						</div>
					)}
					{ui.kidForm !== undefined && <KidFormView form={ui.kidForm} today={today} ui={ui} />}
					{ui.assumptionsForm !== undefined && (
						<AssumptionsFormView form={ui.assumptionsForm} today={today} ui={ui} />
					)}
					<div class="college-main" hidden={covering}>
						{view.kids.length > 0 && <Summary view={view} />}
						<Kids view={view} ui={ui} />
						<Years view={view} />
						<Assumptions view={view} ui={ui} />
					</div>
				</>
			)}
		</div>
	);
}

/** The view wired to the page's controller. */
export function CollegeBody({ ctrl }: { ctrl: CollegeController }) {
	const state = ctrl.load.value;
	return (
		<CollegeView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ctrl.page.value}
			today={state.kind === "ready" ? state.response.snapshot.today : undefined}
			focus={ctrl.focusTarget.value}
			ui={{
				kidForm: ctrl.kidForm.value,
				assumptionsForm: ctrl.assumptionsForm.value,
				saving: ctrl.saving.value,
				removing: ctrl.removing.value,
				confirmingRemove: ctrl.confirmingRemove.value,
				notice: ctrl.notice.value,
				stale: ctrl.staleList.value,
				onAdd: ctrl.openAdd,
				onEdit: ctrl.openEdit,
				onAssumptions: ctrl.openAssumptions,
				onKidField: ctrl.setKidField,
				onAssumptionField: ctrl.setAssumptionField,
				onSaveKid: () => {
					void ctrl.saveKid();
				},
				onSaveAssumptions: () => {
					void ctrl.saveAssumptions();
				},
				onCancel: ctrl.cancel,
				onGoToField: ctrl.goToField,
				onAskRemove: ctrl.askRemove,
				onCancelRemove: ctrl.cancelRemove,
				onRemove: (id) => {
					void ctrl.remove(id);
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

/** College: both people read it; only the admin changes it. Every figure and sentence about a kid comes from core. */
export function CollegePage({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createCollegeController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="college">
			<h1 class="page-title">{W.title}</h1>
			<p class="college-intro">{W.intro}</p>
			<CollegeBody ctrl={ctrl} />
		</div>
	);
}
