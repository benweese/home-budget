import {
	OWNER_LABEL,
	type AddField,
	type EntryStatus,
	type LedgerEditForm,
	type PickerTag,
	type RenameOffer,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { DateField } from "../../components/DateField.tsx";
import { Icon } from "../../components/Icon.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TagPicker } from "../../components/TagPicker.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { EditNotice, FieldErrors } from "./ledger-controller.ts";

/** The edit form as the person has left it, and what the last press said. Plain values, so the gallery can show every state. */
export interface EditTransactionUi {
	readonly amount: string;
	readonly note: string;
	readonly day: string;
	readonly envelopeId: string;
	readonly status: EntryStatus;
	readonly isPrivate: boolean;
	/** Whose it is to become; "" = nothing picked, so the field shows who it belongs to. */
	readonly ownerId: string;
	/** The defined tags the picker offers (not archived); none (or none given): no picker. */
	readonly tags?: readonly PickerTag[] | undefined;
	readonly errors: FieldErrors;
	/** "Nothing was saved. Fix the 2 marked fields and try again." or "". */
	readonly summary: string;
	/** After a Save that couldn't run: the field to move focus to (a new `seq` each time). */
	readonly invalid?: { readonly field: AddField; readonly seq: number } | undefined;
	/** Counts up each time a transaction opens: focus goes to its first open field. */
	readonly openSeq: number;
	readonly saving: boolean;
	/** The confirm box of "Remove this transaction" is showing. */
	readonly confirmRemove: boolean;
	readonly removing: boolean;
	/** The admin's confirm box of "Unlock this line" is showing. */
	readonly confirmUnlock: boolean;
	/** An unlock or a lock again is on its way. */
	readonly locking: boolean;
	readonly notice?: EditNotice | undefined;
	/** Counts up on each notice: a notice that is a problem or an answer to Undo takes focus. */
	readonly noticeSeq: number;
	/** The Undo that is on its way. */
	readonly undoing?: string | undefined;
	/** Alias names to type ahead with in "What is it?" (MR-201); none = the field has no list. */
	readonly suggestions?: readonly string[] | undefined;
	/** The admin's offer after a rename of a line the bank made (MR-202), and whether its box is ticked; none = no offer. */
	readonly rename?: { readonly offer: RenameOffer; readonly checked: boolean } | undefined;
}

/** What the edit form's fields and buttons call. */
export interface EditTransactionActions {
	readonly setAmount: (value: string) => void;
	readonly setNote: (value: string) => void;
	readonly setDay: (value: string) => void;
	readonly setEnvelope: (value: string) => void;
	readonly setStatus: (value: EntryStatus) => void;
	readonly setPrivate: (value: boolean) => void;
	readonly setOwner: (value: string) => void;
	/** Ticks or unticks the rename offer's box. */
	readonly setRename: (on: boolean) => void;
	readonly save: () => void;
	readonly askRemove: () => void;
	readonly keepIt: () => void;
	readonly removeIt: () => void;
	/** The admin's "Unlock this line" asks first; "No, keep it locked" leaves it; "Yes, unlock it" goes on. */
	readonly askUnlock: () => void;
	readonly keepLocked: () => void;
	readonly unlockIt: () => void;
	/** "Lock it again": one press. */
	readonly relockIt: () => void;
	/** Close: nothing is saved, and focus goes back to the transaction's button. */
	readonly close: () => void;
	readonly undo: (undoId: string) => void;
	/** Close on the line that says what was done. */
	readonly dismiss: () => void;
}

/** What the form that edits one transaction is drawn from. */
export interface EditTransactionProps {
	/** What core says is open on this transaction; none when the form has shut and only the last change's line is left. */
	form?: LedgerEditForm | undefined;
	ui: EditTransactionUi;
	actions: EditTransactionActions;
	/** The title's id, so the section is named by it. */
	titleId: string;
	/** The "Look at this later" group (MR-248): the page's, or a gallery state's. Left out = the form has none. */
	lookLater?: ComponentChildren;
	/** The "Your note" group (MR-270): the page's, or a gallery state's. Left out = the form has none. */
	lineNote?: ComponentChildren;
}

/** The section's heading once the form has shut and only the line about the change is left. */
export const EDIT_DONE_TITLE = "Edit transaction";

/** What each kind of notice looks like: a green line with Undo after a save or a remove, a plain one after Undo, red for a problem. */
function Notice({
	notice,
	undoing,
	onUndo,
}: {
	notice: EditNotice;
	undoing: string | undefined;
	onUndo: (undoId: string) => void;
}) {
	switch (notice.kind) {
		case "saved":
		case "removed":
			return (
				<Banner tone="good" title={notice.text}>
					<Button
						variant="secondary"
						label={notice.undoName}
						busy={undoing === notice.undoId}
						onPress={() => {
							onUndo(notice.undoId);
						}}
					>
						Undo
					</Button>
				</Banner>
			);
		case "undone":
			return <Banner tone="info" title={notice.text} />;
		case "lock":
			return <Banner tone="good" title={notice.text} />;
		case "undo-refused":
			return (
				<Banner tone="bad" title="Not undone">
					<p>{notice.text}</p>
				</Banner>
			);
		case "problem":
			return <Banner tone="bad" title={notice.text} />;
	}
}

/**
 * The one line under "What is it?" after the admin renames a line the bank made (MR-202): a native box, never ticked for
 * them. The alias is written only on Save (after the line), so the words say what Save will do. When the offer can't be
 * made the line says why, in plain words, with no box.
 */
function RenameLine({
	offer,
	checked,
	onChange,
}: {
	offer: RenameOffer;
	checked: boolean;
	onChange: (on: boolean) => void;
}) {
	// The reason sits in a polite live region (aria-live, not role="status": the form has two status boxes, the edit's own
	// (`data-edit-status`) and, when the page has flags, the "Look at this later" group's, and the page's tests count on those) that is on the page before it has words, so a screen reader says it when it appears (the offer
	// comes and goes as the name is typed) without cutting in on what is being typed.
	return (
		<>
			{(offer.kind === "add-spelling" || offer.kind === "new-alias") && (
				<CheckboxField label={offer.label} hint={offer.hint} checked={checked} onChange={onChange} />
			)}
			<div aria-live="polite">
				{offer.kind === "blocked" && (
					<p class="hb-hint" data-rename-blocked="">
						{`The bank's name can't be saved as an alias. ${offer.message}`}
					</p>
				)}
			</div>
		</>
	);
}

/**
 * "Edit transaction: <name>": on the page, in the Add form's spot, no dialog. What is open comes from core's form (an open
 * transaction has every field; a locked one is read-only with its reason, a Private box with its own Save, the envelope of a bank line with none and the note only
 * when it needed one; another person's Private one is read-only and says only they can undo it). Each mistake sits on its
 * field and in one summary, and focus goes to the first bad field. What a Save, Remove or Undo did is said in a status box
 * that is on the page before it has words, with Undo for the change just made. "Remove this transaction" asks first, in a
 * confirm box (Planned and Charged only; the other states say why there is no button).
 */
export function EditTransaction({ form, ui, actions, titleId, lookLater, lineNote }: EditTransactionProps) {
	const amountBox = useRef<HTMLInputElement>(null);
	const noteBox = useRef<HTMLInputElement>(null);
	const dayBox = useRef<HTMLInputElement>(null);
	const envelopeBox = useRef<HTMLSelectElement>(null);
	const section = useRef<HTMLElement>(null);
	const reasonBox = useRef<HTMLDivElement>(null);
	const noticeBox = useRef<HTMLDivElement>(null);
	const confirmBox = useRef<HTMLDivElement>(null);
	const removeButton = useRef<HTMLButtonElement>(null);
	const unlockBox = useRef<HTMLDivElement>(null);
	const unlockButton = useRef<HTMLButtonElement>(null);
	const labelledBy = useLabelledBy(titleId);
	const confirmId = useId();
	const unlockId = useId();
	const invalid = ui.invalid;
	const notice = ui.notice;
	useLayoutEffect(() => {
		if (invalid === undefined) return;
		const target = { amount: amountBox, note: noteBox, day: dayBox, envelope: envelopeBox }[invalid.field];
		target.current?.focus();
	}, [invalid]);
	useLayoutEffect(() => {
		if (ui.openSeq === 0 || form === undefined) return;
		// The first thing the person can change; a transaction with nothing to change reads its reason.
		const first =
			form.amount.editable && form.mode === "open"
				? amountBox.current
				: form.note.editable
					? noteBox.current
					: form.envelope.editable
						? envelopeBox.current
						: section.current?.querySelector<HTMLElement>('input[type="checkbox"]');
		(first ?? reasonBox.current ?? noticeBox.current)?.focus();
	}, [ui.openSeq]);
	useLayoutEffect(() => {
		// A saved or removed line keeps focus away: the page returns it to the entry button, or to this line after a remove.
		if (
			ui.noticeSeq > 0 &&
			notice !== undefined &&
			notice.kind !== "saved" &&
			notice.kind !== "removed" &&
			!(notice.kind === "problem" && notice.quiet === true)
		) {
			noticeBox.current?.focus();
		}
	}, [ui.noticeSeq]);
	const confirming = ui.confirmRemove;
	const wasConfirming = useRef(false);
	useLayoutEffect(() => {
		if (confirming) confirmBox.current?.focus();
		else if (wasConfirming.current && !ui.removing) removeButton.current?.focus();
		wasConfirming.current = confirming;
	}, [confirming]);

	const unlocking = ui.confirmUnlock;
	const wasUnlocking = useRef(false);
	useLayoutEffect(() => {
		if (unlocking) unlockBox.current?.focus();
		// "No, keep it locked" puts focus back on the button that asked; a refusal or an unlock says it in the status box instead.
		else if (wasUnlocking.current && !ui.locking && ui.notice === undefined) unlockButton.current?.focus();
		wasUnlocking.current = unlocking;
	}, [unlocking]);

	const status = (
		<div ref={noticeBox} tabIndex={-1} role="status" class="ledger-notice-box" data-edit-status="">
			{ui.summary !== "" && <Banner tone="bad" title={ui.summary} />}
			{notice !== undefined && <Notice notice={notice} undoing={ui.undoing} onUndo={actions.undo} />}
		</div>
	);

	// One return for both: the status box stays in the same place among the section's children, so it is one node for the
	// whole life of the section and a screen reader announces the words put into it (a node that arrives with words is not).
	if (form === undefined) {
		return (
			<section ref={section} class="card ledger-edit" aria-labelledby={labelledBy}>
				<h2 id={titleId}>{EDIT_DONE_TITLE}</h2>
				{status}
				<div class="ledger-add-buttons">
					<Button variant="secondary" onPress={actions.dismiss}>
						Close
					</Button>
				</div>
			</section>
		);
	}

	const open = form.mode === "open";
	return (
		<section ref={section} class="card ledger-edit" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{form.title}</h2>
			{status}
			{form.facts.length > 0 && (
				<dl class="ledger-facts">
					{form.facts.map((fact) => (
						<div key={fact.label} class="ledger-fact">
							<dt>{fact.label}</dt>
							<dd class={fact.label === "Amount" ? "hb-amount" : undefined}>{fact.value}</dd>
						</div>
					))}
				</dl>
			)}
			{form.banner !== undefined && (
				<div ref={reasonBox} tabIndex={-1} class="ledger-reason">
					<p>
						<Icon name={form.banner.icon} /> <strong>{form.banner.lead}</strong> {form.banner.text}
					</p>
				</div>
			)}
			<form
				class="ledger-add-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					actions.save();
				}}
			>
				{open && (
					<>
						<div class="ledger-add-grid ledger-add-grid--3">
							<TextField
								label="Amount"
								hint={form.amount.hint}
								value={ui.amount}
								onInput={actions.setAmount}
								inputMode="decimal"
								autoComplete="off"
								readOnly={!form.amount.editable}
								error={ui.errors.amount}
								inputRef={amountBox}
							/>
							<TextField
								label="What is it?"
								hint={form.note.hint}
								value={ui.note}
								onInput={actions.setNote}
								autoComplete="off"
								maxLength={form.note.maxLength}
								error={ui.errors.note}
								inputRef={noteBox}
								suggestions={ui.suggestions}
							/>
							<DateField
								label="Which day?"
								value={ui.day}
								onInput={actions.setDay}
								min={form.day.min}
								max={form.day.max}
								readOnly={!form.day.editable}
								{...(form.day.hint === undefined ? {} : { hint: form.day.hint })}
								error={ui.errors.day}
								inputRef={dayBox}
							/>
						</div>
						{ui.rename !== undefined && (
							<RenameLine offer={ui.rename.offer} checked={ui.rename.checked} onChange={actions.setRename} />
						)}
						{/* One full-width row under the note: the grid above is the page's own and stays as it is. */}
						<TagPicker
							tags={ui.tags ?? []}
							note={ui.note}
							maxLength={form.note.maxLength}
							onNote={actions.setNote}
						/>
						<div class="ledger-add-grid">
							<SelectField
								label="Which envelope?"
								value={ui.envelopeId}
								options={form.envelope.options}
								onChange={actions.setEnvelope}
								{...(form.envelope.hint === undefined ? {} : { hint: form.envelope.hint })}
								error={ui.errors.envelope}
								selectRef={envelopeBox}
								disabled={!form.envelope.editable}
							/>
							<SelectField
								label="Status"
								value={ui.status}
								options={form.status.options}
								onChange={(value) => {
									const found = form.status.options.find((o) => o.value === value);
									if (found !== undefined) actions.setStatus(found.value);
								}}
								hint={form.status.hint}
							/>
						</div>
						{form.owner !== undefined && (
							<SelectField
								label={OWNER_LABEL}
								value={form.owner.editable && ui.ownerId !== "" ? ui.ownerId : form.values.ownerId}
								options={form.owner.options}
								onChange={actions.setOwner}
								hint={form.owner.hint}
								disabled={!form.owner.editable}
							/>
						)}
					</>
				)}
				{!open && form.note.editable && (
					<>
						<TextField
							label="What is it?"
							hint={form.note.hint}
							value={ui.note}
							onInput={actions.setNote}
							autoComplete="off"
							maxLength={form.note.maxLength}
							error={ui.errors.note}
							inputRef={noteBox}
							suggestions={ui.suggestions}
						/>
						<TagPicker
							tags={ui.tags ?? []}
							note={ui.note}
							maxLength={form.note.maxLength}
							onNote={actions.setNote}
						/>
					</>
				)}
				{!open && form.note.editable && ui.rename !== undefined && (
					<RenameLine offer={ui.rename.offer} checked={ui.rename.checked} onChange={actions.setRename} />
				)}
				{!open && form.envelope.editable && (
					<SelectField
						label="Which envelope?"
						value={ui.envelopeId}
						options={form.envelope.options}
						onChange={actions.setEnvelope}
						{...(form.envelope.hint === undefined ? {} : { hint: form.envelope.hint })}
						error={ui.errors.envelope}
						selectRef={envelopeBox}
					/>
				)}
				{form.private !== undefined && (
					<CheckboxField
						label={form.private.label}
						hint={form.private.hint}
						checked={ui.isPrivate}
						onChange={actions.setPrivate}
					/>
				)}
				{lineNote}
				{lookLater}
				{confirming && (
					<div
						ref={confirmBox}
						tabIndex={-1}
						role="group"
						aria-labelledby={confirmId}
						aria-describedby={`${confirmId}-what`}
						class="ledger-confirm"
					>
						<p>
							<strong id={confirmId}>{form.remove.question}</strong>{" "}
							<span id={`${confirmId}-what`}>{form.remove.consequence}</span>
						</p>
						<div class="ledger-add-buttons">
							<Button variant="danger" busy={ui.removing} onPress={actions.removeIt}>
								{ui.removing ? "Removing…" : form.remove.yesLabel}
							</Button>
							<Button variant="secondary" onPress={actions.keepIt}>
								{form.remove.noLabel}
							</Button>
						</div>
					</div>
				)}
				{unlocking && form.lock?.kind === "unlock" && (
					<div
						ref={unlockBox}
						tabIndex={-1}
						role="group"
						aria-labelledby={unlockId}
						aria-describedby={`${unlockId}-what`}
						class="ledger-confirm ledger-confirm--unlock"
					>
						<p>
							<strong id={unlockId}>{form.lock.question}</strong>{" "}
							<span id={`${unlockId}-what`}>{form.lock.consequence}</span>
						</p>
						<div class="ledger-add-buttons">
							<Button busy={ui.locking} onPress={actions.unlockIt}>
								{ui.locking ? "Unlocking…" : form.lock.yesLabel}
							</Button>
							<Button variant="secondary" onPress={actions.keepLocked}>
								{form.lock.noLabel}
							</Button>
						</div>
					</div>
				)}
				<div class="ledger-add-buttons">
					{form.saveLabel !== undefined && (
						<Button submit busy={ui.saving}>
							{ui.saving ? "Saving…" : form.saveLabel}
						</Button>
					)}
					{form.remove.available && (
						<Button variant="danger" buttonRef={removeButton} onPress={actions.askRemove}>
							{form.remove.label}
						</Button>
					)}
					{form.lock?.kind === "unlock" && !unlocking && (
						<Button variant="secondary" buttonRef={unlockButton} onPress={actions.askUnlock}>
							<Icon name="unlock" /> {form.lock.label}
						</Button>
					)}
					{form.lock?.kind === "relock" && (
						<Button variant="secondary" busy={ui.locking} onPress={actions.relockIt}>
							<Icon name="lock" /> {ui.locking ? "Locking…" : form.lock.label}
						</Button>
					)}
					<Button variant="secondary" onPress={actions.close}>
						{form.closeLabel}
					</Button>
				</div>
				{form.lock?.kind === "relock" && <p class="hb-hint">{form.lock.hint}</p>}
				{form.remove.reason !== undefined && <p class="hb-hint">{form.remove.reason}</p>}
			</form>
		</section>
	);
}
