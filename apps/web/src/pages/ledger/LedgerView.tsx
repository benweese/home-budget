import {
	LEDGER_MOVE_HINT,
	type IsoDate,
	type LedgerAddForm,
	type LedgerEditForm,
	type LedgerEntryView,
	type LedgerView as View,
} from "@home-budget/core";
import type { ComponentChildren } from "preact";
import { useId, useLayoutEffect, useRef } from "preact/hooks";
import type { DragState } from "../../move/drag-move.ts";
import { Banner } from "../../components/Banner.tsx";
import { AddTransaction, type AddTransactionActions, type AddTransactionUi } from "./AddTransaction.tsx";
import { DayColumn } from "./DayColumn.tsx";
import { EditTransaction, type EditTransactionActions, type EditTransactionUi } from "./EditTransaction.tsx";
import { LedgerNav } from "./LedgerNav.tsx";
import type { EditFocus } from "./ledger-controller.ts";
import { ActionsCard, CheckingCard, EnvelopesCard } from "./LedgerTop.tsx";

/** What the page is showing beyond the view model: the form, and the signals that move focus and speak. */
export interface LedgerUi {
	readonly addOpen: boolean;
	readonly add: AddTransactionUi;
	/** The edit form's values and what the last change said. */
	readonly edit: EditTransactionUi;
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
}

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
	/** Moves a transaction to another day: a drop on a day (by its key), or Shift and an arrow on it. Without it nothing moves. */
	readonly move?: LedgerMoveActions | undefined;
	/**
	 * The admin's Find and fix (MR-180): `toggle` opens and closes the panel, `panel` draws it (given what closing does). Without them
	 * there is no button; a Member never gets one, whatever is passed.
	 */
	readonly find?: LedgerFindActions | undefined;
}

export interface LedgerFindActions {
	readonly toggle: () => void;
	readonly panel: (close: () => void) => ComponentChildren;
}

export interface LedgerMoveActions {
	readonly drag: DragState;
	readonly drop: (entryId: string, dayKey: IsoDate) => void;
	readonly step: (entryId: string, step: -1 | 1) => void;
}

export interface LedgerViewProps {
	view: View;
	form: LedgerAddForm;
	/** What core says is open on the transaction being edited; none when no form is open. */
	editForm?: LedgerEditForm | undefined;
	adminName: string;
	ui: LedgerUi;
	actions: LedgerActions;
}

/**
 * The page once it has loaded: the stale banner, "Checking today", the Danger zone and Add buttons, the envelopes, the
 * "Add a transaction" form when it is open, the day buttons and the days. A phone shows one day and a wide screen five (CSS
 * chooses, in rem, so large text drops to one). Pure: it holds no state of its own beyond moving focus.
 */
export function LedgerReady({ view, form, editForm, adminName, ui, actions }: LedgerViewProps) {
	const editTitleId = useId();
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
				<EditTransaction form={editForm} ui={ui.edit} actions={actions.edit} titleId={editTitleId} />
			)}
			<LedgerNav
				view={view}
				onGo={actions.go}
				onPick={actions.pick}
				onType={actions.typePick}
				pickError={ui.pickError}
			/>
			{actions.move !== undefined && <p class="ledger-move-hint">{LEDGER_MOVE_HINT}</p>}
			<div class="ledger-days">
				{view.columns.map((day) => (
					<DayColumn
						key={day.key}
						day={day}
						focused={day.key === view.focusKey}
						onAdd={actions.openAdd}
						onOpenEntry={actions.openEntry}
						openEntryId={ui.editOpenId}
						mover={
							actions.move === undefined
								? undefined
								: {
										drag: actions.move.drag,
										off: ui.moveOff === true,
										onStep: actions.move.step,
										onDrop: actions.move.drop,
									}
						}
					/>
				))}
			</div>
			<div class="visually-hidden ledger-live" role="status">
				{ui.announcement}
			</div>
		</div>
	);
}
