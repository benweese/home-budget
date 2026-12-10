import { useId, useLayoutEffect } from "preact/hooks";
import {
	weeklyLaterWords,
	weeklyNowWords,
	type EnvelopeRecord,
	type EnvelopeRowView,
	type WeeklyAmountField,
	type WeeklyAmountInput,
} from "@home-budget/core";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { ChoiceField } from "../../components/ChoiceField.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { WeeklyErrors, WeeklyFocus, WeeklyNotice } from "./weekly-amount-controller.ts";
import { WEEKLY_AMOUNT_WORDS as W } from "./weekly-amount-words.ts";

/**
 * Everything the weekly card needs to change an amount (MR-183): who may, what is typed, what is on its way and what a press does.
 * The envelope editor's own form is untouched: this is a small form of its own, under the weekly rows.
 */
export interface WeeklyUi {
	/** The weekly envelope whose form is open, or none. */
	readonly open: string | undefined;
	/** That envelope as the list has it. */
	readonly record: EnvelopeRecord | undefined;
	readonly form: WeeklyAmountInput;
	readonly errors: WeeklyErrors;
	/** Words from a good form that don't block saving (this week's amount under what is spent). */
	readonly warnings: readonly string[];
	/** The two weeks a change may start in, each with its day in words. */
	readonly choices: readonly { readonly value: string; readonly label: string }[];
	readonly saving: boolean;
	readonly notice: WeeklyNotice | undefined;
	readonly focus: WeeklyFocus;
	/** Whether the Change amount button is drawn for this envelope (the admin, on a standing weekly one). */
	readonly canChange: (id: string) => boolean;
	readonly onOpen: (id: string) => void;
	readonly onField: <K extends keyof WeeklyAmountInput>(field: K, value: WeeklyAmountInput[K]) => void;
	readonly onSave: () => void;
	readonly onCancel: () => void;
	readonly onGoToField: (field: WeeklyAmountField) => void;
}

const TONE: Readonly<Record<WeeklyNotice["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	refused: "caution",
	gone: "caution",
	problem: "bad",
};

/** A weekly row's Change amount button, named for the envelope (the visible words come first). Nothing for a row it isn't for. */
export function ChangeAmountButton({ row, weekly }: { row: EnvelopeRowView; weekly: WeeklyUi | undefined }) {
	if (weekly === undefined || !weekly.canChange(row.id)) return null;
	return (
		<span data-wk-focus={`change:${row.id}`}>
			<Button
				onPress={() => {
					weekly.onOpen(row.id);
				}}
				variant="secondary"
				label={W.changeLabel(row.title)}
			>
				{W.change}
			</Button>
		</span>
	);
}

/** What the last press said. The box is in the page before it has words, so they are announced; focus lands here after a save. */
export function WeeklyStatus({ weekly }: { weekly: WeeklyUi }) {
	const { notice } = weekly;
	const tone = notice === undefined ? undefined : TONE[notice.kind];
	return (
		<div tabIndex={-1} role="status" class="env-notice-box" data-wk-focus="status">
			{notice !== undefined &&
				(tone === undefined ? (
					<p class="env-working">{notice.title}</p>
				) : (
					<Banner tone={tone} title={notice.title}>
						{notice.lines.map((line) => (
							<p key={line}>{line}</p>
						))}
					</Banner>
				))}
		</div>
	);
}

const FIELD_ORDER: readonly WeeklyAmountField[] = ["amount", "start"];

/** The open envelope's form: the new amount, which week it starts in, Save and Cancel. */
export function WeeklyAmountForm({ weekly }: { weekly: WeeklyUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const base = useId();
	const idOf = (field: WeeklyAmountField): string => `${base}-${field}`;
	const { record } = weekly;
	if (weekly.open === undefined || record === undefined) return null;
	const name = record.name ?? "";
	const mistakes = FIELD_ORDER.flatMap((field) => {
		const message = weekly.errors[field];
		return message === undefined ? [] : [{ key: field, fieldId: idOf(field), message }];
	});
	const later = weeklyLaterWords(record);
	return (
		<div class="env-editor env-weekly-editor">
			<form
				class="env-form"
				aria-labelledby={labelledBy}
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					weekly.onSave();
				}}
			>
				<h3 id={titleId} tabIndex={-1} data-wk-focus="form">
					{W.heading(name)}
				</h3>
				<p class="env-muted">{[weeklyNowWords(record), later].filter((words) => words !== "").join(" ")}</p>
				<ErrorSummary
					items={mistakes}
					onPick={(key) => {
						const field = FIELD_ORDER.find((candidate) => candidate === key);
						if (field !== undefined) weekly.onGoToField(field);
					}}
					focusAttrs={{ "data-wk-focus": "summary" }}
				/>
				<div data-wk-focus="field:amount">
					<TextField
						id={idOf("amount")}
						label={W.amountLabel}
						hint={W.amountHint}
						value={weekly.form.amountText}
						onInput={(value) => {
							weekly.onField("amountText", value);
						}}
						inputMode="decimal"
						autoComplete="off"
						error={weekly.errors.amount}
					/>
				</div>
				<div id={idOf("start")} data-wk-focus="field:start">
					<ChoiceField
						legend={W.startLegend}
						value={weekly.form.start}
						options={weekly.choices}
						onChange={(value) => {
							weekly.onField("start", value);
						}}
					/>
					{weekly.errors.start !== undefined && <p class="hb-error">{weekly.errors.start}</p>}
					<p class="env-muted">{W.startHint}</p>
				</div>
				{weekly.warnings.length > 0 && (
					<Banner tone="info" title={W.warningsTitle} live>
						{weekly.warnings.map((warning) => (
							<p key={warning}>{warning}</p>
						))}
					</Banner>
				)}
				<div class="env-actions">
					<Button submit busy={weekly.saving} label={weekly.saving ? W.savingLabel : W.save}>
						{weekly.saving ? W.saving : W.save}
					</Button>
					<Button onPress={weekly.onCancel} variant="secondary" busy={weekly.saving}>
						{W.cancel}
					</Button>
				</div>
			</form>
		</div>
	);
}

/** Moves focus where the controller says (the status box, the form's heading, a field, the error summary, a row's button). */
export function useWeeklyFocus(root: { current: HTMLElement | null }, weekly: WeeklyUi | undefined): void {
	useLayoutEffect(() => {
		if (weekly === undefined || weekly.focus.seq === 0) return;
		const find = (name: string): HTMLElement | undefined =>
			Array.from(root.current?.querySelectorAll<HTMLElement>("[data-wk-focus]") ?? []).find(
				(el) => el.dataset["wkFocus"] === name,
			);
		const target = find(weekly.focus.id);
		if (target === undefined) {
			// A row's button can be gone (the list was read again): the status box is the place to be.
			find("status")?.focus();
			return;
		}
		const itself = /^(status|form|summary)$/.test(weekly.focus.id);
		(itself ? target : (target.querySelector<HTMLElement>("input, select, button") ?? target)).focus();
	}, [weekly?.focus.id, weekly?.focus.seq]);
}
