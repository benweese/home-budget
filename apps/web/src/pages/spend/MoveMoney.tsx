import { formatDay, type MoveForm, type MoveFormField } from "@home-budget/core";
import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { MoveNotice, SpendController } from "./spend-controller.ts";

/** What the status box says about the last press, in words (a refusal lists each reason). */
function NoticeBanner({ notice }: { notice: MoveNotice }) {
	if (notice.kind === "moved") return <Banner tone="good" title={notice.text} />;
	if (notice.kind === "error") return <Banner tone="bad" title={notice.text} />;
	return (
		<Banner tone="bad" title="Couldn't move that">
			<ul class="spend-problems">
				{notice.problems.map((p) => (
					<li key={p}>{p}</li>
				))}
			</ul>
		</Banner>
	);
}

/** The form that moves money between envelopes on the spend page. */
export interface MoveMoneyViewProps {
	/** Core's data for the form: the envelopes to pick from and this week. */
	readonly form: MoveForm;
	/** Who to ask to set envelopes up when there is nothing to move between; none for the admin (nobody to ask). */
	readonly askAdmin: string | undefined;
	readonly from: string;
	readonly to: string;
	readonly amount: string;
	readonly errors: Readonly<Partial<Record<MoveFormField, string>>>;
	/** A Move is on its way: the button says so and ignores presses. */
	readonly busy: boolean;
	readonly notice: MoveNotice | undefined;
	/** Counts up with each notice, so focus moves to the status box. */
	readonly noticeSeq: number;
	/** The field to move focus to after a press that couldn't be sent (a new `seq` each time). */
	readonly focus: { readonly field: MoveFormField; readonly seq: number } | undefined;
	readonly onFrom: (value: string) => void;
	readonly onTo: (value: string) => void;
	readonly onAmount: (value: string) => void;
	readonly onSubmit: () => void;
}

/**
 * "Move money": From, To and Amount, inside the week it is made in (the move is dated today). Each mistake is said on
 * its own field and focus goes to the first; the words after a press go in a status box that exists first and takes focus.
 */
export function MoveMoneyView(props: MoveMoneyViewProps) {
	const { form, errors, notice } = props;
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const fromBox = useRef<HTMLSelectElement>(null);
	const toBox = useRef<HTMLSelectElement>(null);
	const amountBox = useRef<HTMLInputElement>(null);
	const status = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (props.focus === undefined) return;
		const target = { from: fromBox, to: toBox, amount: amountBox }[props.focus.field];
		target.current?.focus();
	}, [props.focus]);
	useLayoutEffect(() => {
		// The words after a press: the button that was pressed stays, but the news is the thing to read.
		if (props.noticeSeq > 0) status.current?.focus();
	}, [props.noticeSeq]);

	const week = `${formatDay(form.week.start)} to ${formatDay(form.week.end)}`;
	if (form.options.length < 2) {
		return (
			<section class="card spend-move" aria-labelledby={labelledBy}>
				<h2 id={titleId}>Move money</h2>
				<p>
					Moving money needs at least two weekly envelopes you can use.
					{props.askAdmin !== undefined && ` Ask ${props.askAdmin} to set them up.`}
				</p>
			</section>
		);
	}
	const pick = { value: "", label: "Pick one" };
	return (
		<form
			class="card card--form spend-form spend-move"
			noValidate
			aria-labelledby={labelledBy}
			onSubmit={(event) => {
				event.preventDefault();
				props.onSubmit();
			}}
		>
			<h2 id={titleId}>Move money</h2>
			<p class="spend-move-intro">
				Take money from one envelope and put it in another. It counts for this week only ({week}).
			</p>
			<SelectField
				label="From envelope"
				value={props.from}
				options={[pick, ...form.options.map((o) => ({ value: o.value, label: `${o.label}, ${o.leftText}` }))]}
				onChange={props.onFrom}
				error={errors.from}
				selectRef={fromBox}
			/>
			<SelectField
				label="To envelope"
				value={props.to}
				options={[pick, ...form.options.map((o) => ({ value: o.value, label: o.label }))]}
				onChange={props.onTo}
				error={errors.to}
				selectRef={toBox}
			/>
			<TextField
				label="How much to move?"
				hint="Dollars and cents, like 12.50."
				value={props.amount}
				onInput={props.onAmount}
				inputMode="decimal"
				autoComplete="off"
				error={errors.amount}
				inputRef={amountBox}
			/>
			<div ref={status} tabIndex={-1} role="status" class="spend-notice-box">
				{notice !== undefined && <NoticeBanner notice={notice} />}
			</div>
			<div>
				<Button submit busy={props.busy} label={props.busy ? "Moving money" : "Move money"}>
					{props.busy ? "Moving…" : "Move money"}
				</Button>
			</div>
		</form>
	);
}

/** The form on Partner's page, wired to the page's controller. */
export function MoveMoney({
	ctrl,
	form,
	askAdmin,
}: {
	ctrl: SpendController;
	form: MoveForm;
	askAdmin: string | undefined;
}) {
	return (
		<MoveMoneyView
			form={form}
			askAdmin={askAdmin}
			from={ctrl.moveFrom.value}
			to={ctrl.moveTo.value}
			amount={ctrl.moveAmount.value}
			errors={ctrl.moveErrors.value}
			busy={ctrl.moving.value}
			notice={ctrl.moveNotice.value}
			noticeSeq={ctrl.moveNoticeSeq.value}
			focus={ctrl.moveFocus.value}
			onFrom={ctrl.setMoveFrom}
			onTo={ctrl.setMoveTo}
			onAmount={ctrl.setMoveAmount}
			onSubmit={() => {
				void ctrl.move();
			}}
		/>
	);
}
