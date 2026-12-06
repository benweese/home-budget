import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type {
	AliasRowView,
	AliasesPage as AliasesPageView,
	CatchOutcome,
	CatchReport,
	TryLineResult,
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
	createAliasesController,
	type AliasFormValues,
	type AliasesController,
	type Ask,
	type Editing,
	type FocusTarget,
	type FormErrors,
	type Notice,
	type RestOffer,
} from "./aliases-controller.ts";
import { ALIASES_WORDS as W, sentence } from "./aliases-words.ts";

/** Everything the page needs besides the list: what is typed, what is on its way, what to say, and what a press does. */
export interface AliasesUi {
	readonly filter: string;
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
	readonly onAdd: () => void;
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

function RowFacts({ row }: { row: AliasRowView }) {
	return (
		<dl class="ali-facts">
			<div>
				<dt>{W.merchantTerm}</dt>
				<dd>{row.merchant}</dd>
			</div>
			<div>
				<dt>{W.envelopeTerm}</dt>
				<dd>{row.envelopeLabel}</dd>
			</div>
			<div>
				<dt>{W.ownerTerm}</dt>
				<dd>{row.ownerLabel}</dd>
			</div>
			<div>
				<dt>{W.cardTerm}</dt>
				<dd>{row.cardPayment ? W.cardYes : W.cardNo}</dd>
			</div>
			{row.notes !== "" && (
				<div>
					<dt>{W.notesTerm}</dt>
					<dd>{row.notes}</dd>
				</div>
			)}
			<div>
				<dt>{W.recentTerm}</dt>
				<dd>{row.catchesText}</dd>
			</div>
		</dl>
	);
}

function RowActions({ row, ui }: { row: AliasRowView; ui: AliasesUi }) {
	if (ui.confirmingRemove === row.id) {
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
	return (
		<div class="ali-actions">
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
		</div>
	);
}

function Row({ row, ui }: { row: AliasRowView; ui: AliasesUi }) {
	return (
		<li class="ali-row">
			<h3 class="ali-row-title">
				<span class="ali-term">{W.matchTerm}:</span> {row.match}
			</h3>
			<RowFacts row={row} />
			{row.problems.length > 0 && (
				<div class="ali-problems">
					<p class="ali-problems-title">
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
								<span class="ali-amount">{line.amountText}</span>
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
export function AskPanel({ ask, ui }: { ask: Ask; ui: AliasesUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const { preview } = ask;
	return (
		<div class="ali-ask" role="group" aria-labelledby={labelledBy} tabIndex={-1} data-ali-focus="ask">
			<h3 id={titleId}>{preview.question}</h3>
			<p class="ali-muted">{W.askIntro}</p>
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
						{W.noSaveAlone}
					</Button>
				)}
				<Button onPress={ui.onCancelAsk} variant="secondary" busy={ui.saving}>
					{ask.rest ? W.notNow : W.backToForm}
				</Button>
			</div>
		</div>
	);
}

function AliasForm({ view, ui }: { view: AliasesPageView; ui: AliasesUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const adding = ui.editing?.kind !== "edit";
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
				<h3 id={titleId}>{adding ? W.formAddHeading : W.formEditHeading}</h3>
				<div data-ali-focus="field:match">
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
				<div data-ali-focus="field:merchant">
					<TextField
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
				<>
					<p>{W.tryEnvelopeOwner(result.envelopeLabel, result.ownerLabel)}</p>
					{result.cardPayment && <p>{W.tryCardPayment}</p>}
				</>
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
		</section>
	);
}

function ListCard({ view, ui }: { view: AliasesPageView; ui: AliasesUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card ali-list-card" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{W.listHeading}</h2>
			<p class="ali-count" aria-live="polite">
				<span>{view.countText}</span>
				{view.problemText !== "" && (
					<span class="ali-problem-count">
						<Icon name="alert" />
						{view.problemText}
					</span>
				)}
			</p>
			<div class="ali-toolbar">
				<TextField
					label={W.filterLabel}
					hint={W.filterHint}
					value={ui.filter}
					onInput={ui.onFilter}
					inputMode="search"
					autoComplete="off"
				/>
				<div class="ali-add" data-ali-focus="add">
					<Button onPress={ui.onAdd}>{W.add}</Button>
				</div>
			</div>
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
			{ui.ask !== undefined && <AskPanel ask={ui.ask} ui={ui} />}
			{ui.ask === undefined && ui.editing !== undefined && <AliasForm view={view} ui={ui} />}
			{view.empty && (
				<div class="ali-empty">
					<h3>{W.emptyTitle}</h3>
					<p>{W.emptyBody}</p>
				</div>
			)}
			{view.noneShown && (
				<div class="ali-empty">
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
				<ul class="ali-list">
					{view.rows.map((row) => (
						<Row key={row.id} row={row} ui={ui} />
					))}
				</ul>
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
	readonly ui: AliasesUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function AliasesView({ state, message, view, ui, focus, onRetry }: AliasesViewProps) {
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (focus.seq === 0 || root.current === null) return;
		const target = Array.from(root.current.querySelectorAll<HTMLElement>("[data-ali-focus]")).find(
			(el) => el.dataset["aliFocus"] === focus.id,
		);
		// The status box takes focus itself; a wrapper hands it to the field or button inside.
		(focus.id === "status" || focus.id === "ask"
			? target
			: (target?.querySelector<HTMLElement>("input, select, button") ?? target)
		)?.focus();
	}, [focus.id, focus.seq]);
	return (
		<div class="ali-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<>
					<p class="ali-intro">{W.intro}</p>
					<div tabIndex={-1} role="status" class="ali-notice-box" data-ali-focus="status">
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
export function AliasesBody({ ctrl }: { ctrl: AliasesController }) {
	const state = ctrl.load.value;
	return (
		<AliasesView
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
				saving: ctrl.saving.value || ctrl.applying.value,
				ask: ctrl.ask.value,
				restOffer: ctrl.restOffer.value,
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
				<AppLink href={PATHS.spend} class="hb-footer-link">
					{W.openSpend}
				</AppLink>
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
			<AppLink href={PATHS.dashboard} class="hb-footer-link">
				{W.backToDashboard}
			</AppLink>
			<AliasesBody ctrl={ctrl} />
		</div>
	);
}
