import type { ComponentChild } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
	ALLOWANCE,
	type MovementCatchOutcome,
	type MovementCatchReport,
	type MovementFormField,
	type MovementRowView,
	type MovementTryResult,
	type MovementsPage as MovementsPageView,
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
	createMovementsController,
	type Editing,
	type FocusTarget,
	type FormErrors,
	type MovementFormValues,
	type MovementsController,
	type Notice,
	type Show,
} from "./money-movements-controller.ts";
import { movementFacts, outCell, type MovementsList } from "./money-movements-list.ts";
import { BorrowPlanner } from "./BorrowPlanner.tsx";
import { MOVEMENTS_WORDS as W, sentence } from "./money-movements-words.ts";

/** Everything the page needs besides the list: what is typed, what is on its way, what to say, and what a press does. */
export interface MovementsUi {
	readonly filter: string;
	/** The "Show" choice: all rows, or only the ones that need fixing. */
	readonly show: Show;
	/** The add / edit form is open for this, or none. */
	readonly editing: Editing | undefined;
	/** The row the form is open on, in core's words from the whole table (Find or Show may hide it from the list). */
	readonly editingRow: MovementRowView | undefined;
	readonly form: MovementFormValues;
	readonly errors: FormErrors;
	/** Words from a good form that don't block saving (an alias uses the same words). */
	readonly warnings: readonly string[];
	/** What the form's Match would catch, read as it is typed; none while the form is closed. */
	readonly catches: MovementCatchReport | undefined;
	readonly saving: boolean;
	/** The row asking "Remove?" before it goes through. */
	readonly confirmingRemove: string | undefined;
	/** The row whose removal is on its way. */
	readonly removing: string | undefined;
	readonly notice: Notice | undefined;
	/** The list couldn't be read again after a write: what shows may be out of date. */
	readonly stale: boolean;
	readonly tryText: string;
	readonly tryMoneyIn: boolean;
	readonly tryResult: MovementTryResult | undefined;
	readonly onFilter: (value: string) => void;
	readonly onShow: (value: Show) => void;
	/** "Show the ones that need fixing": narrows the list; focus goes to the Show choice. */
	readonly onShowProblems: () => void;
	/** "Clear the search": every row again; focus goes to the Find field. */
	readonly onClearSearch: () => void;
	/** "Show all": every row (the search stays); focus goes to the Show choice. */
	readonly onShowAll: () => void;
	/** A link in the error summary: focus goes to that field. */
	readonly onGoToField: (field: MovementFormField) => void;
	readonly onAdd: () => void;
	readonly onEdit: (id: string) => void;
	readonly onField: <K extends keyof MovementFormValues>(field: K, value: MovementFormValues[K]) => void;
	readonly onSave: () => void;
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
	removed: "good",
	refused: "caution",
	gone: "caution",
	problem: "bad",
};

/** What the status box says about the last press. The box exists before its words, so they are announced. */
function NoticeBanner({ notice }: { notice: Notice }) {
	const tone = NOTICE_TONE[notice.kind];
	if (tone === undefined) return <p class="mov-working">{notice.title}</p>;
	return (
		<Banner tone={tone} title={notice.title}>
			{notice.lines.map((line) => (
				<p key={line}>{line}</p>
			))}
		</Banner>
	);
}

/** The focus targets that are themselves the element to focus (the others are a wrapper around the control). */
const OWN_FOCUS: ReadonlySet<string> = new Set(["status", "summary", "form-heading", "list-heading"]);

/** The row's status in words: which row the form is open on, and Needs fixing. Empty for a plain row. */
function chipsOf(row: MovementRowView, ui: MovementsUi): ComponentChild[] {
	const open = ui.editing?.kind === "edit" && ui.editing.id === row.id;
	return [
		...(open ? [<Chip key="editing">{W.editingNow}</Chip>] : []),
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
function RowProblems({ row }: { row: MovementRowView }) {
	if (row.problems.length === 0) return null;
	return (
		<ul class="mov-problems">
			{row.problems.map((problem) => (
				<li key={problem}>{sentence(problem)}</li>
			))}
		</ul>
	);
}

/** The row's Edit button, named for the row. It is the row's one button: Remove is in the form it opens. */
function EditButton({ row, ui }: { row: MovementRowView; ui: MovementsUi }) {
	return (
		<span data-mov-focus={`edit:${row.id}`}>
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
	);
}

/** The two-step Remove question, in the form of the row it removes. Focus lands on the safe answer. */
function RemoveQuestion({ row, ui }: { row: MovementRowView; ui: MovementsUi }) {
	return (
		<div class="mov-confirm" role="group" aria-label={W.removeGroup(row.match)}>
			<p>{W.removeQuestion(row.match)}</p>
			<div class="mov-actions">
				<Button
					onPress={() => {
						ui.onRemove(row.id);
					}}
					variant="primary"
				>
					{W.yesRemove}
				</Button>
				<span data-mov-focus={`keep:${row.id}`}>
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

/** Remove, in the form of the row it removes: a button, then (after a press) its question. A second press of the button is harmless. */
function RemoveInForm({ row, ui }: { row: MovementRowView; ui: MovementsUi }) {
	if (ui.confirmingRemove === row.id) return <RemoveQuestion row={row} ui={ui} />;
	return (
		<div class="mov-remove">
			<span data-mov-focus={`remove:${row.id}`}>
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
		</div>
	);
}

/** The table's columns (from 56rem): the Match alone is the row's header (a header is read with every cell); Status holds the recent lines, the chips and why a row needs fixing; the last holds the row's one button, Edit. */
function columnsFor(ui: MovementsUi): readonly ListColumn<MovementRowView>[] {
	return [
		{
			id: "match",
			header: W.matchTerm,
			rowHeader: true,
			cell: (row) => <span class="mov-match">{row.match}</span>,
		},
		{ id: "in", header: W.moneyInTerm, cell: (row) => row.moneyInLabel },
		{ id: "out", header: W.moneyOutTerm, cell: (row) => outCell(row) },
		{
			id: "status",
			header: W.statusTerm,
			cell: (row) => {
				const chips = chipsOf(row, ui);
				return (
					<>
						<span class="mov-recent">{row.catchesText}</span>
						{chips.length > 0 && <span class="mov-chips">{chips}</span>}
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
					<EditButton row={row} ui={ui} />
				</div>
			),
		},
	];
}

/**
 * One compact row (below 56rem): the Match with its Edit button on the same line, then "In: <side> \u00b7 Out: <side>", chips, and why a
 * row needs fixing. How many recent lines it decides and Remove are in the form Edit opens ("Saved now"); the table from 56rem has the
 * recent lines in its Status column.
 */
function compactRow(row: MovementRowView, ui: MovementsUi) {
	const chips = chipsOf(row, ui);
	return (
		<CompactRow
			title={row.match}
			facts={movementFacts(row)}
			{...(chips.length > 0 ? { chips } : {})}
			trailing={<EditButton row={row} ui={ui} />}
		>
			<RowProblems row={row} />
		</CompactRow>
	);
}

const OUTCOME_ICON: Readonly<Record<MovementCatchOutcome, IconName>> = {
	wins: "check",
	other: "info",
	wrongWay: "alert",
	noDirection: "alert",
};

/** "What this would catch": the recent lines the typed words fit, and what each becomes. Only its one-line summary is live. */
export function CatchesPanel({ report }: { report: MovementCatchReport }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="mov-catches" aria-labelledby={labelledBy}>
			<h3 id={titleId}>{W.catchesHeading}</h3>
			<p class="mov-muted">{W.catchesIntro}</p>
			<p class="mov-catches-summary" aria-live="polite">
				{report.summary}
			</p>
			{report.lines.length > 0 && (
				<ul class="mov-catch-list">
					{report.lines.map((line, index) => (
						<li key={`${String(index)}:${line.text}`} class="mov-catch">
							<p class="mov-catch-text">
								<span class="mov-bank-line">{line.text}</span>{" "}
								<span class="mov-amount">
									<Money cents={line.amountCents} flow />
								</span>
							</p>
							<p class="mov-catch-outcome">
								<Icon name={OUTCOME_ICON[line.outcome]} />
								{line.outcomeText}
							</p>
							{line.changes && <p class="mov-muted">{W.catchesToday(line.todayText)}</p>}
						</li>
					))}
				</ul>
			)}
			{report.caught > report.lines.length && (
				<p class="mov-muted">{W.catchesMore(report.lines.length, report.caught)}</p>
			)}
		</section>
	);
}

/** The order a form's fields are in, so the error summary lists them the way they are drawn. */
const ERROR_ORDER: readonly MovementFormField[] = ["match", "moneyIn", "moneyOut", "person"];

/** What the row says now (before any typing), as a summary list under a fold: the form below it is the change. */
function SavedNow({ row }: { row: MovementRowView }) {
	return (
		<details class="mov-saved">
			<summary>{W.savedNow}</summary>
			<SummaryList
				items={[
					{ term: W.matchTerm, value: row.match },
					{ term: W.moneyInTerm, value: row.moneyInLabel },
					{ term: W.moneyOutTerm, value: row.moneyOutLabel },
					...(row.personLabel === "" ? [] : [{ term: W.personTerm, value: row.personLabel }]),
					{ term: W.recentTerm, value: row.catchesText },
				]}
			/>
		</details>
	);
}

function MovementForm({ view, ui }: { view: MovementsPageView; ui: MovementsUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const adding = ui.editing?.kind !== "edit";
	const saved = ui.editingRow;
	const base = useId();
	const idOf = (field: MovementFormField): string => `${base}-${field}`;
	const mistakes = ERROR_ORDER.flatMap((field) => {
		const message = ui.errors[field];
		return message === undefined ? [] : [{ key: field, fieldId: idOf(field), message }];
	});
	// The person is asked for only with an allowance; a row that already names one without it still shows the field, to fix it.
	const showPerson = ui.form.moneyOut === ALLOWANCE || ui.form.personId !== "";
	return (
		<div class="mov-editor">
			<form
				class="mov-form"
				aria-labelledby={labelledBy}
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSave();
				}}
			>
				<h3 id={titleId} tabIndex={-1} data-mov-focus="form-heading">
					{adding ? W.formAddHeading : W.formEditHeading}
				</h3>
				{saved !== undefined && <SavedNow row={saved} />}
				<ErrorSummary
					items={mistakes}
					onPick={(key) => {
						const field = ERROR_ORDER.find((name) => name === key);
						if (field !== undefined) ui.onGoToField(field);
					}}
					focusAttrs={{ "data-mov-focus": "summary" }}
				/>
				<div data-mov-focus="field:match">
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
				<div data-mov-focus="field:moneyIn">
					<SelectField
						id={idOf("moneyIn")}
						label={W.moneyInLabel}
						hint={W.kindHint}
						value={ui.form.moneyIn}
						options={view.moneyInChoices}
						onChange={(value) => {
							ui.onField("moneyIn", value);
						}}
						error={ui.errors.moneyIn}
					/>
				</div>
				<div data-mov-focus="field:moneyOut">
					<SelectField
						id={idOf("moneyOut")}
						label={W.moneyOutLabel}
						hint={W.kindHint}
						value={ui.form.moneyOut}
						options={view.moneyOutChoices}
						onChange={(value) => {
							ui.onField("moneyOut", value);
						}}
						error={ui.errors.moneyOut}
					/>
				</div>
				{showPerson && (
					<div data-mov-focus="field:person">
						<SelectField
							id={idOf("person")}
							label={W.personLabel}
							hint={W.personHint}
							value={ui.form.personId}
							options={view.personChoices}
							onChange={(value) => {
								ui.onField("personId", value);
							}}
							error={ui.errors.person}
						/>
					</div>
				)}
				{ui.warnings.length > 0 && (
					<Banner tone="info" title={W.warningsTitle} live>
						{ui.warnings.map((warning) => (
							<p key={warning}>{warning}</p>
						))}
					</Banner>
				)}
				<div class="mov-actions">
					<Button submit busy={ui.saving} label={ui.saving ? W.savingLabel : W.save}>
						{ui.saving ? W.saving : W.save}
					</Button>
					<Button onPress={ui.onCancel} variant="secondary" busy={ui.saving}>
						{W.cancel}
					</Button>
				</div>
			</form>
			{ui.catches !== undefined && <CatchesPanel report={ui.catches} />}
			{saved !== undefined && <RemoveInForm row={saved} ui={ui} />}
		</div>
	);
}

const TRY_ICON: Readonly<Record<MovementTryResult["kind"], IconName>> = {
	empty: "info",
	movement: "check",
	alias: "info",
	none: "question",
};

/** "Try a bank line": paste one line, say which way the money went, and see what the money movements make of it. */
export function TryCard({ ui }: { ui: MovementsUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card mov-try" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{W.tryHeading}</h2>
			<p class="mov-muted">{W.tryIntro}</p>
			<form
				class="mov-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onTry();
				}}
			>
				<TextField label={W.tryLabel} value={ui.tryText} onInput={ui.onTryText} autoComplete="off" verbatim />
				<CheckboxField label={W.tryMoneyIn} checked={ui.tryMoneyIn} onChange={ui.onTryMoneyIn} />
				<div class="mov-actions">
					<Button submit>{W.tryButton}</Button>
				</div>
			</form>
			<div role="status" class="mov-try-result">
				{ui.tryResult !== undefined && (
					<p class="mov-try-words">
						<Icon name={TRY_ICON[ui.tryResult.kind]} />
						{ui.tryResult.text}
					</p>
				)}
			</div>
			<p class="mov-muted">{W.howRead}</p>
		</section>
	);
}

/** What sits in the page under the toolbar while the form is open (below 56rem), or beside the list (from it). */
function editorOf({ view, ui }: { view: MovementsPageView; ui: MovementsUi }) {
	// Keyed on the row, so changing from one row's form to another's (or to a new one) starts a fresh form: the "Saved now" fold is shut again.
	if (ui.editing === undefined) return undefined;
	return <MovementForm key={ui.editing.kind === "edit" ? ui.editing.id : "new"} view={view} ui={ui} />;
}

function ListCard({
	view,
	list,
	ui,
	inPage,
	table,
}: {
	view: MovementsPageView;
	list: MovementsList;
	ui: MovementsUi;
	/** The form is drawn here, in the page, rather than beside the list. */
	inPage: boolean;
	table: boolean;
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card mov-list-card" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-mov-focus="list-heading">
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
						find: { "data-mov-focus": "find" },
						show: { "data-mov-focus": "show" },
						add: { "data-mov-focus": "add" },
					}}
				/>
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
					// With the form open, the empty state's Add would only start it over.
					{...(ui.editing !== undefined
						? {}
						: { add: { label: W.add, onPress: ui.onAdd, attrs: { "data-mov-focus": "add" } } })}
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
					dense
				/>
			)}
		</section>
	);
}

/** Everything the Money movements page is drawn from, so any state can be shown without data. */
export interface MovementsViewProps {
	readonly state: "loading" | "error" | "ready";
	/** Why it couldn't load, in words. */
	readonly message: string;
	/** The list in words; none until it has loaded. */
	readonly view: MovementsPageView | undefined;
	/** The rows to draw (core's page narrowed by "Show") and how the list reads; none until it has loaded. */
	readonly list: MovementsList | undefined;
	/** Only for `/gallery` and tests: draw the table or the compact list at any width. The page reads the width. */
	readonly layout?: "table" | "list";
	readonly ui: MovementsUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function MovementsView({
	state,
	message,
	view,
	list,
	layout,
	ui,
	focus,
	onRetry,
}: MovementsViewProps) {
	const root = useRef<HTMLDivElement>(null);
	const wideScreen = useWideList();
	const table = layout === undefined ? wideScreen : layout === "table";
	/** Focus on the element marked `name`, if it is on the page: itself for the ones that take focus themselves, otherwise the control inside it. */
	const focusOn = (name: string): boolean => {
		const target = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-mov-focus]") ?? []).find(
			(el) => el.dataset["movFocus"] === name,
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
	/** Where the open form's focus goes: its heading beside the list, its first field in the page. */
	const editorTarget = (): string | undefined =>
		ui.editing === undefined ? undefined : table ? "form-heading" : "field:match";
	useLayoutEffect(() => {
		if (focus.seq === 0) return;
		const id = focus.id === "form" ? (editorTarget() ?? "status") : focus.id;
		// A row's own button can be gone (Find or Show has hidden the row while its form was open): the Find field, then the list's heading.
		const fallbacks = /^(edit|remove|keep):/.test(id) ? ["find", "list-heading"] : [];
		[id, ...fallbacks].some(focusOn);
	}, [focus.id, focus.seq]);
	// The list and the form are drawn twice, as a table and as a compact list (and the form moves between panel and page), when the
	// width crosses 56rem: whatever had focus is gone and focus fell to the page. Remember the last marked thing that had focus, and
	// put it back (a row's Remove question or its button, the editor, the Find field), else the list's heading.
	const lastFocus = useRef<string | undefined>(undefined);
	useEffect(() => {
		const el = root.current;
		if (el === null) return;
		const onFocusIn = (event: FocusEvent) => {
			const marked =
				event.target instanceof Element ? event.target.closest<HTMLElement>("[data-mov-focus]") : null;
			lastFocus.current = marked?.dataset["movFocus"];
		};
		el.addEventListener("focusin", onFocusIn);
		return () => {
			el.removeEventListener("focusin", onFocusIn);
		};
	}, []);
	const wasTable = useRef(table);
	useLayoutEffect(() => {
		if (wasTable.current === table) return;
		wasTable.current = table;
		const active = document.activeElement;
		if (active !== null && active !== document.body) return;
		const remembered = lastFocus.current;
		const wanted =
			remembered === "form-heading" || remembered === "field:match" ? editorTarget() : remembered;
		[wanted, editorTarget(), "list-heading"].some((name) => name !== undefined && focusOn(name));
	}, [table]);
	return (
		<div class="mov-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && list !== undefined && (
				<>
					<p class="mov-intro">{W.intro}</p>
					<div tabIndex={-1} role="status" class="mov-notice-box" data-mov-focus="status">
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
export function MovementsBody({ ctrl }: { ctrl: MovementsController }) {
	const state = ctrl.load.value;
	return (
		<MovementsView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ctrl.page()}
			list={ctrl.list()}
			focus={ctrl.focusTarget.value}
			ui={{
				filter: ctrl.filter.value,
				show: ctrl.show.value,
				editing: ctrl.editing.value,
				editingRow: ctrl.editingRow(),
				form: ctrl.form.value,
				errors: ctrl.errors.value,
				warnings: ctrl.warnings(),
				catches: ctrl.catches(),
				saving: ctrl.saving.value,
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
				onEdit: ctrl.openEdit,
				onField: ctrl.setField,
				onSave: () => {
					void ctrl.save();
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
 * Money movements: the admin's list of words that mean a kind of money movement, with a form to add or change one and a look at
 * which recent lines it would catch. Admin only: anyone else gets a plain "not for you" note and nothing of the page; the source is
 * never read for them.
 */
export function MoneyMovementsPage({ role, source }: { role: Role; source: DataSource }) {
	if (role !== "admin") {
		return (
			<div class="route-note">
				<h1 class="page-title">{W.forAdminTitle}</h1>
				<p>{W.forAdminBody}</p>
			</div>
		);
	}
	return <AdminMovements source={source} />;
}

function AdminMovements({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createMovementsController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="mov">
			<h1 class="page-title">{W.title}</h1>
			<MovementsBody ctrl={ctrl} />
			<BorrowPlanner source={source} />
		</div>
	);
}
