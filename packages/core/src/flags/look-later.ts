/**
 * MR-248 to MR-250, "look at this later": a flag a PERSON sets by hand on a Ledger line, instead of one the app works out. Monarch's
 * separate "needs review" status, as one words-only flag (no colour labels, and not a tag: a tag files money, a mark only says "come
 * back to this"). It never changes the line, its money, its envelope or its lock; it only raises a flag that sits in the same Flags
 * card and the same Ledger-line disclosure as the others, with the same answers ("It's fine", "Remind me in a week", Undo).
 *
 * The Worker keeps marks as an append-only log and hands in the ones that are ON, one per line. Always "Worth a look" (medium): a
 * person chose to look again, it is not a warning about money. The id is the rule, the line and the mark's own id (never a name),
 * so a dismissal belongs to that mark: take the mark off and put it on again and it is a new flag, raised even if the first was
 * answered "It's fine". A mark on a line that is no longer there (removed) raises nothing.
 */

import { nameOf, privateOwnersOf, flagId, rawFlag, shortName } from "./shared.ts";
import type { FlagEntry, FlagMark, FlagsInput, RawFlag } from "./types.ts";

/**
 * The most marks that can be ON at once (MR-250). The flags read at most this many marked lines, because D1 allows 100 bound values in
 * a statement; so a 91st mark would be accepted and never show. The write refuses it instead, with {@link MARK_LIMIT_WORDS}.
 */
export const MARK_LIMIT = 90;

/** The words for a new mark refused because {@link MARK_LIMIT} are already on (taking one off makes room). */
export const MARK_LIMIT_WORDS = `That's the most marks at once (${String(MARK_LIMIT)}). Take one off first.`;

/** "Morticia marked Graveside Grocer to look at later." With the line's name withheld (private to someone else): "... marked this to look at later." */
export const lookLaterReason = (markedBy: string, name: string | undefined): string =>
	`${markedBy} marked ${name ?? "this"} to look at later.`;

/** The flags this rule raises: one per mark that is on, for a line that can be found. */
export function lookLaterFlags(input: FlagsInput): RawFlag[] {
	const byId = new Map<string, FlagEntry>();
	// A copy in `markedEntries` is the one the caller gave for the mark, so it stands over the window's.
	for (const entry of [...input.entries, ...(input.markedEntries ?? [])]) byId.set(entry.id, entry);
	// One mark per line: if a list names a line twice, the later one stands.
	const marks = new Map<string, FlagMark>();
	for (const mark of input.marks ?? []) marks.set(mark.entryId, mark);
	const out: RawFlag[] = [];
	for (const mark of marks.values()) {
		const entry = byId.get(mark.entryId);
		if (entry === undefined) continue;
		const named = nameOf(entry);
		const by = shortName(mark.markedByName);
		out.push(
			rawFlag({
				rule: "look-later",
				severity: "medium",
				id: flagId("look-later", entry.id, mark.id),
				date: entry.date,
				amountCents: entry.amountCents,
				subject: { entryIds: [entry.id] },
				facts: { rule: "look-later", markedOn: mark.markedOn },
				name: named === "" ? "This transaction" : named,
				privateOwners: privateOwnersOf(entry, input.envelopes),
				reasonFor: (name) => lookLaterReason(by, named === "" ? undefined : name),
			}),
		);
	}
	return out;
}
