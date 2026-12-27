/**
 * The "Your note" group's states for `/gallery` (MR-270): empty, with a kept note, a press on its way, a good answer, a refusal and
 * a failed save. Each is a fixed controller, so the page needs no data source.
 */

import { LINE_NOTE_MAX, LINE_NOTE_WORDS } from "@home-budget/core";
import type { LineNoteController, LineNoteStatus } from "./pages/ledger/line-note-controller.ts";
import type { LineNoteContextValue } from "./pages/ledger/LineNote.tsx";
import { LINE_NOTE_PAGE_WORDS } from "./pages/ledger/line-note-controller.ts";

interface Fixed {
	readonly title: string;
	readonly text: string;
	readonly busy?: boolean;
	readonly status?: { readonly text: string; readonly failed: boolean };
}

const STATES: readonly Fixed[] = [
	{ title: "Edit transaction: Your note, empty", text: "" },
	{
		title: "Edit transaction: Your note, saved, with its answer",
		text: "Bolts for the crypt door #xmas",
		status: { text: LINE_NOTE_WORDS.saved, failed: false },
	},
	{ title: "Edit transaction: Your note, a press on its way", text: "Bolts for the crypt door", busy: true },
	{
		title: "Edit transaction: Your note, refused as too long",
		text: "x".repeat(LINE_NOTE_MAX),
		status: { text: LINE_NOTE_WORDS.tooLong, failed: true },
	},
	{
		title: "Edit transaction: Your note, the save failed",
		text: "Bolts for the crypt door",
		status: { text: LINE_NOTE_PAGE_WORDS.failed, failed: true },
	},
];

/**
 * The `/gallery` states of the edit form's "Your note" group for the line `entryId`, each as a caption and the context to
 * draw it in.
 */
export function galleryLineNoteStates(
	entryId: string,
): readonly { title: string; context: LineNoteContextValue }[] {
	return STATES.map((state) => {
		const status = (id: string): LineNoteStatus | undefined =>
			state.status === undefined ? undefined : { entryId: id, ...state.status };
		const controller: LineNoteController = {
			textFor: () => state.text,
			setText: () => undefined,
			isBusy: () => state.busy === true,
			statusFor: status,
			save: () => Promise.resolve(),
			reset: () => undefined,
		};
		return {
			title: state.title,
			context: {
				controller,
				formFor: (id) => ({
					entryId: id || entryId,
					legend: LINE_NOTE_WORDS.legend,
					label: LINE_NOTE_WORDS.label,
					hint: LINE_NOTE_WORDS.hint,
					value: "",
					maxLength: LINE_NOTE_MAX,
					saveLabel: LINE_NOTE_WORDS.save,
				}),
			},
		};
	});
}
