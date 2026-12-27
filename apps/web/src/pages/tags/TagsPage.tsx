import type { ComponentChild, ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
	TAG_FIELD_ORDER,
	TAG_NAME_MAX,
	type TagFormField,
	type TagRowView,
	type TagsPage as TagsPageView,
} from "@home-budget/core";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { Chip } from "../../components/Chip.tsx";
import { CompactRow, DataList, type ListColumn } from "../../components/DataList.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { ListSplit, useWideList } from "../../components/ListSplit.tsx";
import { EmptyState, ListCounts, NoMatch } from "../../components/ListStates.tsx";
import { ListToolbar } from "../../components/ListToolbar.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource, Role } from "../../data/data-source.ts";
import {
	createTagsController,
	type Editing,
	type FocusTarget,
	type FormErrors,
	type Notice,
	type Show,
	type TagFormValues,
	type TagsController,
} from "./tags-controller.ts";
import { TAGS_WORDS as W, sentence } from "./tags-words.ts";

/** Everything the page needs besides the list: what is typed, what is on its way, what to say, and what a press does. */
export interface TagsUi {
	readonly filter: string;
	/** The "Show" choice: the tags on the list, only the ones that need fixing, or only the archived ones. */
	readonly show: Show;
	/** The add / change form is open for this, or none. */
	readonly editing: Editing | undefined;
	/** The row the form is open on, worded from the whole list (a search never takes it away), or none for a new tag. */
	readonly editingRow: TagRowView | undefined;
	readonly form: TagFormValues;
	readonly errors: FormErrors;
	readonly saving: boolean;
	/** The row asking "Archive?" before it goes through. */
	readonly confirmingArchive: string | undefined;
	/** The row whose archive or restore is on its way. */
	readonly changing: string | undefined;
	readonly notice: Notice | undefined;
	/** The list couldn't be read again after a write: what shows may be out of date. */
	readonly stale: boolean;
	readonly onFilter: (value: string) => void;
	readonly onShow: (value: Show) => void;
	/** "Show the ones that need fixing": narrows the list; focus goes to the Show choice. */
	readonly onShowProblems: () => void;
	/** "Clear the search": every row again; focus goes to the Find field. */
	readonly onClearSearch: () => void;
	/** "Show all": every row (the search stays); focus goes to the Show choice. */
	readonly onShowAll: () => void;
	/** "Show archived tags" (every tag is archived): focus goes to the Show choice. */
	readonly onShowArchived: () => void;
	/** A link in the error summary: focus goes to that field. */
	readonly onGoToField: (field: TagFormField) => void;
	readonly onAdd: () => void;
	/** "Add to the tag list" on an unknown word: the form opens with its name filled in. */
	readonly onAddFor: (name: string) => void;
	readonly onEdit: (id: string) => void;
	readonly onField: <K extends keyof TagFormValues>(field: K, value: TagFormValues[K]) => void;
	readonly onSave: () => void;
	readonly onCancel: () => void;
	readonly onAskArchive: (id: string) => void;
	readonly onCancelArchive: (id: string) => void;
	readonly onArchive: (id: string) => void;
	readonly onRestore: (id: string) => void;
	readonly onRefresh: () => void;
}

const NOTICE_TONE: Readonly<Record<Notice["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	archived: "good",
	refused: "caution",
	gone: "caution",
	problem: "bad",
};

/** What the status box says about the last press. The box exists before its words, so they are announced. */
function NoticeBanner({ notice }: { notice: Notice }) {
	const tone = NOTICE_TONE[notice.kind];
	if (tone === undefined) return <p class="tg-working">{notice.title}</p>;
	return (
		<Banner tone={tone} title={notice.title}>
			{notice.lines.map((line) => (
				<p key={line}>{line}</p>
			))}
		</Banner>
	);
}

/** "Label · Status": line 2 of a compact row, and what the table's middle columns say. */
const factsOf = (row: TagRowView): string => `${row.label} · ${row.statusText}`;

/** The row's status in words: which row the form is open on, Needs fixing. Empty for a plain row. */
function chipsOf(row: TagRowView, ui: TagsUi): ComponentChild[] {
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
function RowProblems({ row }: { row: TagRowView }) {
	if (row.problems.length === 0) return null;
	return (
		<ul class="tg-problems">
			{row.problems.map((problem) => (
				<li key={problem}>{sentence(problem)}</li>
			))}
		</ul>
	);
}

/** The row's Edit button, named for the tag. It is the row's one button: Archive and Restore are in the form it opens. */
function EditButton({ row, ui }: { row: TagRowView; ui: TagsUi }) {
	return (
		<span data-tg-focus={`edit:${row.id}`}>
			<Button
				onPress={() => {
					ui.onEdit(row.id);
				}}
				variant="secondary"
				label={W.editLabel(row.title)}
			>
				{W.edit}
			</Button>
		</span>
	);
}

/** The table's columns (from 56rem): the tag alone is the row's header (a header is read with every cell); the last holds Edit. */
function columnsFor(ui: TagsUi): readonly ListColumn<TagRowView>[] {
	return [
		{ id: "tag", header: W.tagTerm, rowHeader: true, cell: (row) => <span class="tg-tag">{row.title}</span> },
		{ id: "label", header: W.labelTerm, cell: (row) => row.label },
		{
			id: "status",
			header: W.statusTerm,
			cell: (row) => {
				const chips = chipsOf(row, ui);
				return (
					<>
						<span class="tg-status">{row.statusText}</span>
						{chips.length > 0 && <span class="tg-chips">{chips}</span>}
						<RowProblems row={row} />
					</>
				);
			},
		},
		{ id: "note", header: W.noteTerm, cell: (row) => row.note },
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

/** One compact row (below 56rem): the tag with its Edit button on the same line, then Label · Status, chips, and the note. */
function compactRow(row: TagRowView, ui: TagsUi) {
	const chips = chipsOf(row, ui);
	return (
		<CompactRow
			title={row.title}
			facts={factsOf(row)}
			{...(chips.length > 0 ? { chips } : {})}
			trailing={<EditButton row={row} ui={ui} />}
		>
			{row.note !== "" && <p class="tg-muted">{row.note}</p>}
			<RowProblems row={row} />
		</CompactRow>
	);
}

/** The two-step Archive question. Focus lands on the safe answer. */
function ArchiveQuestion({ row, ui }: { row: TagRowView; ui: TagsUi }) {
	return (
		<div class="tg-confirm" role="group" aria-label={W.archiveGroup(row.title)}>
			<p>{W.archiveQuestion(row.title)}</p>
			<div class="tg-actions">
				<Button
					onPress={() => {
						ui.onArchive(row.id);
					}}
					variant="primary"
				>
					{W.yesArchive}
				</Button>
				<span data-tg-focus={`keep:${row.id}`}>
					<Button
						onPress={() => {
							ui.onCancelArchive(row.id);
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
 * Archive and Restore for the tag whose form is open (they left the rows so a row is one line and one Edit button). Archive asks first;
 * Restore is one press (nothing is lost either way). Both sit outside the `<form>`: they are not part of Save.
 */
function MoreActions({ row, ui, level }: { row: TagRowView; ui: TagsUi; level: 3 | 4 }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const archived = row.status === "archived";
	const asking = ui.confirmingArchive === row.id;
	const busy = ui.changing === row.id;
	const Title = level === 3 ? "h3" : "h4";
	return (
		<section class="tg-more" aria-labelledby={labelledBy}>
			<Title id={titleId}>{W.moreHeading}</Title>
			<p class="tg-muted">{archived ? W.moreHintArchived : W.moreHintListed}</p>
			<div class="tg-actions">
				{archived ? (
					<span data-tg-focus={`archive:${row.id}`}>
						<Button
							onPress={() => {
								ui.onRestore(row.id);
							}}
							variant="secondary"
							busy={busy}
							label={W.restoreLabel(row.title)}
						>
							{W.restore}
						</Button>
					</span>
				) : (
					<span data-tg-focus={`archive:${row.id}`}>
						<Button
							onPress={() => {
								ui.onAskArchive(row.id);
							}}
							variant="secondary"
							busy={busy}
							label={W.archiveLabel(row.title)}
						>
							{W.archive}
						</Button>
					</span>
				)}
			</div>
			{asking && !archived && <ArchiveQuestion row={row} ui={ui} />}
		</section>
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
	"data-tg-focus"?: string;
}) {
	return level === 2 ? <h2 {...rest}>{children}</h2> : <h3 {...rest}>{children}</h3>;
}

/** The add / change form. `covering`: it takes the whole screen in place of the list (a phone), so it starts with a Back button. */
function TagForm({ ui, covering }: { ui: TagsUi; covering: boolean }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const adding = ui.editing?.kind !== "edit";
	const saved = ui.editingRow;
	const top = covering ? 2 : 3;
	const under = covering ? 3 : 4;
	const base = useId();
	const idOf = (name: TagFormField): string => `${base}-${name}`;
	const mistakes = TAG_FIELD_ORDER.flatMap((name) => {
		const message = ui.errors[name];
		return message === undefined ? [] : [{ key: name, fieldId: idOf(name), message }];
	});
	return (
		<div class="tg-editor">
			<form
				class="tg-form"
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
				<Heading level={top} id={titleId} tabIndex={-1} data-tg-focus="form-heading">
					{adding ? W.formAddHeading : W.formEditHeading}
				</Heading>
				<ErrorSummary
					items={mistakes}
					onPick={(key) => {
						const name = TAG_FIELD_ORDER.find((field) => field === key);
						if (name !== undefined) ui.onGoToField(name);
					}}
					focusAttrs={{ "data-tg-focus": "summary" }}
					level={under}
				/>
				<div data-tg-focus="field:name">
					<TextField
						id={idOf("name")}
						label={W.nameLabel}
						hint={adding ? W.nameHint : W.nameFixedHint}
						value={ui.form.name}
						onInput={(value) => {
							ui.onField("name", value);
						}}
						autoComplete="off"
						verbatim
						maxLength={TAG_NAME_MAX + 1}
						readOnly={!adding}
						error={ui.errors.name}
					/>
				</div>
				<div data-tg-focus="field:label">
					<TextField
						id={idOf("label")}
						label={W.labelLabel}
						hint={W.labelHint}
						value={ui.form.label}
						onInput={(value) => {
							ui.onField("label", value);
						}}
						autoComplete="off"
						error={ui.errors.label}
					/>
				</div>
				<div data-tg-focus="field:note">
					<TextField
						id={idOf("note")}
						label={W.noteLabel}
						hint={W.noteHint}
						value={ui.form.note}
						onInput={(value) => {
							ui.onField("note", value);
						}}
						autoComplete="off"
						error={ui.errors.note}
					/>
				</div>
				<div class="tg-actions">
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

/** "Used in notes, not on the list": the unknown words, each with the one button that adds it. Nothing is drawn when there are none. */
export function UnlistedCard({ view, ui }: { view: TagsPageView; ui: TagsUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	if (view.unlisted.length === 0) return null;
	return (
		<section class="card tg-unlisted" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{W.unlistedHeading}</h2>
			<p class="tg-muted">{W.unlistedIntro}</p>
			<ul class="tg-unlisted-list" aria-label={W.unlistedListLabel}>
				{view.unlisted.map((word) => (
					<li key={word.name}>
						<span class="tg-unlisted-words">
							<strong class="tg-tag">{word.title}</strong> <span class="tg-muted">{word.usedText}</span>
						</span>
						<span data-tg-focus={`unlisted:${word.name}`}>
							<Button
								onPress={() => {
									ui.onAddFor(word.name);
								}}
								variant="secondary"
								label={word.addLabel}
							>
								{W.unlistedAdd}
							</Button>
						</span>
					</li>
				))}
			</ul>
		</section>
	);
}

function ListCard({ view, ui, table }: { view: TagsPageView; ui: TagsUi; table: boolean }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	// With the form open, the empty state's Add would only start it over.
	const formOpen = ui.editing !== undefined;
	return (
		<section class="card tg-list-card" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-tg-focus="list-heading">
				{W.listHeading}
			</h2>
			<ListCounts
				countText={view.countText}
				problemText={view.problemText}
				{...(ui.show === "all" && view.problemText !== ""
					? { problems: { label: W.showProblems, onPress: ui.onShowProblems } }
					: {})}
			/>
			{view.kind !== "empty" && (
				<ListToolbar
					findLabel={W.filterLabel}
					find={ui.filter}
					onFind={ui.onFilter}
					show={{
						legend: W.showLegend,
						options: [
							{ value: "all", label: W.showAll },
							{ value: "fixing", label: W.showFixing },
							...(view.archivedCount > 0 || ui.show === "archived"
								? [{ value: "archived" as const, label: W.showArchivedChoice }]
								: []),
						],
						value: ui.show,
						onChange: ui.onShow,
					}}
					addLabel={W.add}
					onAdd={ui.onAdd}
					attrs={{
						find: { "data-tg-focus": "find" },
						show: { "data-tg-focus": "show" },
						add: { "data-tg-focus": "add" },
					}}
				/>
			)}
			{ui.stale && (
				<Banner tone="caution" title={W.staleTitle}>
					<p>{W.staleBody}</p>
					<Button onPress={ui.onRefresh}>{W.tryAgain}</Button>
				</Banner>
			)}
			{view.kind === "empty" && (
				<EmptyState
					title={W.emptyTitle}
					{...(formOpen
						? {}
						: { add: { label: W.add, onPress: ui.onAdd, attrs: { "data-tg-focus": "add" } } })}
				>
					{W.emptyBody}
				</EmptyState>
			)}
			{view.kind === "no-match" && (
				<NoMatch text={W.noneShown} clearLabel={W.clearFilter} onClear={ui.onClearSearch} />
			)}
			{view.kind === "none-fixing" && (
				<NoMatch
					text={view.searching ? W.noneFixingMatching : W.noneFixing}
					clearLabel={view.searching ? W.showAllMatching : W.showAllButton}
					onClear={ui.onShowAll}
				/>
			)}
			{view.kind === "none-archived" && (
				<NoMatch
					text={view.searching ? W.noneArchivedMatching : W.noneArchived}
					clearLabel={view.searching ? W.showAllMatching : W.showAllButton}
					onClear={ui.onShowAll}
				/>
			)}
			{view.kind === "all-archived" && (
				<NoMatch text={W.allArchived} clearLabel={W.showArchivedButton} onClear={ui.onShowArchived} />
			)}
			{view.rows.length > 0 && (
				<DataList
					rows={view.rows}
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

/** Everything the Tags page is drawn from, so any state can be shown without data. */
export interface TagsViewProps {
	readonly state: "loading" | "error" | "ready";
	/** Why it couldn't load, in words. */
	readonly message: string;
	/** The list in words; none until it has loaded. */
	readonly view: TagsPageView | undefined;
	/** Only for `/gallery` and tests: draw the table or the compact list at any width. The page reads the width. */
	readonly layout?: "table" | "list";
	readonly ui: TagsUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The focus targets that are themselves the element to focus (the others are a wrapper around the control). */
const OWN_FOCUS: ReadonlySet<string> = new Set(["status", "summary", "form-heading", "list-heading"]);

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function TagsView({ state, message, view, layout, ui, focus, onRetry }: TagsViewProps) {
	const root = useRef<HTMLDivElement>(null);
	const wideScreen = useWideList();
	const table = layout === undefined ? wideScreen : layout === "table";
	/** On a phone an open form covers the list (a Back button at the top, the form under it); beside the list from 56rem. */
	const covered = !table && ui.editing !== undefined;
	/** Focus on the element marked `name`, if it is on the page: itself for the ones that take focus themselves, otherwise the control inside it. */
	const focusOn = (name: string): boolean => {
		const target = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-tg-focus]") ?? []).find(
			(el) => el.dataset["tgFocus"] === name,
		);
		if (target === undefined) return false;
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
		const fallbacks = /^(edit|archive|keep|unlisted):/.test(id) ? ["find", "list-heading"] : [];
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
		<div class="tg-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<>
					<div tabIndex={-1} role="status" class="tg-notice-box" data-tg-focus="status">
						{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
					</div>
					{covered && (
						<div class="hb-panel tg-cover">
							<TagForm key={editorKey(ui)} ui={ui} covering />
						</div>
					)}
					{/* While the form covers the list the list is only hidden, so what was typed in Find stays. */}
					<div class="tg-main" hidden={covered}>
						<p class="tg-intro">{W.intro}</p>
						<UnlistedCard view={view} ui={ui} />
						<ListSplit
							panel={
								table && ui.editing !== undefined ? (
									<TagForm key={editorKey(ui)} ui={ui} covering={false} />
								) : undefined
							}
						>
							<ListCard view={view} ui={ui} table={table} />
						</ListSplit>
					</div>
				</>
			)}
		</div>
	);
}

/** Keyed on the tag, so changing from one tag's form to another's (or to a new tag) starts a fresh form. */
const editorKey = (ui: TagsUi): string => (ui.editing?.kind === "edit" ? ui.editing.id : "new");

/** The view wired to the page's controller. */
export function TagsBody({ ctrl }: { ctrl: TagsController }) {
	const state = ctrl.load.value;
	return (
		<TagsView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ctrl.page()}
			focus={ctrl.focusTarget.value}
			ui={{
				filter: ctrl.filter.value,
				show: ctrl.show.value,
				editing: ctrl.editing.value,
				editingRow: ctrl.editingRow(),
				form: ctrl.form.value,
				errors: ctrl.errors.value,
				saving: ctrl.saving.value,
				confirmingArchive: ctrl.confirmingArchive.value,
				changing: ctrl.changing.value,
				notice: ctrl.notice.value,
				stale: ctrl.staleList.value,
				onFilter: ctrl.setFilter,
				onShow: ctrl.setShow,
				onShowProblems: ctrl.showProblems,
				onClearSearch: ctrl.clearSearch,
				onShowAll: ctrl.showAll,
				onShowArchived: ctrl.showArchived,
				onGoToField: ctrl.goToField,
				onAdd: ctrl.openAdd,
				onAddFor: ctrl.openAddFor,
				onEdit: ctrl.openEdit,
				onField: ctrl.setField,
				onSave: () => {
					void ctrl.save();
				},
				onCancel: ctrl.cancel,
				onAskArchive: ctrl.askArchive,
				onCancelArchive: ctrl.cancelArchive,
				onArchive: (id) => {
					void ctrl.archive(id);
				},
				onRestore: (id) => {
					void ctrl.restore(id);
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
 * Tags: the admin's defined tag list ("bill", "subscription", ...), with a form to add one or change its label and note, Archive and
 * Restore, and the unknown words that notes use, each with an "Add to the tag list" button. Admin only: anyone else gets a plain "not for
 * you" note and nothing of the page; the source is never read for them.
 */
export function TagsPage({ role, source }: { role: Role; source: DataSource }) {
	if (role !== "admin") {
		return (
			<div class="route-note">
				<h1 class="page-title">{W.forAdminTitle}</h1>
				<p>{W.forAdminBody}</p>
			</div>
		);
	}
	return <AdminTags source={source} />;
}

function AdminTags({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createTagsController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="tg">
			<h1 class="page-title">{W.title}</h1>
			<TagsBody ctrl={ctrl} />
		</div>
	);
}
