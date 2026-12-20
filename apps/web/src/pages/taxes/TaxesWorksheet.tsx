import type { Worksheet, WorksheetForm, WorksheetRow, WorksheetSection } from "@home-budget/core";
import { useId } from "preact/hooks";
import { Button } from "../../components/Button.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Money } from "../../components/Money.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TAXES_WORDS as W } from "./taxes-words.ts";

type OnCopy = (text: string, label: string) => void;

function RowValue({ row }: { row: WorksheetRow }) {
	return row.cents === undefined ? row.valueText : <Money cents={row.cents} plain />;
}

function FormRows({ form, onCopy }: { form: WorksheetForm; onCopy: OnCopy }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	return (
		<section class="taxes-ws-form" aria-labelledby={labelledBy}>
			<h4 id={headingId}>{form.title}</h4>
			<dl class="taxes-ws-rows">
				{form.rows.map((row) => {
					const name = row.box === "" ? row.label : `${row.box}: ${row.label}`;
					return (
						<div key={name} class="taxes-ws-row">
							<dt>{name}</dt>
							<dd>
								<span class="taxes-ws-value">
									<RowValue row={row} />
								</span>
								{row.warning !== undefined && (
									<span class="taxes-ws-warning">
										<Icon name="alert" />
										{row.warning}
									</span>
								)}
								{row.copyText !== "" && (
									<Button
										variant="secondary"
										label={`${W.worksheetCopy} ${name}, ${form.title}`}
										onPress={() => {
											onCopy(row.copyText, `${name}, ${form.title}`);
										}}
									>
										{W.worksheetCopy}
									</Button>
								)}
							</dd>
						</div>
					);
				})}
			</dl>
		</section>
	);
}

function SectionView({ section, onCopy }: { section: WorksheetSection; onCopy: OnCopy }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	return (
		<section class="card taxes-ws-section" aria-labelledby={labelledBy} data-section={section.id}>
			<h3 id={headingId}>{section.title}</h3>
			{section.emptyText !== "" && <p class="taxes-muted">{section.emptyText}</p>}
			{section.forms.map((form) => (
				<FormRows key={form.itemId} form={form} onCopy={onCopy} />
			))}
			{section.totals.length > 0 && (
				<div class="taxes-ws-totals">
					<h4>{W.totalsHeading}</h4>
					<ul>
						{section.totals.map((total) => (
							<li key={total.text}>
								{total.text}
								<Button
									variant="secondary"
									label={`${W.worksheetCopy} ${total.label}, total of ${String(total.formCount)} forms`}
									onPress={() => {
										onCopy(total.copyText, `${total.label}, total of ${String(total.formCount)} forms`);
									}}
								>
									{W.worksheetCopy}
								</Button>
							</li>
						))}
					</ul>
				</div>
			)}
			{section.missing.length > 0 && (
				<div class="taxes-ws-missing">
					<h4>{W.missingHeading}</h4>
					<ul>
						{section.missing.map((missing) => (
							<li key={missing.itemId}>{missing.text}</li>
						))}
					</ul>
				</div>
			)}
		</section>
	);
}

/** The entry worksheet: the numbers off every form marked entered, section by section in H&R Block's (unverified, best-guess) order; only what a photo can't carry, with a Copy button on each line. */
export function WorksheetView({ worksheet, onCopy }: { worksheet: Worksheet; onCopy: OnCopy }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	return (
		<section class="taxes-section" aria-labelledby={labelledBy}>
			<h2 id={headingId}>{W.worksheetHeading}</h2>
			<p class="taxes-muted">{W.worksheetIntro}</p>
			<p>{worksheet.summary}</p>
			<p class="taxes-muted">{worksheet.note}</p>
			{worksheet.sections.map((section) => (
				<SectionView key={section.id} section={section} onCopy={onCopy} />
			))}
		</section>
	);
}
