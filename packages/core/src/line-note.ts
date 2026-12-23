/**
 * A note a person writes about any Lynx Ledger line (MR-270 to MR-272), kept apart from the line's own `note` (its name, which
 * reconcile and the aliases may rewrite). Anyone signed in may write one on any line they can read, a bank line, a Venmo line or a
 * locked one included: it changes nothing about the line's amount, day, status, envelope or lock. Pure: the Worker stores what
 * `lineNoteCheck` returns.
 */

import { factsOf, isWithheldFrom, type LedgerSnapshot } from "./ledger.ts";

/** The longest note, in characters (the Worker checks the same number). */
export const LINE_NOTE_MAX = 200;

/** The words of the note's form, its answers and its audit line (one place, so the app, the mock and the docs agree). */
export const LINE_NOTE_WORDS = {
	/** The group's name in the Edit form (the box inside it is "Your note"). */
	legend: "Note on this transaction",
	label: "Your note",
	hint: "Either of you can add or change this on any transaction. It changes nothing about the transaction.",
	save: "Save note",
	saved: "Note saved.",
	cleared: "Note taken off.",
	same: "That is already the note. Nothing changed.",
	tooLong: `Keep the note to ${String(LINE_NOTE_MAX)} characters or fewer.`,
	badChars: "The note can't hold line breaks or other control characters.",
	notThere: "That transaction isn't there any more. Reload the page.",
	privateLine: "Only the person who made that transaction Private can add a note to it.",
	audit: "Note changed on the Lynx Ledger.",
} as const;

/**
 * The same box on a line that pulled money from savings (MR-402): it asks why, in a few words. Answering is optional (an empty box
 * keeps no note), it is saved as the line's note like any other, and it changes nothing about the money. The year in review reads these (its "Why money came out of savings" section).
 */
export const SAVINGS_IN_REASON_WORDS = {
	legend: "Why did you pull this from savings?",
	label: "Reason (optional)",
	hint: "A few words, like car repair. You can skip it. It is saved as the note on this transaction and changes nothing about the money.",
	save: "Save reason",
} as const;

/** What a note is after the check: the text to keep (trimmed, spaces collapsed), "" meaning "no note". */
export type LineNoteCheck =
	{ readonly ok: true; readonly note: string } | { readonly ok: false; readonly message: string };

// Any control character (tab and line breaks included): a note is one line of words.
// eslint-disable-next-line no-control-regex -- the point is to refuse them
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

/** Checks a typed note: trimmed, runs of spaces made one, empty = take the note off, at most {@link LINE_NOTE_MAX} characters. */
export function lineNoteCheck(text: string): LineNoteCheck {
	if (CONTROL.test(text)) return { ok: false, message: LINE_NOTE_WORDS.badChars };
	const note = text.replace(/\s+/gu, " ").trim();
	if (Array.from(note).length > LINE_NOTE_MAX) return { ok: false, message: LINE_NOTE_WORDS.tooLong };
	return { ok: true, note };
}

/**
 * What a note and a line's own note read as together, for the readers of `#tags` (search, the tag counts): a tag in either counts.
 * Only the line's own note ever places money; a `#word` in a person's note is read for tags and never moves a cent.
 */
export const textWithLineNote = (note: string, userNote: string | undefined): string =>
	userNote === undefined || userNote === "" ? note : `${note} ${userNote}`;

/** The note box of one line's Edit form. */
export interface LineNoteForm {
	readonly entryId: string;
	readonly legend: string;
	readonly label: string;
	readonly hint: string;
	/** What is saved now ("" = none). */
	readonly value: string;
	readonly maxLength: number;
	readonly saveLabel: string;
}

/** The note box for a line, or none when the viewer may not write one (someone else's Private line, or no such line). */
export function lineNoteForm(snapshot: LedgerSnapshot, entryId: string): LineNoteForm | undefined {
	const entry = snapshot.ledger.entries.find((e) => e.id === entryId);
	if (entry === undefined) return undefined;
	const facts = factsOf(snapshot, entryId);
	if (isWithheldFrom(facts, snapshot.viewerId)) return undefined;
	// A line drawing on someone else's private envelope is theirs to read and write (the Worker refuses it too).
	const hidden = new Set(
		snapshot.ledger.envelopes.filter((e) => e.private && e.createdBy !== snapshot.viewerId).map((e) => e.id),
	);
	if (entry.parts.some((p) => hidden.has(p.envelopeId))) return undefined;
	const words = facts.savingsIn === true && entry.amountCents > 0 ? SAVINGS_IN_REASON_WORDS : LINE_NOTE_WORDS;
	return {
		entryId,
		legend: words.legend,
		label: words.label,
		hint: words.hint,
		value: facts.userNote ?? "",
		maxLength: LINE_NOTE_MAX,
		saveLabel: words.save,
	};
}

/** The answer to a note write: what was kept, or why not (words). `repeat` = the note was already that, nothing was written. */
export type LineNoteAnswer =
	| { readonly ok: true; readonly note: string; readonly repeat: boolean; readonly message: string }
	| { readonly ok: false; readonly message: string };

/** What a typed note does against what is kept: the check, then whether it changes anything (the Worker and the mock both ask). */
export function lineNoteDecision(typed: string, kept: string): LineNoteAnswer {
	const checked = lineNoteCheck(typed);
	if (!checked.ok) return { ok: false, message: checked.message };
	if (checked.note === kept)
		return { ok: true, note: checked.note, repeat: true, message: LINE_NOTE_WORDS.same };
	return {
		ok: true,
		note: checked.note,
		repeat: false,
		message: checked.note === "" ? LINE_NOTE_WORDS.cleared : LINE_NOTE_WORDS.saved,
	};
}
