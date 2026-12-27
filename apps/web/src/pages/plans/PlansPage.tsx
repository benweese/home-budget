import {
	formatMoney,
	PLANS_EXPLAINER,
	type PlanChoices,
	type PlanFit,
	type PlanOption,
	type PlanRowView,
	type PlansPage as PlansPageView,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { ChoiceField } from "../../components/ChoiceField.tsx";
import { Chip } from "../../components/Chip.tsx";
import { DateField } from "../../components/DateField.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { Money } from "../../components/Money.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { SummaryList } from "../../components/SummaryList.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource } from "../../data/data-source.ts";
import {
	createPlansController,
	type FocusTarget,
	type Notice,
	type PlanForm,
	type PlansController,
} from "./plans-controller.ts";
import { PLANS_WORDS as W } from "./plans-words.ts";

/** What the view shows besides the list, and what a press does. */
export interface PlansUi {
	readonly form: PlanForm | undefined;
	/** The plan being changed, as the list has it (a form open for an existing plan). */
	readonly editedRow: PlanRowView | undefined;
	readonly saving: boolean;
	readonly saveReason: string | undefined;
	readonly notice: Notice | undefined;
	readonly confirmingClose: string | undefined;
	readonly changing: string | undefined;
	readonly stale: boolean;
	readonly onAdd: () => void;
	readonly onEdit: (id: string) => void;
	readonly onField: PlansController["setField"];
	readonly onCheck: () => void;
	readonly onChoose: PlansController["choose"];
	readonly onSave: () => void;
	readonly onCancel: () => void;
	readonly onGoToField: (field: string) => void;
	readonly onAskClose: (id: string) => void;
	readonly onCancelClose: (id: string) => void;
	readonly onClose: (id: string) => void;
	readonly onReopen: (id: string) => void;
	readonly onSetAside: (id: string, cents: number) => void;
	readonly onUndo: (id: string, depositId: string) => void;
	readonly onApplyAmount: (id: string, cents: number) => void;
	readonly onRefresh: () => void;
}

const NOTICE_TONE: Readonly<Record<Notice["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	refused: "caution",
	gone: "caution",
	problem: "bad",
};

function NoticeBanner({ notice }: { notice: Notice }) {
	const tone = NOTICE_TONE[notice.kind];
	if (tone === undefined) return <p class="plans-working">{notice.title}</p>;
	return (
		<Banner tone={tone} title={notice.title}>
			{notice.lines.map((line) => (
				<p key={line}>{line}</p>
			))}
		</Banner>
	);
}

/**
 * The bar: a box with a fill whose width is the percent saved, set through the CSSOM (the CSP allows no `style=""`). It is a picture
 * only; the amount and the percent beside it are the words.
 */
export function ProgressBar({ percent }: { percent: number }) {
	const fill = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => {
		fill.current?.style.setProperty("width", `${String(Math.max(0, Math.min(100, percent)))}%`);
	}, [percent]);
	return (
		<span class="plans-bar" aria-hidden="true">
			<span class="plans-bar-fill" ref={fill} />
		</span>
	);
}

const FIT_WORDS: Readonly<Record<PlanFit, string>> = {
	comfortable: "Fits comfortably",
	tight: "Tight",
	none: "Doesn't fit",
};

function FitChip({ fit }: { fit: PlanFit }) {
	return (
		<Chip
			tone={fit === "comfortable" ? "neutral" : "caution"}
			icon={fit === "comfortable" ? "check" : "alert"}
		>
			{FIT_WORDS[fit]}
		</Chip>
	);
}

/** `unavailableReason` only when there is one (the props allow no explicit `undefined`). */
const reasonProp = (reason: string | undefined): { unavailableReason?: string } =>
	reason === undefined ? {} : { unavailableReason: reason };

const unitWord = (period: "paycheck" | "week"): string => (period === "week" ? "week" : "paycheck");

/** The options a Check found, as native radio buttons (the arrow keys move between them), each with its numbers and core's own sentences. */
function Options({
	choices,
	chosen,
	onChoose,
}: {
	choices: PlanChoices;
	chosen: string | undefined;
	onChoose: (key: PlanOption["key"]) => void;
}) {
	const name = useId();
	const hintId = useId();
	return (
		<fieldset class="plans-options" aria-describedby={hintId} data-plans-focus="options" tabIndex={-1}>
			<legend class="hb-label">{choices.state === "nothing-fits" ? W.nothingFits : W.options}</legend>
			<p id={hintId} class="plans-muted">
				{choices.words}
			</p>
			{choices.dateWords !== undefined && <p class="plans-muted">{choices.dateWords}</p>}
			{choices.state === "nothing-fits" && choices.needMoreCents !== undefined && (
				<p class="plans-muted">
					About <Money plain cents={choices.needMoreCents} /> more would have to be free each{" "}
					{unitWord(choices.period)}.
				</p>
			)}
			<ul class="plans-option-list">
				{choices.options.map((option) => (
					<li key={option.key}>
						<label class="plans-option">
							<input
								type="radio"
								name={name}
								value={option.key}
								checked={option.key === chosen}
								onChange={() => {
									onChoose(option.key);
								}}
							/>
							<span class="plans-option-title">
								<span class="plans-option-mark" aria-hidden="true" />
								<strong>{option.label}</strong> <FitChip fit={option.fit} />
							</span>
							<span class="plans-option-line">
								<Money plain cents={option.amountCents} /> each {unitWord(option.period)},{" "}
								{String(option.count)} {unitWord(option.period)}
								{option.count === 1 ? "" : "s"}
							</span>
							<span class="plans-option-line">{option.words}</span>
							<span class="plans-option-line plans-muted">{option.fitWords}</span>
						</label>
					</li>
				))}
			</ul>
		</fieldset>
	);
}

interface FormProps {
	readonly ui: PlansUi;
}

/** The "Start a plan" / "Change this plan" form. */
function PlanFormView({ ui }: FormProps) {
	const form = ui.form;
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	if (form === undefined) return null;
	const editing = form.mode.kind === "edit";
	const row = ui.editedRow;
	const { input, errors } = form;
	const idOf = (field: string): string => `${titleId}-${field}`;
	const items = (
		[
			["name", "name"],
			["cost", "cost"],
			["saved", "saved"],
			["date", "date"],
		] as const
	).flatMap(([field, key]) => {
		const message = errors[field];
		return message === undefined ? [] : [{ key, fieldId: idOf(field), message }];
	});
	const savings = input.holder === "savings";
	const mayTogglePrivate = !editing || row?.mine !== false;
	return (
		<section class="card card--form plans-form" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-plans-focus="form-heading">
				{editing ? W.editHeading : W.startHeading}
			</h2>
			<form
				class="plans-fields"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onCheck();
				}}
			>
				<ErrorSummary
					level={3}
					items={items}
					onPick={ui.onGoToField}
					focusAttrs={{ "data-plans-focus": "summary" }}
				/>
				<div data-plans-focus="field:name">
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
				<div data-plans-focus="field:cost">
					<TextField
						id={idOf("cost")}
						label={W.cost}
						hint={W.costHint}
						value={input.costText}
						inputMode="decimal"
						error={errors.cost}
						onInput={(value) => {
							ui.onField("costText", value);
						}}
					/>
				</div>
				<div data-plans-focus="field:saved">
					<TextField
						id={idOf("saved")}
						label={W.saved}
						hint={W.savedHint}
						value={input.savedText}
						inputMode="decimal"
						error={errors.saved}
						onInput={(value) => {
							ui.onField("savedText", value);
						}}
					/>
				</div>
				<div data-plans-focus="field:date">
					<DateField
						id={idOf("date")}
						label={W.date}
						hint={W.dateHint}
						value={input.date}
						error={errors.date}
						onInput={(value) => {
							ui.onField("date", value);
						}}
					/>
				</div>
				<div data-plans-focus="field:period">
					<ChoiceField
						legend={W.period}
						value={input.period}
						options={[
							{ value: "paycheck", label: W.paycheck },
							{ value: "week", label: W.week },
						]}
						onChange={(value) => {
							ui.onField("period", value === "week" ? "week" : "paycheck");
						}}
					/>
				</div>
				{editing ? (
					<p class="plans-muted">{savings ? W.savings : W.checking}.</p>
				) : (
					<div data-plans-focus="field:holder">
						<ChoiceField
							legend={W.where}
							value={input.holder}
							options={[
								{ value: "checking", label: W.checking },
								{ value: "savings", label: W.savings },
							]}
							onChange={(value) => {
								ui.onField("holder", value === "savings" ? "savings" : "checking");
							}}
						/>
						<p class="plans-muted">{W.whereHint}</p>
					</div>
				)}
				{mayTogglePrivate && !savings && (
					<div data-plans-focus="field:private">
						<CheckboxField
							label={W.private}
							hint={W.privateHint}
							checked={input.private}
							onChange={(value) => {
								ui.onField("private", value);
							}}
						/>
						{errors.private !== undefined && (
							<p class="plans-error" role="alert">
								{errors.private}
							</p>
						)}
					</div>
				)}
				{mayTogglePrivate && savings && <p class="plans-muted">{W.privateSavings}</p>}
				{!mayTogglePrivate && (
					<p class="plans-muted">{`Only ${row.madeBy} can change whether it is private.`}</p>
				)}
				<div data-plans-focus="field:note">
					<TextField
						id={idOf("note")}
						label={W.note}
						hint={W.noteHint}
						value={input.note}
						maxLength={200}
						error={errors.note}
						onInput={(value) => {
							ui.onField("note", value);
						}}
					/>
				</div>
				<div class="plans-actions">
					<Button
						variant={form.choices === undefined ? "primary" : "secondary"}
						submit
						{...reasonProp(
							input.name.trim() === "" || input.costText.trim() === "" ? W.checkReason : undefined,
						)}
					>
						{form.choices === undefined ? W.check : W.checkAgain}
					</Button>
				</div>
			</form>
			{form.choices !== undefined && (
				<Options choices={form.choices} chosen={form.chosen} onChoose={ui.onChoose} />
			)}
			{errors.holder !== undefined && (
				<p class="plans-error" role="alert">
					{errors.holder}
				</p>
			)}
			<div class="plans-actions">
				<Button onPress={ui.onSave} busy={ui.saving} {...reasonProp(ui.saveReason)}>
					{editing ? W.saveChanges : W.save}
				</Button>
				<Button variant="secondary" onPress={ui.onCancel}>
					{W.cancel}
				</Button>
			</div>
		</section>
	);
}

/** One plan: what it is, where it stands (figures first), what comes next and its buttons. */
function PlanCard({ row, ui }: { row: PlanRowView; ui: PlansUi }) {
	const headingId = useId();
	const busy = ui.changing === row.id;
	const confirming = ui.confirmingClose === row.id;
	const open = row.status !== "closed";
	const behindOrAhead = row.status === "behind" || row.status === "ahead";
	const keepFinish = row.recalc?.keepFinish ?? null;
	return (
		<li class="card plans-card" aria-labelledby={headingId} data-status={row.status}>
			<h3 id={headingId} class="plans-name">
				{row.name}
			</h3>
			<div class="plans-chips">
				<Chip
					tone={row.status === "behind" ? "caution" : "neutral"}
					icon={row.status === "behind" ? "alert" : "check"}
				>
					{row.statusWords}
				</Chip>
				{row.chips.map((chip) => (
					<Chip key={chip} {...(chip === "Private" ? { icon: "lock" as const } : {})}>
						{chip}
					</Chip>
				))}
			</div>
			<p class="plans-figures">
				<span class="plans-figure">
					<Money plain cents={row.savedCents} /> of <Money plain cents={row.costCents} />
				</span>{" "}
				<span class="plans-figure">{row.percentText}</span>
			</p>
			<ProgressBar percent={row.percent} />
			{open && row.leftCents > 0 && (
				<p class="plans-line">
					<Money plain cents={row.leftCents} /> still to save.
				</p>
			)}
			{row.nextText !== "" && <p class="plans-line">{row.nextText}</p>}
			{row.finishText !== "" && <p class="plans-line">{row.finishText}</p>}
			{open && <p class="plans-line plans-review">{row.reviewWords}</p>}
			{open && behindOrAhead && keepFinish !== null && keepFinish.amountCents > 0 && (
				<div class="plans-actions">
					<Button
						variant="secondary"
						busy={busy}
						onPress={() => {
							ui.onApplyAmount(row.id, keepFinish.amountCents);
						}}
					>
						Set aside <Money plain cents={keepFinish.amountCents} /> each {unitWord(row.period)} from now
					</Button>
				</div>
			)}
			{row.note !== "" && <p class="plans-line plans-muted">{row.note}</p>}
			<p class="plans-line plans-muted">{`${W.madeBy} ${row.madeBy}.`}</p>
			{confirming ? (
				<div class="plans-confirm">
					<p>
						<strong>{W.closeAsk}</strong> {W.closeWords}
					</p>
					<div class="plans-actions">
						<span data-plans-focus={`keep:${row.id}`}>
							<Button
								variant="secondary"
								onPress={() => {
									ui.onCancelClose(row.id);
								}}
							>
								{W.closeKeep}
							</Button>
						</span>
						<Button
							variant="danger"
							busy={busy}
							onPress={() => {
								ui.onClose(row.id);
							}}
						>
							{W.closeYes}
						</Button>
					</div>
				</div>
			) : (
				<div class="plans-actions">
					{row.canDeposit && row.nextCents !== null && row.nextCents > 0 && (
						<span data-plans-focus={`deposit:${row.id}`}>
							<Button
								busy={busy}
								label={`${W.setAsideNow}: ${formatMoney(row.nextCents)}, ${row.name}`}
								onPress={() => {
									ui.onSetAside(row.id, row.nextCents ?? 0);
								}}
							>
								{W.setAsideNow}: <Money plain cents={row.nextCents} />
							</Button>
						</span>
					)}
					{row.canEdit && (
						<span data-plans-focus={`edit:${row.id}`}>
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
					)}
					{row.canClose && (
						<span data-plans-focus={`close:${row.id}`}>
							<Button
								variant="secondary"
								label={`${W.close} ${row.name}`}
								onPress={() => {
									ui.onAskClose(row.id);
								}}
							>
								{W.close}
							</Button>
						</span>
					)}
					{row.canReopen && (
						<span data-plans-focus={`edit:${row.id}`}>
							<Button
								variant="secondary"
								busy={busy}
								label={`${W.reopen}: ${row.name}`}
								onPress={() => {
									ui.onReopen(row.id);
								}}
							>
								{W.reopen}
							</Button>
						</span>
					)}
				</div>
			)}
			<details class="plans-fold">
				<summary>{`${W.deposits} (${String(row.deposits.length)})`}</summary>
				{row.deposits.length === 0 ? (
					<p class="plans-muted">{W.noDeposits}</p>
				) : (
					<ul class="plans-deposits">
						{row.deposits.map((d) => (
							<li key={d.id}>
								<span>
									{d.dayText}: <Money plain cents={d.cents} />
									{d.by === "" ? "" : `, ${d.by}`}
									{d.note === "" ? "" : `, ${d.note}`}
								</span>
								{open && (
									<Button
										variant="secondary"
										busy={busy}
										label={`${W.undo} ${d.dayText} ${row.name}`}
										onPress={() => {
											ui.onUndo(row.id, d.id);
										}}
									>
										{W.undo}
									</Button>
								)}
							</li>
						))}
					</ul>
				)}
			</details>
		</li>
	);
}

/** Another person's private plan: the amount set aside, under a plain name, and nothing else. */
function HiddenCard({ savedCents }: { savedCents: number }) {
	const headingId = useId();
	return (
		<li class="card plans-card plans-card--hidden" aria-labelledby={headingId}>
			<h3 id={headingId} class="plans-name">
				{W.hiddenTitle}
			</h3>
			<div class="plans-chips">
				<Chip icon="lock">{W.private_}</Chip>
			</div>
			<p class="plans-figures">
				<span class="plans-figure">
					<Money plain cents={savedCents} /> set aside
				</span>
			</p>
			<p class="plans-line plans-muted">{W.hiddenWords}</p>
		</li>
	);
}

function Glance({ view }: { view: PlansPageView }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	return (
		<section class="card plans-glance" aria-labelledby={labelledBy}>
			<h2 id={headingId}>{W.glance}</h2>
			<SummaryList
				items={[
					{ term: W.setAside, value: <Money plain cents={view.setAsideCents} /> },
					{ term: W.freePaycheck, value: <Money plain cents={view.freePaycheckCents} /> },
					{ term: W.freeWeek, value: <Money plain cents={view.freeWeekCents} /> },
				]}
			/>
			<p class="plans-muted">{W.freeHint}</p>
		</section>
	);
}

function Lists({ view, ui }: { view: PlansPageView; ui: PlansUi }) {
	const openId = useId();
	const closedId = useId();
	const openBy = useLabelledBy(openId);
	const closedBy = useLabelledBy(closedId);
	return (
		<>
			<section class="plans-section" aria-labelledby={openBy}>
				<h2 id={openId} tabIndex={-1} data-plans-focus="list-heading">
					{W.yourPlans}
				</h2>
				<p class="plans-muted">{view.countText}</p>
				<div data-plans-focus="add" class="plans-add">
					<Button onPress={ui.onAdd}>{W.start}</Button>
				</div>
				{view.empty ? (
					<div class="card plans-empty">
						<h3>{W.emptyTitle}</h3>
						<p>{PLANS_EXPLAINER}</p>
					</div>
				) : (
					<ul class="plans-list">
						{view.open.map((row) => (
							<PlanCard key={row.id} row={row} ui={ui} />
						))}
						{view.hidden.map((h, i) => (
							<HiddenCard key={`hidden-${String(i)}:${String(h.savedCents)}`} savedCents={h.savedCents} />
						))}
					</ul>
				)}
			</section>
			{view.closed.length > 0 && (
				<section class="plans-section" aria-labelledby={closedBy}>
					<h2 id={closedId}>{W.closedPlans}</h2>
					<ul class="plans-list">
						{view.closed.map((row) => (
							<PlanCard key={row.id} row={row} ui={ui} />
						))}
					</ul>
				</section>
			)}
		</>
	);
}

/** What the Savings plans page is drawn from. */
export interface PlansViewProps {
	readonly state: "loading" | "error" | "ready";
	readonly message: string;
	readonly view: PlansPageView | undefined;
	readonly ui: PlansUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function PlansView({ state, message, view, ui, focus, onRetry }: PlansViewProps) {
	const root = useRef<HTMLDivElement>(null);
	const focusOn = (name: string): boolean => {
		const target = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-plans-focus]") ?? []).find(
			(el) => el.dataset["plansFocus"] === name,
		);
		if (target === undefined) return false;
		const own = target.hasAttribute("tabindex") || target.tagName === "BUTTON" || target.tagName === "INPUT";
		(own ? target : (target.querySelector<HTMLElement>("input, select, button, textarea") ?? target)).focus();
		return true;
	};
	useLayoutEffect(() => {
		if (focus.seq === 0) return;
		const id = focus.id;
		const fallbacks = /^(edit|add|keep|close|deposit):|^add$/.test(id) ? ["list-heading"] : [];
		[id, ...fallbacks].some(focusOn);
	}, [focus.id, focus.seq]);
	const covering = ui.form !== undefined;
	return (
		<div class="plans-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<>
					<div tabIndex={-1} role="status" class="plans-notice-box" data-plans-focus="status">
						{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
					</div>
					{ui.stale && (
						<div class="plans-stale">
							<Banner tone="caution" title={W.staleList} />
							<Button variant="secondary" onPress={ui.onRefresh}>
								Read it again
							</Button>
						</div>
					)}
					<Glance view={view} />
					{covering && <PlanFormView ui={ui} />}
					<div class="plans-main" hidden={covering}>
						<Lists view={view} ui={ui} />
					</div>
				</>
			)}
		</div>
	);
}

/** The view wired to the page's controller. */
export function PlansBody({ ctrl }: { ctrl: PlansController }) {
	const state = ctrl.load.value;
	const form = ctrl.form.value;
	return (
		<PlansView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ctrl.page()}
			focus={ctrl.focusTarget.value}
			ui={{
				form,
				editedRow: form?.mode.kind === "edit" ? ctrl.rowOf(form.mode.id) : undefined,
				saving: ctrl.saving.value,
				saveReason: ctrl.saveReason(),
				notice: ctrl.notice.value,
				confirmingClose: ctrl.confirmingClose.value,
				changing: ctrl.changing.value,
				stale: ctrl.staleList.value,
				onAdd: ctrl.openAdd,
				onEdit: ctrl.openEdit,
				onField: ctrl.setField,
				onCheck: ctrl.check,
				onChoose: ctrl.choose,
				onSave: () => {
					void ctrl.save();
				},
				onCancel: ctrl.cancel,
				onGoToField: ctrl.goToField,
				onAskClose: ctrl.askClose,
				onCancelClose: ctrl.cancelClose,
				onClose: (id) => {
					void ctrl.close(id);
				},
				onReopen: (id) => {
					void ctrl.reopen(id);
				},
				onSetAside: (id, cents) => {
					void ctrl.setAsideNow(id, cents);
				},
				onUndo: (id, depositId) => {
					void ctrl.undoDeposit(id, depositId);
				},
				onApplyAmount: (id, cents) => {
					void ctrl.applyAmount(id, cents);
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

/** Savings plans: both people read and write it. The plans come from the data source and every figure and sentence from core. */
export function PlansPage({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createPlansController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="plans">
			<h1 class="page-title">{W.title}</h1>
			<PlansBody ctrl={ctrl} />
		</div>
	);
}

export type { ComponentChildren };
