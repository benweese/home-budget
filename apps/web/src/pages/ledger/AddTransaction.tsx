import {
	INCOME_ENVELOPE_HINT,
	INCOME_NO_ENVELOPE,
	type AddField,
	OWNER_LABEL,
	type PickerTag,
	type LedgerAddForm,
	type LedgerDirection,
} from "@home-budget/core";
import { useLayoutEffect, useRef } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { ChoiceField } from "../../components/ChoiceField.tsx";
import { DateField } from "../../components/DateField.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TagPicker } from "../../components/TagPicker.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { FieldErrors, Notice } from "./ledger-controller.ts";

/** The form as the person has filled it, and what the last press said. Plain values, so the gallery can show every state. */
export interface AddTransactionUi {
	readonly direction: LedgerDirection;
	readonly amount: string;
	readonly note: string;
	readonly day: string;
	readonly envelopeId: string;
	readonly isPrivate: boolean;
	/** Who it is for; "" = nobody picked, so the field shows the person adding. */
	readonly ownerId: string;
	/** The defined tags the picker offers (not archived); none (or none given): no picker. */
	readonly tags?: readonly PickerTag[] | undefined;
	readonly errors: FieldErrors;
	/** "Nothing was added. Fix the 2 marked fields and try again." or "". */
	readonly summary: string;
	/** After an Add that couldn't run: the field to move focus to (a new `seq` each time). */
	readonly invalid?: { readonly field: AddField; readonly seq: number } | undefined;
	/** Counts up each time the form opens: focus goes to its first field. */
	readonly openSeq: number;
	readonly adding: boolean;
	readonly notice?: Notice | undefined;
	/** Counts up on each notice: focus goes to it. */
	readonly noticeSeq: number;
	/** The entry whose Undo is on its way. */
	readonly undoing?: string | undefined;
	/** Alias names to type ahead with in "What is it?" (MR-201); none = the field has no list. */
	readonly suggestions?: readonly string[] | undefined;
}

/** What the "Add a transaction" form's fields and buttons call. */
export interface AddTransactionActions {
	readonly setDirection: (value: LedgerDirection) => void;
	readonly setAmount: (value: string) => void;
	readonly setNote: (value: string) => void;
	readonly setDay: (value: string) => void;
	readonly setEnvelope: (value: string) => void;
	readonly setPrivate: (value: boolean) => void;
	readonly setOwner: (value: string) => void;
	readonly add: () => void;
	readonly close: () => void;
	readonly undo: (entryId: string) => void;
}

/** What the "Add a transaction" form is drawn from. */
export interface AddTransactionProps {
	form: LedgerAddForm;
	ui: AddTransactionUi;
	actions: AddTransactionActions;
	/** The id the page's "Add a transaction" button points at (aria-controls). */
	id: string;
	/** The title's id, so the section is named by it. */
	titleId: string;
	/** An add is out: Close says why it can't be pressed now (its outcome would have nowhere to be said). */
	closeBlocked?: boolean;
}

/**
 * "Add a transaction": a charge (money out) or income (money in), on the page, no dialog. Income has no envelope, so that
 * field is off with its reason beside it. Each mistake sits on its field and in one summary, and focus goes to the first bad
 * field; what happened after an add is said in a status box that is on the page before it has words and takes focus, with
 * Undo for the transaction just added (a deleted-for-good Undo, so its words say so).
 */
export function AddTransaction({
	form,
	ui,
	actions,
	id,
	titleId,
	closeBlocked = false,
}: AddTransactionProps) {
	const amountBox = useRef<HTMLInputElement>(null);
	const noteBox = useRef<HTMLInputElement>(null);
	const dayBox = useRef<HTMLInputElement>(null);
	const envelopeBox = useRef<HTMLSelectElement>(null);
	const noticeBox = useRef<HTMLDivElement>(null);
	const income = ui.direction === "in";
	// Money in takes only a fund; with no fund to pick the field stays off.
	const incomeEnvelopeOn = form.directions.find((x) => x.value === "in")?.envelopeEnabled === true;
	const invalid = ui.invalid;
	useLayoutEffect(() => {
		if (invalid === undefined) return;
		const target = { amount: amountBox, note: noteBox, day: dayBox, envelope: envelopeBox }[invalid.field];
		target.current?.focus();
	}, [invalid]);
	useLayoutEffect(() => {
		if (ui.openSeq > 0) amountBox.current?.focus();
	}, [ui.openSeq]);
	useLayoutEffect(() => {
		if (ui.noticeSeq > 0) noticeBox.current?.focus();
	}, [ui.noticeSeq]);
	const direction = form.directions.find((d) => d.value === ui.direction);
	const notice = ui.notice;
	return (
		<section id={id} class="card ledger-add" aria-labelledby={useLabelledBy(titleId)}>
			<h2 id={titleId}>{form.title}</h2>
			<form
				class="ledger-add-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					actions.add();
				}}
			>
				<ChoiceField
					legend="Is it money out or money in?"
					value={ui.direction}
					options={form.directions.map((d) => ({ value: d.value, label: d.label }))}
					onChange={(value) => {
						actions.setDirection(value === "in" ? "in" : "out");
					}}
				/>
				<div class="ledger-add-grid ledger-add-grid--3">
					<TextField
						label="Amount"
						{...(direction === undefined ? {} : { hint: direction.amountHint })}
						value={ui.amount}
						onInput={actions.setAmount}
						inputMode="decimal"
						autoComplete="off"
						error={ui.errors.amount}
						inputRef={amountBox}
					/>
					<TextField
						label="What is it?"
						{...(direction === undefined ? {} : { hint: direction.noteHint })}
						value={ui.note}
						onInput={actions.setNote}
						autoComplete="off"
						maxLength={form.noteMaxLength}
						error={ui.errors.note}
						inputRef={noteBox}
						suggestions={ui.suggestions}
					/>
					<DateField
						label="Which day?"
						value={ui.day}
						onInput={actions.setDay}
						min={form.pickDay.min}
						max={form.pickDay.max}
						error={ui.errors.day}
						inputRef={dayBox}
					/>
				</div>
				{/* One full-width row under the note: the grid above is the page's own and stays as it is. */}
				<TagPicker
					tags={ui.tags ?? []}
					note={ui.note}
					maxLength={form.noteMaxLength}
					onNote={actions.setNote}
				/>
				<SelectField
					label="Which envelope?"
					value={ui.envelopeId}
					options={income ? form.incomeEnvelopeOptions : form.envelopeOptions}
					onChange={actions.setEnvelope}
					{...(income ? { hint: incomeEnvelopeOn ? INCOME_ENVELOPE_HINT : INCOME_NO_ENVELOPE } : {})}
					error={ui.errors.envelope}
					selectRef={envelopeBox}
					disabled={income && !incomeEnvelopeOn}
				/>
				<SelectField
					label={OWNER_LABEL}
					value={ui.ownerId === "" ? form.ownerId : ui.ownerId}
					options={form.ownerOptions}
					onChange={actions.setOwner}
				/>
				<CheckboxField
					label={form.private.label}
					hint={form.private.hint}
					checked={ui.isPrivate}
					onChange={actions.setPrivate}
				/>
				<div ref={noticeBox} tabIndex={-1} role="status" class="ledger-notice-box">
					{ui.summary !== "" && <Banner tone="bad" title={ui.summary} />}
					{notice?.kind === "added" && (
						<Banner tone="good" title={notice.text}>
							<Button
								variant="secondary"
								label={`Undo adding ${notice.undoName}`}
								busy={ui.undoing === notice.entryId}
								onPress={() => {
									actions.undo(notice.entryId);
								}}
							>
								Undo
							</Button>
						</Banner>
					)}
					{notice?.kind === "undone" && <Banner tone="info" title={notice.text} />}
					{notice?.kind === "undo-refused" && (
						<Banner tone="bad" title="Not undone">
							<p>{notice.text}</p>
						</Banner>
					)}
					{notice?.kind === "problem" && <Banner tone="bad" title={notice.text} />}
				</div>
				<div class="ledger-add-buttons">
					<Button submit busy={ui.adding}>
						{ui.adding ? "Adding…" : form.submitLabel}
					</Button>
					<Button
						variant="secondary"
						onPress={actions.close}
						{...(closeBlocked ? { unavailableReason: "Wait until it is added." } : {})}
					>
						Close
					</Button>
				</div>
			</form>
		</section>
	);
}
