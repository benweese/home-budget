import { buyerLabel, CHRISTMAS_BUYERS, type ChristmasPageView } from "@home-budget/core";
import { useId } from "preact/hooks";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { DateField } from "../../components/DateField.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextAreaField } from "../../components/TextAreaField.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { ChristmasUi } from "./christmas-ui.ts";
import { CHRISTMAS_WORDS as W } from "./christmas-words.ts";

export const BUYER_OPTIONS = CHRISTMAS_BUYERS.map((buyer) => ({ value: buyer, label: buyerLabel(buyer) }));

export function GiftFormView({ ui, view }: { ui: ChristmasUi; view: ChristmasPageView }) {
	const form = ui.form;
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	if (form === undefined) return null;
	const { input, errors } = form;
	const editing = input.id !== undefined;
	const idOf = (field: string): string => `${titleId}-${field}`;
	const items = (
		["recipient", "item", "links", "note", "buyer", "fund", "store", "planned", "date", "actual"] as const
	).flatMap((field) => {
		const message = errors[field];
		return message === undefined ? [] : [{ key: field, fieldId: idOf(field), message }];
	});
	return (
		<section class="card card--form christmas-form" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-christmas-focus="form-heading">
				{editing ? W.editHeading : W.addHeading}
			</h2>
			<form
				class="christmas-fields"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					ui.onSave();
				}}
			>
				<ErrorSummary
					level={3}
					items={items}
					onPick={ui.onGoToField}
					focusAttrs={{ "data-christmas-focus": "summary" }}
				/>
				<div data-christmas-focus="field:recipient">
					<TextField
						id={idOf("recipient")}
						label={W.recipient}
						hint={W.recipientHint}
						value={input.recipient}
						maxLength={60}
						error={errors.recipient}
						onInput={(value) => {
							ui.onField("recipient", value);
						}}
					/>
				</div>
				<div data-christmas-focus="field:item">
					<TextField
						id={idOf("item")}
						label={W.item}
						hint={W.itemHint}
						value={input.item}
						maxLength={120}
						error={errors.item}
						onInput={(value) => {
							ui.onField("item", value);
						}}
					/>
				</div>
				<div data-christmas-focus="field:links">
					<TextAreaField
						id={idOf("links")}
						label={W.links}
						hint={W.linksHint}
						value={input.linksText}
						rows={3}
						error={errors.links}
						onInput={(value) => {
							ui.onField("linksText", value);
						}}
					/>
				</div>
				<div data-christmas-focus="field:note">
					<TextField
						id={idOf("note")}
						label={W.note}
						hint={W.noteHint}
						value={input.note}
						maxLength={200}
						error={errors.note}
						onInput={(value) => {
							ui.onField("note", value);
						}}
					/>
				</div>
				<div data-christmas-focus="field:buyer">
					<SelectField
						id={idOf("buyer")}
						label={W.buyer}
						value={input.buyer}
						options={[{ value: "", label: W.buyerPick }, ...BUYER_OPTIONS]}
						error={errors.buyer}
						onChange={(value) => {
							ui.onField("buyer", CHRISTMAS_BUYERS.find((b) => b === value) ?? "");
						}}
					/>
				</div>
				{input.buyer === "fund" && (
					<div data-christmas-focus="field:fund">
						<SelectField
							id={idOf("fund")}
							label={W.fund}
							hint={W.fundHint}
							value={input.fundId}
							options={[
								{ value: "", label: W.fundNone },
								...view.funds.map((f) => ({ value: f.id, label: f.name })),
								// A fund the gift already has but this person may not pick stays as it is.
								...(input.fundId !== "" && !view.funds.some((f) => f.id === input.fundId)
									? [{ value: input.fundId, label: "Private" }]
									: []),
							]}
							error={errors.fund}
							onChange={(value) => {
								ui.onField("fundId", value);
							}}
						/>
					</div>
				)}
				<div data-christmas-focus="field:store">
					<TextField
						id={idOf("store")}
						label={W.store}
						hint={W.storeHint}
						value={input.store}
						maxLength={60}
						error={errors.store}
						onInput={(value) => {
							ui.onField("store", value);
						}}
					/>
				</div>
				<div data-christmas-focus="field:planned">
					<TextField
						id={idOf("planned")}
						label={W.plannedPrice}
						hint={W.plannedPriceHint}
						value={input.plannedText}
						inputMode="decimal"
						error={errors.planned}
						onInput={(value) => {
							ui.onField("plannedText", value);
						}}
					/>
				</div>
				<CheckboxField
					label={W.purchased}
					checked={input.purchased}
					onChange={(checked) => {
						ui.onField("purchased", checked);
					}}
				/>
				{input.purchased && (
					<>
						<div data-christmas-focus="field:date">
							<DateField
								id={idOf("date")}
								label={W.date}
								hint={W.dateHint}
								value={input.date}
								error={errors.date}
								onInput={(value) => {
									ui.onField("date", value);
								}}
							/>
						</div>
						<div data-christmas-focus="field:actual">
							<TextField
								id={idOf("actual")}
								label={W.actual}
								hint={W.actualHint}
								value={input.actualText}
								inputMode="decimal"
								error={errors.actual}
								onInput={(value) => {
									ui.onField("actualText", value);
								}}
							/>
						</div>
					</>
				)}
				<CheckboxField
					label={W.wrapped}
					checked={input.wrapped}
					onChange={(checked) => {
						ui.onField("wrapped", checked);
					}}
				/>
				<CheckboxField
					label={W.sent}
					checked={input.sent}
					onChange={(checked) => {
						ui.onField("sent", checked);
					}}
				/>
				<div class="christmas-actions">
					<Button submit busy={ui.saving}>
						{editing ? W.saveChanges : W.save}
					</Button>
					<Button variant="secondary" onPress={ui.onCancel}>
						{W.cancel}
					</Button>
				</div>
			</form>
		</section>
	);
}
