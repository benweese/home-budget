import { useId } from "preact/hooks";
import {
	settingSpec,
	type SettingConfirm,
	type SettingRowView,
	type SettingsPageView,
} from "@home-budget/core";
import { Button } from "../../components/Button.tsx";
import { Chip } from "../../components/Chip.tsx";
import { DateField } from "../../components/DateField.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { SummaryList } from "../../components/SummaryList.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { ValuesRemoving } from "./values-controller.ts";
import type { ValuesUi } from "./values-ui.ts";
import { PAGE_WORDS as P, VALUES_WORDS as W } from "./values-words.ts";

/** The id a setting's row has in the page (the missing-value banner's links point at it). */
export const rowDomId = (prefix: string, key: string): string => `${prefix}-setting-${key}`;

/** The value field for the key's type: a native select for a fixed list or a person, else a text field. */
function ValueField({ row, ui, id }: { row: SettingRowView; ui: ValuesUi; id: string }) {
	const spec = settingSpec(row.key);
	if (spec === undefined) return null;
	const error = ui.errors.value;
	const hint = spec.fieldHint;
	if (row.type === "choice" || row.type === "person") {
		const options = [
			...(ui.form.value === "" ? [{ value: "", label: W.pickOne }] : []),
			...row.choices.map((c) => ({ value: c.value, label: c.label })),
		];
		return (
			<SelectField
				id={id}
				label={spec.fieldLabel}
				hint={hint}
				value={ui.form.value}
				options={options}
				onChange={(value) => {
					ui.onField("value", value);
				}}
				error={error}
			/>
		);
	}
	const mode =
		row.type === "cents"
			? "decimal"
			: row.type === "count" || row.type === "hour" || row.type === "hours"
				? "numeric"
				: row.type === "phone"
					? "tel"
					: "text";
	return (
		<TextField
			id={id}
			label={spec.fieldLabel}
			hint={row.sensitive ? `${hint} ${W.currentHidden}` : hint}
			value={ui.form.value}
			onInput={(value) => {
				ui.onField("value", value);
			}}
			inputMode={mode}
			autoComplete="off"
			verbatim={row.type === "tags" || row.type === "timezone" || row.type === "phone"}
			error={error}
		/>
	);
}

/** The question before going live, under the form. "No, go back" takes focus back to the field. */
function Confirm({ confirm, ui }: { confirm: SettingConfirm; ui: ValuesUi }) {
	return (
		<div class="sv-confirm" role="group" aria-label={W.liveGroup}>
			<p class="sv-confirm-title">{confirm.title}</p>
			{confirm.lines.map((line) => (
				<p key={line}>{line}</p>
			))}
			<div class="sv-actions">
				<Button onPress={ui.onConfirmYes} variant="primary" busy={ui.saving}>
					{W.yesLive}
				</Button>
				<span data-sv-focus="keep">
					<Button onPress={ui.onConfirmNo} variant="secondary">
						{W.noLive}
					</Button>
				</span>
			</div>
		</div>
	);
}

/** The two-step Remove of a waiting change. Focus starts on "No, keep it". */
function RemoveQuestion({ ask, ui }: { ask: ValuesRemoving; ui: ValuesUi }) {
	return (
		<div class="sv-confirm" role="group" aria-label={W.removeGroup}>
			<p class="sv-confirm-title">{W.removeGroup}</p>
			<p>{ask.question}</p>
			<div class="sv-actions">
				<Button onPress={ui.onRemoveYes} variant="primary" busy={ui.saving}>
					{W.yesRemove}
				</Button>
				<span data-sv-focus="keep">
					<Button onPress={ui.onRemoveNo} variant="secondary" busy={ui.saving}>
						{W.noRemove}
					</Button>
				</span>
			</div>
		</div>
	);
}

/** The form for one key, in place under its row. One form is open at a time (the controller holds one `editing`). */
function ChangeForm({ row, view, ui }: { row: SettingRowView; view: SettingsPageView; ui: ValuesUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const fieldPrefix = useId();
	const valueId = `${fieldPrefix}-value`;
	const dayId = `${fieldPrefix}-day`;
	const mode = ui.editing?.mode ?? "change";
	const name = row.label.toLowerCase();
	const heading =
		mode === "off" ? W.offHeading(name) : mode === "edit" ? W.editHeading(name) : W.formHeading(name);
	const saveWords = mode === "off" ? W.saveOff : mode === "edit" ? W.saveEdit : W.save;
	const day = ui.editing?.day;
	const fixedDay = day === undefined ? undefined : row.scheduled.find((s) => s.day === day)?.fromText;
	const spec = settingSpec(row.key);
	const mistakes = [
		...(ui.errors.value === undefined
			? []
			: [{ key: "value", fieldId: valueId, message: ui.errors.value, field: "value" as const }]),
		...(ui.errors.effectiveFrom === undefined
			? []
			: [
					{
						key: "effectiveFrom",
						fieldId: dayId,
						message: ui.errors.effectiveFrom,
						field: "effectiveFrom" as const,
					},
				]),
	];
	return (
		<form
			class="sv-form"
			aria-labelledby={labelledBy}
			noValidate
			onSubmit={(event) => {
				event.preventDefault();
				ui.onSave();
			}}
		>
			<h4 id={titleId}>{heading}</h4>
			<ErrorSummary
				items={mistakes.map(({ key, fieldId, message }) => ({ key, fieldId, message }))}
				onPick={(key) => {
					const picked = mistakes.find((m) => m.key === key);
					if (picked !== undefined) ui.onGoToField(picked.field);
				}}
				focusAttrs={{ "data-sv-focus": "summary" }}
			/>
			{mode !== "off" && spec !== undefined && (
				<div data-sv-focus="field:value">
					<ValueField row={row} ui={ui} id={valueId} />
				</div>
			)}
			{mode === "edit" ? (
				<p class="sv-muted sv-fixed-day">{W.fixedDay(fixedDay ?? day ?? "")}</p>
			) : (
				<div data-sv-focus="field:effectiveFrom">
					<DateField
						id={dayId}
						label={mode === "off" ? W.stopsLabel : W.startsLabel}
						hint={mode === "off" ? W.stopsHint : W.startsHint}
						value={ui.form.effectiveFrom}
						min={view.today}
						max={view.lastDay}
						onInput={(value) => {
							ui.onField("effectiveFrom", value);
						}}
						error={ui.errors.effectiveFrom}
					/>
				</div>
			)}
			{ui.preview !== undefined && ui.confirming === undefined && (
				<div class="sv-preview">
					<p class="sv-preview-title">{mode === "off" ? W.previewOffTitle : W.previewTitle}</p>
					<p>{ui.preview.summary}</p>
					{ui.preview.warnings.map((warning) => (
						<p key={warning}>{warning}</p>
					))}
				</div>
			)}
			{ui.confirming !== undefined && <Confirm confirm={ui.confirming} ui={ui} />}
			<div class="sv-actions">
				<Button submit busy={ui.saving} label={ui.saving ? W.savingLabel : saveWords}>
					{ui.saving ? W.saving : saveWords}
				</Button>
				<Button onPress={ui.onCancel} variant="secondary" busy={ui.saving}>
					{W.cancel}
				</Button>
			</div>
		</form>
	);
}

/** A waiting change: the badge ("Starts <day>: <value>") and, unless a form or a question is open on the row, Edit and Remove. */
function WaitingChange({
	row,
	change,
	ui,
	quiet,
}: {
	row: SettingRowView;
	change: SettingRowView["scheduled"][number];
	ui: ValuesUi;
	quiet: boolean;
}) {
	return (
		<li class="sv-waiting">
			<Chip>{P.startsBadge(change.fromText, change.valueText)}</Chip>
			{!quiet && (
				<span class="sv-actions sv-waiting-actions">
					<span data-sv-focus={`edit:${row.key}@${change.day}`}>
						<Button
							onPress={() => {
								ui.onEdit(row.key, change.day);
							}}
							variant="secondary"
							label={change.editLabel}
						>
							{W.edit}
						</Button>
					</span>
					<span data-sv-focus={`remove:${row.key}@${change.day}`}>
						<Button
							onPress={() => {
								ui.onRemove(row.key, change.day);
							}}
							variant="secondary"
							label={change.removeLabel}
						>
							{W.remove}
						</Button>
					</span>
				</span>
			)}
		</li>
	);
}

/**
 * One setting as a summary list: its name, the value now and since when, what the app does while it has none, and any change
 * that waits (a "Starts <day>: <value>" badge with Edit and Remove). Under it the history fold, the question before a removal,
 * and then either the form (in place, under this row) or the "Change <name>" button.
 */
export function SettingRow({
	row,
	view,
	ui,
	idPrefix,
}: {
	row: SettingRowView;
	view: SettingsPageView;
	ui: ValuesUi;
	idPrefix: string;
}) {
	// The turn-off form belongs to the risky section's own row for this key; every other form opens here.
	const open = ui.editing?.key === row.key && ui.editing.mode !== "off";
	const asking = ui.removing?.key === row.key ? ui.removing : undefined;
	const removingHere = asking !== undefined;
	const items = [
		{
			term: W.nowTerm,
			value: (
				<>
					<span class="sv-value">{row.currentText}</span>
					{row.sinceText !== "" && <span class="sv-muted"> {row.sinceText}</span>}
				</>
			),
		},
		...(row.fallbackText === ""
			? []
			: [{ term: P.meanwhileTerm, value: <span class="sv-muted">{row.fallbackText}</span> }]),
		...(row.scheduled.length === 0
			? []
			: [
					{
						term: W.laterTerm,
						value: (
							<ul class="sv-plain">
								{row.scheduled.map((change) => (
									<WaitingChange
										key={change.day}
										row={row}
										change={change}
										ui={ui}
										quiet={open || removingHere}
									/>
								))}
							</ul>
						),
					},
				]),
	];
	return (
		<li class="sv-row" id={rowDomId(idPrefix, row.key)}>
			<h3 class="sv-row-title">{row.label}</h3>
			<div class="sv-facts">
				<SummaryList items={items} />
			</div>
			<p class="sv-help">{row.help}</p>
			<details class="sv-history">
				<summary>{W.historySummary(row.history.length)}</summary>
				{row.history.length === 0 ? (
					<p class="sv-muted">{W.noHistory}</p>
				) : (
					<ul class="sv-plain">
						{row.history.map((h) => (
							<li key={h.fromText}>{W.historyLine(h.fromText, h.valueText)}</li>
						))}
					</ul>
				)}
			</details>
			{asking !== undefined && <RemoveQuestion ask={asking} ui={ui} />}
			{open ? (
				<ChangeForm row={row} view={view} ui={ui} />
			) : (
				<div class="sv-actions">
					<span data-sv-focus={`change:${row.key}`}>
						<Button
							onPress={() => {
								ui.onChange(row.key);
							}}
							variant="secondary"
							label={W.changeLabel(row.label.toLowerCase())}
						>
							{W.change}
						</Button>
					</span>
				</div>
			)}
		</li>
	);
}

/** A setting that can be switched off, in the risky section: its name, its value now and "Turn off <name>". The form opens under it. */
export function TurnOffRow({
	row,
	view,
	ui,
	idPrefix,
}: {
	row: SettingRowView;
	view: SettingsPageView;
	ui: ValuesUi;
	idPrefix: string;
}) {
	const open = ui.editing?.key === row.key && ui.editing.mode === "off";
	return (
		<li class="sv-off-row" id={`${idPrefix}-off-${row.key}`}>
			<p class="sv-off-line">
				<span class="sv-off-name">{row.label}</span> <span class="sv-muted">{row.currentText}</span>
			</p>
			{open ? (
				<ChangeForm row={row} view={view} ui={ui} />
			) : (
				<div class="sv-actions">
					<span data-sv-focus={`off:${row.key}`}>
						<Button
							onPress={() => {
								ui.onTurnOff(row.key);
							}}
							variant="secondary"
							label={row.turnOffLabel}
						>
							{W.turnOff}
						</Button>
					</span>
				</div>
			)}
		</li>
	);
}
