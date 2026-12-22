import {
	CHRISTMAS_BUYERS,
	CHRISTMAS_DELIVERIES,
	CHRISTMAS_ENTRY_FIELD_ORDER,
	type ChristmasEntryForm,
	type ChristmasPageView,
} from "@home-budget/core";
import { useId } from "preact/hooks";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { DateField } from "../../components/DateField.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { ChristmasUi, EntryFormState } from "./christmas-ui.ts";
import { CHRISTMAS_WORDS as W } from "./christmas-words.ts";
import { BUYER_OPTIONS } from "./GiftForm.tsx";

interface FieldsProps {
	readonly form: EntryFormState;
	readonly view: ChristmasPageView;
	readonly idOf: (field: string) => string;
	readonly onInput: (input: ChristmasEntryForm) => void;
}

/** The fields of one list's entry, each wrapped so the error summary can move focus to it. */
function Fields({ form, view, idOf, onInput }: FieldsProps) {
	const { input, errors } = form;
	switch (input.list) {
		case "person":
			return null;
		case "card":
			return (
				<>
					<div data-christmas-focus="field:name">
						<TextField
							id={idOf("name")}
							label={W.cardName}
							hint={W.cardNameHint}
							value={input.name}
							maxLength={80}
							error={errors.name}
							onInput={(name) => {
								onInput({ ...input, name });
							}}
						/>
					</div>
					<div data-christmas-focus="field:delivery">
						<SelectField
							id={idOf("delivery")}
							label={W.delivery}
							value={input.delivery}
							options={CHRISTMAS_DELIVERIES.map((d) => ({ value: d, label: W.deliveries[d] }))}
							onChange={(value) => {
								const delivery = CHRISTMAS_DELIVERIES.find((d) => d === value);
								if (delivery !== undefined) onInput({ ...input, delivery });
							}}
						/>
					</div>
					<div data-christmas-focus="field:address">
						<TextField
							id={idOf("address")}
							label={W.address}
							hint={W.addressHint}
							value={input.address}
							maxLength={200}
							error={errors.address}
							onInput={(address) => {
								onInput({ ...input, address });
							}}
						/>
					</div>
					<SelectField
						id={idOf("from")}
						label={W.from}
						value={input.fromBuyer}
						options={[{ value: "", label: W.buyerPick }, ...BUYER_OPTIONS]}
						onChange={(value) => {
							onInput({ ...input, fromBuyer: CHRISTMAS_BUYERS.find((b) => b === value) ?? "" });
						}}
					/>
					<div data-christmas-focus="field:note">
						<TextField
							id={idOf("note")}
							label={W.note}
							hint={W.cardNoteHint}
							value={input.note}
							maxLength={200}
							error={errors.note}
							onInput={(note) => {
								onInput({ ...input, note });
							}}
						/>
					</div>
					<CheckboxField
						label={W.sentThisYear}
						checked={input.sent}
						onChange={(sent) => {
							onInput({ ...input, sent });
						}}
					/>
				</>
			);
		case "receipt":
			return (
				<>
					<div data-christmas-focus="field:item">
						<TextField
							id={idOf("item")}
							label={W.receiptItem}
							value={input.item}
							maxLength={120}
							error={errors.item}
							onInput={(item) => {
								onInput({ ...input, item });
							}}
						/>
					</div>
					<div data-christmas-focus="field:store">
						<TextField
							id={idOf("store")}
							label={W.store}
							hint={W.storeHint}
							value={input.store}
							maxLength={60}
							error={errors.store}
							onInput={(store) => {
								onInput({ ...input, store });
							}}
						/>
					</div>
					<div data-christmas-focus="field:number">
						<TextField
							id={idOf("number")}
							label={W.receiptNumber}
							hint={W.storeHint}
							value={input.number}
							maxLength={60}
							verbatim
							error={errors.number}
							onInput={(number) => {
								onInput({ ...input, number });
							}}
						/>
					</div>
					<div data-christmas-focus="field:total">
						<TextField
							id={idOf("total")}
							label={W.total}
							hint={W.totalHint}
							value={input.totalText}
							inputMode="decimal"
							error={errors.total}
							onInput={(totalText) => {
								onInput({ ...input, totalText });
							}}
						/>
					</div>
				</>
			);
		case "plan":
			return (
				<>
					<div data-christmas-focus="field:day">
						<SelectField
							id={idOf("day")}
							label={W.day}
							value={input.day}
							options={[
								{ value: "", label: W.dayPick },
								...view.plans.dayOptions.map((o) => ({ value: String(o.day), label: o.label })),
							]}
							error={errors.day}
							onChange={(day) => {
								onInput({ ...input, day });
							}}
						/>
					</div>
					<div data-christmas-focus="field:time">
						<DateField
							id={idOf("time")}
							kind="time"
							label={W.time}
							hint={W.storeHint}
							value={input.time}
							error={errors.time}
							onInput={(time) => {
								onInput({ ...input, time });
							}}
						/>
					</div>
					<div data-christmas-focus="field:what">
						<TextField
							id={idOf("what")}
							label={W.what}
							hint={W.whatHint}
							value={input.what}
							maxLength={120}
							error={errors.what}
							onInput={(what) => {
								onInput({ ...input, what });
							}}
						/>
					</div>
					<CheckboxField
						label={W.done}
						checked={input.done}
						onChange={(done) => {
							onInput({ ...input, done });
						}}
					/>
				</>
			);
	}
}

/** The add and change form of a card, a receipt or a plan. It covers the page, like the gift's. */
export function EntryFormView({ ui, view }: { ui: ChristmasUi; view: ChristmasPageView }) {
	const form = ui.entryForm;
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	if (form === undefined || form.input.list === "person") return null;
	const words = W.entries[form.input.list];
	const editing = form.id !== undefined;
	const idOf = (field: string): string => `${titleId}-${field}`;
	const items = CHRISTMAS_ENTRY_FIELD_ORDER.flatMap((field) => {
		const message = form.errors[field];
		return message === undefined ? [] : [{ key: field, fieldId: idOf(field), message }];
	});
	return (
		<section class="card card--form christmas-form" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-christmas-focus="form-heading">
				{editing ? words.edit : words.add}
			</h2>
			<form
				class="christmas-fields"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSaveEntry();
				}}
			>
				<ErrorSummary
					level={3}
					items={items}
					onPick={ui.onGoToField}
					focusAttrs={{ "data-christmas-focus": "summary" }}
				/>
				<Fields form={form} view={view} idOf={idOf} onInput={ui.onEntryInput} />
				<div class="christmas-actions">
					<Button submit busy={ui.saving}>
						{editing ? W.saveChanges : W.save}
					</Button>
					<Button variant="secondary" onPress={ui.onCancelEntry}>
						{W.cancel}
					</Button>
				</div>
			</form>
		</section>
	);
}
