import { ADMIN_FALLBACK_NAME, isIsoDate, lineNoteForm, type IsoDate } from "@home-budget/core";
import { useEffect, useState } from "preact/hooks";
import { LoadStatus } from "../../components/LoadStatus.tsx";
import { AskBobDock } from "../bob/AskBobDock.tsx";
import type { DataSource } from "../../data/data-source.ts";
import { createLedgerController, type LedgerController } from "./ledger-controller.ts";
import { createOccurrenceController, type OccurrenceController } from "./occurrence-controller.ts";
import { createFlagsController } from "../flags/flags-controller.ts";
import { FlagsContext } from "../flags/flags-context.ts";
import { useFlagFocus } from "../flags/use-flag-focus.ts";
import { RuleOffer } from "../rule-offer/RuleOffer.tsx";
import { FindFixPanel } from "./find/FindFixPanel.tsx";
import { createLineNoteController } from "./line-note-controller.ts";
import { LineNoteContext, type LineNoteContextValue } from "./LineNote.tsx";
import { LedgerReady, type LedgerActions, type LedgerUi } from "./LedgerView.tsx";

/** The controller's signals as the plain values the view takes (read here, so a change of any of them draws the page again). */
function uiOf(ctrl: LedgerController): LedgerUi {
	return {
		addOpen: ctrl.addOpen.value,
		moved: ctrl.moved.value,
		announcement: ctrl.announcement.value,
		pickError: ctrl.pickError.value,
		add: {
			direction: ctrl.direction.value,
			amount: ctrl.amount.value,
			note: ctrl.note.value,
			day: ctrl.day.value,
			envelopeId: ctrl.envelopeId.value,
			isPrivate: ctrl.isPrivate.value,
			ownerId: ctrl.shownOwner.value,
			tags: ctrl.pickTags.value,
			errors: ctrl.errors.value,
			summary: ctrl.summary.value,
			invalid: ctrl.invalid.value,
			openSeq: ctrl.openSeq.value,
			adding: ctrl.adding.value,
			notice: ctrl.notice.value,
			noticeSeq: ctrl.noticeSeq.value,
			undoing: ctrl.undoing.value,
			suggestions: ctrl.suggestions.value,
		},
		edit: {
			amount: ctrl.eAmount.value,
			note: ctrl.eNote.value,
			day: ctrl.eDay.value,
			envelopeId: ctrl.eEnvelope.value,
			status: ctrl.eStatus.value,
			isPrivate: ctrl.ePrivate.value,
			ownerId: ctrl.eOwner.value,
			tags: ctrl.pickTags.value,
			errors: ctrl.eErrors.value,
			summary: ctrl.eSummary.value,
			invalid: ctrl.eInvalid.value,
			openSeq: ctrl.eOpenSeq.value,
			saving: ctrl.saving.value,
			confirmRemove: ctrl.confirmRemove.value,
			removing: ctrl.removing.value,
			confirmUnlock: ctrl.confirmUnlock.value,
			locking: ctrl.locking.value,
			notice: ctrl.eNotice.value,
			noticeSeq: ctrl.eNoticeSeq.value,
			undoing: ctrl.eUndoing.value,
			suggestions: ctrl.eSuggestions.value,
			rename: { offer: ctrl.renameOffer.value, checked: ctrl.renameChecked.value },
		},
		moveOff:
			ctrl.moving.value ||
			ctrl.editId.value !== undefined ||
			ctrl.adding.value ||
			ctrl.saving.value ||
			ctrl.removing.value ||
			ctrl.locking.value ||
			ctrl.eUndoing.value !== undefined,
		reordering: ctrl.reordering.value,
		reorderFocus: ctrl.reorderFocus.value,
		place:
			ctrl.placing.value === undefined
				? undefined
				: { entryId: ctrl.placing.value.entryId, form: ctrl.placeForm.value, error: ctrl.placeError.value },
		placeFocus: ctrl.placeFocus.value,
		editOpenId: ctrl.editId.value,
		editFocus: ctrl.eFocus.value,
	};
}

/** The planned-date panel's signals as plain values (read here, so a change of any of them draws the page again). */
function occurrenceUiOf(occ: OccurrenceController): LedgerUi["occurrence"] {
	if (!occ.shown.value) return undefined;
	return {
		form: occ.form.value,
		ui: {
			amount: occ.amount.value,
			name: occ.name.value,
			date: occ.date.value,
			errors: occ.errors.value,
			summary: occ.summary.value,
			invalid: occ.invalid.value,
			openSeq: occ.openSeq.value,
			busy: occ.busy.value,
			notice: occ.notice.value,
			noticeSeq: occ.noticeSeq.value,
			question: occ.question.value,
		},
	};
}

const actionsOf = (
	ctrl: LedgerController,
	occ: OccurrenceController,
	source: DataSource,
	today: IsoDate,
	toggleFind: () => void,
): LedgerActions => ({
	find: {
		toggle: toggleFind,
		panel: (close) => (
			<FindFixPanel
				source={source}
				today={today}
				onClose={close}
				// Lines were fixed or put back: the days behind the panel read them again (the panel stays as it is).
				onChanged={() => {
					void ctrl.refresh();
				}}
			/>
		),
	},
	go: ctrl.go,
	jumpDanger: ctrl.jumpDanger,
	pick: ctrl.pick,
	typePick: ctrl.typePick,
	toggleAdd: () => {
		occ.close();
		ctrl.toggleAdd();
	},
	openAdd: (date) => {
		occ.close();
		ctrl.openAdd(date);
	},
	closeAdd: ctrl.closeAdd,
	setDirection: ctrl.setDirection,
	setAmount: ctrl.setAmount,
	setNote: ctrl.setNote,
	setDay: ctrl.setDay,
	setEnvelope: ctrl.setEnvelope,
	setOwner: ctrl.setOwner,
	setPrivate: ctrl.setPrivate,
	add: () => {
		void ctrl.add();
	},
	undo: (entryId) => {
		void ctrl.undo(entryId);
	},
	openEntry: (entry) => {
		// One form at a time: a transaction's opens in the place of a planned date's.
		occ.close();
		ctrl.openEntry(entry);
	},
	occurrence: {
		open: occ.openFor,
		setAmount: occ.setAmount,
		setName: occ.setName,
		setDate: occ.setDate,
		save: () => {
			void occ.save();
		},
		skip: () => {
			void occ.skip();
		},
		putBack: (ref) => {
			void occ.putBack(ref);
		},
		close: occ.close,
		dismiss: occ.dismiss,
		updateRule: () => {
			void occ.updateRule();
		},
		keepThisTime: occ.keepThisTime,
	},
	move: {
		drag: ctrl.drag,
		drop: (entryId, dayKey) => {
			void ctrl.moveEntry(entryId, dayKey);
		},
		step: ctrl.moveStep,
	},
	reorder: {
		drag: ctrl.drag,
		toggle: ctrl.toggleReordering,
		step: ctrl.reorderStep,
		onto: ctrl.reorderOnto,
		onDay: (entryId, dayKey) => {
			if (isIsoDate(dayKey)) ctrl.placeOnDay(entryId, dayKey);
		},
		reset: ctrl.resetOrder,
		place: {
			open: ctrl.openPlace,
			day: ctrl.pickPlaceDay,
			position: ctrl.pickPlacePosition,
			move: () => {
				void ctrl.submitPlace();
			},
			cancel: ctrl.closePlace,
		},
	},
	edit: {
		setAmount: ctrl.setEditAmount,
		setNote: ctrl.setEditNote,
		setDay: ctrl.setEditDay,
		setEnvelope: ctrl.setEditEnvelope,
		setOwner: ctrl.setEditOwner,
		setStatus: ctrl.setEditStatus,
		setPrivate: ctrl.setEditPrivate,
		setRename: ctrl.setRename,
		save: () => {
			void ctrl.saveEdit();
		},
		askRemove: ctrl.askRemove,
		keepIt: ctrl.keepIt,
		removeIt: () => {
			void ctrl.removeIt();
		},
		askUnlock: ctrl.askUnlock,
		keepLocked: ctrl.keepLocked,
		unlockIt: () => {
			void ctrl.unlockIt();
		},
		relockIt: () => {
			void ctrl.relockIt();
		},
		close: ctrl.closeEdit,
		undo: (undoId) => {
			void ctrl.undoEdit(undoId);
		},
		dismiss: ctrl.dismissNotice,
	},
});

/**
 * The Lynx Ledger: the day-by-day view of the household's money, with "Add a transaction" and an edit form for each transaction. It reads and writes only through
 * the `source` it is given (the mock for now; the API source says the ledger isn't connected yet, and the page shows that
 * with Try again).
 */
export function LedgerPage({ source }: { source: DataSource }) {
	const [ctrl] = useState(() => createLedgerController(source));
	const [occ] = useState(() => createOccurrenceController(source, ctrl));
	// The flags on the lines read on their own: the page never waits for them, and a read that fails draws no flags.
	const [flags] = useState(() => createFlagsController(source));
	// A person's note on a line (MR-270) is its own write; after a good one the page reads the ledger again, keeping the form open.
	const [notes] = useState(() => createLineNoteController(source, () => ctrl.refresh(true)));
	useEffect(() => {
		void ctrl.start();
		void flags.start();
	}, [ctrl, flags]);
	useFlagFocus(flags);
	const state = ctrl.load.value;
	const [findOpen, setFindOpen] = useState(false);
	const ui = {
		...uiOf(ctrl),
		findOpen,
		occurrence: occurrenceUiOf(occ),
		occurrenceFocus: occ.focus.value,
	};
	const noteContext: LineNoteContextValue = {
		controller: notes,
		formFor: (entryId) => (state.kind === "ready" ? lineNoteForm(state.snapshot, entryId) : undefined),
	};
	const editing = ctrl.editId.value;
	useEffect(() => {
		// A different line opened (or the form shut): what was typed and said for the last one is dropped.
		notes.reset();
	}, [notes, editing]);
	return (
		<FlagsContext.Provider value={flags}>
			<LineNoteContext.Provider value={noteContext}>
				<div class="ledger">
					<h1 class="page-title">The Lynx Ledger</h1>
					<AskBobDock
						source={source}
						onSaved={() => {
							void ctrl.refresh();
						}}
					/>
					<LoadStatus
						state={state.kind}
						title="Couldn't load the page"
						message={state.kind === "error" ? state.message : ""}
						onRetry={() => {
							void ctrl.start();
						}}
					/>
					<RuleOffer ctrl={ctrl.ruleOffer} />
					{state.kind === "ready" && (
						<LedgerReady
							view={state.view}
							form={state.form}
							editForm={state.edit}
							adminName={state.snapshot.people.find((p) => p.role === "admin")?.name ?? ADMIN_FALLBACK_NAME}
							ui={ui}
							actions={actionsOf(ctrl, occ, source, state.view.today, () => {
								setFindOpen((open) => !open);
							})}
						/>
					)}
				</div>
			</LineNoteContext.Provider>
		</FlagsContext.Provider>
	);
}
