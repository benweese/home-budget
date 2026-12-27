import type { RemindersPage as RemindersPageView, ReminderRowView } from "@home-budget/core";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { Chip } from "../../components/Chip.tsx";
import { DateField } from "../../components/DateField.tsx";
import { ErrorSummary } from "../../components/ErrorSummary.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import { TextField } from "../../components/TextField.tsx";
import type { DataSource } from "../../data/data-source.ts";
import {
	createRemindersController,
	type FocusTarget,
	type Notice,
	type ReminderForm,
	type RemindersController,
} from "./reminders-controller.ts";
import { REMINDERS_WORDS as W } from "./reminders-words.ts";

/** What the view shows besides the list, and what a press does. */
export interface RemindersUi {
	readonly form: ReminderForm | undefined;
	readonly saving: boolean;
	readonly notice: Notice | undefined;
	readonly confirmingRemove: string | undefined;
	/** The reminder whose tick or remove is on its way. */
	readonly busyId: string | undefined;
	readonly stale: boolean;
	readonly onAdd: () => void;
	readonly onEdit: (id: string) => void;
	readonly onField: RemindersController["setField"];
	readonly onSave: () => void;
	readonly onCancel: () => void;
	readonly onGoToField: (field: string) => void;
	readonly onDone: (id: string, done: boolean) => void;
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
	if (tone === undefined) return <p class="reminders-working">{notice.title}</p>;
	return <Banner tone={tone} title={notice.title} />;
}

function ReminderFormView({ ui }: { ui: RemindersUi }) {
	const form = ui.form;
	const titleId = useId();
	const labelledBy = useLabelledBy(titleId);
	if (form === undefined) return null;
	const { input, errors } = form;
	const editing = input.id !== undefined;
	const idOf = (field: string): string => `${titleId}-${field}`;
	const items = (["text", "date"] as const).flatMap((field) => {
		const message = errors[field];
		return message === undefined ? [] : [{ key: field, fieldId: idOf(field), message }];
	});
	return (
		<section class="card card--form reminders-form" aria-labelledby={labelledBy}>
			<h2 id={titleId} tabIndex={-1} data-reminders-focus="form-heading">
				{editing ? W.editHeading : W.addHeading}
			</h2>
			<form
				class="reminders-fields"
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
					focusAttrs={{ "data-reminders-focus": "summary" }}
				/>
				<div data-reminders-focus="field:text">
					<TextField
						id={idOf("text")}
						label={W.text}
						hint={W.textHint}
						value={input.text}
						maxLength={200}
						error={errors.text}
						onInput={(value) => {
							ui.onField("text", value);
						}}
					/>
				</div>
				<div data-reminders-focus="field:date">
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
				<div class="reminders-actions">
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

/** One reminder: its words, its day and state in words, and what can be done with it. */
function ReminderCard({ row, ui }: { row: ReminderRowView; ui: RemindersUi }) {
	const headingId = useId();
	const busy = ui.busyId === row.id;
	const confirming = ui.confirmingRemove === row.id;
	const isDone = row.status === "done";
	return (
		<li class="card reminders-card" aria-labelledby={headingId} data-status={row.status}>
			<h3 id={headingId} class="reminders-text">
				{row.text}
			</h3>
			<p class="reminders-when">
				<Chip tone={row.status === "due" || row.status === "overdue" ? "caution" : "neutral"}>
					{row.statusText}
				</Chip>{" "}
				<span class="reminders-day">{row.dateText}</span>
			</p>
			{confirming ? (
				<div class="reminders-confirm">
					<p>
						<strong>{W.removeAsk}</strong> {W.removeWords}
					</p>
					<div class="reminders-actions">
						<span data-reminders-focus={`keep:${row.id}`}>
							<Button
								variant="secondary"
								label={`${W.removeKeep}: ${row.text}`}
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
							label={`${W.removeYes}: ${row.text}`}
							onPress={() => {
								ui.onRemove(row.id);
							}}
						>
							{W.removeYes}
						</Button>
					</div>
				</div>
			) : (
				<div class="reminders-actions">
					<Button
						busy={busy}
						variant={isDone ? "secondary" : "primary"}
						label={`${isDone ? W.putBack : W.markDone}: ${row.text}`}
						onPress={() => {
							ui.onDone(row.id, !isDone);
						}}
					>
						{isDone ? W.putBack : W.markDone}
					</Button>
					<span data-reminders-focus={`edit:${row.id}`}>
						<Button
							variant="secondary"
							label={`${W.edit}: ${row.text}`}
							onPress={() => {
								ui.onEdit(row.id);
							}}
						>
							{W.edit}
						</Button>
					</span>
					<span data-reminders-focus={`remove:${row.id}`}>
						<Button
							variant="secondary"
							label={`${W.remove}: ${row.text}`}
							onPress={() => {
								ui.onAskRemove(row.id);
							}}
						>
							{W.remove}
						</Button>
					</span>
				</div>
			)}
		</li>
	);
}

function Section({
	heading,
	rows,
	none,
	ui,
}: {
	heading: string;
	rows: readonly ReminderRowView[];
	none: string | undefined;
	ui: RemindersUi;
}) {
	const id = useId();
	const labelledBy = useLabelledBy(id);
	if (rows.length === 0 && none === undefined) return null;
	return (
		<section class="reminders-section" aria-labelledby={labelledBy}>
			<h2 id={id}>{heading}</h2>
			{rows.length === 0 ? (
				<p class="reminders-muted">{none}</p>
			) : (
				<ul class="reminders-list">
					{rows.map((row) => (
						<ReminderCard key={row.id} row={row} ui={ui} />
					))}
				</ul>
			)}
		</section>
	);
}

function Lists({ view, ui }: { view: RemindersPageView; ui: RemindersUi }) {
	return (
		<>
			<p class="reminders-line">
				<strong>{view.dueText}.</strong> <span class="reminders-muted">{view.countText}</span>
			</p>
			<div data-reminders-focus="add" class="reminders-add">
				{view.full ? (
					<p class="reminders-muted">{W.fullWords}</p>
				) : (
					view.canAdd && <Button onPress={ui.onAdd}>{W.add}</Button>
				)}
			</div>
			{view.empty ? (
				<div class="card reminders-empty">
					<h2>{W.emptyTitle}</h2>
					<p>{W.emptyWords}</p>
				</div>
			) : (
				<>
					<Section heading={W.openHeading} rows={view.open} none={W.noOpen} ui={ui} />
					<Section heading={W.doneHeading} rows={view.done} none={undefined} ui={ui} />
				</>
			)}
		</>
	);
}

/** What the Reminders page is drawn from. */
export interface RemindersViewProps {
	readonly state: "loading" | "error" | "ready";
	readonly message: string;
	readonly view: RemindersPageView | undefined;
	readonly ui: RemindersUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function RemindersView({ state, message, view, ui, focus, onRetry }: RemindersViewProps) {
	const root = useRef<HTMLDivElement>(null);
	const focusOn = (name: string): boolean => {
		const target = Array.from(
			root.current?.querySelectorAll<HTMLElement>("[data-reminders-focus]") ?? [],
		).find((el) => el.dataset["remindersFocus"] === name);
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
		<div class="reminders-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<>
					<div tabIndex={-1} role="status" class="reminders-notice-box" data-reminders-focus="status">
						{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
					</div>
					{ui.stale && (
						<div class="reminders-stale">
							<Banner tone="caution" title={W.staleList} />
							<Button variant="secondary" onPress={ui.onRefresh}>
								{W.readAgain}
							</Button>
						</div>
					)}
					{covering && <ReminderFormView ui={ui} />}
					<div class="reminders-main" hidden={covering}>
						<Lists view={view} ui={ui} />
					</div>
				</>
			)}
		</div>
	);
}

/** The view wired to the page's controller. */
export function RemindersBody({ ctrl }: { ctrl: RemindersController }) {
	const state = ctrl.load.value;
	return (
		<RemindersView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ctrl.page()}
			focus={ctrl.focusTarget.value}
			ui={{
				form: ctrl.form.value,
				saving: ctrl.saving.value,
				notice: ctrl.notice.value,
				confirmingRemove: ctrl.confirmingRemove.value,
				busyId: ctrl.busyId.value,
				stale: ctrl.staleList.value,
				onAdd: ctrl.openAdd,
				onEdit: ctrl.openEdit,
				onField: ctrl.setField,
				onSave: () => {
					void ctrl.save();
				},
				onCancel: ctrl.cancel,
				onGoToField: ctrl.goToField,
				onDone: (id, done) => {
					void ctrl.setDone(id, done);
				},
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

/** Reminders: both people read and write the household's one list. The list comes from the data source and every sentence from core. */
export function RemindersPage({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createRemindersController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="reminders">
			<h1 class="page-title">{W.title}</h1>
			<p class="reminders-muted">{W.intro}</p>
			<RemindersBody ctrl={ctrl} />
		</div>
	);
}
