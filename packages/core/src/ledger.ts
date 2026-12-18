/**
 * The Lynx Ledger's snapshot (MR-113): the dashboard's snapshot plus what the page needs about each entry that the
 * forecast's entries don't carry. Plain JSON, like the others: the API returns exactly this.
 *
 * The forecast's `ForecastEntry` stays as it is (it is the forecast's input, used everywhere); the extra facts ride beside
 * it in {@link LedgerSnapshot.entryFacts}, one per entry, the way `added` does for who added what. An entry with no facts
 * reads as typed by hand, never confirmed by the bank, owned by the household, not private. What the facts add:
 * where the entry came from (typed or bank), whether reconcile confirmed it (a Posted entry locks then), the amount it had
 * before the bank's (Amount changed), who it belongs to, who made it, and who made it Private.
 *
 * What is derived, never stored: direction (the amount's sign), recurring (the entry's `recurring` link), needs a note
 * (a bare Venmo note, `needsPaymentNote`), locked (Posted and confirmed).
 *
 * Private: the person who ticked it can see the description, nobody else can, not even the admin. In the real app the
 * server withholds it before the snapshot leaves ({@link redactLedgerFor}); the view model never shows a withheld
 * description either way.
 */

import type { IsoDate } from "./dates.ts";
import type { DashboardSnapshot } from "./dashboard.ts";
import type { EntrySource } from "./entries.ts";

/** What a withheld description reads as. */
export const PRIVATE_DESCRIPTION = "Private transaction";

/** What the ledger knows about one entry beyond the forecast's fields. */
export interface LedgerEntryFacts {
	/** The id of the entry in `ledger.entries`. */
	readonly entryId: string;
	/** Typed by a person, or brought in from the bank. */
	readonly source: EntrySource;
	/** Reconcile matched this Posted entry to the bank. With Posted, it locks. */
	readonly confirmed: boolean;
	/**
	 * An admin unlocked this bank-matched Posted entry (MR-140): open to edit, not confirmed, still the bank's line. True or
	 * absent. Only meaningful with Posted and not confirmed.
	 */
	readonly unlocked?: boolean;
	/** The amount (signed cents) before reconcile set the bank's: "Amount changed". */
	readonly previousAmountCents?: number;
	/** Who the entry belongs to: a person id from the snapshot's people. None = the household. */
	readonly ownerId?: string;
	/** The person who made the entry (typed it); none for one that came from the bank. */
	readonly createdBy?: string;
	/** The person who ticked Private: only they see the description. None = not private. */
	readonly privateBy?: string;
	/**
	 * The entry once needed a note (a bare Venmo): its note stays open to edit after it is locked, even once it is filled in,
	 * in case it was filled in wrong. Set by the ledger's own save when a note is
	 * filled in on it. A note filled in through Partner's "Needs a note" does not set it yet (the server must): such an
	 * entry's note reads as closed once it locks.
	 */
	readonly neededNote?: boolean;
	/**
	 * A note a person wrote about the line (MR-270), apart from the line's own name: reconcile never writes it. Shown on the line and
	 * searched. Absent = none. Another person's Private line carries none to the viewer.
	 */
	readonly userNote?: string;
	/** The line is a money movement (savings, trust, a mortgage set-aside or payback), which never draws on an envelope. */
	readonly movement?: boolean;
	/** The line is money pulled from savings into checking (the "Savings in" movement, MR-402): its note box asks why, and the answer is optional. */
	readonly savingsIn?: boolean;
	/**
	 * The day the bank posted a bank-sourced entry. An entry can sit on another day than the one the bank posted it
	 * (older data, a line moved by hand, imported history), so this is how the ledger says when the bank actually posted it. None for a typed entry. Only words:
	 * it changes no balance, lock or placement.
	 */
	readonly postedOn?: IsoDate;
	/**
	 * Where the household put this line among its day's lines (MR-155): 0, 1, 2 ... A day's lines that have one are shown first,
	 * by this number; the lines without one follow in the usual order. Display only: it changes no balance, lock or total.
	 * The same for everyone, so it is also kept on another person's Private line (whose description stays withheld).
	 */
	readonly sortOrder?: number;
}

/** Everything the Lynx Ledger reads, as plain JSON. */
export interface LedgerSnapshot extends DashboardSnapshot {
	/** One per entry that has facts; an entry without any reads as typed, unconfirmed, the household's, not private. */
	readonly entryFacts: readonly LedgerEntryFacts[];
}

/** The facts an entry reads as when it has none. */
export const defaultFacts = (entryId: string): LedgerEntryFacts => ({
	entryId,
	source: "typed",
	confirmed: false,
});

/** The facts of an entry in a snapshot (the defaults when it has none). */
export function factsOf(snapshot: LedgerSnapshot, entryId: string): LedgerEntryFacts {
	return snapshot.entryFacts.find((f) => f.entryId === entryId) ?? defaultFacts(entryId);
}

/** The facts without the person's note. */
function withoutUserNote(facts: LedgerEntryFacts): LedgerEntryFacts {
	// eslint-disable-next-line @typescript-eslint/no-unused-vars -- removed on purpose
	const { userNote, ...rest } = facts;
	return rest;
}

/** Whether the description is withheld from this person: it is Private, and they are not the one who ticked it. */
export const isWithheldFrom = (facts: LedgerEntryFacts, viewerId: string): boolean =>
	facts.privateBy !== undefined && facts.privateBy !== viewerId;

/**
 * The snapshot as `viewerId` may see it: the note of every Private entry that someone else ticked is replaced by
 * {@link PRIVATE_DESCRIPTION} (the whole note, so a #tag or an owner word can't give it away). The amount, day, status,
 * envelope and who made it stay. The Worker calls this before a snapshot leaves it; the mock calls it too. The viewer
 * who ticked it keeps the note, and so does everyone else's snapshot of an entry that isn't Private. The bank's posted
 * day (`postedOn`, a date only) stays, so the "Posted Wed Dec 9" note shows on a Private entry too.
 */
export function redactLedgerFor(snapshot: LedgerSnapshot, viewerId: string): LedgerSnapshot {
	const withheld = new Set(
		snapshot.entryFacts.filter((f) => isWithheldFrom(f, viewerId)).map((f) => f.entryId),
	);
	if (withheld.size === 0) return snapshot;
	return {
		...snapshot,
		// A note about someone else's Private line is theirs too: it goes with the description.
		entryFacts: snapshot.entryFacts.map((f) => (withheld.has(f.entryId) ? withoutUserNote(f) : f)),
		ledger: {
			...snapshot.ledger,
			entries: snapshot.ledger.entries.map((e) =>
				withheld.has(e.id) ? { ...e, note: PRIVATE_DESCRIPTION } : e,
			),
		},
	};
}
