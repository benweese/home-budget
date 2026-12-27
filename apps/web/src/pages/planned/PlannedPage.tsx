import type { PlannedCostsPage as PlannedPageView, PlannedRowView } from "@home-budget/core";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AnswerCard, type Tone } from "../../components/AnswerCard.tsx";
import { AvatarName } from "../../components/Avatar.tsx";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { ChoiceField } from "../../components/ChoiceField.tsx";
import { Chip } from "../../components/Chip.tsx";
import { DateField } from "../../components/DateField.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { Money } from "../../components/Money.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource } from "../../data/data-source.ts";
import {
	createPlannedController,
	type FocusTarget,
	type Notice,
	type PlannedController,
	type PlannedForm,
} from "./planned-controller.ts";
import { PLANNED_WORDS as W } from "./planned-words.ts";

/** What the view shows besides the list, and what a press does. */
export interface PlannedUi {
	readonly form: PlannedForm | undefined;
	readonly saving: boolean;
	readonly notice: Notice | undefined;
	readonly confirmingRemove: string | undefined;
	readonly removing: string | undefined;
	readonly stale: boolean;
	readonly onAdd: () => void;
	readonly onEdit: (id: string) => void;
	readonly onField: PlannedController["setField"];
	readonly onSave: () => void;
	readonly onCancel: () => void;
	readonly onGoToField: (field: string) => void;
	readonly onAskRemove: (id: string) => void;
	readonly onCancelRemove: (id: string) => void;
	readonly onRemove: (id: string) => void;
	readonly onRefresh: () => void;
}

const NOTICE_TONE: Readonly<Record<Notice["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	refused: "caution",
	problem: "bad",
};

function NoticeBanner({ notice }: { notice: Notice }) {
	const tone = NOTICE_TONE[notice.kind];
	if (tone === undefined) return <p class="planned-working">{notice.title}</p>;
	return <Banner tone={tone} title={notice.title} />;
}

const ANSWER_TONE: Readonly<Record<NonNullable<PlannedRowView["answer"]>["answer"], Tone>> = {
	yes: "good",
	ask: "tight",
	no: "bad",
	unknown: "neutral",
	undated: "neutral",
};

function PlannedFormView({ ui }: { ui: PlannedUi }) {
	const form = ui.form;
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	if (form === undefined) return null;
	const { input, errors } = form;
	const editing = input.id !== undefined;
	const idOf = (field: string): string => `${titleId}-${field}`;
	const items = (["name", "amount", "kind", "date", "event"] as const).flatMap((field) => {
		const message = errors[field];
		return message === undefined ? [] : [{ key: field, fieldId: idOf(field), message }];
	});
	return (
		<section class="card card--form planned-form" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-planned-focus="form-heading">
				{editing ? W.editHeading : W.addHeading}
			</h2>
			<form
				class="planned-fields"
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
					focusAttrs={{ "data-planned-focus": "summary" }}
				/>
				<div data-planned-focus="field:name">
					<TextField
						id={idOf("name")}
						label={W.name}
						hint={W.nameHint}
						value={input.name}
						maxLength={100}
						error={errors.name}
						onInput={(value) => {
							ui.onField("name", value);
						}}
					/>
				</div>
				<div data-planned-focus="field:amount">
					<TextField
						id={idOf("amount")}
						label={W.amount}
						hint={W.amountHint}
						value={input.amountText}
						inputMode="decimal"
						error={errors.amount}
						onInput={(value) => {
							ui.onField("amountText", value);
						}}
					/>
				</div>
				<div data-planned-focus="field:kind">
					<ChoiceField
						legend={W.kind}
						value={input.kind}
						options={[
							{ value: "need", label: W.need },
							{ value: "want", label: W.want },
						]}
						onChange={(value) => {
							ui.onField("kind", value === "need" ? "need" : value === "want" ? "want" : "");
						}}
					/>
					{errors.kind !== undefined && (
						<p class="planned-error" role="alert">
							{errors.kind}
						</p>
					)}
				</div>
				<div data-planned-focus="field:date">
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
				<div data-planned-focus="field:event">
					<TextField
						id={idOf("event")}
						label={W.event}
						hint={W.eventHint}
						value={input.event}
						maxLength={60}
						error={errors.event}
						onInput={(value) => {
							ui.onField("event", value);
						}}
					/>
				</div>
				<div class="planned-actions">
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

/** One planned cost: what it is, what it costs, when, who added it, and the forecast line (a need) or the answer (a want). */
function PlannedCard({ row, ui }: { row: PlannedRowView; ui: PlannedUi }) {
	const headingId = useId();
	const busy = ui.removing === row.id;
	const confirming = ui.confirmingRemove === row.id;
	return (
		<li class="card planned-card" aria-labelledby={headingId} data-kind={row.kind}>
			<h3 id={headingId} class="planned-name">
				{row.name}
			</h3>
			<div class="planned-chips">
				<Chip tone="neutral">{row.kindText}</Chip>
			</div>
			<p class="planned-figures">
				<span class="planned-figure">
					<Money plain cents={row.amountCents} />
				</span>{" "}
				<span class="planned-figure">{row.whenText}</span>
			</p>
			<p class="planned-line planned-muted">
				{W.addedBy} <AvatarName person={row.addedBy} />
			</p>
			{row.forecastText !== undefined && <p class="planned-line">{row.forecastText}</p>}
			{row.answer !== undefined && (
				<AnswerCard level={3} tone={ANSWER_TONE[row.answer.answer]} heading={row.answer.headline}>
					<p>{row.answer.reason}</p>
				</AnswerCard>
			)}
			{row.canChange &&
				(confirming ? (
					<div class="planned-confirm">
						<p>
							<strong>{W.removeAsk}</strong> {W.removeWords}
						</p>
						<div class="planned-actions">
							<span data-planned-focus={`keep:${row.id}`}>
								<Button
									variant="secondary"
									label={`${W.removeKeep}: ${row.name}`}
									onPress={() => {
										ui.onCancelRemove(row.id);
									}}
								>
									{W.removeKeep}
								</Button>
							</span>
							<Button
								variant="danger"
								busy={busy}
								label={`${W.removeYes}: ${row.name}`}
								onPress={() => {
									ui.onRemove(row.id);
								}}
							>
								{W.removeYes}
							</Button>
						</div>
					</div>
				) : (
					<div class="planned-actions">
						<span data-planned-focus={`edit:${row.id}`}>
							<Button
								variant="secondary"
								label={`${W.edit}: ${row.name}`}
								onPress={() => {
									ui.onEdit(row.id);
								}}
							>
								{W.edit}
							</Button>
						</span>
						<span data-planned-focus={`remove:${row.id}`}>
							<Button
								variant="secondary"
								label={`${W.remove}: ${row.name}`}
								onPress={() => {
									ui.onAskRemove(row.id);
								}}
							>
								{W.remove}
							</Button>
						</span>
					</div>
				))}
		</li>
	);
}

function Section({
	heading,
	rows,
	none,
	note,
	ui,
}: {
	heading: string;
	rows: readonly PlannedRowView[];
	none: string;
	note?: string;
	ui: PlannedUi;
}) {
	const id = useId();
	const labelledBy = useLabelledBy(id);
	return (
		<section class="planned-section" aria-labelledby={labelledBy}>
			<h2 id={id}>{heading}</h2>
			{note !== undefined && <p class="planned-muted">{note}</p>}
			{rows.length === 0 ? (
				<p class="planned-muted">{none}</p>
			) : (
				<ul class="planned-list">
					{rows.map((row) => (
						<PlannedCard key={row.id} row={row} ui={ui} />
					))}
				</ul>
			)}
		</section>
	);
}

function Lists({ view, ui }: { view: PlannedPageView; ui: PlannedUi }) {
	return (
		<>
			<p class="planned-muted">{view.countText}</p>
			{view.needsCountedText !== undefined && <p class="planned-line">{view.needsCountedText}</p>}
			<div data-planned-focus="add" class="planned-add">
				{view.full ? (
					<p class="planned-muted">{W.fullWords}</p>
				) : (
					view.canAdd && <Button onPress={ui.onAdd}>{W.add}</Button>
				)}
			</div>
			{view.empty ? (
				<div class="card planned-empty">
					<h2>{W.emptyTitle}</h2>
					<p>{W.emptyWords}</p>
				</div>
			) : (
				<>
					<Section heading={W.needsHeading} rows={view.needs} none={W.noNeeds} ui={ui} />
					<Section heading={W.wantsHeading} rows={view.wants} none={W.noWants} note={W.wantsNote} ui={ui} />
				</>
			)}
		</>
	);
}

/** What the Planned costs page is drawn from. */
export interface PlannedViewProps {
	readonly state: "loading" | "error" | "ready";
	readonly message: string;
	readonly view: PlannedPageView | undefined;
	readonly ui: PlannedUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function PlannedView({ state, message, view, ui, focus, onRetry }: PlannedViewProps) {
	const root = useRef<HTMLDivElement>(null);
	const focusOn = (name: string): boolean => {
		const target = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-planned-focus]") ?? []).find(
			(el) => el.dataset["plannedFocus"] === name,
		);
		if (target === undefined) return false;
		const own = target.hasAttribute("tabindex") || target.tagName === "BUTTON" || target.tagName === "INPUT";
		(own ? target : (target.querySelector<HTMLElement>("input, select, button, textarea") ?? target)).focus();
		return true;
	};
	useLayoutEffect(() => {
		if (focus.seq === 0) return;
		const id = focus.id;
		const fallbacks = /^(edit|remove|keep):|^add$/.test(id) ? ["add", "status"] : [];
		[id, ...fallbacks].some(focusOn);
	}, [focus.id, focus.seq]);
	const covering = ui.form !== undefined;
	return (
		<div class="planned-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<>
					<div tabIndex={-1} role="status" class="planned-notice-box" data-planned-focus="status">
						{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
					</div>
					{view.banner !== undefined && <Banner tone="caution" title={view.banner.text} />}
					{ui.stale && (
						<div class="planned-stale">
							<Banner tone="caution" title={W.staleList} />
							<Button variant="secondary" onPress={ui.onRefresh}>
								{W.readAgain}
							</Button>
						</div>
					)}
					{covering && <PlannedFormView ui={ui} />}
					<div class="planned-main" hidden={covering}>
						<Lists view={view} ui={ui} />
					</div>
				</>
			)}
		</div>
	);
}

/** The view wired to the page's controller. */
export function PlannedBody({ ctrl }: { ctrl: PlannedController }) {
	const state = ctrl.load.value;
	return (
		<PlannedView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ctrl.page()}
			focus={ctrl.focusTarget.value}
			ui={{
				form: ctrl.form.value,
				saving: ctrl.saving.value,
				notice: ctrl.notice.value,
				confirmingRemove: ctrl.confirmingRemove.value,
				removing: ctrl.removing.value,
				stale: ctrl.staleList.value,
				onAdd: ctrl.openAdd,
				onEdit: ctrl.openEdit,
				onField: ctrl.setField,
				onSave: () => {
					void ctrl.save();
				},
				onCancel: ctrl.cancel,
				onGoToField: ctrl.goToField,
				onAskRemove: ctrl.askRemove,
				onCancelRemove: ctrl.cancelRemove,
				onRemove: (id) => {
					void ctrl.remove(id);
				},
				onRefresh: () => {
					void ctrl.refresh();
				},
			}}
			onRetry={() => {
				void ctrl.start();
			}}
		/>
	);
}

/** Planned costs: both people read and write it. The list comes from the data source and every figure and sentence from core. */
export function PlannedPage({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createPlannedController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="planned">
			<h1 class="page-title">{W.title}</h1>
			<p class="planned-muted">{W.intro}</p>
			<PlannedBody ctrl={ctrl} />
		</div>
	);
}
