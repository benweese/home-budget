import type { PartnerHome } from "@home-budget/core";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { ChoiceField } from "../../components/ChoiceField.tsx";
import { DateField } from "../../components/DateField.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { SpendController } from "./spend-controller.ts";

/** "Can I spend this?": what, how much, which day, which envelope, then Check. */
export function CheckForm({ ctrl, home }: { ctrl: SpendController; home: PartnerHome }) {
	const picking = ctrl.when.value === "pick";
	const problems = ctrl.problems.value;
	return (
		<form
			class="card spend-form"
			noValidate
			onSubmit={(event) => {
				event.preventDefault();
				ctrl.check();
			}}
		>
			<TextField
				label="Amount"
				hint="Dollars and cents, like 12.50."
				value={ctrl.amount.value}
				onInput={ctrl.setAmount}
				inputMode="decimal"
				autoComplete="off"
				error={ctrl.amountError.value}
			/>
			<TextField
				label="What is it?"
				hint="A few words, so you know what it was."
				value={ctrl.note.value}
				onInput={ctrl.setNote}
				autoComplete="off"
				maxLength={home.noteMaxLength}
			/>
			<ChoiceField
				legend="When?"
				value={ctrl.when.value}
				options={[
					{ value: "today", label: "Today" },
					{ value: "pick", label: "Pick a day" },
				]}
				onChange={(value) => {
					ctrl.setWhen(value === "pick" ? "pick" : "today");
				}}
			/>
			{picking && (
				<DateField
					label="Which day?"
					value={ctrl.day.value}
					onInput={ctrl.setDay}
					min={home.pickDay.min}
					max={home.pickDay.max}
					error={ctrl.dayError.value}
				/>
			)}
			<SelectField
				label="Which envelope?"
				value={ctrl.envelopeId.value}
				options={home.envelopeOptions}
				onChange={ctrl.setEnvelope}
			/>
			{problems.length > 0 && (
				<Banner tone="bad" title="Can't check that yet" live>
					<ul class="spend-problems">
						{problems.map((p) => (
							<li key={p}>{p}</li>
						))}
					</ul>
				</Banner>
			)}
			<div>
				<Button submit>Check</Button>
			</div>
		</form>
	);
}
