import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { CardLookupResult, CardRowView, CardsPage as CardsPageView } from "@home-budget/core";
import { AppLink } from "../../components/AppLink.tsx";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { DateField } from "../../components/DateField.tsx";
import { Icon, type IconName } from "../../components/Icon.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource, Role } from "../../data/data-source.ts";
import { PATHS } from "../../paths.ts";
import {
	createCardsController,
	type CardFormValues,
	type CardsController,
	type Editing,
	type EndingState,
	type FocusTarget,
	type FormErrors,
	type Notice,
} from "./cards-controller.ts";
import { CARDS_WORDS as W, sentence } from "./cards-words.ts";

/** Everything the page needs besides the list: what is typed, what is on its way, what to say, and what a press does. */
export interface CardsUi {
	readonly filter: string;
	readonly showEnded: boolean;
	/** The add / change form is open for this, or none. */
	readonly editing: Editing | undefined;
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

function RowFacts({ row }: { row: CardRowView }) {
	return (
		<dl class="crd-facts">
			<div>
				<dt>{W.ownerTerm}</dt>
				<dd>{row.ownerLabel}</dd>
			</div>
			<div>
				<dt>{W.statusTerm}</dt>
				<dd>{row.statusText}</dd>
			</div>
			<div>
				<dt>{W.daysTerm}</dt>
				<dd>{row.daysText}</dd>
			</div>
			{row.notes !== "" && (
				<div>
					<dt>{W.notesTerm}</dt>
					<dd>{row.notes}</dd>
				</div>
			)}
		</dl>
	);
}

/** The End box of one row: the last day, and a way to take the last day away. */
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

function RowActions({ row, ui }: { row: CardRowView; ui: CardsUi }) {
	if (ui.confirmingRemove === row.id) {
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
	return (
		<div class="crd-actions">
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
	);
}

function Row({ row, ui }: { row: CardRowView; ui: CardsUi }) {
	const ending = ui.ending?.id === row.id ? ui.ending : undefined;
	return (
		<li class="crd-row">
			<h3 class="crd-row-title">{row.title}</h3>
			<RowFacts row={row} />
			{row.problems.length > 0 && (
				<div class="crd-problems">
					<p class="crd-problems-title">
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
			{ending === undefined ? <RowActions row={row} ui={ui} /> : <EndBox row={row} ending={ending} ui={ui} />}
		</li>
	);
}

function CardForm({ view, ui }: { view: CardsPageView; ui: CardsUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const adding = ui.editing?.kind !== "edit";
	return (
		<form
			class="crd-form crd-editor"
			aria-labelledby={labelledBy}
			noValidate
			onSubmit={(event) => {
				event.preventDefault();
				ui.onSave();
			}}
		>
			<h3 id={titleId}>{adding ? W.formAddHeading : W.formEditHeading}</h3>
			<div data-crd-focus="field:last4">
				<TextField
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

/** "Look up whose a bank line is": paste one line, an optional day and which way the money went. The line is only read, never kept. */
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

function ListCard({ view, ui }: { view: CardsPageView; ui: CardsUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card crd-list-card" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{W.listHeading}</h2>
			<p class="crd-count" aria-live="polite">
				<span>{view.countText}</span>
				{view.problemText !== "" && (
					<span class="crd-problem-count">
						<Icon name="alert" />
						{view.problemText}
					</span>
				)}
			</p>
			<div class="crd-toolbar">
				<TextField
					label={W.filterLabel}
					hint={W.filterHint}
					value={ui.filter}
					onInput={ui.onFilter}
					inputMode="search"
					autoComplete="off"
				/>
				<div class="crd-add" data-crd-focus="add">
					<Button onPress={ui.onAdd}>{W.add}</Button>
				</div>
			</div>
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
			{ui.editing !== undefined && <CardForm view={view} ui={ui} />}
			{view.empty && (
				<div class="crd-empty">
					<h3>{W.emptyTitle}</h3>
					<p>{W.emptyBody}</p>
				</div>
			)}
			{view.noneShown && (
				<div class="crd-empty">
					<p>{W.noneShown}</p>
					<Button
						variant="secondary"
						onPress={() => {
							ui.onFilter("");
						}}
					>
						{W.clearFilter}
					</Button>
				</div>
			)}
			{view.rows.length > 0 && (
				<ul class="crd-list">
					{view.rows.map((row) => (
						<Row key={row.id} row={row} ui={ui} />
					))}
				</ul>
			)}
		</section>
	);
}

export interface CardsViewProps {
	readonly state: "loading" | "error" | "ready";
	/** Why it couldn't load, in words. */
	readonly message: string;
	/** The list in words; none until it has loaded. */
	readonly view: CardsPageView | undefined;
	readonly ui: CardsUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function CardsView({ state, message, view, ui, focus, onRetry }: CardsViewProps) {
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (focus.seq === 0 || root.current === null) return;
		const target = Array.from(root.current.querySelectorAll<HTMLElement>("[data-crd-focus]")).find(
			(el) => el.dataset["crdFocus"] === focus.id,
		);
		// The status box takes focus itself; a wrapper hands it to the field or button inside.
		(focus.id === "status"
			? target
			: (target?.querySelector<HTMLElement>("input, select, button") ?? target)
		)?.focus();
	}, [focus.id, focus.seq]);
	return (
		<div class="crd-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<>
					<p class="crd-intro">{W.intro}</p>
					<div tabIndex={-1} role="status" class="crd-notice-box" data-crd-focus="status">
						{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
					</div>
					<ListCard view={view} ui={ui} />
					<LookupCard ui={ui} />
				</>
			)}
		</div>
	);
}

/** The view wired to the page's controller. */
export function CardsBody({ ctrl }: { ctrl: CardsController }) {
	const state = ctrl.load.value;
	return (
		<CardsView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ctrl.page()}
			focus={ctrl.focusTarget.value}
			ui={{
				filter: ctrl.filter.value,
				showEnded: ctrl.showEnded.value,
				editing: ctrl.editing.value,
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
 * Cards: the admin's list of "last four digits of a card, whose it is, from which day to which day", with a form to add or
 * change one, an End box, and a box to look up whose a pasted bank line is. Admin only: anyone else gets a plain "not for you"
 * note and nothing of the page; the source is never read for them.
 */
export function CardsPage({ role, source }: { role: Role; source: DataSource }) {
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
			<AppLink href={PATHS.dashboard} class="hb-footer-link">
				{W.backToDashboard}
			</AppLink>
			<CardsBody ctrl={ctrl} />
		</div>
	);
}
