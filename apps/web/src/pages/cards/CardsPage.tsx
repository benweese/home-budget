import type { ComponentChild, ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
	CARD_FIELD_ORDER,
	type CardFormField,
	type CardLookupResult,
	type CardRowView,
	type CardsPage as CardsPageView,
} from "@home-budget/core";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { Chip } from "../../components/Chip.tsx";
import { CompactRow, DataList, type ListColumn } from "../../components/DataList.tsx";
import { DateField } from "../../components/DateField.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { Icon, type IconName } from "../../components/Icon.tsx";
import { ListSplit, useWideList } from "../../components/ListSplit.tsx";
import { EmptyState, ListCounts, NoMatch } from "../../components/ListStates.tsx";
import { ListToolbar } from "../../components/ListToolbar.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { SummaryList } from "../../components/SummaryList.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource, Role } from "../../data/data-source.ts";
import {
	createCardsController,
	type CardFormValues,
	type CardsController,
	type Editing,
	type EndingState,
	type FocusTarget,
	type FormErrors,
	type Notice,
	type Show,
} from "./cards-controller.ts";
import type { CardsList } from "./cards-list.ts";
import { CARDS_WORDS as W, sentence } from "./cards-words.ts";

/** Everything the page needs besides the list: what is typed, what is on its way, what to say, and what a press does. */
export interface CardsUi {
	readonly filter: string;
	/** The "Show" choice: all rows, only the ones that need fixing, or only the ended ones. */
	readonly show: Show;
	readonly showEnded: boolean;
	/** The add / change form is open for this, or none. */
	readonly editing: Editing | undefined;
	/** The row the form is open on, worded from the whole table (a search never takes it away), or none for a new card. */
	readonly editingRow: CardRowView | undefined;
	readonly form: CardFormValues;
	readonly errors: FormErrors;
	/** Words from a good form that don't block saving. */
	readonly warnings: readonly string[];
	readonly saving: boolean;
	/** The row whose End box is open, and what is wrong with the day typed in it. */
	readonly ending: EndingState | undefined;
	readonly endError: string | undefined;
	/** The row whose end is on its way. */
	readonly endingNow: string | undefined;
	/** The row asking "Remove?" before it goes through. */
	readonly confirmingRemove: string | undefined;
	/** The row whose removal is on its way. */
	readonly removing: string | undefined;
	readonly notice: Notice | undefined;
	/** The list couldn't be read again after a write: what shows may be out of date. */
	readonly stale: boolean;
	readonly lookText: string;
	readonly lookDay: string;
	readonly lookMoneyIn: boolean;
	readonly lookResult: CardLookupResult | undefined;
	readonly onFilter: (value: string) => void;
	readonly onShow: (value: Show) => void;
	/** "Show the ones that need fixing": narrows the list; focus goes to the Show choice. */
	readonly onShowProblems: () => void;
	/** "Clear the search": every row again; focus goes to the Find field. */
	readonly onClearSearch: () => void;
	/** "Show all": every row (the search stays); focus goes to the Show choice. */
	readonly onShowAll: () => void;
	/** A link in the error summary: focus goes to that field. */
	readonly onGoToField: (field: CardFormField) => void;
	readonly onShowEnded: (value: boolean) => void;
	readonly onAdd: () => void;
	readonly onEdit: (id: string) => void;
	readonly onField: <K extends keyof CardFormValues>(field: K, value: CardFormValues[K]) => void;
	readonly onSave: () => void;
	readonly onCancel: () => void;
	readonly onOpenEnd: (id: string) => void;
	readonly onEndDay: (day: string) => void;
	readonly onConfirmEnd: () => void;
	readonly onClearEnd: () => void;
	readonly onCancelEnd: () => void;
	readonly onAskRemove: (id: string) => void;
	readonly onCancelRemove: (id: string) => void;
	readonly onRemove: (id: string) => void;
	readonly onLookText: (value: string) => void;
	readonly onLookDay: (value: string) => void;
	readonly onLookMoneyIn: (value: boolean) => void;
	readonly onLook: () => void;
	readonly onClearLook: () => void;
	readonly onRefresh: () => void;
}

const NOTICE_TONE: Readonly<Record<Notice["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	ended: "good",
	removed: "good",
	refused: "caution",
	gone: "caution",
	problem: "bad",
};

/** What the status box says about the last press. The box exists before its words, so they are announced. */
function NoticeBanner({ notice }: { notice: Notice }) {
	const tone = NOTICE_TONE[notice.kind];
	if (tone === undefined) return <p class="crd-working">{notice.title}</p>;
	return (
		<Banner tone={tone} title={notice.title}>
			{notice.lines.map((line) => (
				<p key={line}>{line}</p>
			))}
		</Banner>
	);
}

/** "Owner · Status · Days": line 2 of a compact row, and what the table's middle columns say. */
const factsOf = (row: CardRowView): string => `${row.ownerLabel} · ${row.statusText} · ${row.daysText}`;

/** The row's status in words: which row the form is open on, Needs fixing. Empty for a plain row. */
function chipsOf(row: CardRowView, ui: CardsUi): ComponentChild[] {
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
function RowProblems({ row }: { row: CardRowView }) {
	if (row.problems.length === 0) return null;
	return (
		<ul class="crd-problems">
			{row.problems.map((problem) => (
				<li key={problem}>{sentence(problem)}</li>
			))}
		</ul>
	);
}

/** The row's Edit button, named for the card and its days. It is the row's one button: End and Remove are in the form it opens. */
function EditButton({ row, ui }: { row: CardRowView; ui: CardsUi }) {
	return (
		<span data-crd-focus={`edit:${row.id}`}>
			<Button
				onPress={() => {
					ui.onEdit(row.id);
				}}
				variant="secondary"
				label={W.editLabel(row.title, row.daysText)}
			>
				{W.edit}
			</Button>
		</span>
	);
}

/** The table's columns (from 56rem): the card alone is the row's header (a header is read with every cell); the last holds Edit. */
function columnsFor(ui: CardsUi): readonly ListColumn<CardRowView>[] {
	return [
		{
			id: "card",
			header: W.cardTerm,
			rowHeader: true,
			cell: (row) => <span class="crd-card">{row.title}</span>,
		},
		{ id: "owner", header: W.ownerTerm, cell: (row) => row.ownerLabel },
		{
			id: "status",
			header: W.statusTerm,
			cell: (row) => {
				const chips = chipsOf(row, ui);
				return (
					<>
						<span class="crd-status">{row.statusText}</span>
						{chips.length > 0 && <span class="crd-chips">{chips}</span>}
						<RowProblems row={row} />
					</>
				);
			},
		},
		{ id: "days", header: W.daysTerm, cell: (row) => row.daysText },
		{ id: "notes", header: W.notesTerm, cell: (row) => row.notes },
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
 * One compact row (below 56rem): the card with its Edit button on the same line, then Owner · Status · Days, and chips (and why, for a
 * row that needs fixing). The notes, End and Remove are in the form Edit opens.
 */
function compactRow(row: CardRowView, ui: CardsUi) {
	const chips = chipsOf(row, ui);
	return (
		<CompactRow
			title={row.title}
			facts={factsOf(row)}
			{...(chips.length > 0 ? { chips } : {})}
			trailing={<EditButton row={row} ui={ui} />}
		>
			<RowProblems row={row} />
		</CompactRow>
	);
}

/** The End box of one row: the last day, and a way to take the last day away. It sits in the open form's "End or remove" section. */
function EndBox({ row, ending, ui }: { row: CardRowView; ending: EndingState; ui: CardsUi }) {
	const working = ui.endingNow === row.id;
	return (
		<div class="crd-end" role="group" aria-label={W.endGroup(row.title)}>
			<form
				class="crd-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onConfirmEnd();
				}}
			>
				<div data-crd-focus={`endday:${row.id}`}>
					<DateField
						label={W.endDayLabel}
						hint={W.endDayHint}
						value={ending.day}
						onInput={ui.onEndDay}
						error={ui.endError}
					/>
				</div>
				<div class="crd-actions">
					<Button submit busy={working} label={working ? W.endingLabel : W.endConfirm}>
						{working ? W.ending : W.endConfirm}
					</Button>
					{row.hasLastDay && (
						<Button onPress={ui.onClearEnd} variant="secondary" busy={working}>
							{W.endClear}
						</Button>
					)}
					<Button onPress={ui.onCancelEnd} variant="secondary" busy={working}>
						{W.endCancel}
					</Button>
				</div>
				{row.hasLastDay && <p class="crd-muted">{W.endClearHint}</p>}
			</form>
		</div>
	);
}

/** The two-step Remove question. Focus lands on the safe answer. */
function RemoveQuestion({ row, ui }: { row: CardRowView; ui: CardsUi }) {
	return (
		<div class="crd-confirm" role="group" aria-label={W.removeGroup(row.title)}>
			<p>{W.removeQuestion(row.title)}</p>
			<div class="crd-actions">
				<Button
					onPress={() => {
						ui.onRemove(row.id);
					}}
					variant="primary"
				>
					{W.yesRemove}
				</Button>
				<span data-crd-focus={`keep:${row.id}`}>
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

/**
 * End and Remove for the card whose form is open (they left the rows so a row is one line and one Edit button). End opens its own box
 * for a last day; Remove asks first. Both sit outside the `<form>`: their day field and buttons are not part of Save.
 */
function MoreActions({ row, ui, level }: { row: CardRowView; ui: CardsUi; level: 3 | 4 }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const asking = ui.confirmingRemove === row.id;
	const ending = ui.ending?.id === row.id ? ui.ending : undefined;
	const Title = level === 3 ? "h3" : "h4";
	return (
		<section class="crd-more" aria-labelledby={labelledBy}>
			<Title id={titleId}>{W.moreHeading}</Title>
			<p class="crd-muted">{W.moreHint}</p>
			<div class="crd-actions">
				<span data-crd-focus={`end:${row.id}`}>
					<Button
						onPress={() => {
							ui.onOpenEnd(row.id);
						}}
						variant="secondary"
						label={W.endLabel(row.title, row.daysText)}
					>
						{W.end}
					</Button>
				</span>
				<span data-crd-focus={`remove:${row.id}`}>
					<Button
						onPress={() => {
							ui.onAskRemove(row.id);
						}}
						variant="secondary"
						busy={ui.removing === row.id}
						label={W.removeLabel(row.title, row.daysText)}
					>
						{W.remove}
					</Button>
				</span>
			</div>
			{asking && <RemoveQuestion row={row} ui={ui} />}
			{ending !== undefined && <EndBox row={row} ending={ending} ui={ui} />}
		</section>
	);
}

/** What the row says now (before any typing), as a summary list under a fold: the form below it is the change. */
function SavedNow({ row }: { row: CardRowView }) {
	return (
		<details class="crd-saved">
			<summary>{W.savedNow}</summary>
			<SummaryList
				items={[
					{ term: W.cardTerm, value: row.title },
					{ term: W.ownerTerm, value: row.ownerLabel },
					{ term: W.statusTerm, value: row.statusText },
					{ term: W.daysTerm, value: row.daysText },
					...(row.notes === "" ? [] : [{ term: W.notesTerm, value: row.notes }]),
				]}
			/>
		</details>
	);
}

/**
 * A heading at the level the editor sits at: beside or under the list (from 56rem) its heading is a level 3 under the list's level 2;
 * covering the list (a phone) the list's heading is not in the page, so the editor's is a level 2 and what is under it steps down from it.
 */
function Heading({
	level,
	children,
	...rest
}: {
	level: 2 | 3;
	children: ComponentChildren;
	id?: string;
	class?: string;
	tabIndex?: number;
	"data-crd-focus"?: string;
}) {
	return level === 2 ? <h2 {...rest}>{children}</h2> : <h3 {...rest}>{children}</h3>;
}

/** The form's fields in the order it shows them: the error summary lists mistakes in this order. */
const ERROR_ORDER: readonly CardFormField[] = CARD_FIELD_ORDER;

/** The add / change form. `covering`: it takes the whole screen in place of the list (a phone), so it starts with a Back button. */
function CardForm({ view, ui, covering }: { view: CardsPageView; ui: CardsUi; covering: boolean }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const adding = ui.editing?.kind !== "edit";
	const saved = ui.editingRow;
	const top = covering ? 2 : 3;
	const under = covering ? 3 : 4;
	const base = useId();
	const idOf = (name: CardFormField): string => `${base}-${name}`;
	const mistakes = ERROR_ORDER.flatMap((name) => {
		const message = ui.errors[name];
		return message === undefined ? [] : [{ key: name, fieldId: idOf(name), message }];
	});
	return (
		<div class="crd-editor">
			<form
				class="crd-form"
				aria-labelledby={labelledBy}
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSave();
				}}
			>
				{covering && (
					<Button onPress={ui.onCancel} variant="secondary" busy={ui.saving}>
						{W.back}
					</Button>
				)}
				<Heading level={top} id={titleId} tabIndex={-1} data-crd-focus="form-heading">
					{adding ? W.formAddHeading : W.formEditHeading}
				</Heading>
				{saved !== undefined && <SavedNow row={saved} />}
				<ErrorSummary
					items={mistakes}
					onPick={(key) => {
						const name = ERROR_ORDER.find((field) => field === key);
						if (name !== undefined) ui.onGoToField(name);
					}}
					focusAttrs={{ "data-crd-focus": "summary" }}
					level={under}
				/>
				<div data-crd-focus="field:last4">
					<TextField
						id={idOf("last4")}
						label={W.last4Label}
						hint={W.last4Hint}
						value={ui.form.last4}
						onInput={(value) => {
							ui.onField("last4", value);
						}}
						inputMode="numeric"
						autoComplete="off"
						maxLength={4}
						error={ui.errors.last4}
					/>
				</div>
				<div data-crd-focus="field:owner">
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
				<div data-crd-focus="field:from">
					<DateField
						id={idOf("from")}
						label={W.fromLabel}
						hint={W.fromHint}
						value={ui.form.from}
						onInput={(value) => {
							ui.onField("from", value);
						}}
						error={ui.errors.from}
					/>
				</div>
				<div data-crd-focus="field:to">
					<DateField
						id={idOf("to")}
						label={W.toLabel}
						hint={W.toHint}
						value={ui.form.to}
						onInput={(value) => {
							ui.onField("to", value);
						}}
						error={ui.errors.to}
					/>
				</div>
				<div data-crd-focus="field:notes">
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
				<div class="crd-actions">
					<Button submit busy={ui.saving} label={ui.saving ? W.savingLabel : W.save}>
						{ui.saving ? W.saving : W.save}
					</Button>
					<Button onPress={ui.onCancel} variant="secondary" busy={ui.saving}>
						{W.cancel}
					</Button>
				</div>
			</form>
			{saved !== undefined && <MoreActions row={saved} ui={ui} level={under} />}
		</div>
	);
}

const LOOK_ICON: Readonly<Record<CardLookupResult["kind"], IconName>> = {
	empty: "info",
	badDay: "alert",
	read: "check",
};

function LookResult({ result }: { result: CardLookupResult }) {
	return (
		<>
			<p class="crd-look-words">
				<Icon name={LOOK_ICON[result.kind]} />
				{result.text}
			</p>
			{result.kind === "read" && (
				<dl class="crd-facts">
					<div>
						<dt>{W.lookCard}</dt>
						<dd>{result.cardText}</dd>
					</div>
					<div>
						<dt>{W.lookOwner}</dt>
						<dd>{result.ownerLabel}</dd>
					</div>
					<div>
						<dt>{W.lookDay}</dt>
						<dd>{result.dayText}</dd>
					</div>
					<div>
						<dt>{W.lookRule}</dt>
						<dd>{result.ruleText}</dd>
					</div>
				</dl>
			)}
		</>
	);
}

/** "Check who a bank line belongs to": paste one line, an optional day and which way the money went. The line is only read, never kept. */
export function LookupCard({ ui }: { ui: CardsUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card crd-look" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{W.lookHeading}</h2>
			<p class="crd-muted">{W.lookIntro}</p>
			<form
				class="crd-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onLook();
				}}
			>
				<div data-crd-focus="look">
					<TextField
						label={W.lookLabel}
						value={ui.lookText}
						onInput={ui.onLookText}
						autoComplete="off"
						verbatim
					/>
				</div>
				<DateField label={W.lookDayLabel} hint={W.lookDayHint} value={ui.lookDay} onInput={ui.onLookDay} />
				<CheckboxField label={W.lookMoneyIn} checked={ui.lookMoneyIn} onChange={ui.onLookMoneyIn} />
				<div class="crd-actions">
					<Button submit>{W.lookButton}</Button>
					<Button onPress={ui.onClearLook} variant="secondary">
						{W.lookClear}
					</Button>
				</div>
			</form>
			<div role="status" class="crd-look-result" aria-label={W.lookResultLabel}>
				{ui.lookResult !== undefined && <LookResult result={ui.lookResult} />}
			</div>
		</section>
	);
}

function ListCard({
	view,
	list,
	ui,
	table,
}: {
	view: CardsPageView;
	list: CardsList;
	ui: CardsUi;
	table: boolean;
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	// With the form open, the empty state's Add would only start it over.
	const formOpen = ui.editing !== undefined;
	return (
		<section class="card crd-list-card" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-crd-focus="list-heading">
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
						find: { "data-crd-focus": "find" },
						show: { "data-crd-focus": "show" },
						add: { "data-crd-focus": "add" },
					}}
				/>
			)}
			{view.endedCount > 0 && (
				<CheckboxField
					label={W.showEnded}
					checked={ui.showEnded}
					onChange={ui.onShowEnded}
					{...(view.endedText === "" ? {} : { hint: view.endedText })}
				/>
			)}
			{ui.stale && (
				<Banner tone="caution" title={W.staleTitle}>
					<p>{W.staleBody}</p>
					<Button onPress={ui.onRefresh}>{W.tryAgain}</Button>
				</Banner>
			)}
			{list.kind === "empty" && (
				<EmptyState
					title={W.emptyTitle}
					{...(formOpen
						? {}
						: { add: { label: W.add, onPress: ui.onAdd, attrs: { "data-crd-focus": "add" } } })}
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
			{list.kind === "none-ended" && (
				<NoMatch
					text={list.searching ? W.noneEndedMatching : W.noneEnded}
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

/** Everything the Cards page is drawn from, so any state can be shown without data. */
export interface CardsViewProps {
	readonly state: "loading" | "error" | "ready";
	/** Why it couldn't load, in words. */
	readonly message: string;
	/** The list in words; none until it has loaded. */
	readonly view: CardsPageView | undefined;
	/** The rows to draw (core's page narrowed by "Show") and how the list reads; none until it has loaded. */
	readonly list: CardsList | undefined;
	/** Only for `/gallery` and tests: draw the table or the compact list at any width. The page reads the width. */
	readonly layout?: "table" | "list";
	readonly ui: CardsUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The focus targets that are themselves the element to focus (the others are a wrapper around the control). */
const OWN_FOCUS: ReadonlySet<string> = new Set(["status", "summary", "form-heading", "list-heading"]);

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function CardsView({ state, message, view, list, layout, ui, focus, onRetry }: CardsViewProps) {
	const root = useRef<HTMLDivElement>(null);
	const wideScreen = useWideList();
	const table = layout === undefined ? wideScreen : layout === "table";
	/** On a phone an open form covers the list (a Back button at the top, the form under it); beside the list from 56rem. */
	const covered = !table && ui.editing !== undefined;
	/** Focus on the element marked `name`, if it is on the page: itself for the ones that take focus themselves, otherwise the control inside it. */
	const focusOn = (name: string): boolean => {
		const target = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-crd-focus]") ?? []).find(
			(el) => el.dataset["crdFocus"] === name,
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
	useLayoutEffect(() => {
		if (focus.seq === 0) return;
		const id = focus.id === "form" ? "form-heading" : focus.id;
		// A row's own button can be gone (Find or Show has hidden the row while its form was open): the Find field, then the list's heading.
		const fallbacks = /^(edit|end|remove|keep|endday):/.test(id) ? ["find", "list-heading"] : [];
		[id, ...fallbacks].some(focusOn);
	}, [focus.id, focus.seq]);
	// The form is in two places in the DOM (beside the list, or in its place): when the width crosses 56rem with focus inside it, focus
	// fell to the page, so it goes back to the form's heading.
	const wasTable = useRef(table);
	useLayoutEffect(() => {
		if (wasTable.current === table) return;
		wasTable.current = table;
		const active = document.activeElement;
		const lost =
			active === null ||
			active === document.body ||
			(typeof active.checkVisibility === "function" && !active.checkVisibility());
		if (ui.editing !== undefined && lost) focusOn("form-heading");
	}, [table]);
	return (
		<div class="crd-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && list !== undefined && (
				<>
					<div tabIndex={-1} role="status" class="crd-notice-box" data-crd-focus="status">
						{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
					</div>
					{covered && (
						<div class="hb-panel crd-cover">
							<CardForm key={editorKey(ui)} view={view} ui={ui} covering />
						</div>
					)}
					{/* While the form covers the list the list and the look-up are only hidden, so what was typed in Find and the look-up stays. */}
					<div class="crd-main" hidden={covered}>
						<p class="crd-intro">{W.intro}</p>
						<ListSplit
							panel={
								table && ui.editing !== undefined ? (
									<CardForm key={editorKey(ui)} view={view} ui={ui} covering={false} />
								) : undefined
							}
						>
							<ListCard view={view} list={list} ui={ui} table={table} />
						</ListSplit>
						<LookupCard ui={ui} />
					</div>
				</>
			)}
		</div>
	);
}

/** Keyed on the card, so changing from one card's form to another's (or to a new card) starts a fresh form: the "Saved now" fold is shut again. */
const editorKey = (ui: CardsUi): string => (ui.editing?.kind === "edit" ? ui.editing.id : "new");

/** The view wired to the page's controller. */
export function CardsBody({ ctrl }: { ctrl: CardsController }) {
	const state = ctrl.load.value;
	return (
		<CardsView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ctrl.page()}
			list={ctrl.list()}
			focus={ctrl.focusTarget.value}
			ui={{
				filter: ctrl.filter.value,
				show: ctrl.show.value,
				showEnded: ctrl.showEnded.value,
				editing: ctrl.editing.value,
				editingRow: ctrl.editingRow(),
				form: ctrl.form.value,
				errors: ctrl.errors.value,
				warnings: ctrl.warnings(),
				saving: ctrl.saving.value,
				ending: ctrl.ending.value,
				endError: ctrl.endError.value,
				endingNow: ctrl.endingNow.value,
				confirmingRemove: ctrl.confirmingRemove.value,
				removing: ctrl.removing.value,
				notice: ctrl.notice.value,
				stale: ctrl.staleList.value,
				lookText: ctrl.lookText.value,
				lookDay: ctrl.lookDay.value,
				lookMoneyIn: ctrl.lookMoneyIn.value,
				lookResult: ctrl.lookResult(),
				onFilter: ctrl.setFilter,
				onShow: ctrl.setShow,
				onShowProblems: ctrl.showProblems,
				onClearSearch: ctrl.clearSearch,
				onShowAll: ctrl.showAll,
				onGoToField: ctrl.goToField,
				onShowEnded: ctrl.setShowEnded,
				onAdd: ctrl.openAdd,
				onEdit: ctrl.openEdit,
				onField: ctrl.setField,
				onSave: () => {
					void ctrl.save();
				},
				onCancel: ctrl.cancel,
				onOpenEnd: ctrl.openEnd,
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
				onLookText: ctrl.setLookText,
				onLookDay: ctrl.setLookDay,
				onLookMoneyIn: ctrl.setLookMoneyIn,
				onLook: ctrl.lookUp,
				onClearLook: ctrl.clearLook,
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
 * Cards: the admin's list of "last four digits of a card, who it belongs to, from which day to which day", with a form to add or
 * change one, an End box, and a box to check who a pasted bank line belongs to. Admin only: anyone else gets a plain "not for you"
 * note and nothing of the page; the source is never read for them.
 */
export function CardsPage({ role, source }: { role: Role; source: DataSource }) {
	if (role !== "admin") {
		return (
			<div class="route-note">
				<h1 class="page-title">{W.forAdminTitle}</h1>
				<p>{W.forAdminBody}</p>
			</div>
		);
	}
	return <AdminCards source={source} />;
}

function AdminCards({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createCardsController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="crd">
			<h1 class="page-title">{W.title}</h1>
			<CardsBody ctrl={ctrl} />
		</div>
	);
}
