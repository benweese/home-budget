import {
	breakdownAmountText,
	type BreakdownLine,
	type BreakdownReceipt,
	type BreakdownReport,
} from "@home-budget/core";
import { useEffect, useId, useState } from "preact/hooks";
import { Button } from "../../components/Button.tsx";
import { CheckboxField } from "../../components/CheckboxField.tsx";
import { DateField } from "../../components/DateField.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { Money } from "../../components/Money.tsx";
import { SelectField, type SelectOption } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource } from "../../data/data-source.ts";
import {
	attaches,
	createBreakdownController,
	EMAIL_MAX_BYTES,
	rangeError,
	type BreakdownForm,
	type LoadState,
	type PdfState,
} from "./breakdown-controller.ts";
import { BREAKDOWN_PAGE_WORDS as W } from "./breakdown-words.ts";

/** What the Spending breakdown is drawn from. */
export interface BreakdownViewProps {
	readonly state: LoadState;
	readonly form: BreakdownForm;
	readonly pdf: PdfState;
	/** Whether this device can hand the made PDF to its share sheet. */
	readonly canShare: boolean;
	readonly shareError: string;
	readonly onChoose: (change: Partial<Pick<BreakdownForm, "pick" | "from" | "to">>) => void;
	readonly onWrite: (change: Partial<Pick<BreakdownForm, "heading" | "includeNotes" | "attach">>) => void;
	readonly onMake: () => void;
	readonly onShare: () => void;
	readonly onRetry: () => void;
}

interface LineProps {
	readonly line: BreakdownLine;
	readonly receipts: readonly BreakdownReceipt[];
	readonly form: BreakdownForm;
	readonly onAttach: (id: string, attach: boolean) => void;
}

function Line({ line, receipts, form, onAttach }: LineProps) {
	const { includeNotes } = form;
	return (
		<li class="bd-line">
			<span class="bd-name">{line.name}</span>
			<span class="bd-amount">
				<Money cents={line.amountCents} flow />
			</span>
			<span class="bd-day">{line.dayText}</span>
			{includeNotes && line.note !== undefined && <span class="bd-note">{line.note}</span>}
			{line.partOfLarger && <span class="bd-note">{W.part}</span>}
			{receipts.length === 0 && line.kind === "spent" && <span class="bd-note">{W.noReceipt}</span>}
			{receipts.map((receipt, i) =>
				receipt.file === null ? (
					<span key={receipt.id} class="bd-note">
						{W.typedReceipt}
					</span>
				) : (
					<div key={receipt.id} class="bd-attach">
						<CheckboxField
							label={W.attach}
							labelUnseen={W.attachFor(
								line.name,
								line.dayText,
								breakdownAmountText(line.amountCents),
								i + 1,
								receipts.length,
							)}
							checked={attaches(receipt, form)}
							onChange={(attach) => {
								onAttach(receipt.id, attach);
							}}
							{...(receipt.showsMore ? { hint: W.showsMore } : {})}
						/>
					</div>
				),
			)}
		</li>
	);
}

/** The report as it will be sent: its totals, then every line. */
function Preview({
	report,
	form,
	onAttach,
}: {
	readonly report: BreakdownReport;
	readonly form: BreakdownForm;
	readonly onAttach: (id: string, attach: boolean) => void;
}) {
	const titleId = useId();
	return (
		<section class="card bd-preview" aria-labelledby={useLabelledBy(titleId)}>
			<h2 id={titleId}>{W.preview}</h2>
			<p class="bd-muted">{report.periodText}</p>
			<dl class="bd-figures">
				{report.figures.map((figure) => (
					<div key={figure.label} class="bd-figure">
						<dt>{figure.label}</dt>
						<dd>
							<Money cents={figure.cents} plain />
						</dd>
					</div>
				))}
			</dl>
			<h3>{W.lines}</h3>
			{report.lines.length === 0 ? (
				<p>{W.noLines}</p>
			) : (
				<ul class="bd-lines">
					{report.lines.map((line) => (
						<Line
							key={line.id}
							line={line}
							receipts={report.receipts.filter((r) => r.lineId === line.id)}
							form={form}
							onAttach={onAttach}
						/>
					))}
				</ul>
			)}
			{report.plannedLeftOut > 0 && <p class="bd-muted">{W.planned(report.plannedLeftOut)}</p>}
		</section>
	);
}

/** Every option of the one picker: the funds, then the tags. */
function pickOptions(state: LoadState): SelectOption[] {
	const none = { value: "", label: W.pickNone };
	if (state.kind !== "ready") return [none];
	return [
		none,
		...state.page.funds.map((f) => ({ value: `fund:${f.id}`, label: W.fund(f.name) })),
		...state.page.tags.map((t) => ({ value: `tag:${t.key}`, label: W.tag(t.label) })),
	];
}

/** The Spending breakdown from plain props: the choices, the report and the PDF buttons. */
export function BreakdownView({
	state,
	form,
	pdf,
	canShare,
	shareError,
	onChoose,
	onWrite,
	onMake,
	onShare,
	onRetry,
}: BreakdownViewProps) {
	const formTitleId = useId();
	const [options, setOptions] = useState(() => pickOptions(state));
	// The picker keeps its choices while the next report loads, so the select never empties under a person's finger.
	const latest = state.kind === "ready" ? pickOptions(state) : options;
	useEffect(() => {
		if (state.kind === "ready") setOptions(pickOptions(state));
	}, [state]);
	const page = state.kind === "ready" ? state.page : undefined;
	const report = page?.report;
	const bad = rangeError(form);
	const nothing = page !== undefined && page.funds.length === 0 && page.tags.length === 0;
	return (
		<div class="bd">
			<h1 class="page-title">{W.title}</h1>
			<p class="bd-intro">{W.intro}</p>
			<section class="card bd-form" aria-labelledby={useLabelledBy(formTitleId)}>
				<h2 id={formTitleId} class="visually-hidden">
					{W.title}
				</h2>
				<SelectField
					label={W.pick}
					value={form.pick}
					options={latest}
					onChange={(pick) => {
						onChoose({ pick });
					}}
					{...(nothing ? { hint: W.nothingToPick } : {})}
					error={page?.notFound === true ? W.notFound : undefined}
				/>
				<div class="bd-range">
					<DateField
						label={W.from}
						value={form.from}
						onInput={(from) => {
							onChoose({ from });
						}}
					/>
					<DateField
						label={W.to}
						value={form.to}
						onInput={(to) => {
							onChoose({ to });
						}}
						error={bad}
					/>
				</div>
			</section>
			<LoadStatus
				state={state.kind}
				title={W.loadFailed}
				message={state.kind === "error" ? state.message : ""}
				onRetry={onRetry}
			/>
			{report !== undefined && bad === undefined && (
				<>
					<Preview
						report={report}
						form={form}
						onAttach={(id, attach) => {
							onWrite({ attach: { ...form.attach, [id]: attach } });
						}}
					/>
					<div class="card bd-send">
						<TextField
							label={W.heading}
							value={form.heading}
							onInput={(heading) => {
								onWrite({ heading });
							}}
							maxLength={80}
							error={form.heading.trim() === "" ? W.headingEmpty : undefined}
						/>
						<CheckboxField
							label={W.notes}
							checked={form.includeNotes}
							onChange={(includeNotes) => {
								onWrite({ includeNotes });
							}}
						/>
						{report.receipts.length > 0 && (
							<p>{W.attaching(report.receipts.filter((r) => attaches(r, form)).length)}</p>
						)}
						<p>{W.check}</p>
						<Button
							onPress={onMake}
							busy={pdf.kind === "making"}
							{...(form.heading.trim() === "" ? { unavailableReason: W.headingEmpty } : {})}
						>
							{W.make}
						</Button>
						<div role="status" class="bd-status">
							{pdf.kind === "making" && <p>{W.making}</p>}
							{pdf.kind === "ready" && <p>{W.ready(pdf.pages)}</p>}
							{pdf.kind === "ready" && pdf.unopened.length > 0 && (
								<p>{W.unopened(pdf.unopened.join(", "))}</p>
							)}
							{pdf.kind === "ready" && pdf.file.size > EMAIL_MAX_BYTES && (
								<p>{W.tooBig((pdf.file.size / (1024 * 1024)).toFixed(0))}</p>
							)}
							{pdf.kind === "failed" && <p>{pdf.message}</p>}
							{shareError !== "" && <p>{shareError}</p>}
						</div>
						{pdf.kind === "ready" && (
							<div class="bd-actions">
								<a
									class="hb-button hb-button--primary hb-link-button"
									href={pdf.url}
									download={pdf.file.name}
								>
									{W.download}
								</a>
								{canShare && (
									<Button variant="secondary" onPress={onShare}>
										{W.share}
									</Button>
								)}
							</div>
						)}
					</div>
				</>
			)}
		</div>
	);
}

/** The Spending breakdown wired to its data. */
export function BreakdownPage({ source }: { readonly source: DataSource }) {
	const [ctrl] = useState(() => createBreakdownController(source));
	useEffect(() => {
		void ctrl.load();
		return ctrl.close;
	}, [ctrl]);
	const pdf = ctrl.pdf.value;
	return (
		<BreakdownView
			state={ctrl.state.value}
			form={ctrl.form.value}
			pdf={pdf}
			canShare={pdf.kind === "ready" && ctrl.canShare(pdf.file)}
			shareError={ctrl.shareError.value}
			onChoose={(change) => {
				void ctrl.choose(change);
			}}
			onWrite={ctrl.write}
			onMake={() => {
				void ctrl.make();
			}}
			onShare={() => {
				void ctrl.share();
			}}
			onRetry={() => {
				void ctrl.load();
			}}
		/>
	);
}
