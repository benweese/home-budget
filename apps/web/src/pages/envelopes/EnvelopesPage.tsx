import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type {
	EnvelopeFact,
	EnvelopeFormField,
	EnvelopeRecord,
	EnvelopeRowView,
	EnvelopesPage as EnvelopesPageView,
	EnvelopeFormInput,
	FundGoalState,
	FundGoalView,
	FundMoneyField,
	FundMoneyInput,
	WeekAction,
} from "@home-budget/core";
import { AppLink } from "../../components/AppLink.tsx";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { ChoiceField } from "../../components/ChoiceField.tsx";
import { Chip } from "../../components/Chip.tsx";
import { DataList, CompactRow, type ListColumn } from "../../components/DataList.tsx";
import { DateField } from "../../components/DateField.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { Icon, type IconName } from "../../components/Icon.tsx";
import { ListSplit, useWideList } from "../../components/ListSplit.tsx";
import { ListCounts, EmptyState } from "../../components/ListStates.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { MoneyParts } from "../../components/Money.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import { AskBobDock } from "../bob/AskBobDock.tsx";
import type { DataSource, Role } from "../../data/data-source.ts";
import { envelopeChargesPath } from "../../paths.ts";
import {
	createEnvelopesController,
	type EnvelopesController,
	type Editing,
	type FocusTarget,
	type FormErrors,
	type MoneyErrors,
	type MoneyForm,
	type MoneyFormKind,
	type Notice,
} from "./envelopes-controller.ts";
import { coversList, editedId, editorFocusTarget, editorOpen } from "./envelopes-list.ts";
import { ENVELOPES_WORDS as W } from "./envelopes-words.ts";
import { SaleEventsSection } from "./SaleEvents.tsx";
import type { WeeklyAmountController } from "./weekly-amount-controller.ts";
import { createWeeklyAmountController } from "./weekly-amount-controller.ts";
import {
	ChangeAmountButton,
	useWeeklyFocus,
	WeeklyAmountForm,
	WeeklyStatus,
	type WeeklyUi,
} from "./WeeklyAmount.tsx";

/** Everything the page needs besides the list: what is typed, what is on its way, what to say, and what a press does. */
export interface EnvelopesUi {
	/** The add / edit form is open for this, or none. */
	readonly editing: Editing | undefined;
	readonly form: EnvelopeFormInput | undefined;
	/** The envelope being edited, as the list has it. */
	readonly current: EnvelopeRecord | undefined;
	/** The row the form (or the money form) is open on, in core's words; none while a new envelope is being made. */
	readonly editedRow: EnvelopeRowView | undefined;
	readonly errors: FormErrors;
	/** Words from a good form that don't block saving (a total under what is spent). */
	readonly warnings: readonly string[];
	readonly saving: boolean;
	/** A fund's "Money back from savings" / "Give money back" form, its mistakes, and whether it is being saved. */
	readonly money: MoneyForm | undefined;
	readonly moneyErrors: MoneyErrors;
	readonly moneySaving: boolean;
	/** The fund and name of the correction just made, so the status box can offer its Undo; none otherwise. */
	readonly undoable: { readonly fundName: string } | undefined;
	/** The envelope asking "Close?" before it goes through. */
	readonly confirmingClose: string | undefined;
	/** The envelope whose close or reopen is on its way. */
	readonly changing: string | undefined;
	readonly notice: Notice | undefined;
	/** The list couldn't be read again after a write: what shows may be out of date. */
	readonly stale: boolean;
	/** A link in an error summary: focus goes to that field. */
	readonly onGoToField: (field: EnvelopeFormField) => void;
	readonly onGoToMoneyField: (field: FundMoneyField) => void;
	readonly onAdd: () => void;
	readonly onEdit: (id: string) => void;
	readonly onField: <K extends keyof EnvelopeFormInput>(field: K, value: EnvelopeFormInput[K]) => void;
	readonly onSave: () => void;
	readonly onCancel: () => void;
	readonly onOpenMoney: (id: string, kind: MoneyFormKind) => void;
	readonly onMoneyField: <K extends keyof FundMoneyInput>(field: K, value: FundMoneyInput[K]) => void;
	readonly onSaveMoney: () => void;
	readonly onCancelMoney: () => void;
	readonly onUndoCorrection: () => void;
	readonly onAskClose: (id: string) => void;
	readonly onCancelClose: (id: string) => void;
	readonly onClose: (id: string) => void;
	readonly onReopen: (id: string) => void;
	/** Close a weekly envelope for this week, or reopen it (MR-184). */
	readonly onWeek: (id: string, action: WeekAction) => void;
	readonly onRefresh: () => void;
	/** The weekly card's Change amount (MR-183): the admin's, with its own form under the weekly rows; left out where there is none. */
	readonly weekly?: WeeklyUi;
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

/** A heading at the level the editor sits at: beside or under the list (from 56rem) a level 3 under the list's level 2; covering the list (a phone) a level 2. */
type EditorLevel = 2 | 3;
function Heading({
	level,
	children,
	...rest
}: {
	level: EditorLevel;
	children: ComponentChildren;
	id?: string;
	class?: string;
	tabIndex?: number;
	"data-env-focus"?: string;
}) {
	return level === 2 ? <h2 {...rest}>{children}</h2> : <h3 {...rest}>{children}</h3>;
}

/** The focus targets that are themselves the element to focus (the others are a wrapper around the control). */
const OWN_FOCUS: ReadonlySet<string> = new Set([
	"status",
	"summary",
	"form-heading",
	"money-heading",
	"list-heading",
]);

/** A figure drawn by the money rule when it has parts (red out, green in), else its words ("No amount set"). */
function FactFigure({ fact }: { fact: EnvelopeFact }) {
	return fact.parts === undefined ? <>{fact.text}</> : <MoneyParts parts={fact.parts} />;
}

/** A row's name and its Edit button: Edit only where core says the viewer may change it. */
function EditButton({ row, ui }: { row: EnvelopeRowView; ui: EnvelopesUi }) {
	if (!row.canEdit) return <ChangeAmountButton row={row} weekly={ui.weekly} />;
	return (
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
	);
}

/** A weekly row's own button (MR-184): "Close this week", or "Reopen" once it is closed for the week. Only the admin has one. */
function WeekButton({ row, ui }: { row: EnvelopeRowView; ui: EnvelopesUi }) {
	const action = row.weekAction;
	if (action === undefined) return null;
	const closing = action === "close";
	return (
		<span data-env-focus={`week:${row.id}`}>
			<Button
				onPress={() => {
					ui.onWeek(row.id, action);
				}}
				variant="secondary"
				busy={ui.changing === row.id}
				label={closing ? W.closeWeekLabel(row.title) : W.reopenWeekLabel(row.title)}
			>
				{closing ? W.closeWeek : W.reopen}
			</Button>
		</span>
	);
}

/** "See the charges": a link to the envelope's page for both people; another person's private envelope has none (its name is hidden). */
function ChargesLink({ row }: { row: EnvelopeRowView }) {
	if (row.hidden) return null;
	return (
		<AppLink href={envelopeChargesPath(row.id)} class="hb-footer-link env-charges-link">
			{W.seeCharges}
			<span class="visually-hidden">{W.seeChargesFor(row.title)}</span>
		</AppLink>
	);
}

/** A row's status in words: the kinds it is (Fund, Private, Closed, Weekly), what wants a look, and which row the form is open on. */
function chipsOf(row: EnvelopeRowView, ui: EnvelopesUi): ComponentChildren[] {
	const open = editedId(ui) === row.id;
	return [
		...(open ? [<Chip key="editing">{W.editingNow}</Chip>] : []),
		...row.chips.map((chip) => <Chip key={chip}>{chip}</Chip>),
		...row.alerts.map((alert) => (
			<Chip key={alert} tone="caution" icon="alert">
				{alert}
			</Chip>
		)),
	];
}

/** The facts a compact row doesn't lead with: dates, a fund's given back and owed, the tag, who made it. */
export function DetailsList({ row }: { row: Pick<EnvelopeRowView, "details"> }) {
	if (row.details.length === 0) return null;
	return (
		<dl class="env-details">
			{row.details.map((fact) => (
				<div key={fact.term}>
					<dt>{fact.term}</dt>
					<dd>
						<FactFigure fact={fact} />
					</dd>
				</div>
			))}
		</dl>
	);
}

const GOAL_ICON: Readonly<Record<Exclude<FundGoalState, "none">, IconName>> = {
	ahead: "chevron-up",
	"on-track": "check",
	done: "check",
	behind: "alert",
	passed: "alert",
	"no-date": "calendar",
};

/**
 * A fund's standing against its goal (MR-320): the word and an icon in a chip, then core's sentence and what to set aside. Never
 * colour alone: Behind and Day passed carry the warning icon and the caution outline, and the words say it.
 */
function GoalLine({ goal }: { goal: FundGoalView }) {
	if (goal.state === "none") return null;
	return (
		<span class="env-goal">
			<span class="env-goal-term">{W.goalTerm}</span>
			<Chip
				tone={goal.state === "behind" || goal.state === "passed" ? "caution" : "neutral"}
				icon={GOAL_ICON[goal.state]}
			>
				{goal.label}
			</Chip>
			<span>{goal.short}</span>
			{goal.pace !== "" && <span class="env-muted">{goal.pace}</span>}
		</span>
	);
}

/**
 * What a row says in words besides its figures: where it stands (when that isn't just "Open."), a fund's settlement, and why there is
 * no Edit. The weekly card says why once, above its rows, so its rows leave `reason` out.
 */
function RowWords({ row, reason }: { row: EnvelopeRowView; reason: boolean }) {
	return (
		<>
			{row.note !== "" && <span class="env-note">{row.note}</span>}
			{row.settlement !== "" && <span class="env-note">{row.settlement}</span>}
			<GoalLine goal={row.goal} />
			{reason && row.reason !== "" && <p class="env-muted">{row.reason}</p>}
		</>
	);
}

/** Line 2 of a compact row: what is left first (the number to see), then spent, then the total or what a fund started with. */
function KeyFigures({ row }: { row: EnvelopeRowView }) {
	const [left, spent, total] = row.key;
	if (left === undefined || spent === undefined || total === undefined) return null;
	return (
		<span class="env-figures">
			<span class="env-figure">
				<FactFigure fact={left} />
			</span>
			<span class="env-figure">
				{spent.term} <FactFigure fact={spent} />
			</span>
			<span class="env-figure">
				{total.term} <FactFigure fact={total} />
			</span>
		</span>
	);
}

/**
 * One compact row (below 56rem): the name with its Edit button, then Left, Spent and the total, then chips; where it stands and why it
 * can't be changed in words; "See the charges" (44px, for everyone); and a fold with the dates, tag and who made it.
 */
function compactRow(row: EnvelopeRowView, ui: EnvelopesUi, level: 3 | 4, reason: boolean) {
	const chips = chipsOf(row, ui);
	// A weekly row can have both the admin's Change amount (MR-183) and Close this week (MR-184): the first sits on the title's line,
	// the second in the row's own actions line under the facts.
	const edit = row.canEdit || ui.weekly?.canChange(row.id) === true;
	const week = row.weekAction !== undefined;
	return (
		<CompactRow
			title={row.title}
			level={level}
			facts={<KeyFigures row={row} />}
			{...(chips.length > 0 ? { chips } : {})}
			{...(edit && week ? { actions: <WeekButton row={row} ui={ui} /> } : {})}
			trailing={edit ? <EditButton row={row} ui={ui} /> : week ? <WeekButton row={row} ui={ui} /> : undefined}
		>
			<RowWords row={row} reason={reason} />
			<div class="env-row-links">
				<ChargesLink row={row} />
				{row.details.length > 0 && (
					<details class="env-fold">
						<summary>
							{W.details}
							<span class="visually-hidden">{W.detailsFor(row.title)}</span>
						</summary>
						<DetailsList row={row} />
					</details>
				)}
			</div>
		</CompactRow>
	);
}

/** The table's columns (from 56rem): the name alone is the row's header; Left and Spent are plain figures; the last holds "See the charges" and, where core says so, Edit. */
function columnsFor(ui: EnvelopesUi, reason: boolean): readonly ListColumn<EnvelopeRowView>[] {
	const figure = (index: 0 | 1) => (row: EnvelopeRowView) => {
		const fact = row.key.at(index);
		return fact === undefined ? null : <FactFigure fact={fact} />;
	};
	return [
		{
			id: "name",
			header: W.nameTerm,
			rowHeader: true,
			cell: (row) => {
				const chips = chipsOf(row, ui);
				return (
					<>
						<span class="env-name">{row.title}</span>
						{chips.length > 0 && <span class="env-chips">{chips}</span>}
					</>
				);
			},
		},
		{ id: "left", header: W.leftTerm, cell: figure(0) },
		{ id: "spent", header: W.spentTerm, cell: figure(1) },
		{
			id: "amount",
			header: W.amountTerm,
			cell: (row) => {
				const total = row.key.at(2);
				return total === undefined ? null : (
					<>
						<span class="env-term">{total.term}</span>
						<FactFigure fact={total} />
					</>
				);
			},
		},
		{
			id: "status",
			header: W.statusTerm,
			cell: (row) => (
				<>
					<RowWords row={row} reason={reason} />
					<DetailsList row={row} />
				</>
			),
		},
		{
			id: "actions",
			header: W.actionsHeader,
			headerHidden: true,
			cell: (row) => (
				<div class="hb-cell-actions">
					<ChargesLink row={row} />
					<EditButton row={row} ui={ui} />
					<WeekButton row={row} ui={ui} />
				</div>
			),
		},
	];
}

/** The "Close this envelope?" question that stands in for the buttons once Close is pressed. Focus lands on the safe answer. */
function CloseQuestion({ row, ui }: { row: EnvelopeRowView; ui: EnvelopesUi }) {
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

/**
 * What changes the envelope itself, under its form (they are not part of Save): a fund's money back from savings and check back,
 * Close (which asks first) and Reopen. Nothing is drawn for an envelope with none of them.
 */
function MoreActions({ row, ui, level }: { row: EnvelopeRowView; ui: EnvelopesUi; level: 3 | 4 }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const Title = level === 3 ? "h3" : "h4";
	if (!row.canDeposit && !row.canReturn && !row.canCorrect && !row.canGoal && !row.canClose && !row.canReopen)
		return null;
	const busy = ui.changing === row.id;
	return (
		<section class="env-more" aria-labelledby={labelledBy}>
			<Title id={titleId}>{W.moreHeading}</Title>
			<p class="env-muted">{W.moreHint}</p>
			{ui.confirmingClose === row.id ? (
				<CloseQuestion row={row} ui={ui} />
			) : (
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
					{row.canCorrect && (
						<span data-env-focus={`correct:${row.id}`}>
							<Button
								onPress={() => {
									ui.onOpenMoney(row.id, "correct");
								}}
								variant="secondary"
								label={W.correctLabel(row.title)}
							>
								{W.correct}
							</Button>
						</span>
					)}
					{row.canGoal && (
						<span data-env-focus={`goal:${row.id}`}>
							<Button
								onPress={() => {
									ui.onOpenMoney(row.id, "goal");
								}}
								variant="secondary"
								label={row.goal.state === "none" ? W.setGoalLabel(row.title) : W.changeGoalLabel(row.title)}
							>
								{row.goal.state === "none" ? W.setGoal : W.changeGoal}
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
			)}
		</section>
	);
}

const MONEY_ORDER: readonly FundMoneyField[] = ["amount", "day", "note"];

/** A fund's "Money back from savings" / "Give money back" form, in the editor's place. `covering`: it takes the whole screen, so it starts with Back. */
function MoneyFormView({
	ui,
	form,
	title,
	covering,
}: {
	ui: EnvelopesUi;
	form: MoneyForm;
	title: string;
	covering: boolean;
}) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	const base = useId();
	const idOf = (field: FundMoneyField): string => `${base}-${field}`;
	const deposit = form.kind === "deposit";
	const correct = form.kind === "correct";
	const goal = form.kind === "goal";
	const mistakes = MONEY_ORDER.flatMap((field) => {
		const message = ui.moneyErrors[field];
		return message === undefined ? [] : [{ key: field, fieldId: idOf(field), message }];
	});
	return (
		<div class="env-editor">
			<form
				class="env-form env-money"
				aria-labelledby={labelledBy}
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSaveMoney();
				}}
			>
				{covering && (
					<Button onPress={ui.onCancelMoney} variant="secondary" busy={ui.moneySaving}>
						{W.backToList}
					</Button>
				)}
				<Heading level={covering ? 2 : 3} id={headingId} tabIndex={-1} data-env-focus="money-heading">
					{goal
						? W.goalHeading(title)
						: correct
							? W.correctHeading(title)
							: deposit
								? W.depositHeading(title)
								: W.returnHeading(title)}
				</Heading>
				<ErrorSummary
					items={mistakes}
					onPick={(key) => {
						const field = MONEY_ORDER.find((name) => name === key);
						if (field !== undefined) ui.onGoToMoneyField(field);
					}}
					focusAttrs={{ "data-env-focus": "summary" }}
					level={covering ? 3 : 4}
				/>
				<div data-env-focus="money:amount">
					<TextField
						id={idOf("amount")}
						label={goal ? W.goalAmountLabel : correct ? W.correctAmountLabel : W.moneyAmountLabel}
						hint={
							goal
								? W.goalAmountHint
								: correct
									? W.correctAmountHint
									: deposit
										? W.depositAmountHint
										: W.returnAmountHint
						}
						value={form.input.amountText}
						onInput={(value) => {
							ui.onMoneyField("amountText", value);
						}}
						inputMode={correct ? "text" : "decimal"}
						autoComplete="off"
						error={ui.moneyErrors.amount}
					/>
				</div>
				<div data-env-focus="money:day">
					<DateField
						id={idOf("day")}
						label={goal ? W.goalDayLabel : correct ? W.correctDayLabel : W.moneyDayLabel}
						hint={
							goal ? W.goalDayHint : correct ? W.correctDayHint : deposit ? W.depositDayHint : W.returnDayHint
						}
						value={form.input.day}
						onInput={(value) => {
							ui.onMoneyField("day", value);
						}}
						error={ui.moneyErrors.day}
					/>
				</div>
				{!goal && (
					<div data-env-focus="money:note">
						<TextField
							id={idOf("note")}
							label={correct ? W.correctNoteLabel : W.moneyNoteLabel}
							hint={correct ? W.correctNoteHint : W.moneyNoteHint}
							value={form.input.note}
							onInput={(value) => {
								ui.onMoneyField("note", value);
							}}
							autoComplete="off"
							error={ui.moneyErrors.note}
						/>
					</div>
				)}
				<div class="env-actions">
					<Button
						submit
						busy={ui.moneySaving}
						label={
							ui.moneySaving
								? goal
									? W.savingGoal
									: correct
										? W.savingCorrection
										: deposit
											? W.savingDeposit
											: W.savingReturn
								: goal
									? W.saveGoal
									: correct
										? W.saveCorrection
										: deposit
											? W.saveDeposit
											: W.saveReturn
						}
					>
						{ui.moneySaving
							? W.saving
							: goal
								? W.saveGoal
								: correct
									? W.saveCorrection
									: deposit
										? W.saveDeposit
										: W.saveReturn}
					</Button>
					<Button onPress={ui.onCancelMoney} variant="secondary" busy={ui.moneySaving}>
						{W.cancelMoney}
					</Button>
				</div>
			</form>
		</div>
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

const FORM_ORDER: readonly EnvelopeFormField[] = ["name", "tag", "kind", "start", "end", "amount", "private"];

/** The add / edit form. `covering`: it takes the whole screen in place of the list (a phone), so it starts with a Back button. */
function EnvelopeForm({
	ui,
	form,
	covering,
}: {
	ui: EnvelopesUi;
	form: EnvelopeFormInput;
	covering: boolean;
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const base = useId();
	const idOf = (field: EnvelopeFormField): string => `${base}-${field}`;
	const adding = ui.editing?.kind !== "edit";
	const { current, editedRow } = ui;
	const mistakes = FORM_ORDER.flatMap((field) => {
		const message = ui.errors[field];
		return message === undefined ? [] : [{ key: field, fieldId: idOf(field), message }];
	});
	return (
		<div class="env-editor">
			<form
				class="env-form"
				aria-labelledby={labelledBy}
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSave();
				}}
			>
				{covering && (
					<Button onPress={ui.onCancel} variant="secondary" busy={ui.saving}>
						{W.backToList}
					</Button>
				)}
				<Heading level={covering ? 2 : 3} id={titleId} tabIndex={-1} data-env-focus="form-heading">
					{adding ? W.formAddHeading : W.formEditHeading}
				</Heading>
				{current?.closedOn != null && <p class="env-muted">{W.closedNote}</p>}
				<ErrorSummary
					items={mistakes}
					onPick={(key) => {
						const field = FORM_ORDER.find((name) => name === key);
						if (field !== undefined) ui.onGoToField(field);
					}}
					focusAttrs={{ "data-env-focus": "summary" }}
					level={covering ? 3 : 4}
				/>
				<div data-env-focus="field:name">
					<TextField
						id={idOf("name")}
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
						id={idOf("tag")}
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
				<div id={idOf("kind")} data-env-focus="field:kind">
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
						id={idOf("start")}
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
						id={idOf("end")}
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
						id={idOf("amount")}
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
				<div id={idOf("private")} data-env-focus="field:private">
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
			{!adding && editedRow !== undefined && <MoreActions row={editedRow} ui={ui} level={covering ? 3 : 4} />}
		</div>
	);
}

/** The open editor: the form, or a fund's money form. Drawn beside or under the table (from 56rem) or in place of the list (a phone). */
function editorOf({ ui, covering }: { ui: EnvelopesUi; covering: boolean }) {
	if (ui.money !== undefined) {
		// Keyed on the fund and the kind, so another fund's form starts fresh.
		return (
			<MoneyFormView
				key={`${ui.money.id}:${ui.money.kind}`}
				ui={ui}
				form={ui.money}
				title={ui.editedRow?.title ?? ""}
				covering={covering}
			/>
		);
	}
	if (ui.editing !== undefined && ui.form !== undefined) {
		return (
			<EnvelopeForm
				key={ui.editing.kind === "edit" ? ui.editing.id : "new"}
				ui={ui}
				form={ui.form}
				covering={covering}
			/>
		);
	}
	return undefined;
}

/** The fund whose correction was just made, while the status box may still offer its Undo. */
function undoableOf(ctrl: EnvelopesController): EnvelopesUi["undoable"] {
	const made = ctrl.madeCorrection.value;
	if (made === undefined) return undefined;
	const row = ctrl.page();
	const named = [...(row?.open ?? []), ...(row?.closed ?? [])].find((r) => r.id === made.fundId);
	return { fundName: named?.title ?? "" };
}

function ListCard({ view, ui, table }: { view: EnvelopesPageView; ui: EnvelopesUi; table: boolean }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	// With the form open, the empty state's Add would only start it over.
	const formOpen = editorOpen(ui);
	const layout = table ? "table" : "list";
	return (
		<section class="card env-list-card" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-env-focus="list-heading">
				{W.listHeading}
			</h2>
			<ListCounts countText={view.countText} problemText={view.problemText} />
			{!view.empty && (
				<div class="env-add" data-env-focus="add">
					<Button onPress={ui.onAdd}>{W.add}</Button>
				</div>
			)}
			{ui.stale && (
				<Banner tone="caution" title={W.staleTitle}>
					<p>{W.staleBody}</p>
					<Button onPress={ui.onRefresh}>{W.tryAgain}</Button>
				</Banner>
			)}
			{view.empty ? (
				<EmptyState
					title={W.emptyTitle}
					{...(formOpen
						? {}
						: { add: { label: W.add, onPress: ui.onAdd, attrs: { "data-env-focus": "add" } } })}
				>
					{W.emptyBody}
				</EmptyState>
			) : (
				<>
					<h3>{W.openHeading}</h3>
					{view.open.length === 0 ? (
						<p class="env-muted">{W.noneOpen}</p>
					) : (
						<DataList
							rows={view.open}
							rowKey={(row) => row.id}
							caption={W.listCaption}
							columns={columnsFor(ui, true)}
							compact={(row) => compactRow(row, ui, 4, true)}
							layout={layout}
							dense
						/>
					)}
					{view.closed.length > 0 && (
						<>
							<h3>{W.closedHeading}</h3>
							<DataList
								rows={view.closed}
								rowKey={(row) => row.id}
								caption={W.closedCaption}
								columns={columnsFor(ui, true)}
								compact={(row) => compactRow(row, ui, 4, true)}
								layout={layout}
								dense
							/>
						</>
					)}
				</>
			)}
		</section>
	);
}

function WeeklyCard({ view, ui, table }: { view: EnvelopesPageView; ui: EnvelopesUi; table: boolean }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const root = useRef<HTMLElement>(null);
	useWeeklyFocus(root, ui.weekly);
	if (view.weekly.length === 0) return null;
	return (
		<section class="card env-weekly-card" aria-labelledby={labelledBy} ref={root}>
			<h2 id={titleId}>{W.weeklyHeading}</h2>
			<p class="env-muted">{view.weeklyNote}</p>
			{ui.weekly !== undefined && <WeeklyStatus weekly={ui.weekly} />}
			<DataList
				rows={view.weekly}
				rowKey={(row) => row.id}
				caption={W.weeklyCaption}
				columns={columnsFor(ui, false)}
				compact={(row) => compactRow(row, ui, 3, false)}
				layout={table ? "table" : "list"}
				dense
			/>
			{ui.weekly?.open !== undefined && <WeeklyAmountForm weekly={ui.weekly} />}
		</section>
	);
}

/** Everything the Envelopes page is drawn from, so any state can be shown without data. */
export interface EnvelopesViewProps {
	readonly state: "loading" | "error" | "ready";
	/** Why it couldn't load, in words. */
	readonly message: string;
	/** The list in words; none until it has loaded. */
	readonly view: EnvelopesPageView | undefined;
	/** Only for `/gallery` and tests: draw the table or the compact list at any width. The page reads the width. */
	readonly layout?: "table" | "list";
	readonly ui: EnvelopesUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function EnvelopesView({ state, message, view, layout, ui, focus, onRetry }: EnvelopesViewProps) {
	const root = useRef<HTMLDivElement>(null);
	const wideScreen = useWideList();
	const table = layout === undefined ? wideScreen : layout === "table";
	const covered = coversList(table, editorOpen(ui));
	/** Focus on the element marked `name`, if it is on the page: itself for the ones that take focus themselves, otherwise the control inside it. */
	const focusOn = (name: string): boolean => {
		const target = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-env-focus]") ?? []).find(
			(el) => el.dataset["envFocus"] === name,
		);
		if (target === undefined) return false;
		const inner = OWN_FOCUS.has(name) ? target : target.querySelector<HTMLElement>("input, select, button");
		(inner ?? target).focus();
		return true;
	};
	useLayoutEffect(() => {
		if (focus.seq === 0) return;
		const id =
			focus.id === "form"
				? (editorFocusTarget(ui) ?? "status")
				: focus.id === "money-form"
					? "money-heading"
					: focus.id;
		// A row's own button can be gone (the row closed, or its form replaced the button): the list's heading is the place to be.
		const fallbacks = /^(edit|add|keep|close|reopen|deposit|giveback|goal|week):|^add$/.test(id)
			? ["list-heading"]
			: [];
		[id, ...fallbacks].some(focusOn);
	}, [focus.id, focus.seq]);
	// The editor moves when the width crosses 56rem (beside the list, or in its place: two places in the DOM): if focus was inside it,
	// it fell to the page, so it goes back to the editor.
	const wasTable = useRef(table);
	useLayoutEffect(() => {
		if (wasTable.current === table) return;
		wasTable.current = table;
		const active = document.activeElement;
		const target = editorFocusTarget(ui);
		const lost =
			active === null ||
			active === document.body ||
			(typeof active.checkVisibility === "function" && !active.checkVisibility());
		if (target !== undefined && lost) focusOn(target);
	}, [table]);
	return (
		<div class="env-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<>
					<div tabIndex={-1} role="status" class="env-notice-box" data-env-focus="status">
						{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
					</div>
					{ui.undoable !== undefined && ui.notice?.kind === "saved" && (
						<div class="env-actions env-undo">
							<Button
								onPress={ui.onUndoCorrection}
								variant="secondary"
								busy={ui.moneySaving}
								label={W.undoCorrectionLabel(ui.undoable.fundName)}
							>
								{W.undoCorrection}
							</Button>
						</div>
					)}
					{covered && <div class="hb-panel env-cover">{editorOf({ ui, covering: true })}</div>}
					{/* While an editor covers the list the list is only hidden, so the page keeps its place. */}
					<div class="env-main" hidden={covered}>
						<p class="env-intro">{W.intro}</p>
						<ListSplit panel={table ? editorOf({ ui, covering: false }) : undefined}>
							<ListCard view={view} ui={ui} table={table} />
						</ListSplit>
						<WeeklyCard view={view} ui={ui} table={table} />
					</div>
				</>
			)}
		</div>
	);
}

/** The weekly card's signals, as the plain props it draws. */
function weeklyUi(weekly: WeeklyAmountController): WeeklyUi {
	return {
		open: weekly.open.value,
		record: weekly.current(),
		form: weekly.form.value,
		errors: weekly.errors.value,
		warnings: weekly.warnings(),
		choices: weekly.choices(),
		saving: weekly.saving.value,
		notice: weekly.notice.value,
		focus: weekly.focus.value,
		canChange: weekly.canChange,
		onOpen: weekly.openFor,
		onField: weekly.setField,
		onSave: () => {
			void weekly.save();
		},
		onCancel: weekly.cancel,
		onGoToField: weekly.goToField,
	};
}

/** The view wired to the page's controller. */
export function EnvelopesBody({
	ctrl,
	weekly,
}: {
	ctrl: EnvelopesController;
	weekly?: WeeklyAmountController;
}) {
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
				editedRow: ctrl.editedRow(),
				errors: ctrl.errors.value,
				warnings: ctrl.warnings(),
				saving: ctrl.saving.value,
				money: ctrl.moneyForm.value,
				moneyErrors: ctrl.moneyErrors.value,
				moneySaving: ctrl.moneySaving.value,
				undoable: undoableOf(ctrl),
				confirmingClose: ctrl.confirmingClose.value,
				changing: ctrl.changing.value,
				notice: ctrl.notice.value,
				stale: ctrl.staleList.value,
				onGoToField: ctrl.goToField,
				onGoToMoneyField: ctrl.goToMoneyField,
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
				onUndoCorrection: () => {
					void ctrl.undoCorrection();
				},
				onAskClose: ctrl.askClose,
				onCancelClose: ctrl.cancelClose,
				onClose: (id) => {
					void ctrl.close(id);
				},
				onReopen: (id) => {
					void ctrl.reopen(id);
				},
				onWeek: (id, action) => {
					void (action === "close" ? ctrl.closeWeek(id) : ctrl.reopenWeek(id));
				},
				onRefresh: () => {
					void ctrl.refresh();
				},
				...(weekly === undefined ? {} : { weekly: weeklyUi(weekly) }),
			}}
			onRetry={() => {
				void ctrl.start();
			}}
		/>
	);
}

/**
 * Envelopes: the list of custom and fund envelopes. Everyone reads it and follows "See the charges"; both people have the form to
 * make or change one, and Close and Reopen (MR-132). The weekly envelopes are locked for both. Another person's private envelope
 * shows only its amount, spent and left, to the admin and the member alike: nobody but the maker reads a private envelope by name.
 */
export function EnvelopesPage({ role, source }: { role: Role; source: DataSource }) {
	const [ctrl] = useState(() => createEnvelopesController(source, role));
	const [weekly] = useState(() =>
		createWeeklyAmountController(source, role, {
			snapshot: () => (ctrl.load.value.kind === "ready" ? ctrl.load.value.snapshot : undefined),
			refresh: ctrl.refresh,
		}),
	);
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="env">
			<h1 class="page-title">{W.title}</h1>
			<AskBobDock source={source} />
			<EnvelopesBody ctrl={ctrl} weekly={weekly} />
			{/* Under the envelopes once they have loaded: while the page itself is loading or has failed, it says so once. */}
			{ctrl.load.value.kind === "ready" && <SaleEventsSection role={role} source={source} />}
		</div>
	);
}
