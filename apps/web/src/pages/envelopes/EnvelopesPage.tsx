import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type {
	EnvelopeRecord,
	EnvelopeRowView,
	EnvelopesPage as EnvelopesPageView,
	EnvelopeFormInput,
	FundMoneyInput,
	FundMoneyKind,
} from "@home-budget/core";
import { AppLink } from "../../components/AppLink.tsx";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { ChoiceField } from "../../components/ChoiceField.tsx";
import { DateField } from "../../components/DateField.tsx";
import { Icon } from "../../components/Icon.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource, Role } from "../../data/data-source.ts";
import { envelopeChargesPath, PATHS } from "../../paths.ts";
import {
	createEnvelopesController,
	type EnvelopesController,
	type Editing,
	type FocusTarget,
	type FormErrors,
	type MoneyErrors,
	type MoneyForm,
	type Notice,
} from "./envelopes-controller.ts";
import { ENVELOPES_WORDS as W } from "./envelopes-words.ts";

/** Everything the page needs besides the list: what is typed, what is on its way, what to say, and what a press does. */
export interface EnvelopesUi {
	/** The add / edit form is open for this, or none. */
	readonly editing: Editing | undefined;
	readonly form: EnvelopeFormInput | undefined;
	/** The envelope being edited, as the list has it. */
	readonly current: EnvelopeRecord | undefined;
	readonly errors: FormErrors;
	/** Words from a good form that don't block saving (a total under what is spent). */
	readonly warnings: readonly string[];
	readonly saving: boolean;
	/** A fund's "Add money" / "Give money back" form, its mistakes, and whether it is being saved. */
	readonly money: MoneyForm | undefined;
	readonly moneyErrors: MoneyErrors;
	readonly moneySaving: boolean;
	/** The envelope asking "Close?" before it goes through. */
	readonly confirmingClose: string | undefined;
	/** The envelope whose close or reopen is on its way. */
	readonly changing: string | undefined;
	readonly notice: Notice | undefined;
	/** The list couldn't be read again after a write: what shows may be out of date. */
	readonly stale: boolean;
	readonly onAdd: () => void;
	readonly onEdit: (id: string) => void;
	readonly onField: <K extends keyof EnvelopeFormInput>(field: K, value: EnvelopeFormInput[K]) => void;
	readonly onSave: () => void;
	readonly onCancel: () => void;
	readonly onOpenMoney: (id: string, kind: FundMoneyKind) => void;
	readonly onMoneyField: <K extends keyof FundMoneyInput>(field: K, value: FundMoneyInput[K]) => void;
	readonly onSaveMoney: () => void;
	readonly onCancelMoney: () => void;
	readonly onAskClose: (id: string) => void;
	readonly onCancelClose: (id: string) => void;
	readonly onClose: (id: string) => void;
	readonly onReopen: (id: string) => void;
	readonly onRefresh: () => void;
}

const NOTICE_TONE: Readonly<Record<Notice["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	closed: "good",
	refused: "caution",
	gone: "caution",
	problem: "bad",
};

/** What the status box says about the last press. The box exists before its words, so they are announced. */
function NoticeBanner({ notice }: { notice: Notice }) {
	const tone = NOTICE_TONE[notice.kind];
	if (tone === undefined) return <p class="env-working">{notice.title}</p>;
	return (
		<Banner tone={tone} title={notice.title}>
			{notice.lines.map((line) => (
				<p key={line}>{line}</p>
			))}
		</Banner>
	);
}

function RowActions({ row, ui }: { row: EnvelopeRowView; ui: EnvelopesUi }) {
	if (ui.confirmingClose === row.id) {
		return (
			<div class="env-confirm" role="group" aria-label={W.closeGroup(row.title)}>
				<p>{W.closeQuestion(row.title)}</p>
				<div class="env-actions">
					<Button
						onPress={() => {
							ui.onClose(row.id);
						}}
						variant="primary"
					>
						{W.yesClose}
					</Button>
					<span data-env-focus={`keep:${row.id}`}>
						<Button
							onPress={() => {
								ui.onCancelClose(row.id);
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
	if (!row.canEdit && !row.canClose && !row.canReopen && !row.canDeposit) return null;
	const busy = ui.changing === row.id;
	return (
		<div class="env-actions">
			{row.canDeposit && (
				<span data-env-focus={`deposit:${row.id}`}>
					<Button
						onPress={() => {
							ui.onOpenMoney(row.id, "deposit");
						}}
						variant="secondary"
						label={W.addMoneyLabel(row.title)}
					>
						{W.addMoney}
					</Button>
				</span>
			)}
			{row.canReturn && (
				<span data-env-focus={`giveback:${row.id}`}>
					<Button
						onPress={() => {
							ui.onOpenMoney(row.id, "return");
						}}
						variant="secondary"
						label={W.giveBackLabel(row.title)}
					>
						{W.giveBack}
					</Button>
				</span>
			)}
			{row.canEdit && (
				<span data-env-focus={`edit:${row.id}`}>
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
			)}
			{row.canClose && (
				<span data-env-focus={`close:${row.id}`}>
					<Button
						onPress={() => {
							ui.onAskClose(row.id);
						}}
						variant="secondary"
						busy={busy}
						label={W.closeLabel(row.title)}
					>
						{W.close}
					</Button>
				</span>
			)}
			{row.canReopen && (
				<span data-env-focus={`reopen:${row.id}`}>
					<Button
						onPress={() => {
							ui.onReopen(row.id);
						}}
						variant="secondary"
						busy={busy}
						label={W.reopenLabel(row.title)}
					>
						{W.reopen}
					</Button>
				</span>
			)}
		</div>
	);
}

/** A row's title is one level under the heading above its list: the weekly card's list is under an h2, the others under an h3. */
function Row({ row, ui, level }: { row: EnvelopeRowView; ui: EnvelopesUi; level: 3 | 4 }) {
	const Title = level === 3 ? "h3" : "h4";
	return (
		<li class="env-row">
			<Title class="env-row-title">{row.title}</Title>
			{row.chips.length > 0 && (
				<p class="env-chips">
					{row.chips.map((chip) => (
						<span key={chip} class="env-chip">
							{chip}
						</span>
					))}
				</p>
			)}
			<p class="env-status">{row.status}</p>
			{row.settlement !== "" && <p class="env-settlement">{row.settlement}</p>}
			<dl class="env-facts">
				{row.facts.map((fact) => (
					<div key={fact.term}>
						<dt>{fact.term}</dt>
						<dd>{fact.text}</dd>
					</div>
				))}
			</dl>
			{row.reason !== "" && <p class="env-muted">{row.reason}</p>}
			{!row.hidden && (
				<p class="env-charges-link">
					<AppLink href={envelopeChargesPath(row.id)} class="hb-footer-link">
						{W.seeCharges}
						<span class="visually-hidden">{W.seeChargesFor(row.title)}</span>
					</AppLink>
				</p>
			)}
			<RowActions row={row} ui={ui} />
			{ui.money?.id === row.id && <MoneyFormView ui={ui} form={ui.money} title={row.title} />}
		</li>
	);
}

/** A fund's "Add money" / "Give money back" form, open under its row. */
function MoneyFormView({ ui, form, title }: { ui: EnvelopesUi; form: MoneyForm; title: string }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	const deposit = form.kind === "deposit";
	return (
		<form
			class="env-form env-money"
			aria-labelledby={labelledBy}
			noValidate
			onSubmit={(event) => {
				event.preventDefault();
				ui.onSaveMoney();
			}}
		>
			<h5 id={headingId}>{deposit ? W.depositHeading(title) : W.returnHeading(title)}</h5>
			<div data-env-focus="money:amount">
				<TextField
					label={W.moneyAmountLabel}
					hint={deposit ? W.depositAmountHint : W.returnAmountHint}
					value={form.input.amountText}
					onInput={(value) => {
						ui.onMoneyField("amountText", value);
					}}
					inputMode="decimal"
					autoComplete="off"
					error={ui.moneyErrors.amount}
				/>
			</div>
			<div data-env-focus="money:day">
				<DateField
					label={W.moneyDayLabel}
					hint={deposit ? W.depositDayHint : W.returnDayHint}
					value={form.input.day}
					onInput={(value) => {
						ui.onMoneyField("day", value);
					}}
					error={ui.moneyErrors.day}
				/>
			</div>
			<div data-env-focus="money:note">
				<TextField
					label={W.moneyNoteLabel}
					hint={W.moneyNoteHint}
					value={form.input.note}
					onInput={(value) => {
						ui.onMoneyField("note", value);
					}}
					autoComplete="off"
					error={ui.moneyErrors.note}
				/>
			</div>
			<div class="env-actions">
				<Button
					submit
					busy={ui.moneySaving}
					label={
						ui.moneySaving
							? deposit
								? W.savingDeposit
								: W.savingReturn
							: deposit
								? W.saveDeposit
								: W.saveReturn
					}
				>
					{ui.moneySaving ? W.saving : deposit ? W.saveDeposit : W.saveReturn}
				</Button>
				<Button onPress={ui.onCancelMoney} variant="secondary" busy={ui.moneySaving}>
					{W.cancelMoney}
				</Button>
			</div>
		</form>
	);
}

function RowList({ rows, ui, level }: { rows: readonly EnvelopeRowView[]; ui: EnvelopesUi; level: 3 | 4 }) {
	return (
		<ul class="env-list">
			{rows.map((row) => (
				<Row key={row.id} row={row} ui={ui} level={level} />
			))}
		</ul>
	);
}

/** A mistake on a field that has no error line of its own (the kind, the private box), in the same words and look. */
function FieldError({ text }: { text: string | undefined }) {
	return (
		<p class="hb-error" aria-live="polite">
			{text !== undefined && (
				<span class="hb-error-text">
					<Icon name="alert" />
					{text}
				</span>
			)}
		</p>
	);
}

const KINDS = [
	{ value: "budget", label: W.kindBudget },
	{ value: "fund", label: W.kindFund },
] as const;

function EnvelopeForm({ ui, form }: { ui: EnvelopesUi; form: EnvelopeFormInput }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const adding = ui.editing?.kind !== "edit";
	const { current } = ui;
	return (
		<form
			class="env-form"
			aria-labelledby={labelledBy}
			noValidate
			onSubmit={(event) => {
				event.preventDefault();
				ui.onSave();
			}}
		>
			<h3 id={titleId}>{adding ? W.formAddHeading : W.formEditHeading}</h3>
			{current?.closedOn != null && <p class="env-muted">{W.closedNote}</p>}
			<div data-env-focus="field:name">
				<TextField
					label={W.nameLabel}
					hint={W.nameHint}
					value={form.name}
					onInput={(value) => {
						ui.onField("name", value);
					}}
					autoComplete="off"
					error={ui.errors.name}
				/>
			</div>
			<div data-env-focus="field:tag">
				<TextField
					label={W.tagLabel}
					hint={adding ? W.tagHint : W.tagLockedHint}
					value={form.tag}
					onInput={(value) => {
						ui.onField("tag", value);
					}}
					autoComplete="off"
					verbatim
					readOnly={!adding}
					error={ui.errors.tag}
				/>
			</div>
			<div data-env-focus="field:kind">
				<ChoiceField
					legend={W.kindLegend}
					value={form.kind}
					options={KINDS}
					onChange={(value) => {
						ui.onField("kind", value);
					}}
				/>
				<FieldError text={ui.errors.kind} />
				<p class="env-muted">{W.kindNote}</p>
			</div>
			<div data-env-focus="field:start">
				<DateField
					label={W.startLabel}
					value={form.start}
					onInput={(value) => {
						ui.onField("start", value);
					}}
					error={ui.errors.start}
				/>
			</div>
			<div data-env-focus="field:end">
				<DateField
					label={W.endLabel}
					value={form.end}
					onInput={(value) => {
						ui.onField("end", value);
					}}
					error={ui.errors.end}
				/>
			</div>
			<div data-env-focus="field:amount">
				<TextField
					label={form.kind === "fund" ? W.amountFundLabel : W.amountLabel}
					hint={form.kind === "fund" ? W.amountFundHint : W.amountHint}
					value={form.amountText}
					onInput={(value) => {
						ui.onField("amountText", value);
					}}
					inputMode="decimal"
					autoComplete="off"
					error={ui.errors.amount}
				/>
			</div>
			<div data-env-focus="field:private">
				{current !== undefined && !current.mine ? (
					<p class="env-muted">{W.privateLockedHint(current.madeBy)}</p>
				) : form.kind === "fund" && !form.private ? (
					<p class="env-muted">{W.fundSharedNote}</p>
				) : (
					<CheckboxField
						label={W.privateLabel}
						hint={W.privateHint}
						checked={form.private}
						onChange={(checked) => {
							ui.onField("private", checked);
						}}
					/>
				)}
				<FieldError text={ui.errors.private} />
			</div>
			{ui.warnings.length > 0 && (
				<Banner tone="info" title={W.warningsTitle} live>
					{ui.warnings.map((warning) => (
						<p key={warning}>{warning}</p>
					))}
				</Banner>
			)}
			<div class="env-actions">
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

function ListCard({ view, ui }: { view: EnvelopesPageView; ui: EnvelopesUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<section class="card env-list-card" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{W.listHeading}</h2>
			<p class="env-count" aria-live="polite">
				{view.countText}
			</p>
			<div class="env-add" data-env-focus="add">
				<Button onPress={ui.onAdd}>{W.add}</Button>
			</div>
			{ui.stale && (
				<Banner tone="caution" title={W.staleTitle}>
					<p>{W.staleBody}</p>
					<Button onPress={ui.onRefresh}>{W.tryAgain}</Button>
				</Banner>
			)}
			{ui.editing !== undefined && ui.form !== undefined && <EnvelopeForm ui={ui} form={ui.form} />}
			{view.empty ? (
				<div class="env-empty">
					<h3>{W.emptyTitle}</h3>
					<p>{W.emptyBody}</p>
				</div>
			) : (
				<>
					<h3>{W.openHeading}</h3>
					{view.open.length === 0 ? (
						<p class="env-muted">{W.noneOpen}</p>
					) : (
						<RowList rows={view.open} ui={ui} level={4} />
					)}
					{view.closed.length > 0 && (
						<>
							<h3>{W.closedHeading}</h3>
							<RowList rows={view.closed} ui={ui} level={4} />
						</>
					)}
				</>
			)}
		</section>
	);
}

function WeeklyCard({ view, ui }: { view: EnvelopesPageView; ui: EnvelopesUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	if (view.weekly.length === 0) return null;
	return (
		<section class="card env-weekly-card" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{W.weeklyHeading}</h2>
			<p class="env-muted">{W.openWeekly}</p>
			<RowList rows={view.weekly} ui={ui} level={3} />
		</section>
	);
}

export interface EnvelopesViewProps {
	readonly state: "loading" | "error" | "ready";
	/** Why it couldn't load, in words. */
	readonly message: string;
	/** The list in words; none until it has loaded. */
	readonly view: EnvelopesPageView | undefined;
	readonly ui: EnvelopesUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function EnvelopesView({ state, message, view, ui, focus, onRetry }: EnvelopesViewProps) {
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (focus.seq === 0 || root.current === null) return;
		const target = Array.from(root.current.querySelectorAll<HTMLElement>("[data-env-focus]")).find(
			(el) => el.dataset["envFocus"] === focus.id,
		);
		// The status box takes focus itself; a wrapper hands it to the field or button inside.
		(focus.id === "status"
			? target
			: (target?.querySelector<HTMLElement>("input, select, button") ?? target)
		)?.focus();
	}, [focus.id, focus.seq]);
	return (
		<div class="env-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<>
					<p class="env-intro">{W.intro}</p>
					<div tabIndex={-1} role="status" class="env-notice-box" data-env-focus="status">
						{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
					</div>
					<ListCard view={view} ui={ui} />
					<WeeklyCard view={view} ui={ui} />
				</>
			)}
		</div>
	);
}

/** The view wired to the page's controller. */
export function EnvelopesBody({ ctrl }: { ctrl: EnvelopesController }) {
	const state = ctrl.load.value;
	return (
		<EnvelopesView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ctrl.page()}
			focus={ctrl.focusTarget.value}
			ui={{
				editing: ctrl.editing.value,
				form: ctrl.form.value,
				current: ctrl.currentOf(),
				errors: ctrl.errors.value,
				warnings: ctrl.warnings(),
				saving: ctrl.saving.value,
				money: ctrl.moneyForm.value,
				moneyErrors: ctrl.moneyErrors.value,
				moneySaving: ctrl.moneySaving.value,
				confirmingClose: ctrl.confirmingClose.value,
				changing: ctrl.changing.value,
				notice: ctrl.notice.value,
				stale: ctrl.staleList.value,
				onAdd: ctrl.openAdd,
				onEdit: ctrl.openEdit,
				onField: ctrl.setField,
				onSave: () => {
					void ctrl.save();
				},
				onCancel: ctrl.cancel,
				onOpenMoney: ctrl.openMoney,
				onMoneyField: ctrl.setMoneyField,
				onSaveMoney: () => {
					void ctrl.saveMoney();
				},
				onCancelMoney: ctrl.cancelMoney,
				onAskClose: ctrl.askClose,
				onCancelClose: ctrl.cancelClose,
				onClose: (id) => {
					void ctrl.close(id);
				},
				onReopen: (id) => {
					void ctrl.reopen(id);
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
 * Envelopes: the list of custom and fund envelopes, with a form to make or change one, and Close and Reopen. Both the admin and
 * the member use it. Another person's private envelope shows only its amount, spent and left.
 */
export function EnvelopesPage({ role, source }: { role: Role; source: DataSource }) {
	const [ctrl] = useState(() => createEnvelopesController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="env">
			<h1 class="page-title">{W.title}</h1>
			<AppLink href={role === "admin" ? PATHS.dashboard : PATHS.spend} class="hb-footer-link">
				{role === "admin" ? W.backToDashboard : W.backToSpend}
			</AppLink>
			<EnvelopesBody ctrl={ctrl} />
		</div>
	);
}
