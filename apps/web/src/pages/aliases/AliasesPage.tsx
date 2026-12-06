import type { ComponentChild } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type {
	AliasMergeCheck,
	AliasMergeField,
	AliasRowView,
	AliasesPage as AliasesPageView,
	CatchOutcome,
	CatchReport,
	AliasFormField,
	TryLineResult,
} from "@home-budget/core";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { Chip } from "../../components/Chip.tsx";
import { CompactRow, DataList, type ListColumn } from "../../components/DataList.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { Icon, type IconName } from "../../components/Icon.tsx";
import { ListSplit, useWideList } from "../../components/ListSplit.tsx";
import { EmptyState, ListCounts, NoMatch } from "../../components/ListStates.tsx";
import { ListToolbar } from "../../components/ListToolbar.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { Money } from "../../components/Money.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { SummaryList } from "../../components/SummaryList.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource, Role } from "../../data/data-source.ts";
import {
	createAliasesController,
	type AliasFormValues,
	type AliasesController,
	type Ask,
	type Editing,
	type FocusTarget,
	type FormErrors,
	type MergeAsk,
	type MergeErrors,
	type MergeFormValues,
	type Notice,
	type RestOffer,
	type Show,
} from "./aliases-controller.ts";
import type { AliasesList } from "./aliases-list.ts";
import { ALIASES_WORDS as W, sentence } from "./aliases-words.ts";

/** Everything the page needs besides the list: what is typed, what is on its way, what to say, and what a press does. */
export interface AliasesUi {
	readonly filter: string;
	/** The "Show" choice: all rows, or only the ones that need fixing. */
	readonly show: Show;
	/** The add / edit form is open for this, or none. */
	readonly editing: Editing | undefined;
	readonly form: AliasFormValues;
	readonly errors: FormErrors;
	/** Words from a good form that don't block saving (a money movement uses the same words). */
	readonly warnings: readonly string[];
	/** What the form's Match would catch, read as it is typed; none while the form is closed. */
	readonly catches: CatchReport | undefined;
	/** A save is on its way (checking the earlier entries, or writing). */
	readonly saving: boolean;
	/** "Also apply to N earlier entries?", while it waits for an answer. */
	readonly ask: Ask | undefined;
	/** After a save that left entries waiting: "Apply the rest". */
	readonly restOffer: RestOffer | undefined;
	/** Merge mode (MR-175): the rows show a box to pick them. */
	readonly picking: boolean;
	/** The ids of the picked rows. */
	readonly picked: ReadonlySet<string>;
	/** The picked rows, in the table's order (the merge panel's "keep these words" choices). */
	readonly pickedRows: readonly { readonly id: string; readonly match: string }[];
	/** The merge panel is open with these values, or none. */
	readonly merging: MergeFormValues | undefined;
	/** The merge as core checks it, read as it is typed; none while the panel is closed. */
	readonly mergeCheck: AliasMergeCheck | undefined;
	readonly mergeErrors: MergeErrors;
	/** "Also apply to N earlier entries?" for a merge, while it waits for an answer. */
	readonly mergeAsk: MergeAsk | undefined;
	/** The row asking "Remove?" before it goes through. */
	readonly confirmingRemove: string | undefined;
	/** The row whose removal is on its way. */
	readonly removing: string | undefined;
	readonly notice: Notice | undefined;
	/** The list couldn't be read again after a write: what shows may be out of date. */
	readonly stale: boolean;
	readonly tryText: string;
	readonly tryMoneyIn: boolean;
	readonly tryResult: TryLineResult | undefined;
	readonly onFilter: (value: string) => void;
	readonly onShow: (value: Show) => void;
	/** "Show the ones that need fixing": narrows the list; focus goes to the Show choice. */
	readonly onShowProblems: () => void;
	/** "Clear the search": every row again; focus goes to the Find field. */
	readonly onClearSearch: () => void;
	/** "Show all": every row (the search stays); focus goes to the Show choice. */
	readonly onShowAll: () => void;
	/** A link in the error summary: focus goes to that field. */
	readonly onGoToField: (field: AliasFormField) => void;
	readonly onAdd: () => void;
	readonly onStartPicking: () => void;
	readonly onStopPicking: () => void;
	readonly onPick: (id: string, on: boolean) => void;
	readonly onPickShown: () => void;
	readonly onClearPicks: () => void;
	readonly onOpenMerge: () => void;
	readonly onCancelMerge: () => void;
	readonly onMergeField: <K extends keyof MergeFormValues>(field: K, value: MergeFormValues[K]) => void;
	readonly onGoToMergeField: (field: AliasMergeField) => void;
	readonly onSaveMerge: () => void;
	readonly onEdit: (id: string) => void;
	readonly onField: <K extends keyof AliasFormValues>(field: K, value: AliasFormValues[K]) => void;
	readonly onSave: () => void;
	readonly onYes: () => void;
	readonly onNo: () => void;
	readonly onCancelAsk: () => void;
	readonly onApplyRest: () => void;
	readonly onCancel: () => void;
	readonly onAskRemove: (id: string) => void;
	readonly onCancelRemove: (id: string) => void;
	readonly onRemove: (id: string) => void;
	readonly onTryText: (value: string) => void;
	readonly onTryMoneyIn: (value: boolean) => void;
	readonly onTry: () => void;
	readonly onRefresh: () => void;
}

const NOTICE_TONE: Readonly<Record<Notice["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	partial: "caution",
	removed: "good",
	refused: "caution",
	gone: "caution",
	problem: "bad",
};

/** What the status box says about the last press. The box exists before its words, so they are announced. */
function NoticeBanner({ notice }: { notice: Notice }) {
	const tone = NOTICE_TONE[notice.kind];
	if (tone === undefined) return <p class="ali-working">{notice.title}</p>;
	return (
		<Banner tone={tone} title={notice.title}>
			{notice.lines.map((line) => (
				<p key={line}>{line}</p>
			))}
		</Banner>
	);
}

const EDITING_CHIP = "Editing now";

/** The focus targets that are themselves the element to focus (the others are a wrapper around the control). */
const OWN_FOCUS: ReadonlySet<string> = new Set([
	"status",
	"ask",
	"summary",
	"form-heading",
	"list-heading",
	"pick-bar",
	"merge-heading",
	"merge-field:ids",
]);

/** "Merchant · Envelope · Owner": line 2 of a compact row, and what the table's middle columns say. */
const factsOf = (row: AliasRowView): string =>
	`${row.merchant} \u00b7 ${row.envelopeLabel} \u00b7 ${row.ownerLabel}`;

/** The row's status in words: which row the form is open on, Card payment, Needs fixing. Empty for a plain row. */
function chipsOf(row: AliasRowView, ui: AliasesUi): ComponentChild[] {
	const open = ui.editing?.kind === "edit" && ui.editing.id === row.id;
	return [
		...(open ? [<Chip key="editing">{EDITING_CHIP}</Chip>] : []),
		...(row.cardPayment ? [<Chip key="card">{W.cardTerm}</Chip>] : []),
		...(row.problems.length > 0
			? [
					<Chip key="fix" tone="caution" icon="alert">
						{W.needsFixing}
					</Chip>,
				]
			: []),
	];
}

/** Why a row needs fixing, one sentence each (under its chips; nothing for a row that is fine). */
function RowProblems({ row }: { row: AliasRowView }) {
	if (row.problems.length === 0) return null;
	return (
		<ul class="ali-problems">
			{row.problems.map((problem) => (
				<li key={problem}>{sentence(problem)}</li>
			))}
		</ul>
	);
}

/** Edit and Remove, each named for its row. A second press of Remove is harmless (it asks again). */
function RowButtons({ row, ui }: { row: AliasRowView; ui: AliasesUi }) {
	return (
		<>
			<span data-ali-focus={`edit:${row.id}`}>
				<Button
					onPress={() => {
						ui.onEdit(row.id);
					}}
					variant="secondary"
					label={W.editLabel(row.match)}
				>
					{W.edit}
				</Button>
			</span>
			<span data-ali-focus={`remove:${row.id}`}>
				<Button
					onPress={() => {
						ui.onAskRemove(row.id);
					}}
					variant="secondary"
					busy={ui.removing === row.id}
					label={W.removeLabel(row.match)}
				>
					{W.remove}
				</Button>
			</span>
		</>
	);
}

/** The two-step Remove question, under the row. Focus lands on the safe answer. */
function RemoveQuestion({ row, ui }: { row: AliasRowView; ui: AliasesUi }) {
	return (
		<div class="ali-confirm" role="group" aria-label={W.removeGroup(row.match)}>
			<p>{W.removeQuestion(row.match)}</p>
			<div class="ali-actions">
				<Button
					onPress={() => {
						ui.onRemove(row.id);
					}}
					variant="primary"
				>
					{W.yesRemove}
				</Button>
				<span data-ali-focus={`keep:${row.id}`}>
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

/** The box that picks a row for the merge. In the table its words are for a screen reader only; in a compact row they are written. */
function PickBox({ row, ui, written }: { row: AliasRowView; ui: AliasesUi; written: boolean }) {
	return (
		<div class="ali-pick" data-ali-focus={`pick:${row.id}`}>
			<CheckboxField
				label={W.pickShort}
				labelUnseen={row.match}
				labelHidden={!written}
				checked={ui.picked.has(row.id)}
				onChange={(on) => {
					ui.onPick(row.id, on);
				}}
			/>
		</div>
	);
}

/** The table's columns (from 56rem): the Match alone is the row's header (a header is read with every cell); Status holds the recent lines, the chips and why a row needs fixing; the last holds the buttons. */
function columnsFor(ui: AliasesUi): readonly ListColumn<AliasRowView>[] {
	return [
		// Merge mode only: a box in front of each row.
		...(ui.picking
			? [
					{
						id: "pick",
						header: W.pickColumn,
						headerHidden: true,
						cell: (row: AliasRowView) => <PickBox row={row} ui={ui} written={false} />,
					},
				]
			: []),
		{
			id: "match",
			header: W.matchTerm,
			rowHeader: true,
			cell: (row) => <span class="ali-match">{row.match}</span>,
		},
		{
			id: "merchant",
			header: W.merchantTerm,
			cell: (row) => (
				<>
					{row.merchant}
					{row.notes !== "" && <span class="ali-note">{row.notes}</span>}
				</>
			),
		},
		{ id: "envelope", header: W.envelopeTerm, cell: (row) => row.envelopeLabel },
		{ id: "owner", header: W.ownerTerm, cell: (row) => row.ownerLabel },
		{
			id: "status",
			header: W.statusTerm,
			cell: (row) => {
				const chips = chipsOf(row, ui);
				return (
					<>
						<span class="ali-recent">{row.catchesText}</span>
						{chips.length > 0 && <span class="ali-chips">{chips}</span>}
						<RowProblems row={row} />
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

/** One compact row (below 56rem): the Match, then Merchant \u00b7 Envelope \u00b7 Owner, chips, and how many recent lines it wins. */
function compactRow(row: AliasRowView, ui: AliasesUi) {
	const chips = chipsOf(row, ui);
	return (
		<CompactRow
			title={row.match}
			facts={factsOf(row)}
			{...(chips.length > 0 ? { chips } : {})}
			actions={<RowButtons row={row} ui={ui} />}
		>
			{ui.picking && <PickBox row={row} ui={ui} written />}
			<p class="ali-muted">{row.catchesText}</p>
			{row.notes !== "" && <p class="ali-muted">{row.notes}</p>}
			<RowProblems row={row} />
		</CompactRow>
	);
}

const OUTCOME_ICON: Readonly<Record<CatchOutcome, IconName>> = {
	wins: "check",
	other: "info",
	tie: "alert",
	movement: "info",
};

/** "What this would catch": the recent lines the typed words fit, and what each becomes. Only its one-line summary is live. */
export function CatchesPanel({ report }: { report: CatchReport }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="ali-catches" aria-labelledby={labelledBy}>
			<h3 id={titleId}>{W.catchesHeading}</h3>
			<p class="ali-muted">{W.catchesIntro}</p>
			<p class="ali-catches-summary" aria-live="polite">
				{report.summary}
			</p>
			{report.lines.length > 0 && (
				<ul class="ali-catch-list">
					{report.lines.map((line, index) => (
						<li key={`${String(index)}:${line.text}`} class="ali-catch">
							<p class="ali-catch-text">
								<span class="ali-bank-line">{line.text}</span>{" "}
								<span class="ali-amount">
									<Money cents={line.amountCents} flow />
								</span>
							</p>
							<p class="ali-catch-outcome">
								<Icon name={OUTCOME_ICON[line.outcome]} />
								{line.outcomeText}
							</p>
							{line.changes && <p class="ali-muted">{W.catchesToday(line.todayText)}</p>}
						</li>
					))}
				</ul>
			)}
			{report.caught > report.lines.length && (
				<p class="ali-muted">{W.catchesMore(report.lines.length, report.caught)}</p>
			)}
		</section>
	);
}

/**
 * "Also apply to N earlier entries?": a few of the changes in words, what is left alone, and the answer. Focus lands on the
 * question when it appears. "Apply the rest" asks the same thing again, so it has no "No": the alias is already saved.
 */
export function AskPanel({
	ask,
	ui,
	merge = false,
}: {
	ask: Pick<Ask, "preview" | "rest">;
	ui: AliasesUi;
	/** The question is about a merge: the words say so. */
	merge?: boolean;
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const { preview } = ask;
	return (
		<div class="ali-ask" role="group" aria-labelledby={labelledBy} tabIndex={-1} data-ali-focus="ask">
			<h3 id={titleId}>{preview.question}</h3>
			<p class="ali-muted">{merge ? W.askMergeIntro : W.askIntro}</p>
			<h4 class="ali-ask-label">{W.askSampleLabel}</h4>
			<ul class="ali-ask-list">
				{preview.sample.map((line, index) => (
					<li key={`${String(index)}:${line}`}>{line}</li>
				))}
			</ul>
			{preview.sampleMore !== "" && <p class="ali-muted">{preview.sampleMore}</p>}
			{preview.heldWords.length > 0 && (
				<ul class="ali-ask-held">
					{preview.heldWords.map((line) => (
						<li key={line}>{line}</li>
					))}
				</ul>
			)}
			{preview.capWords !== "" && <p>{preview.capWords}</p>}
			<div class="ali-actions">
				<Button onPress={ui.onYes} variant="primary" busy={ui.saving}>
					{W.yesApply(preview.count)}
				</Button>
				{!ask.rest && (
					<Button onPress={ui.onNo} variant="secondary" busy={ui.saving}>
						{merge ? W.noMergeAlone : W.noSaveAlone}
					</Button>
				)}
				<Button onPress={ui.onCancelAsk} variant="secondary" busy={ui.saving}>
					{ask.rest ? W.notNow : merge ? W.backToMerge : W.backToForm}
				</Button>
			</div>
		</div>
	);
}

/** The order a form's fields are in, so the error summary lists them the way they are drawn. */
const ERROR_ORDER: readonly AliasFormField[] = ["match", "merchant", "envelope", "owner", "notes"];

/** What the row says now (before any typing), as a summary list under a fold: the form below it is the change. */
function SavedNow({ row }: { row: AliasRowView }) {
	return (
		<details class="ali-saved">
			<summary>{W.savedNow}</summary>
			<SummaryList
				items={[
					{ term: W.matchTerm, value: row.match },
					{ term: W.merchantTerm, value: row.merchant },
					{ term: W.envelopeTerm, value: row.envelopeLabel },
					{ term: W.ownerTerm, value: row.ownerLabel },
					{ term: W.cardTerm, value: row.cardPayment ? W.cardYes : W.cardNo },
					...(row.notes === "" ? [] : [{ term: W.notesTerm, value: row.notes }]),
					{ term: W.recentTerm, value: row.catchesText },
				]}
			/>
		</details>
	);
}

function AliasForm({ view, ui }: { view: AliasesPageView; ui: AliasesUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const adding = ui.editing?.kind !== "edit";
	const editingId = ui.editing?.kind === "edit" ? ui.editing.id : undefined;
	const saved = editingId === undefined ? undefined : view.rows.find((row) => row.id === editingId);
	const base = useId();
	const idOf = (field: AliasFormField): string => `${base}-${field}`;
	const mistakes = ERROR_ORDER.flatMap((field) => {
		const message = ui.errors[field];
		return message === undefined ? [] : [{ key: field, fieldId: idOf(field), message }];
	});
	return (
		<div class="ali-editor">
			<form
				class="ali-form"
				aria-labelledby={labelledBy}
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSave();
				}}
			>
				<h3 id={titleId} tabIndex={-1} data-ali-focus="form-heading">
					{adding ? W.formAddHeading : W.formEditHeading}
				</h3>
				{saved !== undefined && <SavedNow row={saved} />}
				<ErrorSummary
					items={mistakes}
					onPick={(key) => {
						const field = ERROR_ORDER.find((name) => name === key);
						if (field !== undefined) ui.onGoToField(field);
					}}
					focusAttrs={{ "data-ali-focus": "summary" }}
				/>
				<div data-ali-focus="field:match">
					<TextField
						id={idOf("match")}
						label={W.matchLabel}
						hint={W.matchHint}
						value={ui.form.match}
						onInput={(value) => {
							ui.onField("match", value);
						}}
						autoComplete="off"
						error={ui.errors.match}
					/>
				</div>
				<div data-ali-focus="field:merchant">
					<TextField
						id={idOf("merchant")}
						label={W.merchantLabel}
						hint={W.merchantHint}
						value={ui.form.merchant}
						onInput={(value) => {
							ui.onField("merchant", value);
						}}
						autoComplete="off"
						error={ui.errors.merchant}
					/>
				</div>
				<div data-ali-focus="field:envelope">
					<SelectField
						id={idOf("envelope")}
						label={W.envelopeLabel}
						value={ui.form.envelopeId}
						options={view.envelopeChoices}
						onChange={(value) => {
							ui.onField("envelopeId", value);
						}}
						error={ui.errors.envelope}
					/>
				</div>
				<div data-ali-focus="field:owner">
					<SelectField
						id={idOf("owner")}
						label={W.ownerLabel}
						value={ui.form.owner}
						options={view.ownerChoices}
						onChange={(value) => {
							ui.onField("owner", value);
						}}
						error={ui.errors.owner}
					/>
				</div>
				<CheckboxField
					label={W.cardLabel}
					checked={ui.form.cardPayment}
					onChange={(checked) => {
						ui.onField("cardPayment", checked);
					}}
				/>
				<div data-ali-focus="field:notes">
					<TextField
						id={idOf("notes")}
						label={W.notesLabel}
						hint={W.notesHint}
						value={ui.form.notes}
						onInput={(value) => {
							ui.onField("notes", value);
						}}
						autoComplete="off"
						error={ui.errors.notes}
					/>
				</div>
				{ui.warnings.length > 0 && (
					<Banner tone="info" title={W.warningsTitle} live>
						{ui.warnings.map((warning) => (
							<p key={warning}>{warning}</p>
						))}
					</Banner>
				)}
				<div class="ali-actions">
					<span data-ali-focus="save">
						<Button submit busy={ui.saving} label={ui.saving ? W.savingLabel : W.save}>
							{ui.saving ? W.saving : W.save}
						</Button>
					</span>
					<Button onPress={ui.onCancel} variant="secondary" busy={ui.saving}>
						{W.cancel}
					</Button>
				</div>
			</form>
			{ui.catches !== undefined && <CatchesPanel report={ui.catches} />}
		</div>
	);
}

/** What the merge would do to each picked row, one line each: the row's words, what happens to it, and why. */
function MergePlanList({ check }: { check: AliasMergeCheck }) {
	if (!check.ok) return <p class="ali-muted">{check.errors[check.first]}</p>;
	const { plan } = check;
	return (
		<>
			<p class="ali-catches-summary" aria-live="polite">
				{plan.summary}
			</p>
			<ul class="ali-merge-plan">
				{plan.rows.map((row) => (
					<li key={row.id} class="ali-merge-row">
						<p class="ali-merge-match">
							<span class="ali-bank-line">{row.match}</span>{" "}
							<Chip tone={row.fate === "removed" ? "caution" : "neutral"}>{W.mergeFate[row.fate]}</Chip>
						</p>
						<p class="ali-muted">{row.text}</p>
					</li>
				))}
			</ul>
		</>
	);
}

/** The merge panel: which picked row keeps its words, the one name, envelope and owner, and what would happen to every row. */
function MergePanel({ view, ui }: { view: AliasesPageView; ui: AliasesUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const base = useId();
	const values = ui.merging;
	if (values === undefined) return null;
	const idOf = (field: AliasMergeField): string => `${base}-${field}`;
	const order: readonly AliasMergeField[] = ["ids", "keep", "merchant", "envelope", "owner"];
	const mistakes = order.flatMap((field) => {
		const message = ui.mergeErrors[field];
		return message === undefined ? [] : [{ key: field, fieldId: idOf(field), message }];
	});
	return (
		<div class="ali-editor">
			<form
				class="ali-form"
				aria-labelledby={labelledBy}
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSaveMerge();
				}}
			>
				<h3 id={titleId} tabIndex={-1} data-ali-focus="merge-heading">
					{W.mergeHeading(ui.picked.size)}
				</h3>
				<div
					class="ali-merge-picked"
					tabIndex={-1}
					data-ali-focus="merge-field:ids"
					id={idOf("ids")}
					role="group"
					aria-label={W.mergePickedGroup}
				>
					{ui.mergeErrors.ids !== undefined && (
						<p class="hb-error" role="alert">
							<span class="hb-error-text">
								<Icon name="alert" />
								{ui.mergeErrors.ids}
							</span>
						</p>
					)}
				</div>
				<ErrorSummary
					items={mistakes}
					onPick={(key) => {
						const field = order.find((name) => name === key);
						if (field !== undefined) ui.onGoToMergeField(field);
					}}
					focusAttrs={{ "data-ali-focus": "summary" }}
				/>
				<div data-ali-focus="merge-field:keep">
					<SelectField
						id={idOf("keep")}
						label={W.mergeKeepLabel}
						hint={W.mergeKeepHint}
						value={values.keepId}
						options={ui.pickedRows.map((row) => ({ value: row.id, label: row.match }))}
						onChange={(value) => {
							ui.onMergeField("keepId", value);
						}}
						error={ui.mergeErrors.keep}
					/>
				</div>
				<div data-ali-focus="merge-field:merchant">
					<TextField
						id={idOf("merchant")}
						label={W.mergeNameLabel}
						hint={W.mergeNameHint}
						value={values.merchant}
						onInput={(value) => {
							ui.onMergeField("merchant", value);
						}}
						autoComplete="off"
						error={ui.mergeErrors.merchant}
					/>
				</div>
				<div data-ali-focus="merge-field:envelope">
					<SelectField
						id={idOf("envelope")}
						label={W.mergeEnvelopeLabel}
						value={values.envelopeId}
						options={view.envelopeChoices}
						onChange={(value) => {
							ui.onMergeField("envelopeId", value);
						}}
						error={ui.mergeErrors.envelope}
					/>
				</div>
				<div data-ali-focus="merge-field:owner">
					<SelectField
						id={idOf("owner")}
						label={W.mergeOwnerLabel}
						value={values.owner}
						options={view.ownerChoices}
						onChange={(value) => {
							ui.onMergeField("owner", value);
						}}
						error={ui.mergeErrors.owner}
					/>
				</div>
				<CheckboxField
					label={W.mergeRemoveLabel}
					hint={W.mergeRemoveHint}
					checked={values.removeCovered}
					onChange={(checked) => {
						ui.onMergeField("removeCovered", checked);
					}}
				/>
				<div class="ali-merge-plan-box">
					<h4>{W.mergePlanHeading}</h4>
					{ui.mergeCheck !== undefined && <MergePlanList check={ui.mergeCheck} />}
				</div>
				<div class="ali-actions">
					<span data-ali-focus="merge-save">
						<Button submit busy={ui.saving} label={ui.saving ? W.mergeSavingLabel : W.mergeSave}>
							{ui.saving ? W.mergeSaving : W.mergeSave}
						</Button>
					</span>
					<Button onPress={ui.onCancelMerge} variant="secondary" busy={ui.saving}>
						{W.mergeBackToPicking}
					</Button>
				</div>
			</form>
		</div>
	);
}

/** Under the toolbar: the button that starts a merge, or (in merge mode) the bar that says what to do and counts the picks. */
function MergeBar({ ui, canMerge }: { ui: AliasesUi; canMerge: boolean }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	if (!ui.picking) {
		// Not while a form or a question is open: the merge would only take it over.
		if (!canMerge || ui.editing !== undefined || ui.ask !== undefined) return null;
		return (
			<div class="ali-merge-start" data-ali-focus="merge-start">
				<Button onPress={ui.onStartPicking} variant="secondary">
					{W.mergeStart}
				</Button>
			</div>
		);
	}
	const count = ui.picked.size;
	return (
		<div
			class="ali-merge-bar"
			role="group"
			aria-labelledby={labelledBy}
			tabIndex={-1}
			data-ali-focus="pick-bar"
		>
			<h3 id={titleId}>{W.mergeBarHeading}</h3>
			<p class="ali-muted">{W.mergeBarIntro}</p>
			<p class="ali-picked-count" aria-live="polite">
				{W.pickedCount(count)}
			</p>
			<div class="ali-actions">
				<span data-ali-focus="merge-open">
					<Button
						onPress={ui.onOpenMerge}
						busy={ui.saving}
						{...(count < 2 ? { unavailableReason: W.mergeNeedTwo } : {})}
					>
						{W.mergeOpen(count)}
					</Button>
				</span>
				<Button onPress={ui.onPickShown} variant="secondary" busy={ui.saving}>
					{W.mergePickShown}
				</Button>
				{count > 0 && (
					<Button onPress={ui.onClearPicks} variant="secondary" busy={ui.saving}>
						{W.mergeClearPicks}
					</Button>
				)}
				<Button onPress={ui.onStopPicking} variant="secondary" busy={ui.saving}>
					{W.mergeCancelPicking}
				</Button>
			</div>
		</div>
	);
}

const TRY_ICON: Readonly<Record<TryLineResult["kind"], IconName>> = {
	empty: "info",
	alias: "check",
	movement: "info",
	tie: "alert",
	none: "question",
};

function TryResult({ result }: { result: TryLineResult }) {
	return (
		<>
			<p class="ali-try-words">
				<Icon name={TRY_ICON[result.kind]} />
				{result.text}
			</p>
			{result.kind === "alias" && (
				<p class="ali-muted">
					{W.tryEnvelopeOwner(result.envelopeLabel, result.ownerLabel)}
					{result.cardPayment && ` ${W.tryCardPayment}`}
				</p>
			)}
		</>
	);
}

/** "Try a bank line": paste one line, say which way the money went, and see what the aliases make of it. */
export function TryCard({ ui }: { ui: AliasesUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card ali-try" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{W.tryHeading}</h2>
			<p class="ali-muted">{W.tryIntro}</p>
			<form
				class="ali-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onTry();
				}}
			>
				<TextField label={W.tryLabel} value={ui.tryText} onInput={ui.onTryText} autoComplete="off" verbatim />
				<CheckboxField label={W.tryMoneyIn} checked={ui.tryMoneyIn} onChange={ui.onTryMoneyIn} />
				<div class="ali-actions">
					<Button submit>{W.tryButton}</Button>
				</div>
			</form>
			<div role="status" class="ali-try-result">
				{ui.tryResult !== undefined && <TryResult result={ui.tryResult} />}
			</div>
			<p class="ali-muted">{W.howRead}</p>
		</section>
	);
}

/** What sits in the page under the toolbar while the form or the question is open (below 56rem), or beside the list (from it). */
function editorOf({ view, ui }: { view: AliasesPageView; ui: AliasesUi }) {
	if (ui.mergeAsk !== undefined) return <AskPanel ask={{ ...ui.mergeAsk, rest: false }} ui={ui} merge />;
	if (ui.ask !== undefined) return <AskPanel ask={ui.ask} ui={ui} />;
	if (ui.merging !== undefined) return <MergePanel view={view} ui={ui} />;
	// Keyed on the row, so changing from one row's form to another's (or to a new alias) starts a fresh form: the "Saved now" fold is shut again.
	if (ui.editing !== undefined) {
		return <AliasForm key={ui.editing.kind === "edit" ? ui.editing.id : "new"} view={view} ui={ui} />;
	}
	return undefined;
}

function ListCard({
	view,
	list,
	ui,
	inPage,
	table,
}: {
	view: AliasesPageView;
	list: AliasesList;
	ui: AliasesUi;
	/** The form (or the question) is drawn here, in the page, rather than beside the list. */
	inPage: boolean;
	table: boolean;
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	// With the form (or the question) open, the empty state's Add would only start it over.
	const formOpen =
		ui.editing !== undefined || ui.ask !== undefined || ui.merging !== undefined || ui.mergeAsk !== undefined;
	return (
		<section class="card ali-list-card" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-ali-focus="list-heading">
				{W.listHeading}
			</h2>
			<ListCounts
				countText={list.countText}
				problemText={view.problemText}
				{...(ui.show === "all" && view.problemText !== ""
					? { problems: { label: W.showProblems, onPress: ui.onShowProblems } }
					: {})}
			/>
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
						],
						value: ui.show,
						onChange: ui.onShow,
					}}
					addLabel={W.add}
					onAdd={ui.onAdd}
					attrs={{
						find: { "data-ali-focus": "find" },
						show: { "data-ali-focus": "show" },
						add: { "data-ali-focus": "add" },
					}}
				/>
			)}
			{list.kind !== "empty" && <MergeBar ui={ui} canMerge={view.rows.length >= 2} />}
			{ui.stale && (
				<Banner tone="caution" title={W.staleTitle}>
					<p>{W.staleBody}</p>
					<Button onPress={ui.onRefresh}>{W.tryAgain}</Button>
				</Banner>
			)}
			{ui.restOffer !== undefined && ui.ask === undefined && (
				<div class="ali-rest" data-ali-focus="rest">
					<p class="ali-muted">{W.restHint}</p>
					<Button onPress={ui.onApplyRest} variant="secondary" busy={ui.saving}>
						{W.applyTheRest(ui.restOffer.count)}
					</Button>
				</div>
			)}
			{inPage && editorOf({ view, ui })}
			{list.kind === "empty" && (
				<EmptyState
					title={W.emptyTitle}
					{...(formOpen
						? {}
						: { add: { label: W.add, onPress: ui.onAdd, attrs: { "data-ali-focus": "add" } } })}
				>
					{W.emptyBody}
				</EmptyState>
			)}
			{list.kind === "no-match" && (
				<NoMatch text={W.noneShown} clearLabel={W.clearFilter} onClear={ui.onClearSearch} />
			)}
			{list.kind === "none-fixing" && (
				<NoMatch
					text={list.searching ? W.noneFixingMatching : W.noneFixing}
					clearLabel={list.searching ? W.showAllMatching : W.showAllButton}
					onClear={ui.onShowAll}
				/>
			)}
			{list.rows.length > 0 && (
				<DataList
					rows={list.rows}
					rowKey={(row) => row.id}
					caption={W.listCaption}
					columns={columnsFor(ui)}
					compact={(row) => compactRow(row, ui)}
					layout={table ? "table" : "list"}
					extra={(row) => (ui.confirmingRemove === row.id ? <RemoveQuestion row={row} ui={ui} /> : undefined)}
				/>
			)}
		</section>
	);
}

export interface AliasesViewProps {
	readonly state: "loading" | "error" | "ready";
	/** Why it couldn't load, in words. */
	readonly message: string;
	/** The list in words; none until it has loaded. */
	readonly view: AliasesPageView | undefined;
	/** The rows to draw (core's page narrowed by "Show") and how the list reads; none until it has loaded. */
	readonly list: AliasesList | undefined;
	/** Only for `/gallery` and tests: draw the table or the compact list at any width. The page reads the width. */
	readonly layout?: "table" | "list";
	readonly ui: AliasesUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function AliasesView({ state, message, view, list, layout, ui, focus, onRetry }: AliasesViewProps) {
	const root = useRef<HTMLDivElement>(null);
	const wideScreen = useWideList();
	const table = layout === undefined ? wideScreen : layout === "table";
	/** Focus on the element marked `name`, if it is on the page: itself for the ones that take focus themselves, otherwise the control inside it. */
	const focusOn = (name: string): boolean => {
		const target = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-ali-focus]") ?? []).find(
			(el) => el.dataset["aliFocus"] === name,
		);
		if (target === undefined) return false;
		// The status box, the question, the summary and the headings take focus themselves; a wrapper hands it to the field or button
		// inside (for "Show", the choice that is checked).
		const inner =
			name === "show"
				? target.querySelector<HTMLElement>("input:checked")
				: OWN_FOCUS.has(name)
					? target
					: target.querySelector<HTMLElement>("input, select, button");
		(inner ?? target).focus();
		return true;
	};
	/** Where the open editor's focus goes: a form's heading beside the list, its first field in the page; the question itself. */
	const editorTarget = (): string | undefined =>
		ui.ask !== undefined || ui.mergeAsk !== undefined
			? "ask"
			: ui.merging !== undefined
				? table
					? "merge-heading"
					: "merge-field:merchant"
				: ui.editing === undefined
					? undefined
					: table
						? "form-heading"
						: "field:match";
	useLayoutEffect(() => {
		if (focus.seq === 0) return;
		const id = focus.id === "form" || focus.id === "merge-form" ? (editorTarget() ?? "status") : focus.id;
		// A row's own button can be gone (Find or Show has hidden the row while its form was open): the Find field, then the list's heading.
		const fallbacks = /^(edit|remove|keep|pick):/.test(id)
			? ["find", "list-heading"]
			: id === "merge-start" || id === "merge-open"
				? ["pick-bar", "merge-start", "find", "list-heading"]
				: [];
		[id, ...fallbacks].some(focusOn);
	}, [focus.id, focus.seq]);
	// The form or the question moves when the width crosses 56rem (panel and page are two places in the DOM): if focus was inside it,
	// it fell to the page, so it goes back to the editor.
	const wasTable = useRef(table);
	useLayoutEffect(() => {
		if (wasTable.current === table) return;
		wasTable.current = table;
		const active = document.activeElement;
		const target = editorTarget();
		if (target !== undefined && (active === null || active === document.body)) focusOn(target);
	}, [table]);
	return (
		<div class="ali-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && list !== undefined && (
				<>
					<p class="ali-intro">{W.intro}</p>
					<div tabIndex={-1} role="status" class="ali-notice-box" data-ali-focus="status">
						{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
					</div>
					<TryCard ui={ui} />
					<ListSplit panel={table ? editorOf({ view, ui }) : undefined}>
						<ListCard view={view} list={list} ui={ui} inPage={!table} table={table} />
					</ListSplit>
				</>
			)}
		</div>
	);
}

/** The view wired to the page's controller. */
export function AliasesBody({ ctrl }: { ctrl: AliasesController }) {
	const state = ctrl.load.value;
	return (
		<AliasesView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ctrl.page()}
			list={ctrl.list()}
			focus={ctrl.focusTarget.value}
			ui={{
				filter: ctrl.filter.value,
				show: ctrl.show.value,
				editing: ctrl.editing.value,
				form: ctrl.form.value,
				errors: ctrl.errors.value,
				warnings: ctrl.warnings(),
				catches: ctrl.catches(),
				saving: ctrl.saving.value || ctrl.applying.value,
				ask: ctrl.ask.value,
				restOffer: ctrl.restOffer.value,
				picking: ctrl.picking.value,
				picked: ctrl.picked.value,
				pickedRows: ctrl.pickedRows(),
				merging: ctrl.merging.value,
				mergeCheck: ctrl.mergeCheck(),
				mergeErrors: ctrl.mergeErrors.value,
				mergeAsk: ctrl.mergeAsk.value,
				confirmingRemove: ctrl.confirmingRemove.value,
				removing: ctrl.removing.value,
				notice: ctrl.notice.value,
				stale: ctrl.staleList.value,
				tryText: ctrl.tryText.value,
				tryMoneyIn: ctrl.tryMoneyIn.value,
				tryResult: ctrl.tryResult(),
				onFilter: ctrl.setFilter,
				onShow: ctrl.setShow,
				onShowProblems: ctrl.showProblems,
				onClearSearch: ctrl.clearSearch,
				onShowAll: ctrl.showAll,
				onGoToField: ctrl.goToField,
				onAdd: ctrl.openAdd,
				onStartPicking: ctrl.startPicking,
				onStopPicking: ctrl.stopPicking,
				onPick: ctrl.togglePick,
				onPickShown: ctrl.pickShown,
				onClearPicks: ctrl.clearPicks,
				onOpenMerge: ctrl.openMerge,
				onCancelMerge: ctrl.cancelMerge,
				onMergeField: ctrl.setMergeField,
				onGoToMergeField: ctrl.goToMergeField,
				onSaveMerge: () => {
					void ctrl.saveMerge();
				},
				onEdit: ctrl.openEdit,
				onField: ctrl.setField,
				onSave: () => {
					void ctrl.save();
				},
				onYes: () => {
					void ctrl.answerYes();
				},
				onNo: () => {
					void ctrl.answerNo();
				},
				onCancelAsk: ctrl.cancelAsk,
				onApplyRest: () => {
					void ctrl.askRest();
				},
				onCancel: ctrl.cancel,
				onAskRemove: ctrl.askRemove,
				onCancelRemove: ctrl.cancelRemove,
				onRemove: (id) => {
					void ctrl.remove(id);
				},
				onTryText: ctrl.setTryText,
				onTryMoneyIn: ctrl.setTryMoneyIn,
				onTry: ctrl.tryIt,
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
 * Aliases: the admin's list of bank words that name a merchant, with a form to add or change one and a look at which recent
 * lines it would catch. Admin only: anyone else gets a plain "not for you" note and nothing of the page; the source is never read
 * for them.
 */
export function AliasesPage({ role, source }: { role: Role; source: DataSource }) {
	if (role !== "admin") {
		return (
			<div class="route-note">
				<h1 class="page-title">{W.forAdminTitle}</h1>
				<p>{W.forAdminBody}</p>
			</div>
		);
	}
	return <AdminAliases source={source} />;
}

function AdminAliases({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createAliasesController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="ali">
			<h1 class="page-title">{W.title}</h1>
			<AliasesBody ctrl={ctrl} />
		</div>
	);
}
