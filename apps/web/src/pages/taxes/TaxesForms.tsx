import {
	formatMoney,
	TAX_FORM_KINDS,
	TAX_FORM_WORDS,
	taxPrefillTotal,
	taxValuesWarning,
	type TaxPerson,
} from "@home-budget/core";
import { Fragment } from "preact";
import { useId } from "preact/hooks";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { DateField } from "../../components/DateField.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import { PREFILL_FORM_KINDS, type PrefillState, type Screen } from "./taxes-controller.ts";
import { BOX12_AFTER, TAX_FORM_FIELDS, type TaxFormField, type TaxItemFormInput } from "./taxes-form.ts";
import { TAXES_WORDS as W } from "./taxes-words.ts";

/** The "Suggest from my spending" box: Bob's answer and the three presses. Left out, the form has no such box. */
export interface TaxPrefillUi {
	readonly state: PrefillState;
	readonly onSuggest: () => void;
	readonly onTick: (ref: string, on: boolean) => void;
	readonly onUse: () => void;
}

/** What the forms do: every press is a callback, so `/gallery` and the tests can draw each form on its own. */
export interface TaxesFormsUi {
	readonly working: string | undefined;
	readonly people: readonly TaxPerson[];
	readonly onValue: (key: string, error: TaxFormField["error"], text: string) => void;
	readonly onCode: (index: number, part: "code" | "amountText", text: string) => void;
	readonly onAddCode: () => void;
	readonly onRemoveCode: (index: number) => void;
	readonly onItemField: <K extends keyof TaxItemFormInput>(field: K, value: TaxItemFormInput[K]) => void;
	readonly onAppointment: (text: string) => void;
	readonly onResultKind: (kind: string) => void;
	readonly onResultAmount: (text: string) => void;
	readonly onSaveResult: () => void;
	readonly onClearResult: () => void;
	readonly onSaveValues: () => void;
	readonly onSaveItem: () => void;
	readonly onSaveYear: () => void;
	readonly onSaveAppointment: () => void;
	readonly onCancel: () => void;
	readonly onGoToField: (field: string) => void;
	readonly prefill?: TaxPrefillUi;
}

const hintOf = (field: TaxFormField): string => {
	switch (field.type) {
		case "money":
			return W.moneyHint;
		case "ein":
			return W.einHint;
		case "code":
			return W.codeHint;
		case "text":
			return W.nameHint;
	}
};

const labelOf = (field: TaxFormField): string =>
	field.box === "" ? field.label : `${field.box}: ${field.label}`;

function FormActions({ ui, saveWords, busy }: { ui: TaxesFormsUi; saveWords: string; busy: boolean }) {
	return (
		<div class="taxes-actions">
			<Button submit busy={busy}>
				{saveWords}
			</Button>
			<Button variant="secondary" onPress={ui.onCancel}>
				{W.cancel}
			</Button>
		</div>
	);
}

/** Bob's suggested amount for this form, from the household's spending: he names places, core adds them up, the admin decides. */
function SuggestBox({
	screen,
	prefill,
}: {
	screen: Extract<Screen, { kind: "values" }>;
	prefill: TaxPrefillUi;
}) {
	const { state } = prefill;
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	const found =
		state.kind === "done" && state.result.kind === "proposal"
			? state.result.proposals.find((p) => p.formKind === screen.formKind)
			: undefined;
	const total = found === undefined || state.kind !== "done" ? 0 : taxPrefillTotal(found.names, state.ticked);
	const words =
		state.kind === "done" && state.result.kind !== "proposal"
			? state.result.text
			: state.kind === "problem"
				? W.suggestProblem
				: state.kind === "done" && found === undefined
					? W.suggestNone
					: "";
	return (
		<section class="taxes-suggest" aria-labelledby={labelledBy}>
			<h3 id={headingId}>{W.suggestHeading}</h3>
			<p class="taxes-muted">{W.suggestHint}</p>
			<div role="status">
				{state.kind === "working" && <p class="taxes-working">{W.suggestWorking}</p>}
				{words !== "" && <p>{words}</p>}
				{found !== undefined && state.kind === "done" && !state.used && (
					<p>{W.suggestFound(found.names.length, formatMoney(found.totalCents))}</p>
				)}
				{state.kind === "done" && state.used && <p>{W.suggestUsed}</p>}
			</div>
			{found !== undefined && state.kind === "done" && (
				<fieldset class="taxes-suggest-places">
					<legend>{W.suggestPlaces}</legend>
					<p class="taxes-muted">{W.suggestNote}</p>
					{found.names.map((place) => (
						<CheckboxField
							key={place.ref}
							label={place.name}
							hint={W.suggestPlace(place.count, formatMoney(place.totalCents))}
							checked={state.ticked.has(place.ref)}
							onChange={(on) => {
								prefill.onTick(place.ref, on);
							}}
						/>
					))}
					<p role="status">
						<strong>{W.suggestTotal(formatMoney(total))}</strong>
					</p>
					<p class="taxes-muted">{W.suggestCoversAll}</p>
					{state.result.kind === "proposal" && state.result.omitted > 0 && (
						<p class="taxes-muted">{W.suggestOmitted(state.result.looked, state.result.omitted)}</p>
					)}
					<Button
						onPress={prefill.onUse}
						{...(state.ticked.size === 0 ? { unavailableReason: W.suggestNothingTicked } : {})}
					>
						{W.suggestUse}
					</Button>
				</fieldset>
			)}
			<div class="taxes-actions">
				<Button variant="secondary" busy={state.kind === "working"} onPress={prefill.onSuggest}>
					{state.kind === "idle" ? W.suggestButton : W.suggestAgain}
				</Button>
			</div>
		</section>
	);
}

/** The numbers off one paper form: one labelled box for each box on it, in the order the paper lists them. */
export function ValuesForm({
	screen,
	ui,
}: {
	screen: Extract<Screen, { kind: "values" }>;
	ui: TaxesFormsUi;
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const idOf = (name: string): string => `${titleId}-${name}`;
	const fields = TAX_FORM_FIELDS[screen.formKind];
	const { draft, errors } = screen;
	const summary = fields.flatMap((field) => {
		const message = errors[field.error];
		const own = message === undefined ? [] : [{ key: field.error, fieldId: idOf(field.error), message }];
		const box12 = errors.box12;
		return field.key === BOX12_AFTER && screen.formKind === "w2" && box12 !== undefined
			? [...own, { key: "box12", fieldId: idOf("box12"), message: box12 }]
			: own;
	});
	const busy = ui.working === `values:${screen.id}`;
	// A childcare form with no provider tax ID can still be saved: core's sentence says what to know, and it is not a mistake.
	const taxIdWarning =
		screen.formKind === "childcare"
			? taxValuesWarning({
					kind: "childcare",
					providerName: "",
					providerTaxId: draft.texts["providerTaxId"] ?? "",
					amountPaidCents: 0,
					childLabel: "",
				})
			: "";
	return (
		<section class="card card--form taxes-form" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-taxes-focus="form-heading">
				{W.valuesHeading(screen.label)}
			</h2>
			<p class="taxes-muted">{TAX_FORM_WORDS[screen.formKind].help}</p>
			<p class="taxes-muted">{W.valuesIntro}</p>
			{ui.prefill !== undefined && PREFILL_FORM_KINDS.includes(screen.formKind) && (
				<SuggestBox screen={screen} prefill={ui.prefill} />
			)}
			<form
				class="taxes-fields"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSaveValues();
				}}
			>
				<ErrorSummary
					level={3}
					items={summary}
					onPick={ui.onGoToField}
					focusAttrs={{ "data-taxes-focus": "summary" }}
				/>
				{fields.map((field) => (
					<Fragment key={field.key}>
						<div data-taxes-focus={`field:${field.error}`}>
							<TextField
								id={idOf(field.error)}
								label={labelOf(field)}
								hint={hintOf(field)}
								value={draft.texts[field.key] ?? ""}
								inputMode={field.type === "money" ? "decimal" : "text"}
								maxLength={field.type === "code" ? 2 : 60}
								error={errors[field.error]}
								onInput={(text) => {
									ui.onValue(field.key, field.error, text);
								}}
							/>
						</div>
						{screen.formKind === "childcare" && field.key === "providerTaxId" && taxIdWarning !== "" && (
							<Banner tone="caution" title={taxIdWarning} />
						)}
						{screen.formKind === "w2" && field.key === BOX12_AFTER && (
							<Box12Lines screen={screen} ui={ui} id={idOf("box12")} />
						)}
					</Fragment>
				))}
				<FormActions ui={ui} saveWords={W.saveNumbers} busy={busy} />
			</form>
		</section>
	);
}

/** The W-2's box 12: a line for each code and its amount. */
function Box12Lines({
	screen,
	ui,
	id,
}: {
	screen: Extract<Screen, { kind: "values" }>;
	ui: TaxesFormsUi;
	id: string;
}) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	const message = screen.errors.box12;
	const lines = screen.draft.box12;
	return (
		<fieldset
			class="taxes-box12"
			aria-labelledby={labelledBy}
			data-taxes-focus="field:box12"
			id={id}
			tabIndex={-1}
		>
			<legend id={headingId}>{W.box12Heading}</legend>
			<p class="taxes-muted">{lines.length === 0 ? W.box12None : W.box12Hint}</p>
			{message !== undefined && (
				<p class="hb-error" role="alert">
					{message}
				</p>
			)}
			{lines.map((line, index) => (
				// A line has no id of its own: its place in the list is its name.
				<div key={index} class="taxes-box12-line">
					<div data-taxes-focus={`box12-code:${String(index)}`}>
						<TextField
							label={W.box12Code(index + 1)}
							value={line.code}
							maxLength={2}
							onInput={(text) => {
								ui.onCode(index, "code", text);
							}}
						/>
					</div>
					<TextField
						label={W.box12Amount(index + 1)}
						value={line.amountText}
						inputMode="decimal"
						onInput={(text) => {
							ui.onCode(index, "amountText", text);
						}}
					/>
					<Button
						variant="secondary"
						label={W.box12Remove(index + 1)}
						onPress={() => {
							ui.onRemoveCode(index);
						}}
					>
						{W.box12RemoveShort}
					</Button>
				</div>
			))}
			<span data-taxes-focus="box12-add">
				<Button variant="secondary" onPress={ui.onAddCode}>
					{W.box12Add}
				</Button>
			</span>
		</fieldset>
	);
}

/** A form on the list: its name, whose it is and where it lives. The kind can't change after it is added. */
export function ItemForm({ screen, ui }: { screen: Extract<Screen, { kind: "item" }>; ui: TaxesFormsUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const idOf = (name: string): string => `${titleId}-${name}`;
	const { input, errors } = screen;
	const editing = screen.mode.kind === "edit";
	const summary = (["formKind", "label", "holder", "whereItLives"] as const).flatMap((field) => {
		const message = errors[field];
		return message === undefined || (editing && field === "formKind")
			? []
			: [{ key: field, fieldId: idOf(field), message }];
	});
	return (
		<section class="card card--form taxes-form" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-taxes-focus="form-heading">
				{editing ? W.editHeading : W.addHeading}
			</h2>
			<form
				class="taxes-fields"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSaveItem();
				}}
			>
				<ErrorSummary
					level={3}
					items={summary}
					onPick={ui.onGoToField}
					focusAttrs={{ "data-taxes-focus": "summary" }}
				/>
				{editing ? (
					<p class="taxes-muted">{`${W.itemKindFixed}: ${TAX_FORM_WORDS[input.formKind].label}`}</p>
				) : (
					<div data-taxes-focus="field:formKind">
						<SelectField
							id={idOf("formKind")}
							label={W.itemKind}
							hint={TAX_FORM_WORDS[input.formKind].help}
							value={input.formKind}
							error={errors.formKind}
							options={TAX_FORM_KINDS.map((kind) => ({ value: kind, label: TAX_FORM_WORDS[kind].label }))}
							onChange={(value) => {
								const kind = TAX_FORM_KINDS.find((k) => k === value);
								if (kind !== undefined) ui.onItemField("formKind", kind);
							}}
						/>
					</div>
				)}
				<div data-taxes-focus="field:label">
					<TextField
						id={idOf("label")}
						label={W.itemLabel}
						hint={W.itemLabelHint}
						value={input.label}
						maxLength={60}
						error={errors.label}
						onInput={(text) => {
							ui.onItemField("label", text);
						}}
					/>
				</div>
				<div data-taxes-focus="field:holder">
					<SelectField
						id={idOf("holder")}
						label={W.itemHolder}
						value={input.holder}
						error={errors.holder}
						options={[
							{ value: "household", label: W.holderHousehold },
							...ui.people.map((person) => ({ value: person.id, label: person.name })),
						]}
						onChange={(value) => {
							ui.onItemField("holder", value);
						}}
					/>
				</div>
				<div data-taxes-focus="field:whereItLives">
					<TextField
						id={idOf("whereItLives")}
						label={W.itemWhere}
						hint={W.itemWhereHint}
						value={input.whereItLives}
						maxLength={200}
						error={errors.whereItLives}
						onInput={(text) => {
							ui.onItemField("whereItLives", text);
						}}
					/>
				</div>
				<FormActions ui={ui} saveWords={W.saveForm} busy={ui.working?.startsWith("item:") === true} />
			</form>
		</section>
	);
}

/** Starting a tax year (the words say which, and that last year's forms come along) with its optional appointment, or changing the appointment. */
export function YearForm({
	screen,
	ui,
	startText,
}: {
	screen: Extract<Screen, { kind: "year" | "appointment" }>;
	ui: TaxesFormsUi;
	/** Core's sentence for the year being started. */
	startText: string;
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const starting = screen.kind === "year";
	const message = screen.errors.appointmentDate;
	return (
		<section class="card card--form taxes-form" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-taxes-focus="form-heading">
				{starting ? W.startYearHeading : W.appointmentHeading}
			</h2>
			{starting && <p>{startText}</p>}
			<form
				class="taxes-fields"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					if (starting) ui.onSaveYear();
					else ui.onSaveAppointment();
				}}
			>
				<div data-taxes-focus="field:appointmentDate">
					<DateField
						id={`${titleId}-appointment`}
						label={W.appointmentLabel}
						hint={starting ? W.startYearAppointmentHint : W.appointmentHint}
						value={screen.appointment}
						error={message}
						onInput={ui.onAppointment}
					/>
				</div>
				<FormActions
					ui={ui}
					saveWords={starting ? W.startYearSave : W.saveAppointment}
					busy={ui.working === (starting ? "year" : "appointment")}
				/>
			</form>
		</section>
	);
}

/** The year's result: refund or owed, and the dollars. Typed from the finished return; it can also be cleared. */
export function ResultForm({
	screen,
	ui,
}: {
	screen: Extract<Screen, { kind: "result" }>;
	ui: TaxesFormsUi;
}) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const idOf = (name: string): string => `${titleId}-${name}`;
	const { errors } = screen;
	const summary = (["resultKind", "resultAmount"] as const).flatMap((field) => {
		const message = errors[field];
		return message === undefined ? [] : [{ key: field, fieldId: idOf(field), message }];
	});
	return (
		<section class="card card--form taxes-form" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-taxes-focus="form-heading">
				{W.resultHeading}
			</h2>
			<p class="taxes-muted">{W.resultIntro}</p>
			<form
				class="taxes-fields"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSaveResult();
				}}
			>
				<ErrorSummary
					level={3}
					items={summary}
					onPick={ui.onGoToField}
					focusAttrs={{ "data-taxes-focus": "summary" }}
				/>
				<div data-taxes-focus="field:resultKind">
					<SelectField
						id={idOf("resultKind")}
						label={W.resultKindLabel}
						value={screen.resultKind}
						error={errors.resultKind}
						options={[
							{ value: "", label: W.resultKindChoose },
							{ value: "refund", label: W.resultKindRefund },
							{ value: "owed", label: W.resultKindOwed },
						]}
						onChange={ui.onResultKind}
					/>
				</div>
				<div data-taxes-focus="field:resultAmount">
					<TextField
						id={idOf("resultAmount")}
						label={W.resultAmountLabel}
						hint={W.resultAmountHint}
						value={screen.amountText}
						inputMode="decimal"
						maxLength={20}
						error={errors.resultAmount}
						onInput={ui.onResultAmount}
					/>
				</div>
				<div class="taxes-actions">
					<Button submit busy={ui.working === "result"}>
						{W.saveResult}
					</Button>
					{screen.hasResult && (
						<Button variant="secondary" busy={ui.working === "result-clear"} onPress={ui.onClearResult}>
							{W.clearResult}
						</Button>
					)}
					<Button variant="secondary" onPress={ui.onCancel}>
						{W.cancel}
					</Button>
				</div>
			</form>
		</section>
	);
}
