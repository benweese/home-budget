/**
 * Undo after "Add it" (MR-104): whether an entry somebody added can still be taken back, and the words when it can't.
 * Pure: the Worker reads the facts, asks, and archives the entry (never a delete).
 */

import type { EntrySource, EntryStatus } from "./entries.ts";

/** What the rule reads of an entry. */
export interface UndoFacts {
	readonly id: string;
	readonly source: EntrySource;
	readonly status: EntryStatus;
	readonly confirmed: boolean;
	/** The person who added it through the app; none for entries that came from the bank or the forecast. */
	readonly createdBy?: string | null;
	/** When it was added and when it last changed (ISO moments): equal means nobody has touched it since. */
	readonly createdAt: string;
	readonly updatedAt: string;
	readonly archived: boolean;
	/** True when the audit log has a line for it after the add (a note save, an amount change, an unlock). */
	readonly changedSince?: boolean;
}

/** Who is asking to undo. */
export interface UndoViewer {
	readonly id: string;
	readonly role: "admin" | "member";
}

/** Why an entry can't be undone (MR-104). */
export const UNDO_REFUSALS = [
	"not-found",
	"already-undone",
	"not-added-by-person",
	"not-yours",
	"locked",
	"changed",
] as const;
/** One of {@link UNDO_REFUSALS}. */
export type UndoRefusal = (typeof UNDO_REFUSALS)[number];

/** `canUndo`'s answer. */
export type UndoVerdict =
	{ readonly ok: true } | { readonly ok: false; readonly reason: UndoRefusal; readonly message: string };

/** The plain words for each refusal. No pronouns: the page names people from Settings. */
export const UNDO_MESSAGES: Readonly<Record<UndoRefusal, string>> = {
	"not-found": "That entry isn't there. Reload the page.",
	"already-undone": "That was already undone.",
	"not-added-by-person":
		"That one came from the bank or a schedule, not from this page, so it can't be undone here.",
	"not-yours": "Only the person who added this, or the admin, can undo it.",
	locked: "The bank has already posted this one and reconcile locked it, so it can't be undone.",
	changed: "This one changed after it was added, so it can't be undone here.",
};

const MESSAGES = new Map(Object.entries(UNDO_MESSAGES));

const refuse = (reason: UndoRefusal): UndoVerdict => ({
	ok: false,
	reason,
	message: MESSAGES.get(reason) ?? UNDO_MESSAGES.changed,
});

/**
 * Whether `viewer` may undo `entry`: only an entry a person typed, only by that person or the admin (anyone else, a
 * missing entry included, is told only that it isn't theirs), and only while it
 * is still unlocked and unchanged since it was added (not posted, not touched, no later audit line). A missing
 * entry reads as "not found".
 */
export function canUndo(entry: UndoFacts | undefined, viewer: UndoViewer): UndoVerdict {
	// A Member who didn't add it learns nothing else about it: no "not found", "already undone" or "from the bank".
	const mine = entry !== undefined && entry.createdBy === viewer.id;
	if (viewer.role !== "admin" && !mine) return refuse("not-yours");
	if (entry === undefined) return refuse("not-found");
	if (entry.archived) return refuse("already-undone");
	if (entry.source !== "typed" || entry.createdBy === undefined || entry.createdBy === null) {
		return refuse("not-added-by-person");
	}
	if (entry.status === "posted" && entry.confirmed) return refuse("locked");
	const untouched =
		(entry.status === "planned" || entry.status === "charged") &&
		entry.updatedAt === entry.createdAt &&
		entry.changedSince !== true;
	return untouched ? { ok: true } : refuse("changed");
}

/** What an undo answers: it is undone (and whether the pull's move went back too), or why not, in words. */
export type UndoResult =
	| {
			readonly kind: "undone";
			readonly entryId: string;
			readonly movedBack: boolean;
			readonly message: string;
	  }
	| { readonly kind: "refused"; readonly reason: UndoRefusal; readonly message: string };
