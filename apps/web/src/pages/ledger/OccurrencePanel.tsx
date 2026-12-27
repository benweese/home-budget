import type { OccurrenceField, OccurrenceForm, OccurrenceRef, RuleAmountQuestion } from "@home-budget/core";
import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { DateField } from "../../components/DateField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { OccurrenceFieldErrors, OccurrenceNotice } from "./occurrence-controller.ts";

/** The panel as the person has left it, and what the last press said. Plain values, so the gallery can show every state. */
export interface OccurrenceUi {
	readonly amount: string;
	readonly name: string;
	readonly date: string;
	readonly errors: OccurrenceFieldErrors;
	/** "Nothing was saved. Fix the 2 marked fields and try again." or "". */
	readonly summary: string;
	/** After a Save that couldn't run: the field to move focus to (a new `seq` each time). */
	readonly invalid?: { readonly field: OccurrenceField; readonly seq: number } | undefined;
	/** Counts up each time a date opens: focus goes to its first field. */
	readonly openSeq: number;
	/** The press that is on its way. */
	readonly busy?: "edit" | "skip" | "restore" | "rule" | undefined;
	readonly notice?: OccurrenceNotice | undefined;
	/** "Update the recurring amount from now on?", asked after a saved amount to the person who may change the rule (MR-256). */
	readonly question?: RuleAmountQuestion | undefined;
	/** Counts up on each notice: it takes focus. */
	readonly noticeSeq: number;
}

/** What the panel for one planned date calls. */
export interface OccurrenceActions {
	readonly setAmount: (value: string) => void;
	readonly setName: (value: string) => void;
	readonly setDate: (value: string) => void;
	readonly save: () => void;
	readonly skip: () => void;
	/** Put it back: the open date's, or the one a notice names. */
	readonly putBack: (ref: OccurrenceRef) => void;
	readonly close: () => void;
	/** Close on the line that says what was done. */
	readonly dismiss: () => void;
	/** "Yes, update the recurring amount": the rule changes from this date on. */
	readonly updateRule: () => void;
	/** "No, just this time": this date keeps its own amount, the rule stays. */
	readonly keepThisTime: () => void;
}

/** What the panel for one planned date of a recurring item is drawn from. */
export interface OccurrencePanelProps {
	/** What core says about the open date; none when the form has shut and only the last press's line is left. */
	form?: OccurrenceForm | undefined;
	ui: OccurrenceUi;
	actions: OccurrenceActions;
	titleId: string;
}

/** The section's heading once the form has shut and only the line about the press is left. */
export const OCCURRENCE_DONE_TITLE = "Planned date";

/**
 * "Edit this one: <name>": on the page, beside the Edit form's spot, no dialog. It says in words that it changes only this date.
 * Amount, name and day are native fields with visible labels; each mistake sits on its field and in one summary, and focus goes
 * to the first bad one. Skip this one and Put it back are plain buttons. What a press did is said in a status box that is on the
 * page before it has words, with a Put it back for the change just made.
 */
export function OccurrencePanel({ form, ui, actions, titleId }: OccurrencePanelProps) {
	const amountBox = useRef<HTMLInputElement>(null);
	const nameBox = useRef<HTMLInputElement>(null);
	const dayBox = useRef<HTMLInputElement>(null);
	const noticeBox = useRef<HTMLDivElement>(null);
	const labelledBy = useLabelledBy(titleId);
	const invalid = ui.invalid;
	const notice = ui.notice;
	useLayoutEffect(() => {
		if (invalid === undefined) return;
		({ amount: amountBox, name: nameBox, day: dayBox })[invalid.field].current?.focus();
	}, [invalid]);
	useLayoutEffect(() => {
		if (ui.openSeq > 0 && form !== undefined) amountBox.current?.focus();
	}, [ui.openSeq]);
	useLayoutEffect(() => {
		if (ui.noticeSeq > 0 && notice !== undefined) noticeBox.current?.focus();
	}, [ui.noticeSeq]);

	// One node for the status box whether or not the form is open, so a screen reader announces the words put into it.
	const status = (
		<div ref={noticeBox} tabIndex={-1} role="status" class="ledger-notice-box" data-occurrence-status="">
			{ui.summary !== "" && <Banner tone="bad" title={ui.summary} />}
			{notice?.kind === "done" && (
				<Banner tone="good" title={notice.text}>
					{notice.putBack !== undefined && (
						<PutBack
							busy={ui.busy === "restore"}
							label="Put it back"
							onPress={() => {
								if (notice.putBack !== undefined) actions.putBack(notice.putBack);
							}}
						/>
					)}
				</Banner>
			)}
			{notice?.kind === "problem" && <Banner tone="bad" title={notice.text} />}
		</div>
	);

	if (form === undefined) {
		return (
			<section class="card ledger-edit ledger-occurrence" aria-labelledby={labelledBy}>
				<h2 id={titleId}>{OCCURRENCE_DONE_TITLE}</h2>
				{status}
				{ui.question !== undefined && (
					<RuleQuestion question={ui.question} busy={ui.busy === "rule"} actions={actions} />
				)}
				<div class="ledger-add-buttons">
					<Button variant="secondary" onPress={actions.dismiss}>
						Close
					</Button>
				</div>
			</section>
		);
	}

	return (
		<section class="card ledger-edit ledger-occurrence" aria-labelledby={labelledBy}>
			<h2 id={titleId}>{form.title}</h2>
			{status}
			<p>{form.dayText}</p>
			<p class="ledger-occurrence-only">
				<strong>{form.onlyThis}</strong>
			</p>
			{form.lastChargeWords !== undefined && <p class="hb-hint">{form.lastChargeWords}</p>}
			<p class="hb-hint">{form.scheduleWords}</p>
			<form
				class="ledger-add-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					actions.save();
				}}
			>
				<div class="ledger-add-grid ledger-add-grid--3">
					<TextField
						label="Amount"
						hint={`${form.directionWords}. Only for this date.`}
						value={ui.amount}
						onInput={actions.setAmount}
						inputMode="decimal"
						autoComplete="off"
						error={ui.errors.amount}
						inputRef={amountBox}
					/>
					<TextField
						label="What is it?"
						value={ui.name}
						onInput={actions.setName}
						autoComplete="off"
						error={ui.errors.name}
						inputRef={nameBox}
					/>
					<DateField
						label="Which day?"
						value={ui.date}
						onInput={actions.setDate}
						min={form.minDate}
						max={form.maxDate}
						error={ui.errors.day}
						inputRef={dayBox}
					/>
				</div>
				<div class="ledger-add-buttons">
					<Button submit busy={ui.busy === "edit"}>
						{ui.busy === "edit" ? "Saving…" : form.saveLabel}
					</Button>
					<Button
						variant="secondary"
						busy={ui.busy === "skip"}
						describedBy={`${titleId}-skip`}
						onPress={actions.skip}
					>
						{ui.busy === "skip" ? "Skipping…" : form.skipLabel}
					</Button>
					{form.changed && (
						<Button
							variant="secondary"
							busy={ui.busy === "restore"}
							onPress={() => {
								actions.putBack(form.ref);
							}}
						>
							{ui.busy === "restore" ? "Putting it back…" : form.putBackLabel}
						</Button>
					)}
					<Button variant="secondary" onPress={actions.close}>
						Close
					</Button>
				</div>
				<p id={`${titleId}-skip`} class="hb-hint">
					{form.skipHint}
				</p>
			</form>
		</section>
	);
}

/** The notice's own Put it back: the way to undo the press just made. */
function PutBack({ busy, label, onPress }: { busy: boolean; label: string; onPress: () => void }) {
	return (
		<Button variant="secondary" busy={busy} onPress={onPress}>
			{label}
		</Button>
	);
}

/** "Update the recurring amount from now on?" with its two answers: native buttons, the visible words in their names. */
function RuleQuestion({
	question,
	busy,
	actions,
}: {
	question: RuleAmountQuestion;
	busy: boolean;
	actions: OccurrenceActions;
}) {
	const headingId = useId();
	return (
		<div class="ledger-rule-ask" role="group" aria-labelledby={headingId}>
			<p id={headingId}>
				<strong>{question.question}</strong>
			</p>
			<p>{question.detail}</p>
			<div class="ledger-add-buttons">
				<Button busy={busy} onPress={actions.updateRule}>
					{question.yesLabel}
				</Button>
				<Button variant="secondary" onPress={actions.keepThisTime}>
					{question.noLabel}
				</Button>
			</div>
			<p class="hb-hint">{question.noHint}</p>
		</div>
	);
}
