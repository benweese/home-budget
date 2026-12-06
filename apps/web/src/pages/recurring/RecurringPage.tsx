import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
	RECURRING_DAY_CHOICES,
	RECURRING_DIRECTION_CHOICES,
	RECURRING_KIND_CHOICES,
	RECURRING_KIND_FILTER_CHOICES,
	RECURRING_PAYCHECK_CHOICES,
	RECURRING_SHIFT_CHOICES,
	RECURRING_UNIT_CHOICES,
	RECURRING_WEEKDAY_CHOICES,
	type PreviewReport,
	type RecurringEndCheck,
	type RecurringPage as RecurringPageView,
	type RecurringRowView,
} from "@home-budget/core";
import { AppLink } from "../../components/AppLink.tsx";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { ChoiceField } from "../../components/ChoiceField.tsx";
import { DateField } from "../../components/DateField.tsx";
import { Icon } from "../../components/Icon.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource, Role } from "../../data/data-source.ts";
import { PATHS } from "../../paths.ts";
import {
	createRecurringController,
	type Editing,
	type Ending,
	type FocusTarget,
	type FormErrors,
	type Notice,
	type RecurringController,
	type RecurringFormValues,
} from "./recurring-controller.ts";
import { RECURRING_WORDS as W, sentence } from "./recurring-words.ts";

/** Everything the page needs besides the list: what is typed, what is on its way, what to say, and what a press does. */
export interface RecurringUi {
	readonly filter: string;
	/** The kind the list is narrowed to; empty = every kind. */
	readonly kind: string;
	readonly showEnded: boolean;
	/** The add / change form is open for this, or none. */
	readonly editing: Editing | undefined;
	readonly form: RecurringFormValues;
	readonly errors: FormErrors;
	/** True when the item being changed has begun: a new rule starts on a day the form asks for. */
	readonly startedEdit: boolean;
	/** Words from a good form that don't block saving. */
	readonly warnings: readonly string[];
	/** What saving does, in one sentence, once the form is good. */
	readonly plan: string | undefined;
	/** When the typed rule falls, read as it is typed; none while the form is closed. */
	readonly preview: PreviewReport | undefined;
	readonly saving: boolean;
	/** The End box, open on one item. */
	readonly ending: Ending | undefined;
	readonly endCheck: RecurringEndCheck | undefined;
	/** The "No end" button's check: undefined when the item has no last day to clear (the button isn't offered). */
	readonly clearCheck: RecurringEndCheck | undefined;
	/** The item whose End is on its way. */
	readonly endingNow: string | undefined;
	/** The row asking "Remove?" before it goes through. */
	readonly confirmingRemove: string | undefined;
	/** The row whose removal is on its way. */
	readonly removing: string | undefined;
	readonly notice: Notice | undefined;
	/** The list couldn't be read again after a write: what shows may be out of date. */
	readonly stale: boolean;
	readonly onFilter: (value: string) => void;
	readonly onKind: (value: string) => void;
	readonly onShowEnded: (value: boolean) => void;
	readonly onAdd: () => void;
	readonly onEdit: (id: string) => void;
	readonly onField: <K extends keyof RecurringFormValues>(field: K, value: RecurringFormValues[K]) => void;
	readonly onSave: () => void;
	readonly onCancel: () => void;
	readonly onEnd: (id: string) => void;
	readonly onEndDay: (value: string) => void;
	readonly onConfirmEnd: () => void;
	readonly onClearEnd: () => void;
	readonly onCancelEnd: () => void;
	readonly onAskRemove: (id: string) => void;
	readonly onCancelRemove: (id: string) => void;
	readonly onRemove: (id: string) => void;
	readonly onRefresh: () => void;
}

const NOTICE_TONE: Readonly<Record<Notice["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	removed: "good",
	refused: "caution",
	stale: "caution",
	gone: "caution",
	problem: "bad",
};

/** What the status box says about the last press. The box exists before its words, so they are announced. */
function NoticeBanner({ notice }: { notice: Notice }) {
	const tone = NOTICE_TONE[notice.kind];
	if (tone === undefined) return <p class="rci-working">{notice.title}</p>;
	return (
		<Banner tone={tone} title={notice.title}>
			{notice.lines.map((line) => (
				<p key={line}>{line}</p>
			))}
		</Banner>
	);
}

function RowFacts({ row }: { row: RecurringRowView }) {
	return (
		<dl class="rci-facts">
			<div>
				<dt>{W.amountTerm}</dt>
				<dd>
					{row.amountText} ({row.directionText})
				</dd>
			</div>
			<div>
				<dt>{W.kindTerm}</dt>
				<dd>{row.kindLabel}</dd>
			</div>
			{row.paycheckLabel !== "" && (
				<div>
					<dt>{W.paycheckTerm}</dt>
					<dd>{row.paycheckLabel}</dd>
				</div>
			)}
			<div>
				<dt>{W.repeatsTerm}</dt>
				<dd>
					{row.scheduleText}. {row.shiftText}
				</dd>
			</div>
			<div>
				<dt>{W.statusTerm}</dt>
				<dd>{row.statusText}</dd>
			</div>
			<div>
				<dt>{W.comingTerm}</dt>
				<dd>{row.nextText}</dd>
			</div>
		</dl>
	);
}

function EndBox({ row, ui }: { row: RecurringRowView; ui: RecurringUi }) {
	const box = ui.ending;
	const check = ui.endCheck;
	const working = ui.endingNow === row.id;
	const clear = ui.clearCheck;
	const hintId = useId();
	return (
		<div class="rci-confirm" role="group" aria-label={W.endGroup(row.name)}>
			<div data-rci-focus={`endday:${row.id}`}>
				<DateField
					label={W.endDayLabel}
					hint={W.endDayHint}
					value={box?.on ?? ""}
					onInput={ui.onEndDay}
					error={check?.ok === false && check.kind === "refused" ? check.message : undefined}
				/>
			</div>
			{check?.ok === true &&
				check.warnings.map((warning) => (
					<p key={warning} class="rci-muted">
						{warning}
					</p>
				))}
			{clear !== undefined && (
				<p id={hintId} class="rci-muted">
					{W.noEndHint}
				</p>
			)}
			<div class="rci-actions">
				<Button
					onPress={ui.onConfirmEnd}
					variant="primary"
					busy={working}
					label={working ? W.endingLabel(row.name) : W.endItLabel(row.name)}
				>
					{working ? W.endWorking : W.endIt}
				</Button>
				{clear !== undefined && (
					<Button
						onPress={ui.onClearEnd}
						variant="secondary"
						busy={working}
						label={W.noEndLabel(row.name)}
						describedBy={hintId}
						{...(!clear.ok && clear.kind === "refused" ? { unavailableReason: clear.message } : {})}
					>
						{W.noEnd}
					</Button>
				)}
				<Button onPress={ui.onCancelEnd} variant="secondary" busy={working}>
					{W.endCancel}
				</Button>
			</div>
		</div>
	);
}

function RowActions({ row, ui }: { row: RecurringRowView; ui: RecurringUi }) {
	if (ui.confirmingRemove === row.id) {
		return (
			<div class="rci-confirm" role="group" aria-label={W.removeGroup(row.name)}>
				<p>{W.removeQuestion(row.name)}</p>
				<div class="rci-actions">
					<Button
						onPress={() => {
							ui.onRemove(row.id);
						}}
						variant="primary"
					>
						{W.yesRemove}
					</Button>
					<span data-rci-focus={`keep:${row.id}`}>
						<Button
							onPress={() => {
								ui.onCancelRemove(row.id);
							}}
							variant="secondary"
						>
							{W.noKeep}
						</Button>
					</span>
				</div>
			</div>
		);
	}
	if (ui.ending?.id === row.id) return <EndBox row={row} ui={ui} />;
	return (
		<div class="rci-actions">
			<span data-rci-focus={`edit:${row.id}`}>
				<Button
					onPress={() => {
						ui.onEdit(row.id);
					}}
					variant="secondary"
					label={W.editLabel(row.name)}
				>
					{W.edit}
				</Button>
			</span>
			<span data-rci-focus={`end:${row.id}`}>
				<Button
					onPress={() => {
						ui.onEnd(row.id);
					}}
					variant="secondary"
					label={W.endLabelFor(row.name)}
				>
					{W.end}
				</Button>
			</span>
			<span data-rci-focus={`remove:${row.id}`}>
				<Button
					onPress={() => {
						ui.onAskRemove(row.id);
					}}
					variant="secondary"
					busy={ui.removing === row.id}
					label={W.removeLabel(row.name)}
				>
					{W.remove}
				</Button>
			</span>
		</div>
	);
}

function Row({ row, ui }: { row: RecurringRowView; ui: RecurringUi }) {
	return (
		<li class={`rci-row${row.status === "ended" ? " rci-row-ended" : ""}`}>
			<h3 class="rci-row-title">{row.name}</h3>
			<RowFacts row={row} />
			{row.setAsideText !== "" && <p class="rci-muted">{row.setAsideText}</p>}
			{row.entriesText !== "" && <p class="rci-muted">{row.entriesText}</p>}
			{row.problems.length > 0 && (
				<div class="rci-problems">
					<p class="rci-problems-title">
						<Icon name="alert" />
						{W.needsFixing}
					</p>
					<ul>
						{row.problems.map((problem) => (
							<li key={problem}>{sentence(problem)}</li>
						))}
					</ul>
				</div>
			)}
			<RowActions row={row} ui={ui} />
		</li>
	);
}

/** "When it falls": the next times the typed rule falls. Only its one-line summary is live. */
export function PreviewPanel({ report }: { report: PreviewReport }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="rci-preview" aria-labelledby={labelledBy}>
			<h3 id={titleId}>{W.previewHeading}</h3>
			<p class="rci-muted">{W.previewIntro}</p>
			<p class="rci-preview-summary" aria-live="polite">
				{report.summary}
			</p>
			{report.lines.length > 0 && (
				<ul class="rci-preview-list">
					{report.lines.map((line) => (
						<li key={line.dayText} class="rci-preview-line">
							<p class="rci-preview-day">
								<span>{line.dayText}</span>
								{line.amountText !== "" && <span class="rci-amount">{line.amountText}</span>}
							</p>
							{line.movedText !== "" && <p class="rci-muted">{line.movedText}</p>}
						</li>
					))}
				</ul>
			)}
		</section>
	);
}

function ItemForm({ ui }: { ui: RecurringUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const adding = ui.editing?.kind !== "edit";
	const weekly = ui.form.unit === "week";
	const set =
		<K extends keyof RecurringFormValues>(field: K) =>
		(value: RecurringFormValues[K]): void => {
			ui.onField(field, value);
		};
	return (
		<div class="rci-editor">
			<form
				class="rci-form"
				aria-labelledby={labelledBy}
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSave();
				}}
			>
				<h3 id={titleId}>{adding ? W.formAddHeading : W.formEditHeading}</h3>
				<div data-rci-focus="field:name">
					<TextField
						label={W.nameLabel}
						hint={W.nameHint}
						value={ui.form.name}
						onInput={set("name")}
						autoComplete="off"
						error={ui.errors.name}
					/>
				</div>
				<ChoiceField
					legend={W.directionLegend}
					value={ui.form.direction}
					options={RECURRING_DIRECTION_CHOICES}
					onChange={set("direction")}
				/>
				<div data-rci-focus="field:amount">
					<TextField
						label={W.amountLabel}
						hint={W.amountHint}
						value={ui.form.amount}
						onInput={set("amount")}
						inputMode="decimal"
						autoComplete="off"
						error={ui.errors.amount}
					/>
				</div>
				<div data-rci-focus="field:kind">
					<SelectField
						label={W.kindLabel}
						value={ui.form.kind}
						options={RECURRING_KIND_CHOICES}
						onChange={set("kind")}
						error={ui.errors.kind}
					/>
				</div>
				<div data-rci-focus="field:paycheck">
					<SelectField
						label={W.paycheckLabel}
						hint={W.paycheckHint}
						value={ui.form.paycheck}
						options={RECURRING_PAYCHECK_CHOICES}
						onChange={set("paycheck")}
						error={ui.errors.paycheck}
					/>
				</div>
				<div data-rci-focus="field:unit">
					<SelectField
						label={W.unitLabel}
						value={ui.form.unit}
						options={RECURRING_UNIT_CHOICES}
						onChange={set("unit")}
						error={ui.errors.unit}
					/>
				</div>
				<div data-rci-focus="field:every">
					<TextField
						label={W.everyLabel}
						value={ui.form.every}
						onInput={set("every")}
						inputMode="numeric"
						autoComplete="off"
						error={ui.errors.every}
					/>
				</div>
				{weekly ? (
					<div data-rci-focus="field:weekday">
						<SelectField
							label={W.weekdayLabel}
							value={ui.form.weekday}
							options={RECURRING_WEEKDAY_CHOICES}
							onChange={set("weekday")}
							error={ui.errors.weekday}
						/>
					</div>
				) : (
					<div data-rci-focus="field:day">
						<SelectField
							label={W.dayLabel}
							value={ui.form.day}
							options={RECURRING_DAY_CHOICES}
							onChange={set("day")}
							error={ui.errors.day}
						/>
					</div>
				)}
				<div data-rci-focus="field:shift">
					<SelectField
						label={W.shiftLabel}
						value={ui.form.shift}
						options={RECURRING_SHIFT_CHOICES}
						onChange={set("shift")}
						error={ui.errors.shift}
					/>
				</div>
				{ui.startedEdit ? (
					<div data-rci-focus="field:effective">
						<DateField
							label={W.effectiveLabel}
							hint={W.effectiveHint}
							value={ui.form.effective}
							onInput={set("effective")}
							error={ui.errors.effective}
						/>
					</div>
				) : (
					<div data-rci-focus="field:start">
						<DateField
							label={W.startLabel}
							hint={W.startHint}
							value={ui.form.start}
							onInput={set("start")}
							error={ui.errors.start}
						/>
					</div>
				)}
				<div data-rci-focus="field:end">
					<DateField
						label={W.endLabel}
						hint={W.endHint}
						value={ui.form.end}
						onInput={set("end")}
						error={ui.errors.end}
					/>
				</div>
				{ui.plan !== undefined && (
					<p class="rci-plan">
						<span class="rci-plan-title">{W.planHeading}.</span> {ui.plan}
					</p>
				)}
				{ui.warnings.length > 0 && (
					<Banner tone="info" title={W.warningsTitle} live>
						{ui.warnings.map((warning) => (
							<p key={warning}>{warning}</p>
						))}
					</Banner>
				)}
				<div class="rci-actions">
					<Button submit busy={ui.saving} label={ui.saving ? W.savingLabel : W.save}>
						{ui.saving ? W.saving : W.save}
					</Button>
					<Button onPress={ui.onCancel} variant="secondary" busy={ui.saving}>
						{W.cancel}
					</Button>
				</div>
			</form>
			{ui.preview !== undefined && <PreviewPanel report={ui.preview} />}
		</div>
	);
}

function ListCard({ view, ui }: { view: RecurringPageView; ui: RecurringUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card rci-list-card" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{W.listHeading}</h2>
			<p class="rci-count" aria-live="polite">
				<span>{view.countText}</span>
				{view.problemText !== "" && (
					<span class="rci-problem-count">
						<Icon name="alert" />
						{view.problemText}
					</span>
				)}
			</p>
			{view.subscriptionText !== "" && <p class="rci-subscriptions">{view.subscriptionText}</p>}
			{view.notes.length > 0 && (
				<Banner tone="info" title={W.tableNotes}>
					{view.notes.map((note) => (
						<p key={note}>{note}</p>
					))}
				</Banner>
			)}
			<div class="rci-toolbar">
				<TextField
					label={W.filterLabel}
					hint={W.filterHint}
					value={ui.filter}
					onInput={ui.onFilter}
					inputMode="search"
					autoComplete="off"
				/>
				<SelectField
					label={W.kindFilterLabel}
					value={ui.kind}
					options={RECURRING_KIND_FILTER_CHOICES}
					onChange={ui.onKind}
				/>
				<div class="rci-add" data-rci-focus="add">
					<Button onPress={ui.onAdd}>{W.add}</Button>
				</div>
			</div>
			{view.endedCount > 0 && (
				<div>
					<CheckboxField
						label={W.showEnded}
						hint={W.showEndedHint}
						checked={ui.showEnded}
						onChange={ui.onShowEnded}
					/>
					{view.endedText !== "" && <p class="rci-muted">{view.endedText}</p>}
				</div>
			)}
			{ui.stale && (
				<Banner tone="caution" title={W.staleTitle}>
					<p>{W.staleBody}</p>
					<Button onPress={ui.onRefresh}>{W.tryAgain}</Button>
				</Banner>
			)}
			{ui.editing !== undefined && <ItemForm ui={ui} />}
			{view.empty && (
				<div class="rci-empty">
					<h3>{W.emptyTitle}</h3>
					<p>{W.emptyBody}</p>
				</div>
			)}
			{view.noneShown && (
				<div class="rci-empty">
					<p>{W.noneShown}</p>
					<Button
						variant="secondary"
						onPress={() => {
							ui.onFilter("");
							ui.onKind("");
						}}
					>
						{W.clearFilter}
					</Button>
				</div>
			)}
			{view.rows.length > 0 && (
				<ul class="rci-list">
					{view.rows.map((row) => (
						<Row key={row.id} row={row} ui={ui} />
					))}
				</ul>
			)}
		</section>
	);
}

export interface RecurringViewProps {
	readonly state: "loading" | "error" | "ready";
	/** Why it couldn't load, in words. */
	readonly message: string;
	/** The list in words; none until it has loaded. */
	readonly view: RecurringPageView | undefined;
	readonly ui: RecurringUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function RecurringView({ state, message, view, ui, focus, onRetry }: RecurringViewProps) {
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (focus.seq === 0 || root.current === null) return;
		const target = Array.from(root.current.querySelectorAll<HTMLElement>("[data-rci-focus]")).find(
			(el) => el.dataset["rciFocus"] === focus.id,
		);
		// The status box takes focus itself; a wrapper hands it to the field or button inside.
		(focus.id === "status"
			? target
			: (target?.querySelector<HTMLElement>("input, select, button") ?? target)
		)?.focus();
	}, [focus.id, focus.seq]);
	return (
		<div class="rci-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<>
					<p class="rci-intro">{W.intro}</p>
					<div tabIndex={-1} role="status" class="rci-notice-box" data-rci-focus="status">
						{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
					</div>
					<ListCard view={view} ui={ui} />
				</>
			)}
		</div>
	);
}

/** The view wired to the page's controller. */
export function RecurringBody({ ctrl }: { ctrl: RecurringController }) {
	const state = ctrl.load.value;
	return (
		<RecurringView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ctrl.page()}
			focus={ctrl.focusTarget.value}
			ui={{
				filter: ctrl.filter.value,
				kind: ctrl.kindFilter.value,
				showEnded: ctrl.showEnded.value,
				editing: ctrl.editing.value,
				form: ctrl.form.value,
				errors: ctrl.errors.value,
				startedEdit: ctrl.startedEdit(),
				warnings: ctrl.warnings(),
				plan: ctrl.plan(),
				preview: ctrl.preview(),
				saving: ctrl.saving.value,
				ending: ctrl.ending.value,
				endCheck: ctrl.endCheck(),
				clearCheck: ctrl.clearCheck(),
				endingNow: ctrl.endingNow.value,
				confirmingRemove: ctrl.confirmingRemove.value,
				removing: ctrl.removing.value,
				notice: ctrl.notice.value,
				stale: ctrl.staleList.value,
				onFilter: ctrl.setFilter,
				onKind: ctrl.setKindFilter,
				onShowEnded: ctrl.setShowEnded,
				onAdd: ctrl.openAdd,
				onEdit: ctrl.openEdit,
				onField: ctrl.setField,
				onSave: () => {
					void ctrl.save();
				},
				onCancel: ctrl.cancel,
				onEnd: ctrl.openEnd,
				onEndDay: ctrl.setEndDay,
				onConfirmEnd: () => {
					void ctrl.confirmEnd();
				},
				onClearEnd: () => {
					void ctrl.clearEnd();
				},
				onCancelEnd: ctrl.cancelEnd,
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

/**
 * Recurring items: the admin's list of what repeats, with a form to add or change one, a preview of when the typed rule falls, End and
 * Remove. Admin only: anyone else gets a plain "not for you" note and nothing of the page; the source is never read for them.
 */
export function RecurringPage({ role, source }: { role: Role; source: DataSource }) {
	if (role !== "admin") {
		return (
			<div class="route-note">
				<h1 class="page-title">{W.forAdminTitle}</h1>
				<p>{W.forAdminBody}</p>
				<AppLink href={PATHS.spend} class="hb-footer-link">
					{W.openSpend}
				</AppLink>
			</div>
		);
	}
	return <AdminRecurring source={source} />;
}

function AdminRecurring({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createRecurringController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="rec">
			<h1 class="page-title">{W.title}</h1>
			<AppLink href={PATHS.dashboard} class="hb-footer-link">
				{W.backToDashboard}
			</AppLink>
			<RecurringBody ctrl={ctrl} />
		</div>
	);
}
