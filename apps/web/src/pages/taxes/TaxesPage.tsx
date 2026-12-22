import type { TaxesPage as TaxesPageView, TaxItemRow, TaxReminder } from "@home-budget/core";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, type BannerTone } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { Chip } from "../../components/Chip.tsx";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { Money } from "../../components/Money.tsx";
import { SelectField } from "../../components/SelectField.tsx";
import { useLabelledBy } from "../../components/StateScope.tsx";
import type { DataSource } from "../../data/data-source.ts";
import {
	createTaxesController,
	type FocusTarget,
	type Notice,
	type Screen,
	type Suggest,
	type TaxesController,
} from "./taxes-controller.ts";
import { ItemForm, ResultForm, ValuesForm, YearForm, type TaxesFormsUi } from "./TaxesForms.tsx";
import { TaxesSuggest } from "./TaxesSuggest.tsx";
import { WorksheetView } from "./TaxesWorksheet.tsx";
import { REMINDER_STATE_WORDS, TAXES_WORDS as W } from "./taxes-words.ts";

/** What the view shows besides the list, and what a press does. */
export interface TaxesUi extends TaxesFormsUi {
	readonly screen: Screen;
	readonly notice: Notice | undefined;
	readonly confirmingRemove: string | undefined;
	readonly confirmingDelete: boolean;
	readonly stale: boolean;
	readonly onShowYear: (year: number) => void;
	readonly onAdd: () => void;
	readonly onEnterNumbers: (id: string) => void;
	readonly onEditItem: (id: string) => void;
	readonly onStartYear: () => void;
	readonly onChangeAppointment: () => void;
	readonly onChangeResult: () => void;
	readonly onMove: (id: string, to: "expected" | "received" | "entered") => void;
	readonly onAskRemove: (id: string) => void;
	readonly onCancelRemove: (id: string) => void;
	readonly onRemove: (id: string) => void;
	readonly onSetAside: () => void;
	readonly onBringBack: () => void;
	readonly onAskDelete: () => void;
	readonly onCancelDelete: () => void;
	readonly onDeleteYear: () => void;
	readonly onCopy: (text: string, label: string) => void;
	readonly onRefresh: () => void;
	/** Bob's suggestions (admin only): left out where the page has no model to ask, as in the gallery. */
	readonly suggest?: Suggest;
	readonly onAskSuggestions?: () => void;
	readonly onUseSuggestion?: (id: string) => void;
}

const NOTICE_TONE: Readonly<Record<Notice["kind"], BannerTone | undefined>> = {
	working: undefined,
	saved: "good",
	refused: "caution",
	gone: "caution",
	stale: "caution",
	problem: "bad",
};

function NoticeBanner({ notice }: { notice: Notice }) {
	const tone = NOTICE_TONE[notice.kind];
	if (tone === undefined) return <p class="taxes-working">{notice.title}</p>;
	return (
		<Banner tone={tone} title={notice.title}>
			{notice.lines.map((line) => (
				<p key={line}>{line}</p>
			))}
		</Banner>
	);
}

function ReminderCard({ reminder }: { reminder: TaxReminder }) {
	const headingId = useId();
	return (
		<li class="card taxes-reminder" aria-labelledby={headingId} data-state={reminder.state}>
			<h3 id={headingId} class="taxes-name">
				{reminder.title}
			</h3>
			<div class="taxes-chips">
				<Chip tone={reminder.state === "upcoming" ? "neutral" : "caution"} icon="alert">
					{REMINDER_STATE_WORDS[reminder.state]}
				</Chip>
			</div>
			<p class="taxes-line">{reminder.text}</p>
		</li>
	);
}

function Reminders({ reminders }: { reminders: readonly TaxReminder[] }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	if (reminders.length === 0) return null;
	return (
		<section class="taxes-section" aria-labelledby={labelledBy}>
			<h2 id={headingId}>{W.remindersHeading}</h2>
			<ul class="taxes-list">
				{reminders.map((reminder) => (
					<ReminderCard key={reminder.id} reminder={reminder} />
				))}
			</ul>
		</section>
	);
}

/** One form on the list: what it is, whose, its status in words and where it lives; the admin's buttons only for the admin. */
function ItemCard({ row, canEdit, ui }: { row: TaxItemRow; canEdit: boolean; ui: TaxesUi }) {
	const headingId = useId();
	const askId = useId();
	const confirming = ui.confirmingRemove === row.id;
	const busy = ui.working === `remove:${row.id}` || ui.working?.startsWith(`move:${row.id}:`) === true;
	return (
		<li class="card taxes-card" aria-labelledby={headingId} data-kind={row.formKind} data-status={row.status}>
			<h3 id={headingId} class="taxes-name" tabIndex={-1} data-taxes-focus={`item:${row.id}`}>
				{row.label}
			</h3>
			<div class="taxes-chips">
				<Chip>{row.formLabel}</Chip>
				{row.status === "entered" ? (
					<Chip icon="check">{row.statusText}</Chip>
				) : (
					<Chip>{row.statusText}</Chip>
				)}
				{row.newThisYear && (
					<Chip tone="caution" icon="alert">
						{W.newThisYear}
					</Chip>
				)}
				{row.carriedFrom && <Chip>{W.carriedFrom}</Chip>}
			</div>
			{row.warning !== "" && <Banner tone="caution" title={row.warning} />}
			<p class="taxes-line">{row.holderText}</p>
			<p class="taxes-line taxes-muted">{row.whereText}</p>
			{canEdit &&
				(confirming ? (
					<div class="taxes-confirm" role="group" aria-labelledby={askId}>
						<p>
							<strong id={askId}>{W.removeAsk}</strong> {W.removeWords}
						</p>
						<div class="taxes-actions">
							<span data-taxes-focus={`keep:${row.id}`}>
								<Button
									variant="secondary"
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
								onPress={() => {
									ui.onRemove(row.id);
								}}
							>
								{W.removeYes(row.label)}
							</Button>
						</div>
					</div>
				) : (
					<div class="taxes-actions">
						{row.back !== undefined && <MoveButton row={row} move={row.back} busy={busy} ui={ui} />}
						{row.forward !== undefined && <MoveButton row={row} move={row.forward} busy={busy} ui={ui} />}
						<span data-taxes-focus={`numbers:${row.id}`}>
							<Button
								variant="secondary"
								label={`${row.hasValues ? W.changeNumbers : W.enterNumbers}: ${row.label}`}
								onPress={() => {
									ui.onEnterNumbers(row.id);
								}}
							>
								{row.hasValues ? W.changeNumbers : W.enterNumbers}
							</Button>
						</span>
						<span data-taxes-focus={`edit:${row.id}`}>
							<Button
								variant="secondary"
								label={`${W.edit}: ${row.label}`}
								onPress={() => {
									ui.onEditItem(row.id);
								}}
							>
								{W.edit}
							</Button>
						</span>
						<span data-taxes-focus={`remove:${row.id}`}>
							<Button
								variant="secondary"
								label={`${W.remove}: ${row.label}`}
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

function MoveButton({
	row,
	move,
	busy,
	ui,
}: {
	row: TaxItemRow;
	move: NonNullable<TaxItemRow["forward"]>;
	busy: boolean;
	ui: TaxesUi;
}) {
	return (
		<Button
			variant="secondary"
			label={`${move.label}: ${row.label}`}
			busy={busy}
			{...(move.blockedText === "" ? {} : { unavailableReason: move.blockedText })}
			onPress={() => {
				ui.onMove(row.id, move.to);
			}}
		>
			{move.label}
		</Button>
	);
}

function YearPicker({ view, ui }: { view: TaxesPageView; ui: TaxesUi }) {
	// A year that is set aside is not on the picker's list: it starts on the newest year that is.
	const [picked, setPicked] = useState(
		String(view.archived ? (view.years.at(0) ?? "") : (view.taxYear ?? "")),
	);
	if (view.years.length < 2) return null;
	return (
		<div class="taxes-year-picker">
			<SelectField
				label={W.yearLabel}
				value={picked}
				options={view.years.map((year) => ({ value: String(year), label: String(year) }))}
				onChange={setPicked}
			/>
			<Button
				variant="secondary"
				onPress={() => {
					ui.onShowYear(Number(picked));
				}}
			>
				{W.showYear}
			</Button>
		</div>
	);
}

function Glance({ view, ui }: { view: TaxesPageView; ui: TaxesUi }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	return (
		<section class="card taxes-glance" aria-labelledby={labelledBy}>
			<h2 id={headingId} tabIndex={-1} data-taxes-focus="glance-heading">
				{view.title}
			</h2>
			{view.archived && view.taxYear !== undefined && (
				<Banner tone="caution" title={W.asideBanner(view.taxYear)} />
			)}
			<p class="taxes-headline">{view.countText}</p>
			<p>{view.appointmentText}</p>
			<p class="taxes-result" data-result={view.result?.kind ?? "none"}>
				{view.result === null ? (
					view.resultText
				) : (
					<>
						{view.result.label}: <Money cents={view.result.signedCents} />
					</>
				)}
			</p>
			<div class="taxes-actions">
				{view.canEdit && view.taxYear !== undefined && (
					<span data-taxes-focus="appointment-edit">
						<Button variant="secondary" onPress={ui.onChangeAppointment}>
							{W.changeAppointment}
						</Button>
					</span>
				)}
				{view.canEdit && view.taxYear !== undefined && (
					<span data-taxes-focus="result-edit">
						<Button variant="secondary" onPress={ui.onChangeResult}>
							{view.result === null ? W.typeResult : W.changeResult}
						</Button>
					</span>
				)}
			</div>
			<YearActions view={view} ui={ui} />
			<YearPicker view={view} ui={ui} />
		</section>
	);
}

/** The admin's year buttons: set this year aside, or (on a year set aside) bring it back and delete it after a confirm step. */
function YearActions({ view, ui }: { view: TaxesPageView; ui: TaxesUi }) {
	const askId = useId();
	const actions = view.yearActions;
	if (actions === undefined || view.taxYear === undefined) return null;
	const busy = ui.working?.startsWith("year-") === true;
	if (actions.delete !== undefined && ui.confirmingDelete) {
		return (
			<div class="taxes-confirm" role="group" aria-labelledby={askId}>
				<p>
					<strong id={askId}>{W.asideDeleteHeading}</strong> {actions.delete.confirmText}
				</p>
				<div class="taxes-actions">
					<span data-taxes-focus="keep-year">
						<Button variant="secondary" onPress={ui.onCancelDelete}>
							{W.asideKeep}
						</Button>
					</span>
					<Button variant="danger" busy={ui.working === "year-delete"} onPress={ui.onDeleteYear}>
						{W.asideYes(view.taxYear)}
					</Button>
				</div>
			</div>
		);
	}
	return (
		<div class="taxes-year-actions">
			<div class="taxes-actions">
				{actions.setAside !== undefined && (
					<Button variant="secondary" busy={busy} onPress={ui.onSetAside}>
						{actions.setAside.label}
					</Button>
				)}
				{actions.bringBack !== undefined && (
					<Button variant="secondary" busy={busy} onPress={ui.onBringBack}>
						{actions.bringBack.label}
					</Button>
				)}
				{actions.delete !== undefined && (
					<span data-taxes-focus="year-delete">
						<Button
							variant="secondary"
							busy={busy}
							{...(actions.delete.blockedText === ""
								? {}
								: { unavailableReason: actions.delete.blockedText })}
							onPress={ui.onAskDelete}
						>
							{actions.delete.label}
						</Button>
					</span>
				)}
			</div>
			<p class="taxes-muted">{(actions.setAside ?? actions.bringBack)?.text}</p>
			{actions.delete !== undefined && <p class="taxes-muted">{actions.delete.text}</p>}
		</div>
	);
}

/** The years that are set aside: each can be read, and the admin brings one back from its page. */
function AsideYears({ view, ui }: { view: TaxesPageView; ui: TaxesUi }) {
	const headingId = useId();
	const labelledBy = useLabelledBy(headingId);
	const newest = view.years.at(0);
	if (view.archivedYears.length === 0) return null;
	return (
		<section class="taxes-section" aria-labelledby={labelledBy}>
			<h2 id={headingId}>{W.asideHeading}</h2>
			<p class="taxes-muted">{W.asideIntro}</p>
			<ul class="taxes-list">
				{view.archivedYears.map((year) => (
					<li key={year} class="card taxes-card">
						<p class="taxes-name">{String(year)}</p>
						<Button
							variant="secondary"
							onPress={() => {
								ui.onShowYear(year);
							}}
						>
							{W.asideShow(year)}
						</Button>
					</li>
				))}
			</ul>
			{view.archived && newest !== undefined && (
				<Button
					variant="secondary"
					onPress={() => {
						ui.onShowYear(newest);
					}}
				>
					{W.asideBack(newest)}
				</Button>
			)}
		</section>
	);
}

function StartYear({ view, ui }: { view: TaxesPageView; ui: TaxesUi }) {
	const start = view.startYear;
	if (start === undefined) return null;
	return (
		<div class="taxes-start">
			<p>{start.text}</p>
			<span data-taxes-focus="year-start">
				<Button onPress={ui.onStartYear}>{W.startYearButton(start.taxYear)}</Button>
			</span>
		</div>
	);
}

function Checklist({ view, ui }: { view: TaxesPageView; ui: TaxesUi }) {
	const listId = useId();
	const listBy = useLabelledBy(listId);
	return (
		<section class="taxes-section" aria-labelledby={listBy}>
			<h2 id={listId} tabIndex={-1} data-taxes-focus="list-heading">
				{W.listHeading}
			</h2>
			{view.canEdit ? (
				<div data-taxes-focus="add" class="taxes-add">
					<Button onPress={ui.onAdd}>{W.add}</Button>
				</div>
			) : (
				<p class="taxes-muted">{view.archived ? W.asideNote : W.memberNote}</p>
			)}
			{view.items.length === 0 ? (
				<div class="card taxes-empty">
					<h3>{W.emptyTitle}</h3>
					<p>{view.emptyText}</p>
				</div>
			) : (
				<ul class="taxes-list">
					{view.items.map((row) => (
						<ItemCard key={row.id} row={row} canEdit={view.canEdit} ui={ui} />
					))}
				</ul>
			)}
		</section>
	);
}

export interface TaxesViewProps {
	readonly state: "loading" | "error" | "ready";
	readonly message: string;
	readonly view: TaxesPageView | undefined;
	readonly ui: TaxesUi;
	readonly focus: FocusTarget;
	readonly onRetry: () => void;
}

/** The page below its heading, from plain props (so `/gallery` and the tests can show every state). */
export function TaxesView({ state, message, view, ui, focus, onRetry }: TaxesViewProps) {
	const root = useRef<HTMLDivElement>(null);
	const focusOn = (name: string): boolean => {
		const target = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-taxes-focus]") ?? []).find(
			(el) => el.dataset["taxesFocus"] === name,
		);
		if (target === undefined) return false;
		const own = target.hasAttribute("tabindex") || target.tagName === "BUTTON" || target.tagName === "INPUT";
		(own ? target : (target.querySelector<HTMLElement>("input, select, button, textarea") ?? target)).focus();
		return true;
	};
	useLayoutEffect(() => {
		if (focus.seq === 0) return;
		const fallbacks =
			/^(edit|add|keep|remove|numbers|item|year-start|appointment-edit|result-edit):|^(add|year-start|appointment-edit|result-edit)$/.test(
				focus.id,
			)
				? ["list-heading"]
				: /^field:|^summary$|^box12/.test(focus.id)
					? ["form-heading"]
					: [];
		[focus.id, ...fallbacks].some(focusOn);
	}, [focus.id, focus.seq]);
	const screen = ui.screen;
	const covering = screen.kind !== "list";
	return (
		<div class="taxes-body" ref={root}>
			<LoadStatus state={state} title={W.loadErrorTitle} message={message} onRetry={onRetry} />
			{state === "ready" && view !== undefined && (
				<>
					<div tabIndex={-1} role="status" class="taxes-notice-box" data-taxes-focus="status">
						{ui.notice !== undefined && <NoticeBanner notice={ui.notice} />}
					</div>
					{ui.stale && (
						<div class="taxes-stale">
							<Banner tone="caution" title={W.staleList} />
							<Button variant="secondary" onPress={ui.onRefresh}>
								{W.readAgain}
							</Button>
						</div>
					)}
					{screen.kind === "values" && <ValuesForm screen={screen} ui={ui} />}
					{screen.kind === "item" && <ItemForm screen={screen} ui={ui} />}
					{screen.kind === "result" && <ResultForm screen={screen} ui={ui} />}
					{(screen.kind === "year" || screen.kind === "appointment") && (
						<YearForm screen={screen} ui={ui} startText={view.startYear?.text ?? ""} />
					)}
					<div class="taxes-main" hidden={covering}>
						{view.taxYear === undefined ? (
							<section class="card taxes-empty">
								<h2>{W.noYearTitle}</h2>
								<p>{view.emptyText}</p>
								<StartYear view={view} ui={ui} />
								<AsideYears view={view} ui={ui} />
							</section>
						) : (
							<>
								<Reminders reminders={view.reminders} />
								<Glance view={view} ui={ui} />
								<StartYear view={view} ui={ui} />
								<Checklist view={view} ui={ui} />
								{view.canEdit &&
									ui.suggest !== undefined &&
									ui.onAskSuggestions !== undefined &&
									ui.onUseSuggestion !== undefined && (
										<TaxesSuggest
											suggest={ui.suggest}
											onAsk={ui.onAskSuggestions}
											onUse={ui.onUseSuggestion}
										/>
									)}
								{view.worksheet !== null && <WorksheetView worksheet={view.worksheet} onCopy={ui.onCopy} />}
								<AsideYears view={view} ui={ui} />
							</>
						)}
					</div>
				</>
			)}
		</div>
	);
}

/** The view wired to the page's controller. */
export function TaxesBody({ ctrl }: { ctrl: TaxesController }) {
	const state = ctrl.load.value;
	const ready = state.kind === "ready" ? state.response : undefined;
	return (
		<TaxesView
			state={state.kind}
			message={state.kind === "error" ? state.message : ""}
			view={ready?.page}
			focus={ctrl.focusTarget.value}
			ui={{
				screen: ctrl.screen.value,
				working: ctrl.working.value,
				people: ready?.snapshot.people ?? [],
				notice: ctrl.notice.value,
				confirmingRemove: ctrl.confirmingRemove.value,
				confirmingDelete: ctrl.confirmingDelete.value,
				stale: ctrl.staleList.value,
				onShowYear: (year) => {
					void ctrl.start(year);
				},
				onAdd: () => {
					ctrl.openItem();
				},
				onEnterNumbers: ctrl.openValues,
				onEditItem: (id) => {
					ctrl.openItem(id);
				},
				onStartYear: ctrl.openYear,
				onChangeAppointment: ctrl.openAppointment,
				onChangeResult: ctrl.openResult,
				onMove: (id, to) => {
					void ctrl.move(id, to);
				},
				onAskRemove: ctrl.askRemove,
				onCancelRemove: ctrl.cancelRemove,
				onRemove: (id) => {
					void ctrl.remove(id);
				},
				onSetAside: () => {
					void ctrl.setAside();
				},
				onBringBack: () => {
					void ctrl.bringBack();
				},
				onAskDelete: ctrl.askDelete,
				onCancelDelete: ctrl.cancelDelete,
				onDeleteYear: () => {
					void ctrl.deleteYear();
				},
				onCopy: (text, label) => {
					void ctrl.copy(text, label);
				},
				onRefresh: () => {
					void ctrl.refresh();
				},
				suggest: ctrl.suggest.value,
				onAskSuggestions: () => {
					void ctrl.askSuggestions();
				},
				onUseSuggestion: ctrl.useSuggestion,
				onValue: ctrl.setValue,
				onCode: ctrl.setCode,
				onAddCode: ctrl.addCode,
				onRemoveCode: ctrl.removeCode,
				onItemField: ctrl.setItemField,
				onAppointment: ctrl.setAppointment,
				onResultKind: ctrl.setResultKind,
				onResultAmount: ctrl.setResultAmount,
				onSaveResult: () => {
					void ctrl.saveResult();
				},
				onClearResult: () => {
					void ctrl.saveResult(true);
				},
				onSaveValues: () => {
					void ctrl.saveValues();
				},
				onSaveItem: () => {
					void ctrl.saveItem();
				},
				onSaveYear: () => {
					void ctrl.saveYear();
				},
				onSaveAppointment: () => {
					void ctrl.saveAppointment();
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

/** Taxes: both people read the checklist and the year's result; only the admin sees the numbers and changes anything. Every sentence comes from core or the words file. */
export function TaxesPage({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createTaxesController(source));
	useEffect(() => {
		void ctrl.start();
	}, [ctrl]);
	return (
		<div class="taxes">
			<h1 class="page-title">{W.title}</h1>
			<TaxesBody ctrl={ctrl} />
		</div>
	);
}
