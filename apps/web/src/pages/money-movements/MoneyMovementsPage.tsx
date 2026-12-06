import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
	ALLOWANCE,
	type MovementCatchOutcome,
	type MovementCatchReport,
	type MovementRowView,
	type MovementTryResult,
	type MovementsPage as MovementsPageView,
} from "@home-budget/core";
import { AppLink } from "../../components/AppLink.tsx";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { Icon, type IconName } from "../../components/Icon.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource, Role } from "../../data/data-source.ts";
import { PATHS } from "../../paths.ts";
import {
	createMovementsController,
	type Editing,
	type FocusTarget,
	type FormErrors,
	type MovementFormValues,
	type MovementsController,
	type Notice,
} from "./money-movements-controller.ts";
import { MOVEMENTS_WORDS as W, sentence } from "./money-movements-words.ts";

/** Everything the page needs besides the list: what is typed, what is on its way, what to say, and what a press does. */
export interface MovementsUi {
	readonly filter: string;
	/** The add / edit form is open for this, or none. */
	readonly editing: Editing | undefined;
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

function RowFacts({ row }: { row: MovementRowView }) {
	return (
		<dl class="mov-facts">
			<div>
				<dt>{W.moneyInTerm}</dt>
				<dd>{row.moneyInLabel}</dd>
			</div>
			<div>
				<dt>{W.moneyOutTerm}</dt>
				<dd>{row.moneyOutLabel}</dd>
			</div>
			{row.personLabel !== "" && (
				<div>
					<dt>{W.personTerm}</dt>
					<dd>{row.personLabel}</dd>
				</div>
			)}
			<div>
				<dt>{W.recentTerm}</dt>
				<dd>{row.catchesText}</dd>
			</div>
		</dl>
	);
}

function RowActions({ row, ui }: { row: MovementRowView; ui: MovementsUi }) {
	if (ui.confirmingRemove === row.id) {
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
	return (
		<div class="mov-actions">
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

function Row({ row, ui }: { row: MovementRowView; ui: MovementsUi }) {
	return (
		<li class="mov-row">
			<h3 class="mov-row-title">
				<span class="mov-term">{W.matchTerm}:</span> {row.match}
			</h3>
			<RowFacts row={row} />
			{row.problems.length > 0 && (
				<div class="mov-problems">
					<p class="mov-problems-title">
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
								<span class="mov-amount">{line.amountText}</span>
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

function MovementForm({ view, ui }: { view: MovementsPageView; ui: MovementsUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const adding = ui.editing?.kind !== "edit";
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
				<h3 id={titleId}>{adding ? W.formAddHeading : W.formEditHeading}</h3>
				<div data-mov-focus="field:match">
					<TextField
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
		</section>
	);
}

function ListCard({ view, ui }: { view: MovementsPageView; ui: MovementsUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card mov-list-card" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{W.listHeading}</h2>
			<p class="mov-count" aria-live="polite">
				<span>{view.countText}</span>
				{view.problemText !== "" && (
					<span class="mov-problem-count">
						<Icon name="alert" />
						{view.problemText}
					</span>
				)}
			</p>
			<div class="mov-toolbar">
				<TextField
					label={W.filterLabel}
					hint={W.filterHint}
					value={ui.filter}
					onInput={ui.onFilter}
					inputMode="search"
					autoComplete="off"
				/>
				<div class="mov-add" data-mov-focus="add">
					<Button onPress={ui.onAdd}>{W.add}</Button>
				</div>
			</div>
			{ui.stale && (
				<Banner tone="caution" title={W.staleTitle}>
					<p>{W.staleBody}</p>
					<Button onPress={ui.onRefresh}>{W.tryAgain}</Button>
				</Banner>
			)}
			{ui.editing !== undefined && <MovementForm view={view} ui={ui} />}
			{view.empty && (
				<div class="mov-empty">
					<h3>{W.emptyTitle}</h3>
					<p>{W.emptyBody}</p>
				</div>
			)}
			{view.noneShown && (
				<div class="mov-empty">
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
				<ul class="mov-list">
					{view.rows.map((row) => (
						<Row key={row.id} row={row} ui={ui} />
					))}
				</ul>
			)}
		</section>
	);
}

export interface MovementsViewProps {
	readonly state: "loading" | "error" | "ready";
	/** Why it couldn't load, in words. */
	readonly message: string;
	/** The list in words; none until it has loaded. */
	readonly view: MovementsPageView | undefined;
	readonly ui: MovementsUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function MovementsView({ state, message, view, ui, focus, onRetry }: MovementsViewProps) {
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (focus.seq === 0 || root.current === null) return;
		const target = Array.from(root.current.querySelectorAll<HTMLElement>("[data-mov-focus]")).find(
			(el) => el.dataset["movFocus"] === focus.id,
		);
		// The status box takes focus itself; a wrapper hands it to the field or button inside.
		(focus.id === "status"
			? target
			: (target?.querySelector<HTMLElement>("input, select, button") ?? target)
		)?.focus();
	}, [focus.id, focus.seq]);
	return (
		<div class="mov-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<>
					<p class="mov-intro">
						{W.intro} {W.winsNote}
					</p>
					<div tabIndex={-1} role="status" class="mov-notice-box" data-mov-focus="status">
						{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
					</div>
					<ListCard view={view} ui={ui} />
					<TryCard ui={ui} />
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
			focus={ctrl.focusTarget.value}
			ui={{
				filter: ctrl.filter.value,
				editing: ctrl.editing.value,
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
				<AppLink href={PATHS.spend} class="hb-footer-link">
					{W.openSpend}
				</AppLink>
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
			<AppLink href={PATHS.dashboard} class="hb-footer-link">
				{W.backToDashboard}
			</AppLink>
			<MovementsBody ctrl={ctrl} />
		</div>
	);
}
