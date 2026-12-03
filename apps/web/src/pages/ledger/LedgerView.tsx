import type { IsoDate, LedgerAddForm, LedgerEntryView, LedgerView as View } from "@home-budget/core";
import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { Banner } from "../../components/Banner.tsx";
import { AddTransaction, type AddTransactionActions, type AddTransactionUi } from "./AddTransaction.tsx";
import { DayColumn } from "./DayColumn.tsx";
import { LedgerNav } from "./LedgerNav.tsx";
import { ActionsCard, CheckingCard, EnvelopesCard } from "./LedgerTop.tsx";

/** What the page is showing beyond the view model: the form, and the signals that move focus and speak. */
export interface LedgerUi {
	readonly addOpen: boolean;
	readonly add: AddTransactionUi;
	/** Counts up each time the day on show changes by a press: focus goes to its heading. */
	readonly moved: number;
	/** What the live region says (the day, its balance and state, or a Danger zone jump). */
	readonly announcement: string;
	readonly pickError?: string | undefined;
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
	/** Opens an entry (the editing change fills this in). Without it entries are plain text. */
	readonly openEntry?: ((entry: LedgerEntryView) => void) | undefined;
}

export interface LedgerViewProps {
	view: View;
	form: LedgerAddForm;
	adminName: string;
	ui: LedgerUi;
	actions: LedgerActions;
}

/**
 * The page once it has loaded: the stale banner, "Checking today", the Danger zone and Add buttons, the envelopes, the
 * "Add a transaction" form when it is open, the day buttons and the days. A phone shows one day and a wide screen five (CSS
 * chooses, in rem, so large text drops to one). Pure: it holds no state of its own beyond moving focus.
 */
export function LedgerReady({ view, form, adminName, ui, actions }: LedgerViewProps) {
	const addId = useId();
	const addTitleId = useId();
	const addButton = useRef<HTMLButtonElement>(null);
	const root = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (ui.moved > 0) root.current?.querySelector<HTMLElement>("[data-ledger-focus]")?.focus();
	}, [ui.moved]);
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
				/>
			</div>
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
			<LedgerNav
				view={view}
				onGo={actions.go}
				onPick={actions.pick}
				onType={actions.typePick}
				pickError={ui.pickError}
			/>
			<div class="ledger-days">
				{view.columns.map((day) => (
					<DayColumn
						key={day.key}
						day={day}
						focused={day.key === view.focusKey}
						onAdd={actions.openAdd}
						onOpenEntry={actions.openEntry}
					/>
				))}
			</div>
			<div class="visually-hidden ledger-live" role="status">
				{ui.announcement}
			</div>
		</div>
	);
}
