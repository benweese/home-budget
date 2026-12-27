/**
 * "Recently added" on Partner's page (MR-105): the entries people added through the app in the last two weeks, newest
 * first, each with who added it, when, where it sits and whether it can still be undone (MR-104). Pure: the page's
 * snapshot and the current moment go in, rows of plain words come out. Nothing here writes.
 *
 * What the snapshot's ledger can't say (who added an entry and when, and whether it was touched since) comes in as
 * {@link AddedFact}s. An undone entry is archived, so it is no longer in the ledger and drops off the list on its own.
 */

import { addDays, dateInZone, daysBetween, type IsoDate } from "./dates.ts";
import { envelopeNameFor } from "./envelopes.ts";
import type { EntryStatus } from "./entries.ts";
import { stripNoteTags } from "./tags.ts";
import { formatDay, formatMoment, signedMoney } from "./format.ts";
import { updatedAtOf } from "./freshness.ts";
import type { PartnerPerson, PartnerSnapshot } from "./partner.ts";
import { canUndo, type UndoFacts, type UndoRefusal, type UndoVerdict, type UndoViewer } from "./undo.ts";
import type { AvatarKey } from "./avatars.ts";

/** How many rows the list holds. */
export const RECENT_ADDS_LIMIT = 5;
/** How far back the list looks, in days (today and the 14 days before it). */
export const RECENT_ADDS_DAYS = 14;

/**
 * What the app knows about an entry a person added through it (Add it, or a charge on the dashboard). Entries from
 * the bank or a schedule have none, so they never show here and can never be undone.
 */
export interface AddedFact {
	readonly entryId: string;
	/** The person who added it: an id from the snapshot's people. */
	readonly addedBy: string;
	/** When it was added and when it last changed (ISO moments). Equal = nobody touched it since. */
	readonly addedAt: string;
	readonly updatedAt: string;
	/** Reconcile matched it to the bank (the entry is locked once it is Posted). */
	readonly confirmed: boolean;
	/** The audit log has a line for it after the add (a note save, an amount change, an unlock). */
	readonly changedSince?: boolean;
}

/** One entry someone added lately, with whether it can be undone (MR-104). */
export interface RecentRow {
	readonly entryId: string;
	readonly date: IsoDate;
	/** "Thu, Dec 3". */
	readonly dayText: string;
	/** What the person typed; "No note" when nothing was. */
	readonly label: string;
	/** Signed cents, as stored (money out is negative). */
	readonly amountCents: number;
	/** "−$12.50" for money out, "$12.50" for money in (MR-160): the page draws it red or green from `amountCents`. */
	readonly amountText: string;
	/** The envelope(s) it is drawn on ("Private" for another person's private one); none when it has no envelope. */
	readonly envelope?: string;
	readonly addedBy: {
		readonly id: string;
		readonly name: string;
		readonly avatar: AvatarKey | null;
	};
	/** When it was added, on the household's clock: "today, 9:02 AM", "yesterday, 6:30 PM", "Mon, Nov 30, 7:00 AM". */
	readonly addedText: string;
	readonly status: EntryStatus;
	/** The viewer may undo it now. */
	readonly canUndo: boolean;
	/** When not: why, in plain words (visible text beside the row, in place of the Undo button). */
	readonly undoReason?: UndoRefusal;
	readonly undoWords?: string;
}

/** Partner's "Recently added" list (MR-105). */
export interface RecentlyAdded {
	/** Newest first, at most {@link RECENT_ADDS_LIMIT}. Empty = nothing added lately. */
	readonly rows: readonly RecentRow[];
}

const SOMEONE: PartnerPerson["name"] = "Someone";

/** The facts the undo rule reads, for one entry of this snapshot; none when it isn't an entry people added. */
export function undoFactsOf(snapshot: PartnerSnapshot, entryId: string): UndoFacts | undefined {
	const fact = snapshot.added?.find((a) => a.entryId === entryId);
	const entry = snapshot.ledger.entries.find((e) => e.id === entryId);
	if (fact === undefined || entry === undefined) return undefined;
	return {
		id: entryId,
		source: "typed",
		status: entry.status,
		confirmed: fact.confirmed,
		createdBy: fact.addedBy,
		createdAt: fact.addedAt,
		updatedAt: fact.updatedAt,
		archived: false,
		...(fact.changedSince === undefined ? {} : { changedSince: fact.changedSince }),
	};
}

/** The person reading the snapshot, as the undo rule wants them. Throws when the snapshot doesn't hold them. */
function viewerOf(snapshot: PartnerSnapshot): UndoViewer {
	const viewer = snapshot.people.find((p) => p.id === snapshot.viewerId);
	if (viewer === undefined) throw new RangeError(`The snapshot has no person ${snapshot.viewerId}`);
	return { id: viewer.id, role: viewer.role };
}

/** Whether the person reading the snapshot may undo this entry right now (MR-104), with the words when not. */
export function checkUndo(snapshot: PartnerSnapshot, entryId: string): UndoVerdict {
	return canUndo(undoFactsOf(snapshot, entryId), viewerOf(snapshot));
}

/** The words for an undo that went through, with or without the move a pull made (the Worker says the same). */
export const UNDONE_MESSAGES = {
	entry: "Undone. The entry is archived, not deleted.",
	entryAndMove: "Undone. The entry and the move between envelopes are archived, not deleted.",
} as const;

/** The "Recently added" list at `now`. */
export function recentlyAdded(snapshot: PartnerSnapshot, now: Date): RecentlyAdded {
	const { timeZone, people, ledger } = snapshot;
	const viewer = viewerOf(snapshot);
	const today = dateInZone(now, timeZone);
	const earliest = addDays(today, -RECENT_ADDS_DAYS);
	const rows = (snapshot.added ?? []).flatMap((fact): { at: number; row: RecentRow }[] => {
		const entry = ledger.entries.find((e) => e.id === fact.entryId);
		const at = Date.parse(fact.addedAt);
		if (entry === undefined || Number.isNaN(at)) return [];
		if (daysBetween(earliest, dateInZone(new Date(at), timeZone)) < 0) return [];
		const person = people.find((p) => p.id === fact.addedBy);
		const names = [
			...new Set(
				entry.parts.map((part) => {
					const envelope = ledger.envelopes.find((e) => e.id === part.envelopeId);
					return envelope === undefined ? "Private" : (envelopeNameFor(envelope, viewer.id) ?? "Private");
				}),
			),
		];
		// A private envelope that isn't the viewer's has no name here, and its #tag could spell it: the label is neutral.
		const foreignPrivate = entry.parts.some((part) => {
			const envelope = ledger.envelopes.find((e) => e.id === part.envelopeId);
			return envelope === undefined || envelopeNameFor(envelope, viewer.id) === undefined;
		});
		const note = foreignPrivate ? "Private" : stripNoteTags(entry.note);
		const verdict = checkUndo(snapshot, fact.entryId);
		return [
			{
				at,
				row: {
					entryId: entry.id,
					date: entry.date,
					dayText: formatDay(entry.date),
					label: note === "" ? "No note" : note,
					amountCents: entry.amountCents,
					amountText: signedMoney(entry.amountCents).text,
					...(names.length === 0 ? {} : { envelope: names.join(" + ") }),
					addedBy: {
						id: fact.addedBy,
						name: person?.name ?? SOMEONE,
						avatar: person?.avatar ?? null,
					},
					addedText: formatMoment(updatedAtOf(at, today, timeZone)),
					status: entry.status,
					canUndo: verdict.ok,
					...(verdict.ok ? {} : { undoReason: verdict.reason, undoWords: verdict.message }),
				},
			},
		];
	});
	// Newest first; two added in the same moment keep a steady order by id.
	rows.sort((a, b) => b.at - a.at || (a.row.entryId < b.row.entryId ? -1 : 1));
	return { rows: rows.slice(0, RECENT_ADDS_LIMIT).map((r) => r.row) };
}
