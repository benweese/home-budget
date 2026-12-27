import {
	LEDGER_MOVE_HINT,
	LEDGER_MOVE_HINT_REORDERING,
	LEDGER_ORDER_WORDS,
	type IsoDate,
	type LedgerAddForm,
	type LedgerEditForm,
	type LedgerEntryView,
	type LedgerPlaceForm,
	type LedgerView as View,
	type OccurrenceForm,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { useId, useLayoutEffect, useRef } from "preact/hooks";
import type { DragState } from "../../move/drag-move.ts";
import { Banner } from "../../components/Banner.tsx";
import { Button } from "../../components/Button.tsx";
import { AddTransaction, type AddTransactionActions, type AddTransactionUi } from "./AddTransaction.tsx";
import { DayColumn } from "./DayColumn.tsx";
import { LookLaterFor } from "../flags/LookLater.tsx";
import { LineNoteFor } from "./LineNote.tsx";
import { EditTransaction, type EditTransactionActions, type EditTransactionUi } from "./EditTransaction.tsx";
import { LedgerNav, LedgerNavBottom } from "./LedgerNav.tsx";
import { OccurrencePanel, type OccurrenceActions, type OccurrenceUi } from "./OccurrencePanel.tsx";
import type { OccurrenceFocus } from "./occurrence-controller.ts";
import type { EditFocus } from "./ledger-controller.ts";
import { ActionsCard, CheckingCard, EnvelopesCard } from "./LedgerTop.tsx";

/** What the page is showing beyond the view model: the form, and the signals that move focus and speak. */
export interface LedgerUi {
	readonly addOpen: boolean;
	readonly add: AddTransactionUi;
	/** The edit form's values and what the last change said. */
	readonly edit: EditTransactionUi;
	/** The planned date being edited, or the line about the last press on one (MR-251); none when neither is on the page. */
	readonly occurrence?: { readonly form?: OccurrenceForm | undefined; readonly ui: OccurrenceUi } | undefined;
	/** After a press on a planned date: where focus goes next (the line's button, or the panel's status). */
	readonly occurrenceFocus?: OccurrenceFocus | undefined;
	/** The transaction whose form is open: its button has the brand outline. */
	readonly editOpenId?: string | undefined;
	/** After Close, Save or Remove: where focus goes next (an entry's button, or the status line). */
	readonly editFocus?: EditFocus | undefined;
	/** Counts up each time the day on show changes by a press: focus goes to its heading. */
	readonly moved: number;
	/** What the live region says (the day, its balance and state, or a Danger zone jump). */
	readonly announcement: string;
	readonly pickError?: string | undefined;
	/** A move is out, or an edit form is open: nothing is draggable until it is done. */
	readonly moveOff?: boolean | undefined;
	/** The admin's Find and fix panel is open. */
	readonly findOpen?: boolean | undefined;
	/** The days' lines are being put in order: each shows its bar. */
	readonly reordering?: boolean | undefined;
	/** After a move by button or key: where focus goes back to (a new `seq` each time, so it moves again). */
	readonly reorderFocus?:
		{ readonly entryId: string; readonly target: "up" | "down" | "entry"; readonly seq: number } | undefined;
	/** The "Move to a day" form: the line it is open on, core's form for it, and why the last Move was refused. */
	readonly place?:
		| { readonly entryId: string; readonly form: LedgerPlaceForm | undefined; readonly error: string }
		| undefined;
	/** Where focus goes for that form: its first field when it opens, its button when it closes (a new `seq` each time). */
	readonly placeFocus?:
		{ readonly entryId: string; readonly target: "day" | "open"; readonly seq: number } | undefined;
}

/** Everything a press on the Lynx Ledger can do. */
export interface LedgerActions extends Omit<AddTransactionActions, "close"> {
	readonly go: (date: IsoDate) => void;
	readonly jumpDanger: () => void;
	readonly pick: (value: string) => void;
	/** Typing in Pick a day: its mistake goes away. */
	readonly typePick: () => void;
	readonly toggleAdd: () => void;
	readonly openAdd: (date: IsoDate) => void;
	readonly closeAdd: () => void;
	/** Opens an entry's edit form. Without it entries are plain text. */
	readonly openEntry?: ((entry: LedgerEntryView) => void) | undefined;
	/** The edit form's buttons and fields. */
	readonly edit: EditTransactionActions;
	/** Edit this one, Skip this one and Put it back on a planned date of a recurring item (MR-251). Without it those lines are plain text. */
	readonly occurrence?: (OccurrenceActions & { readonly open: (entry: LedgerEntryView) => void }) | undefined;
	/** Moves a transaction to another day: a drop on a day (by its key), or Shift and an arrow on it. Without it nothing moves. */
	readonly move?: LedgerMoveActions | undefined;
	/**
	 * The admin's Find and fix (MR-180): `toggle` opens and closes the panel, `panel` draws it (given what closing does). Without them
	 * there is no button; a Member never gets one, whatever is passed.
	 */
	readonly find?: LedgerFindActions | undefined;
	/** Puts the lines of a day in order: drag by a handle, Move up and Move down, or Shift and the up or down arrow. */
	readonly reorder?: LedgerReorderActions | undefined;
}

/** How the Ledger opens and draws Find and fix. */
export interface LedgerFindActions {
	readonly toggle: () => void;
	readonly panel: (close: () => void) => ComponentChildren;
}

/** Putting the lines of a day in order (MR-155). Without it the page has no "Reorder lines". */
export interface LedgerReorderActions {
	readonly drag: DragState;
	readonly toggle: () => void;
	readonly step: (entryId: string, step: -1 | 1, target: "up" | "down" | "entry") => void;
	readonly onto: (entryId: string, ontoId: string) => void;
	/** Dropped on another day, away from its lines: the end of that day. */
	readonly onDay: (entryId: string, dayKey: string) => void;
	readonly reset: (dayKey: IsoDate) => void;
	/** The "Move to a day" button and form. */
	readonly place: {
		readonly open: (entryId: string) => void;
		readonly day: (value: string) => void;
		readonly position: (value: string) => void;
		readonly move: () => void;
		readonly cancel: () => void;
	};
}

/** Moving a transaction to another day without the edit form. */
export interface LedgerMoveActions {
	readonly drag: DragState;
	readonly drop: (entryId: string, dayKey: IsoDate) => void;
	readonly step: (entryId: string, step: -1 | 1) => void;
}

/** What the Lynx Ledger is drawn from, so any state can be shown without data. */
export interface LedgerViewProps {
	view: View;
	form: LedgerAddForm;
	/** What core says is open on the transaction being edited; none when no form is open. */
	editForm?: LedgerEditForm | undefined;
	adminName: string;
	ui: LedgerUi;
	actions: LedgerActions;
}

/** "Reorder lines" / "Done reordering", and the hint under it while it is on. */
export function ReorderSwitch({ on, onToggle }: { on: boolean; onToggle: () => void }) {
	return (
		<div class="ledger-reorder">
			<Button variant="secondary" onPress={onToggle}>
				{on ? LEDGER_ORDER_WORDS.done : LEDGER_ORDER_WORDS.open}
			</Button>
			{on && <p class="ledger-move-hint">{LEDGER_ORDER_WORDS.hint}</p>}
		</div>
	);
}

/**
 * The page once it has loaded: the stale banner, "Checking today", the Danger zone and Add buttons, the envelopes, the
 * "Add a transaction" form when it is open, the day buttons and the days. A phone shows one day and a wide screen five (CSS
 * chooses, in rem, so large text drops to one). Pure: it holds no state of its own beyond moving focus.
 */
export function LedgerReady({ view, form, editForm, adminName, ui, actions }: LedgerViewProps) {
	const editTitleId = useId();
	const occurrenceTitleId = useId();
	const openDate = ui.occurrence?.form?.ref;
	// The planned line whose panel is open gets the brand outline, like an open transaction.
	const occurrenceLineId =
		openDate === undefined ? undefined : `recurring:${openDate.itemId}:${openDate.scheduled}`;
	const addId = useId();
	const addTitleId = useId();
	const addButton = useRef<HTMLButtonElement>(null);
	const findId = useId();
	const findButton = useRef<HTMLButtonElement>(null);
	const find = view.viewer.isAdmin ? actions.find : undefined;
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (ui.moved > 0) root.current?.querySelector<HTMLElement>("[data-ledger-focus]")?.focus();
	}, [ui.moved]);
	const focus = ui.editFocus;
	useLayoutEffect(() => {
		if (focus === undefined) return;
		const status = root.current?.querySelector<HTMLElement>("[data-edit-status]");
		const entry = root.current?.querySelector<HTMLElement>(`[data-entry-id="${CSS.escape(focus.entryId)}"]`);
		// An entry on a day this screen isn't showing (a phone shows one) has no box to focus: the status line stands in.
		const shown = entry !== null && entry !== undefined && entry.getClientRects().length > 0;
		(focus.target === "entry" && shown ? entry : status)?.focus();
	}, [focus]);
	// After a press on a planned date: back to its line (Close), or to the panel's status line (it said something).
	const occurrenceFocus = ui.occurrenceFocus;
	useLayoutEffect(() => {
		if (occurrenceFocus === undefined) return;
		if (occurrenceFocus.target === "status") {
			root.current?.querySelector<HTMLElement>("[data-occurrence-status]")?.focus();
			return;
		}
		const line = root.current?.querySelector<HTMLElement>(
			`[data-entry-id="${CSS.escape(occurrenceFocus.lineId)}"]`,
		);
		const shown = line !== null && line !== undefined && line.getClientRects().length > 0;
		(shown ? line : root.current?.querySelector<HTMLElement>("[data-ledger-focus]"))?.focus();
	}, [occurrenceFocus]);
	// After a move by button or key the line has moved in the page: focus goes back to the button pressed (or the line itself).
	const reorderFocus = ui.reorderFocus;
	useLayoutEffect(() => {
		if (reorderFocus === undefined) return;
		const id = CSS.escape(reorderFocus.entryId);
		const target =
			reorderFocus.target === "entry"
				? root.current?.querySelector<HTMLElement>(`[data-entry-id="${id}"]`)
				: [...(root.current?.querySelectorAll<HTMLElement>(`[data-reorder-bar="${id}"] button`) ?? [])].at(
						reorderFocus.target === "up" ? 0 : 1,
					);
		target?.focus();
	}, [reorderFocus]);
	// The "Move to a day" form takes focus when it opens (its Day field) and gives it back to its button when it closes.
	const placeFocus = ui.placeFocus;
	useLayoutEffect(() => {
		if (placeFocus === undefined) return;
		const id = CSS.escape(placeFocus.entryId);
		const target =
			placeFocus.target === "day"
				? root.current?.querySelector<HTMLElement>(`[data-place-form="${id}"] select`)
				: root.current?.querySelector<HTMLElement>(`[data-place-button="${id}"] button`);
		target?.focus();
	}, [placeFocus]);
	return (
		<div ref={root} class="ledger-ready">
			{view.banner !== undefined && (
				<Banner tone="caution" title={view.banner.text}>
					<p>The numbers below show the last ones we have.</p>
				</Banner>
			)}
			<div class="ledger-top">
				<CheckingCard view={view} />
				<ActionsCard
					view={view}
					addOpen={ui.addOpen}
					addId={addId}
					onJump={actions.jumpDanger}
					onToggleAdd={actions.toggleAdd}
					addRef={addButton}
					find={
						find === undefined
							? undefined
							: { open: ui.findOpen === true, id: findId, onToggle: find.toggle, buttonRef: findButton }
					}
				/>
			</div>
			{find !== undefined && ui.findOpen === true && (
				<div id={findId}>
					{find.panel(() => {
						find.toggle();
						findButton.current?.focus();
					})}
				</div>
			)}
			<EnvelopesCard view={view} adminName={adminName} />
			{ui.addOpen && (
				<AddTransaction
					form={form}
					ui={ui.add}
					id={addId}
					titleId={addTitleId}
					actions={{
						...actions,
						close: () => {
							actions.closeAdd();
							addButton.current?.focus();
						},
					}}
					closeBlocked={ui.add.adding}
				/>
			)}
			{((editForm !== undefined && !ui.addOpen) || ui.edit.notice !== undefined) && (
				<EditTransaction
					form={editForm}
					ui={ui.edit}
					actions={actions.edit}
					titleId={editTitleId}
					lineNote={
						editForm === undefined ? undefined : (
							<LineNoteFor
								entryId={editForm.entryId}
								lineName={editForm.title.replace(/^Edit transaction: /, "")}
							/>
						)
					}
					lookLater={
						editForm === undefined ? undefined : (
							<LookLaterFor
								entryId={editForm.entryId}
								lineName={editForm.title.replace(/^Edit transaction: /, "")}
							/>
						)
					}
				/>
			)}
			{ui.occurrence !== undefined && actions.occurrence !== undefined && !ui.addOpen && (
				<OccurrencePanel
					form={ui.occurrence.form}
					ui={ui.occurrence.ui}
					actions={actions.occurrence}
					titleId={occurrenceTitleId}
				/>
			)}
			<LedgerNav
				view={view}
				onGo={actions.go}
				onPick={actions.pick}
				onType={actions.typePick}
				pickError={ui.pickError}
			/>
			{actions.move !== undefined && (
				<p class="ledger-move-hint">
					{ui.reordering === true ? LEDGER_MOVE_HINT_REORDERING : LEDGER_MOVE_HINT}
				</p>
			)}
			{actions.reorder !== undefined && (
				<ReorderSwitch on={ui.reordering === true} onToggle={actions.reorder.toggle} />
			)}
			<div class="ledger-days">
				{view.columns.map((day) => (
					<DayColumn
						key={day.key}
						day={day}
						focused={day.key === view.focusKey}
						onAdd={actions.openAdd}
						onOpenEntry={actions.openEntry}
						onOpenOccurrence={actions.occurrence?.open}
						onPutBack={actions.occurrence?.putBack}
						openEntryId={ui.editOpenId ?? occurrenceLineId}
						mover={
							actions.move === undefined
								? undefined
								: {
										drag: actions.move.drag,
										off: ui.moveOff === true || ui.reordering === true,
										onStep: actions.move.step,
										onDrop: actions.move.drop,
									}
						}
						reorder={
							actions.reorder === undefined || ui.reordering !== true
								? undefined
								: {
										drag: actions.reorder.drag,
										onStep: actions.reorder.step,
										onOnto: actions.reorder.onto,
										onDay: actions.reorder.onDay,
										onReset: actions.reorder.reset,
										place: {
											onOpen: actions.reorder.place.open,
											onDay: actions.reorder.place.day,
											onPosition: actions.reorder.place.position,
											onMove: actions.reorder.place.move,
											onCancel: actions.reorder.place.cancel,
											openId: ui.place?.entryId,
											form: ui.place?.form,
											error: ui.place?.error ?? "",
										},
									}
						}
					/>
				))}
			</div>
			<LedgerNavBottom view={view} onGo={actions.go} />
			<div class="visually-hidden ledger-live" role="status">
				{ui.announcement}
			</div>
		</div>
	);
}
