import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
	RECURRING_DAY_CHOICES,
	RECURRING_FIELD_ORDER,
	RECURRING_DIRECTION_CHOICES,
	RECURRING_KIND_CHOICES,
	RECURRING_KIND_FILTER_CHOICES,
	RECURRING_PAYCHECK_CHOICES,
	RECURRING_SHIFT_CHOICES,
	RECURRING_UNIT_CHOICES,
	RECURRING_WEEKDAY_CHOICES,
	type PreviewReport,
	type RecurringEndCheck,
	type RecurringFormField,
	type RecurringPage as RecurringPageView,
	type RecurringRowView,
} from "@home-budget/core";
import type { ComponentChild } from "preact";
import { AppLink } from "../../components/AppLink.tsx";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { Chip } from "../../components/Chip.tsx";
import { ChoiceField } from "../../components/ChoiceField.tsx";
import { DateField } from "../../components/DateField.tsx";
import { CompactRow, DataList, type ListColumn } from "../../components/DataList.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { ListSplit, useWideList } from "../../components/ListSplit.tsx";
import { EmptyState, ListCounts, NoMatch } from "../../components/ListStates.tsx";
import { ListToolbar } from "../../components/ListToolbar.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { SummaryList } from "../../components/SummaryList.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource, Role } from "../../data/data-source.ts";
import { PATHS } from "../../paths.ts";
import {
	createRecurringController,
	drawnFields,
	type Editing,
	type Ending,
	type FocusTarget,
	type FormErrors,
	type Notice,
	type RecurringController,
	type RecurringFormValues,
	type Show,
} from "./recurring-controller.ts";
import type { RecurringList } from "./recurring-list.ts";
import { RECURRING_WORDS as W, sentence } from "./recurring-words.ts";

/** Everything the page needs besides the list: what is typed, what is on its way, what to say, and what a press does. */
export interface RecurringUi {
	readonly filter: string;
	/** The kind the list is narrowed to; empty = every kind. */
	readonly kind: string;
	readonly showEnded: boolean;
	/** The "Show" choice: all rows, only the ones that need fixing, or only the ended ones. */
	readonly show: Show;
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
	readonly onShow: (value: Show) => void;
	/** "Show the ones that need fixing": narrows the list; focus goes to the Show choice. */
	readonly onShowProblems: () => void;
	/** "Clear the search": every row again; focus goes to the Find field. */
	readonly onClearSearch: () => void;
	/** "Show all": every row (the search stays); focus goes to the Show choice. */
	readonly onShowAll: () => void;
	/** A link in the error summary: focus goes to that field. */
	readonly onGoToField: (field: RecurringFormField) => void;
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

/** The two-step Remove question, under the row. Focus lands on the safe answer. */
function RemoveQuestion({ row, ui }: { row: RecurringRowView; ui: RecurringUi }) {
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

/** What sits under a row while it is being asked something: the Remove question or the End box. */
function underRow(row: RecurringRowView, ui: RecurringUi): ComponentChild {
	if (ui.confirmingRemove === row.id) return <RemoveQuestion row={row} ui={ui} />;
	if (ui.ending?.id === row.id) return <EndBox row={row} ui={ui} />;
	return undefined;
}

/** Edit, End and Remove, each named for its row. A second press of Remove is harmless (it asks again). */
function RowButtons({ row, ui }: { row: RecurringRowView; ui: RecurringUi }) {
	return (
		<>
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
		</>
	);
}

/** The words core gives the "same name" problem: it is the one problem that offers Edit and End on the problem itself. */
const SAME_NAME_PROBLEM = /^Another item named /;

/** Why a row needs fixing, one sentence each. A same-name problem also offers "Edit this one" and "End this one" (never a silent merge). */
function RowProblems({ row, ui }: { row: RecurringRowView; ui: RecurringUi }) {
	if (row.problems.length === 0) return null;
	// Two items with one name read the same: the amount and the schedule tell their buttons apart.
	const detail = `${row.amountText}, ${row.scheduleText}`;
	return (
		<ul class="rci-problems">
			{row.problems.map((problem) => (
				<li key={problem}>
					{sentence(problem)}
					{SAME_NAME_PROBLEM.test(problem) && (
						<span class="rci-same-name">
							<span class="rci-muted">{W.sameNameHint}</span>
							<span class="rci-actions">
								<Button
									onPress={() => {
										ui.onEdit(row.id);
									}}
									variant="secondary"
									label={W.sameNameEditLabel(row.name, detail)}
								>
									{W.sameNameEdit}
								</Button>
								<Button
									onPress={() => {
										ui.onEnd(row.id);
									}}
									variant="secondary"
									label={W.sameNameEndLabel(row.name, detail)}
								>
									{W.sameNameEnd}
								</Button>
							</span>
						</span>
					)}
				</li>
			))}
		</ul>
	);
}

/** Line 2's "when": the next day in words, or why there is none ("No more times."); an ended item's chip says it ended. */
function whenOf(row: RecurringRowView, list: RecurringList): string {
	// An ended row says when it ended in its status chip (the table's Status column), so the line says nothing more.
	if (row.status === "ended") return "";
	const next = list.summary.items[row.id]?.nextText ?? "";
	return next === "" || next === "No more times." ? next : `${W.nextTerm} ${next}`;
}

/** "Fixed bill. On the 20th of every month. If the bank is closed, ...": what the compact row adds under its first two lines. */
const repeatsOf = (row: RecurringRowView): string =>
	`${row.kindLabel}. ${row.scheduleText}. ${row.shiftText}`;

/** The row's status in words: which row the form is open on, running / starts / ended, Paycheck, Needs fixing. */
function chipsOf(row: RecurringRowView, ui: RecurringUi, withStatus: boolean): ComponentChild[] {
	const open = ui.editing?.kind === "edit" && ui.editing.id === row.id;
	return [
		...(open ? [<Chip key="editing">{W.editingNow}</Chip>] : []),
		...(withStatus ? [<Chip key="status">{row.statusText}</Chip>] : []),
		...(row.paycheckLabel !== "" ? [<Chip key="paycheck">{row.paycheckLabel}</Chip>] : []),
		...(row.problems.length > 0
			? [
					<Chip key="fix" tone="caution" icon="alert">
						{W.needsFixing}
					</Chip>,
				]
			: []),
	];
}

/** The table's columns (from 56rem): the Name alone is the row's header; Status holds the words, the chips and why a row needs fixing. */
function columnsFor(ui: RecurringUi, list: RecurringList): readonly ListColumn<RecurringRowView>[] {
	return [
		{
			id: "name",
			header: W.nameTerm,
			rowHeader: true,
			cell: (row) => <span class="rci-name">{row.name}</span>,
		},
		{
			id: "amount",
			header: W.amountTerm,
			cell: (row) => (
				<span class="rci-amount">
					{row.amountText}
					<span class="visually-hidden"> ({row.directionText})</span>
				</span>
			),
		},
		{
			id: "repeats",
			header: W.repeatsTerm,
			cell: (row) => (
				<>
					{row.kindLabel}. {row.scheduleText}.<span class="rci-note">{row.shiftText}</span>
				</>
			),
		},
		{
			id: "next",
			header: W.nextTerm,
			cell: (row) => (row.status === "ended" ? W.noNext : (list.summary.items[row.id]?.nextText ?? "")),
		},
		{
			id: "status",
			header: W.statusTerm,
			cell: (row) => {
				const chips = chipsOf(row, ui, false);
				return (
					<>
						<span class="rci-status">{row.statusText}</span>
						{chips.length > 0 && <span class="rci-chips">{chips}</span>}
						{row.setAsideText !== "" && <span class="rci-note">{row.setAsideText}</span>}
						{row.entriesText !== "" && <span class="rci-note">{row.entriesText}</span>}
						<RowProblems row={row} ui={ui} />
					</>
				);
			},
		},
		{
			id: "actions",
			header: W.actionsHeader,
			headerHidden: true,
			cell: (row) => (
				<div class="hb-cell-actions">
					<RowButtons row={row} ui={ui} />
				</div>
			),
		},
	];
}

/** One compact row (below 56rem): the name, then the amount and the next day, chips, and what it repeats as. */
function compactRow(row: RecurringRowView, ui: RecurringUi, list: RecurringList) {
	const chips = chipsOf(row, ui, true);
	const when = whenOf(row, list);
	return (
		<CompactRow
			title={row.name}
			level={4}
			facts={when === "" ? row.amountText : `${row.amountText} \u00b7 ${when}`}
			{...(chips.length > 0 ? { chips } : {})}
			actions={<RowButtons row={row} ui={ui} />}
		>
			<p class="rci-muted">{repeatsOf(row)}</p>
			{row.setAsideText !== "" && <p class="rci-muted">{row.setAsideText}</p>}
			{row.entriesText !== "" && <p class="rci-muted">{row.entriesText}</p>}
			<RowProblems row={row} ui={ui} />
		</CompactRow>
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

/** What the row says now (before any typing), as a summary list under a fold: the form below it is the change. */
function SavedNow({ row }: { row: RecurringRowView }) {
	return (
		<details class="rci-saved">
			<summary>{W.savedNow}</summary>
			<SummaryList
				items={[
					{ term: W.nameTerm, value: row.name },
					{ term: W.amountTerm, value: `${row.amountText} (${row.directionText})` },
					{ term: W.kindTerm, value: row.kindLabel },
					...(row.paycheckLabel === "" ? [] : [{ term: W.paycheckTerm, value: row.paycheckLabel }]),
					{ term: W.repeatsTerm, value: `${row.scheduleText}. ${row.shiftText}` },
					{ term: W.statusTerm, value: row.statusText },
					{ term: W.comingTerm, value: row.nextText },
				]}
			/>
		</details>
	);
}

function ItemForm({ view, ui }: { view: RecurringPageView; ui: RecurringUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const adding = ui.editing?.kind !== "edit";
	const weekly = ui.form.unit === "week";
	const editingId = ui.editing?.kind === "edit" ? ui.editing.id : undefined;
	const saved = editingId === undefined ? undefined : view.rows.find((row) => row.id === editingId);
	const base = useId();
	const idOf = (field: RecurringFormField): string => `${base}-${field}`;
	// Only the fields this form draws: a mistake on one it doesn't (the weekday while it repeats by month) has no field to link to.
	const drawn = drawnFields(ui.form.unit, ui.startedEdit);
	const mistakes = RECURRING_FIELD_ORDER.flatMap((field) => {
		const message = ui.errors[field];
		return message === undefined || !drawn.includes(field)
			? []
			: [{ key: field, fieldId: idOf(field), message }];
	});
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
				<h3 id={titleId} tabIndex={-1} data-rci-focus="form-heading">
					{adding ? W.formAddHeading : W.formEditHeading}
				</h3>
				{saved !== undefined && <SavedNow row={saved} />}
				<ErrorSummary
					items={mistakes}
					onPick={(key) => {
						const field = RECURRING_FIELD_ORDER.find((name) => name === key);
						if (field !== undefined) ui.onGoToField(field);
					}}
					focusAttrs={{ "data-rci-focus": "summary" }}
				/>
				<div data-rci-focus="field:name">
					<TextField
						id={idOf("name")}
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
						id={idOf("amount")}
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
						id={idOf("kind")}
						label={W.kindLabel}
						value={ui.form.kind}
						options={RECURRING_KIND_CHOICES}
						onChange={set("kind")}
						error={ui.errors.kind}
					/>
				</div>
				<div data-rci-focus="field:paycheck">
					<SelectField
						id={idOf("paycheck")}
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
						id={idOf("unit")}
						label={W.unitLabel}
						value={ui.form.unit}
						options={RECURRING_UNIT_CHOICES}
						onChange={set("unit")}
						error={ui.errors.unit}
					/>
				</div>
				<div data-rci-focus="field:every">
					<TextField
						id={idOf("every")}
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
							id={idOf("weekday")}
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
							id={idOf("day")}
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
						id={idOf("shift")}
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
							id={idOf("effective")}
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
							id={idOf("start")}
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
						id={idOf("end")}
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

/** The focus targets that are themselves the element to focus (the others are a wrapper around the control). */
const OWN_FOCUS: ReadonlySet<string> = new Set(["status", "summary", "form-heading", "list-heading"]);

/** What sits in the page under the toolbar while the form is open (below 56rem), or beside the list (from it). */
function editorOf({ view, ui }: { view: RecurringPageView; ui: RecurringUi }) {
	if (ui.editing === undefined) return undefined;
	// Keyed on the row, so changing from one row's form to another's (or to a new item) starts a fresh form: the "Saved now" fold is shut again.
	return <ItemForm key={ui.editing.kind === "edit" ? ui.editing.id : "new"} view={view} ui={ui} />;
}

/** One group of the list: its heading, how many it holds and what they come to in a month, then its rows. */
function Group({
	entry,
	list,
	ui,
	table,
}: {
	entry: RecurringList["groups"][number];
	list: RecurringList;
	ui: RecurringUi;
	table: boolean;
}) {
	const { group, rows } = entry;
	return (
		<div class="rci-group">
			<h3 class="rci-group-title">{group.heading}</h3>
			<p class="rci-group-facts">
				<span>{group.countText}.</span>
				{rows.length < group.ids.length && <span>{W.groupShowing(rows.length, group.ids.length)}</span>}
				{group.monthlyText !== "" && <span>{group.monthlyText}</span>}
				{group.notCountedText !== "" && <span>{group.notCountedText}</span>}
			</p>
			<DataList
				rows={rows}
				rowKey={(row) => row.id}
				caption={W.groupCaption(group.heading)}
				columns={columnsFor(ui, list)}
				compact={(row) => compactRow(row, ui, list)}
				layout={table ? "table" : "list"}
				extra={(row) => underRow(row, ui)}
			/>
		</div>
	);
}

/** Why nothing matched: the words, the kind picked in "Show only", or both. */
function noneShownWords(ui: RecurringUi): string {
	const words = ui.filter.trim() !== "";
	const kind = ui.kind !== "";
	return words && kind ? W.noneShownBoth : kind ? W.noneShownKind : W.noneShown;
}

function ListCard({
	view,
	list,
	ui,
	inPage,
	table,
}: {
	view: RecurringPageView;
	list: RecurringList;
	ui: RecurringUi;
	/** The form is drawn here, in the page, rather than beside the list. */
	inPage: boolean;
	table: boolean;
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card rci-list-card" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-rci-focus="list-heading">
				{W.listHeading}
			</h2>
			<ListCounts
				countText={list.countText}
				problemText={view.problemText}
				{...(ui.show === "all" && view.problemText !== ""
					? { problems: { label: W.showProblems, onPress: ui.onShowProblems } }
					: {})}
			/>
			{view.subscriptionText !== "" && <p class="rci-subscriptions">{view.subscriptionText}</p>}
			{view.notes.length > 0 && (
				<Banner tone="info" title={W.tableNotes}>
					{view.notes.map((note) => (
						<p key={note}>{note}</p>
					))}
				</Banner>
			)}
			{list.kind !== "empty" && (
				<ListToolbar
					findLabel={W.filterLabel}
					find={ui.filter}
					onFind={ui.onFilter}
					show={{
						legend: W.showLegend,
						options: [
							{ value: "all", label: W.showAll },
							{ value: "fixing", label: W.showFixing },
							...(view.endedCount > 0 || ui.show === "ended"
								? [{ value: "ended" as const, label: W.showEndedChoice }]
								: []),
						],
						value: ui.show,
						onChange: ui.onShow,
					}}
					addLabel={W.add}
					onAdd={ui.onAdd}
					attrs={{
						find: { "data-rci-focus": "find" },
						show: { "data-rci-focus": "show" },
						add: { "data-rci-focus": "add" },
					}}
				/>
			)}
			{list.kind !== "empty" && (
				<SelectField
					label={W.kindFilterLabel}
					value={ui.kind}
					options={RECURRING_KIND_FILTER_CHOICES}
					onChange={ui.onKind}
				/>
			)}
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
			{inPage && editorOf({ view, ui })}
			{list.kind === "empty" && (
				<EmptyState
					title={W.emptyTitle}
					{...(ui.editing !== undefined
						? {}
						: { add: { label: W.add, onPress: ui.onAdd, attrs: { "data-rci-focus": "add" } } })}
				>
					{W.emptyBody}
				</EmptyState>
			)}
			{list.kind === "no-match" && (
				<NoMatch text={noneShownWords(ui)} clearLabel={W.clearFilter} onClear={ui.onClearSearch} />
			)}
			{list.kind === "none-fixing" && (
				<NoMatch
					text={list.searching ? W.noneFixingMatching : W.noneFixing}
					clearLabel={list.searching ? W.showAllMatching : W.showAllButton}
					onClear={ui.onShowAll}
				/>
			)}
			{list.kind === "none-ended" && (
				<NoMatch
					text={list.searching ? W.noneEndedMatching : W.noneEnded}
					clearLabel={list.searching ? W.showAllMatching : W.showAllButton}
					onClear={ui.onShowAll}
				/>
			)}
			{list.groups.map((entry) => (
				<Group key={entry.group.id} entry={entry} list={list} ui={ui} table={table} />
			))}
		</section>
	);
}

export interface RecurringViewProps {
	readonly state: "loading" | "error" | "ready";
	/** Why it couldn't load, in words. */
	readonly message: string;
	/** The list in words; none until it has loaded. */
	readonly view: RecurringPageView | undefined;
	/** The rows to draw, filed in groups (core's page narrowed by "Show"); none until it has loaded. */
	readonly list: RecurringList | undefined;
	/** Only for `/gallery` and tests: draw the table or the compact list at any width. The page reads the width. */
	readonly layout?: "table" | "list";
	readonly ui: RecurringUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function RecurringView({
	state,
	message,
	view,
	list,
	layout,
	ui,
	focus,
	onRetry,
}: RecurringViewProps) {
	const root = useRef<HTMLDivElement>(null);
	const wideScreen = useWideList();
	const table = layout === undefined ? wideScreen : layout === "table";
	/** Focus on the element marked `name`, if it is on the page: itself for the ones that take focus themselves, otherwise the control inside it. */
	const focusOn = (name: string): boolean => {
		const target = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-rci-focus]") ?? []).find(
			(el) => el.dataset["rciFocus"] === name,
		);
		if (target === undefined) return false;
		// The status box, the summary and the headings take focus themselves; a wrapper hands it to the field or button inside
		// (for "Show", the choice that is checked).
		const inner =
			name === "show"
				? target.querySelector<HTMLElement>("input:checked")
				: OWN_FOCUS.has(name)
					? target
					: target.querySelector<HTMLElement>("input, select, button");
		(inner ?? target).focus();
		return true;
	};
	/** Where a just-opened form's focus goes: its heading beside the list, its first field in the page. */
	const editorTarget = (): string | undefined =>
		ui.editing === undefined ? undefined : table ? "form-heading" : "field:name";
	/** Where focus goes when the one it asked for is gone: a row's own button can be (Find or Show has hidden the row, or the layout changed). */
	const fallbacksFor = (id: string): readonly string[] =>
		/^(edit|end|remove|keep|endday):/.test(id) ? ["find", "list-heading"] : [];
	useLayoutEffect(() => {
		if (focus.seq === 0) return;
		const id = focus.id === "form" ? (editorTarget() ?? "status") : focus.id;
		[id, ...fallbacksFor(id)].some(focusOn);
	}, [focus.id, focus.seq]);
	// The list is a table from 56rem and compact rows below it, and the form is in two places in the DOM (the panel, or the page):
	// crossing the width remounts what had focus, which then falls to the page. The marked place that had it is read while the old
	// width is still on screen (in this render, before the DOM changes) and focused again once the new one is.
	const wasTable = useRef(table);
	const carried = useRef<string | undefined>(undefined);
	if (wasTable.current !== table) {
		const active = document.activeElement;
		const box = root.current;
		if (box !== null && active instanceof HTMLElement && box.contains(active)) {
			// A control of the form with no mark of its own (the Save button, the direction choice) still means "the form".
			carried.current =
				active.closest<HTMLElement>("[data-rci-focus]")?.dataset["rciFocus"] ??
				(active.closest(".rci-editor") === null ? undefined : "editor");
		}
	}
	useLayoutEffect(() => {
		if (wasTable.current === table) return;
		wasTable.current = table;
		const name = carried.current;
		carried.current = undefined;
		const active = document.activeElement;
		if (active !== null && active !== document.body) return;
		const id = name === "editor" ? editorTarget() : name;
		if (id !== undefined) [id, ...fallbacksFor(id)].some(focusOn);
	}, [table]);
	return (
		<div class="rci-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && list !== undefined && (
				<>
					<p class="rci-intro">{W.intro}</p>
					<div tabIndex={-1} role="status" class="rci-notice-box" data-rci-focus="status">
						{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
					</div>
					<ListSplit panel={table ? editorOf({ view, ui }) : undefined}>
						<ListCard view={view} list={list} ui={ui} inPage={!table} table={table} />
					</ListSplit>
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
			list={ctrl.list()}
			focus={ctrl.focusTarget.value}
			ui={{
				filter: ctrl.filter.value,
				kind: ctrl.kindFilter.value,
				showEnded: ctrl.showEnded.value,
				show: ctrl.show.value,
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
				onShow: ctrl.setShow,
				onShowProblems: ctrl.showProblems,
				onClearSearch: ctrl.clearSearch,
				onShowAll: ctrl.showAll,
				onGoToField: ctrl.goToField,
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
