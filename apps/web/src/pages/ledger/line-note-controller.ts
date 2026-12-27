/**
 * A person's note on a Ledger line (MR-270), as signals: the text being typed for the line whose Edit form is open, whether a press
 * is on its way, and what the last press said. It reads and writes only through the data source; what a note may say, and what it does
 * against the kept one, is core's (`lineNoteDecision`, which the source runs), so nothing here checks a length.
 */

import { signal } from "@preact/signals";
import { DataSourceError, type DataSource } from "../../data/data-source.ts";
import { newRequestId } from "../spend/spend-controller.ts";

/** The one write a line note needs. */
export type LineNoteSource = Pick<DataSource, "saveLineNote">;

/** What the note group says about the last press for one line. */
export interface LineNoteStatus {
	readonly entryId: string;
	readonly text: string;
	/** The press did not go through: the words say so (and an icon repeats it). */
	readonly failed: boolean;
}

/** The page's own words about saving a note. */
export const LINE_NOTE_PAGE_WORDS = {
	failed: "Couldn't save the note, so nothing changed. Try again.",
} as const;

/** The typed text, the press and its result for each line's note. */
export interface LineNoteController {
	/** The text in the box for a line: what was typed since it opened, or `saved` (what is kept) when nothing was. */
	readonly textFor: (entryId: string, saved: string) => string;
	readonly setText: (entryId: string, text: string) => void;
	readonly isBusy: (entryId: string) => boolean;
	readonly statusFor: (entryId: string) => LineNoteStatus | undefined;
	/** Saves what is in the box for a line (an empty box takes the note off). Reads the page again after a good write. */
	readonly save: (entryId: string, saved: string) => Promise<void>;
	/** The form for a line was opened or closed: what was typed and said before is dropped. */
	readonly reset: () => void;
}

/** The state behind the notes on Ledger lines. */
export function createLineNoteController(
	source: LineNoteSource,
	onSaved: () => Promise<unknown>,
	makeRequestId: () => string = newRequestId,
): LineNoteController {
	const draft = signal<{ readonly entryId: string; readonly text: string } | undefined>(undefined);
	const busy = signal<ReadonlySet<string>>(new Set());
	const status = signal<LineNoteStatus | undefined>(undefined);
	/** A press that got no answer keeps its request id, so pressing again writes once; a different text is a new press. */
	const pending = new Map<string, string>();

	const setBusy = (entryId: string, on: boolean): void => {
		const next = new Set(busy.value);
		if (on) next.add(entryId);
		else next.delete(entryId);
		busy.value = next;
	};

	return {
		textFor: (entryId, saved) => (draft.value?.entryId === entryId ? draft.value.text : saved),
		setText: (entryId, text) => {
			draft.value = { entryId, text };
			if (status.value?.entryId === entryId) status.value = undefined;
		},
		isBusy: (entryId) => busy.value.has(entryId),
		statusFor: (entryId) => (status.value?.entryId === entryId ? status.value : undefined),
		reset: () => {
			draft.value = undefined;
			status.value = undefined;
		},
		save: async (entryId, saved) => {
			if (busy.value.has(entryId)) return;
			const text = draft.value?.entryId === entryId ? draft.value.text : saved;
			const key = `${entryId}\n${text}`;
			const requestId = pending.get(key) ?? makeRequestId();
			pending.set(key, requestId);
			setBusy(entryId, true);
			status.value = undefined;
			try {
				const answer = await source.saveLineNote({ entryId, note: text, requestId });
				pending.delete(key);
				if (answer.ok) {
					// The box shows what was kept (trimmed), even if reading the page again fails.
					draft.value = { entryId, text: answer.note };
					status.value = { entryId, text: answer.message, failed: false };
					if (!answer.repeat) await onSaved();
				} else {
					status.value = { entryId, text: answer.message, failed: true };
				}
			} catch (error) {
				status.value = {
					entryId,
					text:
						error instanceof DataSourceError && error.message !== ""
							? error.message
							: LINE_NOTE_PAGE_WORDS.failed,
					failed: true,
				};
			} finally {
				setBusy(entryId, false);
			}
		},
	};
}
