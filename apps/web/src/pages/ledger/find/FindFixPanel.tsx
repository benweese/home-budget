import type { IsoDate } from "@home-budget/core";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { DataSource } from "../../../data/data-source.ts";
import { createFindFixController, type FindFixController } from "./find-fix-controller.ts";
import { RuleOffer } from "../../rule-offer/RuleOffer.tsx";
import { FindFixView, type FindActions, type FindUi } from "./FindFixView.tsx";

/** The controller's signals as the plain values the view takes (read here, so a change of any of them draws the panel again). */
function uiOf(ctrl: FindFixController): FindUi {
	return {
		form: ctrl.form.value,
		errors: ctrl.errors.value,
		summary: ctrl.summary.value,
		state: ctrl.state.value,
		rows: ctrl.rows.value,
		total: ctrl.total.value,
		hasMore: ctrl.nextOffset.value !== undefined,
		choices: ctrl.choices.value,
		loadingMore: ctrl.loadingMore.value,
		moreError: ctrl.moreError.value,
		stale: ctrl.stale.value,
		picked: ctrl.picked.value,
		envelopeChoice: ctrl.envelopeChoice.value,
		choiceError: ctrl.choiceError.value,
		offered: ctrl.offered(),
		confirm: ctrl.confirm.value,
		applying: ctrl.applying.value,
		undoing: ctrl.undoing.value,
		outcome: ctrl.outcome.value,
		canUndo: ctrl.undoable.value !== undefined,
		focus: ctrl.focus.value,
	};
}

const actionsOf = (ctrl: FindFixController, close: () => void): FindActions => ({
	setField: ctrl.setField,
	search: () => {
		void ctrl.search();
	},
	retry: () => {
		void ctrl.retry();
	},
	more: () => {
		void ctrl.more();
	},
	pick: ctrl.pick,
	pickAll: ctrl.pickAll,
	chooseEnvelope: ctrl.chooseEnvelope,
	review: ctrl.review,
	keepThem: ctrl.keepThem,
	apply: () => {
		void ctrl.apply();
	},
	undo: () => {
		void ctrl.undo();
	},
	dismiss: ctrl.dismiss,
	close,
});

/**
 * Find and fix, wired: it makes the controller, reads the newest lines when it opens and moves focus to its title (the Ledger
 * puts focus back on its button when it closes). It opens on today and earlier (the last day starts as today, so planned lines to come stay out until the days are changed). The Ledger shows it for the admin only; a Member never reaches it, and the
 * Worker answers a Member's search with 403 anyway.
 */
export function FindFixPanel({
	source,
	today,
	onClose,
	onChanged,
}: {
	source: DataSource;
	today: IsoDate;
	onClose: () => void;
	/** Lines were fixed or put back: the page behind the panel reads them again. */
	onChanged: () => void;
}) {
	// The controller is made once; it calls the latest `onChanged` the page gave this render.
	const changed = useRef(onChanged);
	changed.current = onChanged;
	const [ctrl] = useState(() =>
		createFindFixController(source, today, undefined, () => {
			changed.current();
		}),
	);
	const box = useRef<HTMLDivElement>(null);
	useEffect(() => {
		void ctrl.open();
	}, [ctrl]);
	useLayoutEffect(() => {
		box.current?.querySelector<HTMLElement>('[data-find-focus="top"]')?.focus();
	}, []);
	return (
		<div ref={box}>
			<FindFixView ui={uiOf(ctrl)} actions={actionsOf(ctrl, onClose)} />
			<RuleOffer ctrl={ctrl.ruleOffer} />
		</div>
	);
}
