import type { DashboardHome } from "@home-budget/core";
import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { DateField } from "../../components/DateField.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DashboardController } from "./dashboard-controller.ts";

/**
 * "Add a charge": amount, what it was, the day and the envelope, then Add charge. No spend check and no pull: it
 * writes what you say (core's rules still refuse a bad amount, a day out of range or an envelope that can't cover
 * it, and say why). What happened is said in a status region that exists before its words do, and focus moves there,
 * since the form is empty again afterwards.
 */
export function AddCharge({ ctrl, form }: { ctrl: DashboardController; form: DashboardHome["addCharge"] }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const amountBox = useRef<HTMLInputElement>(null);
	const dayBox = useRef<HTMLInputElement>(null);
	const noticeBox = useRef<HTMLDivElement>(null);
	const invalid = ctrl.invalid.value;
	useLayoutEffect(() => {
		if (invalid === undefined) return;
		(invalid.field === "amount" ? amountBox : dayBox).current?.focus();
	}, [invalid]);
	const seq = ctrl.noticeSeq.value;
	useLayoutEffect(() => {
		if (seq > 0) noticeBox.current?.focus();
	}, [seq]);
	const notice = ctrl.notice.value;
	return (
		<section class="card card--form dash-add" aria-labelledby={labelledBy}>
			<h2 id={titleId}>Add a charge</h2>
			<form
				class="dash-add-form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					void ctrl.add();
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
					inputRef={amountBox}
				/>
				<TextField
					label="What is it?"
					hint="A few words, so you know what it was."
					value={ctrl.note.value}
					onInput={ctrl.setNote}
					autoComplete="off"
					maxLength={form.noteMaxLength}
				/>
				<DateField
					label="Which day?"
					value={ctrl.day.value}
					onInput={ctrl.setDay}
					min={form.pickDay.min}
					max={form.pickDay.max}
					error={ctrl.dayError.value}
					inputRef={dayBox}
				/>
				<SelectField
					label="Which envelope?"
					value={ctrl.envelopeId.value}
					options={form.envelopeOptions}
					onChange={ctrl.setEnvelope}
				/>
				<div ref={noticeBox} tabIndex={-1} role="status" class="spend-notice-box">
					{notice?.kind === "added" && <Banner tone="good" title={notice.text} />}
					{notice?.kind === "problem" && (
						<Banner tone="bad" title="Nothing was added">
							<ul class="spend-problems">
								{notice.problems.map((p) => (
									<li key={p}>{p}</li>
								))}
							</ul>
						</Banner>
					)}
				</div>
				<div>
					<Button submit busy={ctrl.adding.value}>
						{ctrl.adding.value ? "Adding…" : "Add charge"}
					</Button>
				</div>
			</form>
		</section>
	);
}
