import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { SaleEventField, SaleEventFormInput, SaleEventRow } from "@home-budget/core";
import type { SaleEventsPage } from "@home-budget/core/wire";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { DateField } from "../../components/DateField.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource, Role } from "../../data/data-source.ts";
import {
	createSaleEventsController,
	type SaleEventErrors,
	type SaleEventsController,
	type SaleEventsEditing,
	type SaleEventsFocus,
	type SaleEventsNotice,
} from "./sale-events-controller.ts";
import { SALE_EVENTS_WORDS as W } from "./sale-events-words.ts";

/** Everything the section's form needs: what is open, what is typed, what is on its way and what a press does. */
export interface SaleEventsUi {
	readonly editing: SaleEventsEditing | undefined;
	/** The row the open form is changing (none for a new one). */
	readonly editedRow: SaleEventRow | undefined;
	readonly form: SaleEventFormInput;
	readonly errors: SaleEventErrors;
	readonly saving: boolean;
	readonly notice: SaleEventsNotice | undefined;
	readonly onAdd: () => void;
	readonly onEdit: (id: string) => void;
	readonly onField: <K extends keyof SaleEventFormInput>(field: K, value: SaleEventFormInput[K]) => void;
	readonly onSave: () => void;
	readonly onCancel: () => void;
	readonly onGoToField: (field: SaleEventField) => void;
}

const TONE: Readonly<Record<SaleEventsNotice["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	refused: "caution",
	gone: "caution",
	problem: "bad",
};

const FIELD_ORDER: readonly SaleEventField[] = ["name", "tag", "start", "end", "budget"];

function Row({ row, canEdit, ui }: { row: SaleEventRow; canEdit: boolean; ui: SaleEventsUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	return (
		<li class="card sale-row" aria-labelledby={labelledBy} data-status={row.status}>
			<h3 id={titleId} class="sale-name">
				{row.name}
			</h3>
			<p class="sale-status">{row.statusText}</p>
			<p class="env-muted">{`${row.datesText}. ${W.wordLabel}: ${row.tagText}`}</p>
			<p class="sale-figures">{row.figuresText}</p>
			<progress
				class="sale-bar"
				aria-label={W.usedLabel(row.name)}
				max={100}
				value={row.usedPercent}
				data-over={row.over}
			>
				{`${String(row.usedPercent)}%`}
			</progress>
			<p class="env-muted">{row.spentText}</p>
			{row.warningText !== undefined && <Banner tone="caution" title={row.warningText} />}
			{row.leftoverText !== undefined && <p class="sale-leftover">{row.leftoverText}</p>}
			{canEdit && (
				<span data-sale-focus={`edit:${row.id}`}>
					<Button
						variant="secondary"
						label={W.editLabel(row.name)}
						onPress={() => {
							ui.onEdit(row.id);
						}}
					>
						{W.edit}
					</Button>
				</span>
			)}
		</li>
	);
}

function SaleEventForm({ ui }: { ui: SaleEventsUi }) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const base = useId();
	const idOf = (field: SaleEventField): string => `${base}-${field}`;
	if (ui.editing === undefined) return null;
	const mistakes = FIELD_ORDER.flatMap((field) => {
		const message = ui.errors[field];
		return message === undefined ? [] : [{ key: field, fieldId: idOf(field), message }];
	});
	const saved = ui.editedRow !== undefined;
	return (
		<form
			class="env-form sale-form"
			aria-labelledby={labelledBy}
			noValidate
			onSubmit={(event) => {
				event.preventDefault();
				ui.onSave();
			}}
		>
			<h3 id={titleId} tabIndex={-1} data-sale-focus="heading">
				{ui.editedRow === undefined ? W.addHeading : W.editHeading(ui.editedRow.name)}
			</h3>
			<ErrorSummary
				items={mistakes}
				onPick={(key) => {
					const field = FIELD_ORDER.find((candidate) => candidate === key);
					if (field !== undefined) ui.onGoToField(field);
				}}
				focusAttrs={{ "data-sale-focus": "summary" }}
			/>
			<div data-sale-focus="field:name">
				<TextField
					id={idOf("name")}
					label={W.nameLabel}
					hint={W.nameHint}
					value={ui.form.name}
					onInput={(value) => {
						ui.onField("name", value);
					}}
					autoComplete="off"
					error={ui.errors.name}
				/>
			</div>
			<div data-sale-focus="field:tag">
				<TextField
					id={idOf("tag")}
					label={W.tagLabel}
					hint={W.tagHint}
					value={ui.form.tag}
					onInput={(value) => {
						ui.onField("tag", value);
					}}
					verbatim
					readOnly={saved}
					error={ui.errors.tag}
				/>
			</div>
			<div data-sale-focus="field:start">
				<DateField
					id={idOf("start")}
					label={W.startLabel}
					value={ui.form.start}
					onInput={(value) => {
						ui.onField("start", value);
					}}
					error={ui.errors.start}
				/>
			</div>
			<div data-sale-focus="field:end">
				<DateField
					id={idOf("end")}
					label={W.endLabel}
					value={ui.form.end}
					onInput={(value) => {
						ui.onField("end", value);
					}}
					error={ui.errors.end}
				/>
			</div>
			<div data-sale-focus="field:budget">
				<TextField
					id={idOf("budget")}
					label={W.budgetFieldLabel}
					hint={W.budgetHint}
					value={ui.form.budget}
					onInput={(value) => {
						ui.onField("budget", value);
					}}
					inputMode="decimal"
					autoComplete="off"
					error={ui.errors.budget}
				/>
			</div>
			<div class="env-actions">
				<Button submit busy={ui.saving} label={ui.saving ? W.savingLabel : W.save}>
					{ui.saving ? W.saving : W.save}
				</Button>
				<Button onPress={ui.onCancel} variant="secondary" busy={ui.saving}>
					{W.cancel}
				</Button>
			</div>
		</form>
	);
}

/** What the Sale events section of the Envelopes page is drawn from. */
export interface SaleEventsViewProps {
	readonly state: "loading" | "error" | "ready";
	readonly message: string;
	readonly page: SaleEventsPage | undefined;
	readonly ui: SaleEventsUi;
	readonly focus: SaleEventsFocus;
	readonly onRetry: () => void;
}

/**
 * The Sale events section (MR-440 to MR-443): every event with what is left of its budget, in words and a native progress bar. Pure:
 * state, the page's data, `ui` and focus come in, so `/gallery` and the tests can draw every state (loading, error, empty, on now,
 * coming, closed with a leftover, over budget). The admin adds and changes events; everyone reads.
 */
export function SaleEventsView({ state, message, page, ui, focus, onRetry }: SaleEventsViewProps) {
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	const root = useRef<HTMLElement>(null);
	useLayoutEffect(() => {
		if (focus.seq === 0) return;
		const find = (name: string): HTMLElement | undefined =>
			Array.from(root.current?.querySelectorAll<HTMLElement>("[data-sale-focus]") ?? []).find(
				(el) => el.dataset["saleFocus"] === name,
			);
		const target = find(focus.id) ?? find("status");
		const itself = /^(status|heading|summary)$/.test(focus.id);
		(itself ? target : (target?.querySelector<HTMLElement>("input, select, button") ?? target))?.focus();
	}, [focus.id, focus.seq]);
	const view = page?.view;
	const tone = ui.notice === undefined ? undefined : TONE[ui.notice.kind];
	return (
		<section class="sale" aria-labelledby={labelledBy} ref={root}>
			<h2 id={titleId} class="sale-heading">
				{W.heading}
			</h2>
			<p class="env-muted">{W.intro}</p>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<>
					<div tabIndex={-1} role="status" class="env-notice-box" data-sale-focus="status">
						{ui.notice !== undefined &&
							(tone === undefined ? (
								<p class="env-working">{ui.notice.title}</p>
							) : (
								<Banner tone={tone} title={ui.notice.title}>
									{ui.notice.lines.map((line) => (
										<p key={line}>{line}</p>
									))}
								</Banner>
							))}
					</div>
					{view.state === "empty" ? (
						<p class="sale-empty">{view.emptyText}</p>
					) : (
						<ul class="sale-list">
							{view.rows.map((row) => (
								<Row key={row.id} row={row} canEdit={view.canEdit} ui={ui} />
							))}
						</ul>
					)}
					{view.canEdit && ui.editing === undefined && (
						<span data-sale-focus="add">
							<Button onPress={ui.onAdd}>{W.add}</Button>
						</span>
					)}
					<SaleEventForm ui={ui} />
				</>
			)}
		</section>
	);
}

/** The view wired to its controller. */
export function SaleEventsBody({ ctrl }: { ctrl: SaleEventsController }) {
	const state = ctrl.load.value;
	return (
		<SaleEventsView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			page={state.kind === "ready" ? state.page : undefined}
			focus={ctrl.focus.value}
			ui={{
				editing: ctrl.editing.value,
				editedRow: ctrl.editedRow(),
				form: ctrl.form.value,
				errors: ctrl.errors.value,
				saving: ctrl.saving.value,
				notice: ctrl.notice.value,
				onAdd: ctrl.openAdd,
				onEdit: ctrl.openEdit,
				onField: ctrl.setField,
				onSave: () => {
					void ctrl.save();
				},
				onCancel: ctrl.cancel,
				onGoToField: ctrl.goToField,
			}}
			onRetry={() => {
				void ctrl.start();
			}}
		/>
	);
}

/** The section on the Envelopes page: its own controller, so the envelope editor is untouched. */
export function SaleEventsSection({ role, source }: { role: Role; source: DataSource }) {
	const [ctrl] = useState(() => createSaleEventsController(source, role));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return <SaleEventsBody ctrl={ctrl} />;
}
