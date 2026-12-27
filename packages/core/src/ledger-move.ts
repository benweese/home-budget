/**
 * Moving a transaction to another day on the Lynx Ledger by drag and drop or by key (MR-115's "day" field, without the form).
 * Pure. A move is an edit that changes only the day, so it runs through {@link ledgerEditCheck}: the same checks (a day in
 * range, an envelope that covers the day, a locked day takes nothing moved onto it) and the same write, so a move and the
 * edit form can't drift. What is new here is who may be picked up, and the words.
 *
 * Which entries move: the ones the edit form leaves open (Planned, Charged, Pending, or a hand-set Posted the bank has not
 * confirmed). A bank-confirmed Posted entry is locked, someone else's Private entry is withheld, and a recurring occurrence
 * no entry row stands for has nothing to move: none of them can be picked up.
 */

import { shortDay } from "./ledger-columns.ts";
import type { LedgerEntryView } from "./ledger-columns.ts";
import {
	ledgerEditCheck,
	ledgerEditForm,
	NOT_THERE,
	type LedgerEditPlan,
	type LedgerEditRequest,
} from "./ledger-edit.ts";
import type { LedgerSnapshot } from "./ledger.ts";

/** The line under the day buttons that says how to move a transaction (drag, key, or the edit form). */
export const LEDGER_MOVE_HINT =
	"To move a transaction to another day, drag it there, or select it and press Shift with the left or right arrow. You can also change its day in the edit form.";

/**
 * The same line while the day's lines are being put in order (MR-155): a line is dragged by its handle then (to a place in its
 * day, or on a wide screen to another day), and the buttons, the keys and the edit form move it without dragging.
 */
export const LEDGER_MOVE_HINT_REORDERING =
	"While you are reordering, a line is dragged by its handle, to a place in its day or, on a wide screen, to another day. To move it to another day without dragging, press Move to a day, or select it and press Shift with the left or right arrow, or change its day in the edit form.";

/** The shortcut the entry buttons announce (`aria-keyshortcuts`). */
export const LEDGER_MOVE_SHORTCUTS = "Shift+ArrowLeft Shift+ArrowRight";

/**
 * Whether an entry can be picked up: open for editing, not locked, not unlocked by the admin (it stays the bank's, on the bank's
 * day: MR-140), not someone else's Private, a real row.
 */
export function ledgerCanMove(entry: LedgerEntryView): boolean {
	return !entry.virtual && !entry.lock && !entry.unlocked && !entry.withheld;
}

/** A drop or key press that puts a transaction on another day. */
export interface LedgerMoveRequest {
	readonly entryId: string;
	/** `YYYY-MM-DD` text, checked here. */
	readonly toDate: string;
}

/** The edit to send, nothing to do, or why it can't move. */
export type LedgerMoveResult =
	/** `request` is the edit to send: the entry as it is, on the new day. */
	| { readonly ok: true; readonly plan: LedgerEditPlan; readonly request: LedgerEditRequest }
	/** It already sits on that day: nothing to do and nothing to say. */
	| { readonly ok: false; readonly kind: "same" }
	| { readonly ok: false; readonly kind: "refused"; readonly message: string };

/** What a refused move starts with, so a lost drag is never silent. */
export const NOT_MOVED = "Not moved.";

/**
 * Checks a move and plans its write. Everything but the day stays as it is. A mistake comes back as one sentence, because a
 * drag has no form to put it on: the first problem, after "Not moved."
 */
export function ledgerMoveCheck(
	snapshot: LedgerSnapshot,
	request: LedgerMoveRequest,
	now: Date,
): LedgerMoveResult {
	const form = ledgerEditForm(snapshot, request.entryId, now);
	if (form === undefined) return { ok: false, kind: "refused", message: `${NOT_MOVED} ${NOT_THERE}` };
	if (form.values.date === request.toDate) return { ok: false, kind: "same" };
	const edit: LedgerEditRequest = {
		entryId: request.entryId,
		amountText: form.values.amountText,
		note: form.values.note,
		date: request.toDate,
		envelopeId: form.values.envelopeId,
		status: form.values.status,
		private: form.values.private,
	};
	const checked = ledgerEditCheck(snapshot, edit, now);
	if (checked.ok) {
		const { write } = checked.plan;
		return {
			ok: true,
			plan: {
				...checked.plan,
				confirmation: `Moved ${write.note} to ${shortDay(write.date)}.`,
				undoName: `Undo moving ${write.note}`,
			},
			request: edit,
		};
	}
	const message = checked.kind === "fields" ? (checked.problems.at(0)?.message ?? "") : checked.message;
	return { ok: false, kind: "refused", message: `${NOT_MOVED} ${message}` };
}
