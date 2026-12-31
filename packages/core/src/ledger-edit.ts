/**
 * Editing, making private and removing a transaction on the Lynx Ledger (MR-115 to MR-117): which fields are open for each
 * kind of entry, what the form says, the checks that come before a write and the plan of what to write. Pure: nothing here
 * writes, and every check reads the snapshot the person is looking at (the server runs the same checks on its own numbers).
 *
 * What is open, by state (MR-115):
 *
 * - **Open** (Planned, Charged, Pending, or Posted and not yet confirmed by the bank): amount, what it is, day, envelope,
 *   status (Planned, Charged or Pending by hand, never Posted) and Private. A bank-sourced entry's amount can be changed until
 *   it posts; once Posted it is the bank's: read-only. Income has no
 *   envelope. Which way the money goes (out or in) is not changed by editing. A recurring item's entry changes that one entry
 *   only. An entry split across envelopes keeps its split: its amount and envelope are read-only. Whose it is can be changed
 *   while it is Planned or Charged; on a Pending or Posted line the card used decides (MR-186).
 * - **Locked** (Posted and confirmed by the bank): read-only, except Private, the note when the entry needed one or has no
 *   name (it stays open after it is filled in, in case it was filled in wrong), and the envelope of a money-out line with none.
 *   The admin can unlock it (MR-140): see {@link ledgerUnlockCheck}.
 * - **Unlocked** (an admin unlocked a locked line, MR-140): open like the others, except that it stays the bank's line: its
 *   amount and day are kept (to change them, set the status to Charged first), so the next bank check that still sees it finds it and
 *   locks it again where it sits (an old line outside the bank check's window stays unlocked until the admin locks it again). The admin can lock it again by hand ({@link ledgerRelockCheck}).
 * - **Withheld** (Private, and ticked by someone else): read-only. Only the person who ticked Private can untick it.
 *
 * The add form's own rules do the field checks (`checkLedgerFields`), so an add and an edit can't drift. A day that is posted
 * and locked takes no transaction moved onto it. Remove is for anything not Posted, and is a real delete (MR-117); a removed
 * pending line is not added again while the bank still shows it pending (MR-499).
 */

import type { IsoDate } from "./dates.ts";
import type { EnvelopePart } from "./envelopes.ts";
import {
	changeStatus,
	isLocked,
	isUnlocked,
	relockEntry,
	unlockEntry,
	type Entry,
	type EntryStatus,
} from "./entries.ts";
import type { ForecastEntry } from "./forecast.ts";
import { parseAmountText, signedMoney } from "./format.ts";
import {
	checkLedgerFields,
	INCOME_ENVELOPE_HINT,
	INCOME_NO_ENVELOPE,
	ledgerAddForm,
	ownerOptions,
	ownerProblem,
	OWNER_UNKNOWN,
	type LedgerDirection,
	type OwnerOption,
} from "./ledger-add.ts";
import { entryOf, entryView, ledgerContext, shortDay, STATUS_WORDS } from "./ledger-columns.ts";
import { columnKeyOf } from "./ledger-days.ts";
import {
	factsOf,
	isWithheldFrom,
	PRIVATE_DESCRIPTION,
	type LedgerEntryFacts,
	type LedgerSnapshot,
} from "./ledger.ts";
import { HOUSEHOLD } from "./owners.ts";
import { needsPaymentNote, NOTE_MAX_LENGTH } from "./payment-notes.ts";
import {
	ADMIN_FALLBACK_NAME,
	envelopeOptionsOn,
	incomeEnvelopeOptions,
	type AddField,
	type AddProblem,
	type EnvelopeOption,
} from "./partner.ts";
import { noteTags, readNoteTags, stripNoteTags } from "./tags.ts";

// ---------------------------------------------------------------------------------------------------------------
// Words

/** The edit dialog's heading. */
export const EDIT_TITLE = "Edit transaction";
/** Save button for an open transaction. */
export const EDIT_SAVE = "Save changes";
/** Save button for a locked line, where only a little can change. */
export const EDIT_SAVE_LOCKED = "Save";
/** Closes the dialog. */
export const EDIT_CLOSE = "Close";
/** Starts removing a transaction (MR-117). */
export const REMOVE_LABEL = "Remove this transaction";
/** Confirms the removal. */
export const REMOVE_YES = "Yes, remove it";
/** Backs out of the removal. */
export const REMOVE_NO = "Keep it";
/** Under the buttons of a Posted entry, which has no Remove. */
export const REMOVE_NOT_OFFERED =
	"Posted transactions can't be removed. To remove one, set it back to Charged first.";
/** What the lock banner says to the admin (MR-140): the button is right below. */
export const UNLOCK_WORDS_ADMIN = "Unlock it with the button below only to change its amount or day.";
/** What the lock banner says to everyone else: who can, by name. */
export const unlockWordsFor = (adminName: string): string => `Only ${adminName} can unlock it.`;
/** What the lock banner tells the admin about the fields that stay open (MR-141): no unlock step to fix a label. */
const ADMIN_FIX_WORDS =
	"You can still fix its envelope and note here and press Save: that only relabels the spending, so no balance, day or lock changes.";
const ADMIN_FIX_NOTE_WORDS =
	"You can still fix its note here and press Save: that changes no balance, day or lock.";
/** The admin's unlock button, and the question it asks first (MR-140). */
export const UNLOCK_LABEL = "Unlock this line";
/** Asked before the admin unlocks a line (MR-140). */
export const UNLOCK_QUESTION = "Unlock this line?";
/** Confirms the unlock. */
export const UNLOCK_YES = "Yes, unlock it";
/** Backs out of the unlock. */
export const UNLOCK_NO = "Keep it locked";
/** The button that puts the lock back on an unlocked line. */
export const RELOCK_LABEL = "Lock it again";
/** Shown beside "Lock it again" so unsaved changes aren't lost by surprise. */
export const RELOCK_HINT =
	"Locking drops anything you haven't saved, so save your changes first. The next bank check locks it again only if it still sees this line, so an older one stays open until you lock it here.";
/** What a Member (or anyone not the admin) is told when they try to unlock or lock again. */
export const onlyAdminWords = (adminName: string): string => `Only ${adminName} can do that.`;
/** An unlocked line keeps the bank's amount and day, so the next bank check still finds it. */
export const UNLOCKED_AMOUNT_HINT =
	"The bank's amount stays while this line is matched. To change it, set the status to Charged first.";
/** Why an unlocked line's day can't change. */
export const UNLOCKED_DAY_HINT =
	"The bank's day stays while this line is matched. To change it, set the status to Charged first.";
/** What changing an unlocked line's status does. */
export const UNLOCKED_STATUS_HINT =
	"Leave it Posted to keep it the bank's line. Set it to Charged to change its amount or day: the bank then matches it again.";
/** The reason a day change on an unlocked line is refused (it sits on its field). */
export const UNLOCKED_DAY_REFUSED =
	"This line is the bank's, so its day stays. Set the status to Charged first to change the day.";

/** What the status note says on every entry that isn't locked. */
export const STATUS_HINT =
	"You can set Planned, Charged or Pending by hand. Only the bank's check moves a line to Posted, and it locks once the bank confirms it.";
/** Added for a Pending entry the bank brought in. */
export const PENDING_BANK_HINT = " If it drops off the bank's feed, the bank moves it back to Charged.";
/** Why a posted bank line's amount is read-only. */
export const BANK_AMOUNT_HINT = "The bank sets this amount.";
/** Under the amount of a bank line that hasn't posted: it can be changed for now. */
export const BANK_UNPOSTED_AMOUNT_HINT =
	"The bank sent this amount. You can change it until it posts, and then the bank's amount wins.";
/** Added to the Remove question: what the bank does next with a line it sent, or one marked Pending by hand. */
export const REMOVE_BANK_WORDS =
	" The bank's pending line isn't added again. If the bank posts it, it shows up then.";
/** Added to the remove question for a Pending line that did not come from the bank. */
export const REMOVE_PENDING_WORDS = " If the bank posts it, it shows up then.";
/** Added to the remove question for a bank line that posted and was then taken back by hand: the bank adds it again. */
export const REMOVE_POSTED_AGAIN_WORDS =
	" The bank has already posted it, so the next bank check adds it again.";
/** Why a split line's amount and envelope are read-only. */
export const SPLIT_HINT = "This one is split across envelopes, which isn't changed on this page.";
/** Reassures that editing a recurring item's line leaves the item alone. */
export const RECURRING_NOTE_HINT = "Changes this one entry only, not the recurring item.";
/** Asks what a bare payment was for. */
export const NEEDS_NOTE_HINT = 'Add a few words about what it was, like "Venmo - dinner".';
/** Shown when a locked line's note stays open to correct. */
export const FIX_NOTE_HINT = "You can still fix the note if you got it wrong.";
/** Said when the transaction has gone since the page was read. */
export const NOT_THERE = "That transaction isn't there any more. Reload the page.";
/** Under "Whose is it?" while it can be changed. */
export const OWNER_HINT = "If the bank shows it on another person's card, it goes to them.";
/** Why "Whose is it?" is closed on a Pending or Posted line. */
export const OWNER_CARD_DECIDES =
	"Pending, posted and bank charges follow the card used, so this can't be changed here.";
/** Refuses a note that still doesn't say what a payment was. */
export const STILL_NEEDS_NOTE =
	'That still doesn\'t say what it was. Add a few words, like "Venmo - dinner".';

/**
 * What the Worker writes in the audit log for each change: the kind of change and nothing about what it held (no amount, no
 * description), so a delete leaves no copy of the transaction behind.
 */
export const LEDGER_AUDIT_NOTES = {
	edit: "Edited on the Lynx Ledger.",
	private: "Private changed on the Lynx Ledger.",
	remove: "Deleted on the Lynx Ledger.",
	restore: "Put back with Undo on the Lynx Ledger.",
	unlock: "Unlocked on the Lynx Ledger.",
	relock: "Locked again on the Lynx Ledger.",
	fix: "Envelope or note fixed on a locked line on the Lynx Ledger.",
	bulkFix: "Envelope fixed on a locked line with Find and fix on the Lynx Ledger.",
} as const;

/** What an Undo says when there is nothing to put back (it never existed, or has run out). */
export const LEDGER_UNDO_GONE = "That can't be undone any more.";
/** What an Undo says when something has written to the entry since: Undo is only good right after. */
export const LEDGER_UNDO_STALE = "That changed after you saved it, so it can't be undone here.";
/** What undoing a just-added transaction says when it worked: the ledger deletes it for good, no copy kept. */
export const LEDGER_UNDONE_MESSAGE = "Undone. It is deleted for good: no copy is kept.";

/** All four statuses, in the order a transaction moves through them (the form lists Posted only on a Posted line). */
const STATUS_OPTIONS: readonly { readonly value: EntryStatus; readonly label: string }[] = [
	{ value: "planned", label: "Planned" },
	{ value: "charged", label: "Charged" },
	{ value: "pending", label: "Pending" },
	{ value: "posted", label: "Posted" },
];

const centsText = (cents: number): string => {
	const abs = Math.abs(cents);
	return `${String(Math.floor(abs / 100))}.${String(abs % 100).padStart(2, "0")}`;
};

const signed = (cents: number): string => signedMoney(cents).text;

// ---------------------------------------------------------------------------------------------------------------
// Who may do what

/**
 * Whether `viewerId` may tick or untick Private on an entry: anyone may tick it, and once ticked only the person who ticked
 * it may untick it (MR-113). Everyone else can't open it at all (it reads as Private and read-only).
 */
export const canChangePrivate = (facts: LedgerEntryFacts, viewerId: string): boolean =>
	facts.privateBy === undefined || facts.privateBy === viewerId;

/** Anything that hasn't posted can be removed: Planned, Charged and Pending. */
export const canRemoveStatus = (status: EntryStatus): boolean => status !== "posted";

// ---------------------------------------------------------------------------------------------------------------
// The form

/** How much of a transaction is open to this viewer (MR-115, MR-116). */
export type LedgerEditMode = "open" | "locked" | "withheld";

/**
 * The admin's lock controls on an edit form (MR-140). An unlock asks first (a question with what changes, a button to go on and
 * one to keep it locked); locking again is one press, with a line about saving first.
 */
export type LedgerLockPanel =
	| {
			readonly kind: "unlock";
			readonly label: string;
			/** "Unlock this line?" */
			readonly question: string;
			/** "Gloom Coffee, -$6.40, opens for editing: ..." */
			readonly consequence: string;
			readonly yesLabel: string;
			readonly noLabel: string;
	  }
	| { readonly kind: "relock"; readonly label: string; readonly hint: string };

/** One read-only line under the title of a locked or withheld transaction. */
export interface LedgerEditFact {
	readonly label: string;
	readonly value: string;
}

/** The edit form's fields as they start. */
export interface LedgerEditValues {
	/** "12.50": whole dollars and cents, no sign. */
	readonly amountText: string;
	readonly note: string;
	readonly date: IsoDate;
	/** The one envelope it draws on; "" = none (or split, or income). */
	readonly envelopeId: string;
	readonly status: EntryStatus;
	readonly private: boolean;
	/** A person's id, or the household. */
	readonly ownerId: string;
}

/** What the edit dialog shows: fields or read-only facts, and which actions are offered. */
export interface LedgerEditForm {
	readonly entryId: string;
	readonly mode: LedgerEditMode;
	readonly direction: LedgerDirection;
	/** "Edit transaction: Raven Eats"; the locked one's own name; "Private transaction" when it is someone else's Private. */
	readonly title: string;
	readonly values: LedgerEditValues;
	/** The lines a locked or withheld transaction shows in place of fields (empty when it is open). */
	readonly facts: readonly LedgerEditFact[];
	/** The reason in words, in a box: why it is locked, or whose Private it is. */
	readonly banner?: {
		readonly icon: "lock" | "unlock" | "eye-off";
		readonly lead: string;
		readonly text: string;
	};
	readonly amount: { readonly editable: boolean; readonly hint: string };
	readonly note: { readonly editable: boolean; readonly hint: string; readonly maxLength: number };
	readonly day: {
		readonly editable: boolean;
		readonly min: IsoDate;
		readonly max: IsoDate;
		/** Why the day can't change (an unlocked line keeps the bank's). */
		readonly hint?: string;
	};
	readonly envelope: {
		readonly editable: boolean;
		readonly options: readonly EnvelopeOption[];
		/** Why it can't be picked: income has none, a split one is kept as it is. */
		readonly hint?: string;
	};
	readonly status: {
		readonly editable: boolean;
		readonly options: readonly { readonly value: EntryStatus; readonly label: string }[];
		readonly hint: string;
	};
	/** "Whose is it?": on an open transaction only; closed once it is Pending or Posted (MR-115). */
	readonly owner?: {
		readonly editable: boolean;
		readonly options: readonly OwnerOption[];
		readonly hint: string;
	};
	/** The Private checkbox; none when it is someone else's Private. */
	readonly private?: { readonly label: string; readonly hint: string };
	/** The admin's Unlock this line (on a locked line) or Lock it again (on an unlocked one); none for everyone else. */
	readonly lock?: LedgerLockPanel;
	/**
	 * The name a bank line has now (its note without `#tags`), set only for the admin on a line the bank made whose note is open
	 * and has a name: renaming it may offer to teach the aliases the new name (MR-202, `aliasRenameOffer`). The bank's raw line is
	 * never stored, so this is the note as reconcile kept it, not the statement text.
	 */
	readonly renameFrom?: string;
	/** The save button's words; none when there is nothing to save (withheld). */
	readonly saveLabel?: string;
	readonly closeLabel: string;
	readonly remove: {
		readonly available: boolean;
		readonly label: string;
		/** Why there is no Remove (Posted); none when it is offered, or when locked or withheld say it already. */
		readonly reason?: string;
		/** "Remove Raven Eats, -$45.00?" and what it does. */
		readonly question: string;
		readonly consequence: string;
		readonly yesLabel: string;
		readonly noLabel: string;
	};
}

const personName = (snapshot: LedgerSnapshot, id: string | undefined): string | undefined =>
	snapshot.people.find((p) => p.id === id)?.name;

const findEntry = (snapshot: LedgerSnapshot, entryId: string): ForecastEntry | undefined =>
	snapshot.ledger.entries.find((e) => e.id === entryId);

/**
 * The household's admin's name, trimmed: the first person with the admin role, the same one Partner's page and the Help pages
 * name, or "the admin" when there is none (or the name is blank).
 */
const adminName = (snapshot: LedgerSnapshot): string => {
	const name = snapshot.people.find((p) => p.role === "admin")?.name.trim();
	return name === undefined || name === "" ? ADMIN_FALLBACK_NAME : name;
};

/** Whether the person using the snapshot is the admin: the only one who unlocks (MR-140). */
const viewerIsAdmin = (snapshot: LedgerSnapshot): boolean =>
	snapshot.people.find((p) => p.id === snapshot.viewerId)?.role === "admin";

/** Whether a person may still say whose it is: once the bank has it, the card used does (MR-186). */
/** Planned or Charged, and typed by a person: a line from the bank is the card's, whatever status it was put back to. */
const ownerOpen = (status: EntryStatus, fromBank: boolean): boolean =>
	(status === "planned" || status === "charged") && !fromBank;

/** The one envelope an entry draws on, or none; an entry split across envelopes has `split`. */
function envelopeOf(entry: ForecastEntry): { readonly id: string; readonly split: boolean } {
	return {
		id: entry.parts.length === 1 ? (entry.parts.at(0)?.envelopeId ?? "") : "",
		split: entry.parts.length > 1,
	};
}

/**
 * The edit form for an entry, as `viewerId` may use it, or none when there is no such entry (a recurring occurrence that no
 * entry stands for has nothing to edit). The form says what is open, with its hints, and the words for what is not.
 */
export function ledgerEditForm(
	snapshot: LedgerSnapshot,
	entryId: string,
	now: Date,
): LedgerEditForm | undefined {
	const entry = findEntry(snapshot, entryId);
	if (entry === undefined) return undefined;
	const ctx = ledgerContext(snapshot, now);
	const facts = factsOf(snapshot, entryId);
	const viewerId = snapshot.viewerId;
	const withheld = isWithheldFrom(facts, viewerId);
	const rules = entryOf(entry, facts);
	const locked = isLocked(rules);
	const unlocked = isUnlocked(rules);
	const mode: LedgerEditMode = withheld ? "withheld" : locked ? "locked" : "open";
	const view = entryView(ctx, entry, facts, columnKeyOf(entry.date, ctx.range.rules));
	const add = ledgerAddForm(snapshot, now);
	const direction: LedgerDirection = entry.amountCents < 0 ? "out" : "in";
	const hints = add.directions.find((d) => d.value === direction);
	const { id: envelopeId, split } = envelopeOf(entry);
	const isAdmin = viewerIsAdmin(snapshot);
	// The admin fixes a locked line's envelope and note directly (MR-141); everyone else only where MR-116 opens them.
	const adminFix = mode === "locked" && isAdmin;
	const noteOpen =
		mode === "locked" && (adminFix || view.needsNote || facts.neededNote === true || isNameless(entry.note));
	const bank = facts.source === "bank";
	// The bank's amount is fixed only once it has posted (MR-115).
	const bankAmount = bank && entry.status === "posted";
	// A line whose day can't change (locked, or unlocked and still the bank's) is offered what covered its own day (MR-141).
	// Money in is offered only "No envelope" and the funds (MR-135).
	const allOptions =
		mode === "locked" || unlocked ? envelopeOptionsOn(snapshot, entry.date, now) : add.envelopeOptions;
	const dayOptions = direction === "in" ? incomeEnvelopeOptions(allOptions) : allOptions;
	const fundsOpen = direction === "in" && dayOptions.some((o) => o.value !== "");
	const envelopeOpen =
		mode === "locked" &&
		lockedEnvelopeOpen(
			facts,
			direction,
			envelopeId,
			split,
			entry.recurring !== undefined,
			adminFix,
			fundsOpen,
		);

	const values: LedgerEditValues = {
		amountText: centsText(entry.amountCents),
		note: entry.note,
		date: entry.date,
		envelopeId,
		status: entry.status,
		private: facts.privateBy !== undefined,
		ownerId: facts.ownerId ?? HOUSEHOLD,
	};

	const envelopeName = view.envelope ?? "None";
	const readOnlyFacts: LedgerEditFact[] =
		mode === "open"
			? []
			: [
					{ label: "Amount", value: view.amountText },
					{ label: "Day", value: shortDay(entry.date) },
					{
						label: "Status",
						value: mode === "locked" ? `${STATUS_WORDS[entry.status]}, locked` : STATUS_WORDS[entry.status],
					},
					{ label: "Envelope", value: envelopeName },
					...(!bank || facts.postedOn === undefined || facts.postedOn === entry.date
						? []
						: [{ label: "Bank posted it", value: shortDay(facts.postedOn) }]),
					...(mode === "locked"
						? [{ label: "From", value: bank ? "The bank" : "Typed by hand" }]
						: view.madeBy === undefined
							? view.owner === undefined
								? []
								: [{ label: "Made by", value: view.owner.name }]
							: [{ label: "Made by", value: view.madeBy.name }]),
				];

	const who = personName(snapshot, facts.privateBy) ?? "Another person";
	const banner: LedgerEditForm["banner"] =
		mode === "withheld"
			? {
					icon: "eye-off",
					lead: "Private.",
					text: `${who} hid what this transaction was. You can see the amount, the day and the envelope. Only ${who} can undo it.`,
				}
			: mode === "locked"
				? {
						icon: "lock",
						lead: "Locked.",
						text: adminFix
							? `The bank confirmed it as posted, so its ${fixedWords(true, envelopeOpen)} can't change and it can't be removed. ` +
								(envelopeOpen ? ADMIN_FIX_WORDS : ADMIN_FIX_NOTE_WORDS) +
								` ${UNLOCK_WORDS_ADMIN} Private is always available.`
							: `The bank confirmed it as posted, so the ${fixedWords(noteOpen, envelopeOpen)} can't change and it can't be removed.` +
								(noteOpen ? " The note stays open because it needed one, in case you get it wrong." : "") +
								(envelopeOpen ? ENVELOPE_OPEN_WORDS : "") +
								` ${unlockWordsFor(adminName(snapshot))} Private is always available.`,
					}
				: unlocked
					? {
							icon: "unlock",
							lead: "Unlocked.",
							text:
								"The bank confirmed this line, then the admin unlocked it. It is still the bank's line, so its amount and day stay. The next bank check locks it again if it still sees this line; an older one stays unlocked until it is locked again here." +
								(isAdmin ? ` ${RELOCK_LABEL} below puts the lock back now.` : ""),
						}
					: undefined;

	const removable = mode === "open" && canRemoveStatus(entry.status);
	const name = view.name;
	const lock: LedgerLockPanel | undefined =
		!isAdmin || mode === "withheld"
			? undefined
			: mode === "locked"
				? {
						kind: "unlock",
						label: UNLOCK_LABEL,
						question: UNLOCK_QUESTION,
						consequence:
							`${name}, ${view.amountText}, opens for editing: its note, envelope, status and Private. ` +
							"Its amount and day stay the bank's, and the day stops counting as posted and locked. " +
							"The next bank check locks it again if it still sees this line; an older line stays unlocked until you lock it again here. The audit log records who unlocked it.",
						yesLabel: UNLOCK_YES,
						noLabel: UNLOCK_NO,
					}
				: unlocked
					? { kind: "relock", label: RELOCK_LABEL, hint: RELOCK_HINT }
					: undefined;
	return {
		entryId,
		mode,
		direction,
		title: mode === "open" ? `${EDIT_TITLE}: ${name}` : mode === "withheld" ? PRIVATE_DESCRIPTION : name,
		values,
		facts: readOnlyFacts,
		...(banner === undefined ? {} : { banner }),
		amount: {
			editable: mode === "open" && !bankAmount && !split && !unlocked,
			hint: unlocked
				? UNLOCKED_AMOUNT_HINT
				: bankAmount
					? BANK_AMOUNT_HINT
					: split
						? SPLIT_HINT
						: bank
							? BANK_UNPOSTED_AMOUNT_HINT
							: (hints?.amountHint ?? ""),
		},
		note: {
			editable: mode === "open" || noteOpen,
			hint:
				mode === "locked"
					? view.needsNote || isNameless(entry.note)
						? NEEDS_NOTE_HINT
						: adminFix
							? ADMIN_NOTE_HINT
							: FIX_NOTE_HINT
					: view.recurring
						? RECURRING_NOTE_HINT
						: (hints?.noteHint ?? ""),
			maxLength: add.noteMaxLength,
		},
		day: {
			editable: mode === "open" && !unlocked,
			min: add.pickDay.min,
			max: add.pickDay.max,
			...(unlocked ? { hint: UNLOCKED_DAY_HINT } : {}),
		},
		envelope: {
			editable: (mode === "open" && (direction === "out" || fundsOpen) && !split) || envelopeOpen,
			options: withCurrent(dayOptions, envelopeId, view.envelope),
			...(direction === "in"
				? { hint: fundsOpen && !split ? INCOME_ENVELOPE_HINT : INCOME_NO_ENVELOPE }
				: split
					? { hint: SPLIT_HINT }
					: envelopeOpen
						? { hint: adminFix ? ADMIN_ENVELOPE_HINT : ENVELOPE_OPEN_HINT }
						: {}),
		},
		status: {
			editable: mode === "open",
			// Posted is the bank's to set: it is listed only on a line that already is Posted (an old hand-set one).
			options: STATUS_OPTIONS.filter((o) => o.value !== "posted" || entry.status === "posted"),
			hint: unlocked
				? UNLOCKED_STATUS_HINT
				: STATUS_HINT + (entry.status === "pending" && bank ? PENDING_BANK_HINT : ""),
		},
		...(mode === "open"
			? {
					owner: {
						editable: ownerOpen(entry.status, bank),
						options: withCurrentOwner(ownerOptions(snapshot), values.ownerId),
						hint: ownerOpen(entry.status, bank) ? OWNER_HINT : OWNER_CARD_DECIDES,
					},
				}
			: {}),
		...(lock === undefined ? {} : { lock }),
		...(isAdmin &&
		bank &&
		mode !== "withheld" &&
		(mode === "open" || noteOpen) &&
		stripNoteTags(entry.note) !== ""
			? { renameFrom: stripNoteTags(entry.note) }
			: {}),
		...(mode === "withheld" ? {} : { private: { label: add.private.label, hint: add.private.hint } }),
		...(mode === "withheld" ? {} : { saveLabel: mode === "locked" ? EDIT_SAVE_LOCKED : EDIT_SAVE }),
		closeLabel: EDIT_CLOSE,
		remove: {
			available: removable,
			label: REMOVE_LABEL,
			...(mode === "open" && !removable ? { reason: REMOVE_NOT_OFFERED } : {}),
			question: `Remove ${name}, ${view.amountText}?`,
			consequence:
				`It leaves the balance${direction === "out" ? " and its envelope" : ""}, and it is deleted for good. ` +
				"You can undo this right after, but not later." +
				(bank && entry.status !== "posted"
					? facts.postedOn === undefined
						? REMOVE_BANK_WORDS
						: REMOVE_POSTED_AGAIN_WORDS
					: entry.status === "pending"
						? REMOVE_PENDING_WORDS
						: "") +
				(view.recurring ? " The recurring item stays, so this day shows it as planned again." : ""),
			yesLabel: REMOVE_YES,
			noLabel: REMOVE_NO,
		},
	};
}

/** The options, with the line's own owner kept on the list when it is someone who can't be picked (a child, say). */
const withCurrentOwner = (options: readonly OwnerOption[], ownerId: string): readonly OwnerOption[] =>
	options.some((o) => o.value === ownerId)
		? options
		: [...options, { value: ownerId, label: "Someone else" }];

/** "in Groceries": the envelope a locked line was just given (its option's label). */
function envelopeLabel(options: readonly EnvelopeOption[], parts: readonly EnvelopePart[]): string {
	const id = parts.at(0)?.envelopeId;
	if (id === undefined) return "no envelope";
	if (parts.length > 1) return `split across ${String(parts.length)} envelopes`;
	return `in ${options.find((o) => o.value === id)?.label ?? "an envelope"}`;
}

/**
 * The envelope parts a note's tags give when they split the charge across two or more envelopes ("#bfund #xmas:30": the tag with
 * an amount takes that, a bare one takes the rest). Fewer than two parts, tags that don't work out or, on money in, a part that
 * isn't a fund give none: a single tag has to agree with the envelope picked, and a bad one is reported by the usual checks.
 */
function splitOfNote(
	snapshot: LedgerSnapshot,
	note: string,
	cents: number,
	direction: LedgerDirection,
): readonly EnvelopePart[] {
	const tags = readNoteTags(note, cents, snapshot.tagVocabulary);
	const parts = tags.envelopeParts ?? []; // none when the tags have problems
	// A `#none` part has no envelope, so it is not among the parts: what it takes is simply in no envelope (as in the add form).
	if (parts.length < 2) return [];
	// Money in takes only funds (MR-135): a split with any other envelope in it is ignored, as the add form does.
	const funds = new Set(snapshot.ledger.envelopes.filter((e) => e.kind === "fund").map((e) => e.id));
	return direction === "in" && !parts.every((p) => funds.has(p.envelopeId)) ? [] : parts;
}

/** What the banner says is still open on a locked line with no envelope: an envelope is a label, never money. */
const ENVELOPE_OPEN_WORDS = " The envelope stays open: it only labels the spending, it does not move money.";
const ENVELOPE_OPEN_HINT = "The bank confirmed it, but you can still say which envelope it was for.";
const ADMIN_ENVELOPE_HINT =
	"Lists the envelopes that covered this day. Changing it only relabels the spending: no balance or day changes.";
const ADMIN_NOTE_HINT =
	"Fix the words if they are wrong. A #tag in the note has to agree with the envelope. Tags with amounts split the charge: #bfund #xmas:30.";

/** The words for what a locked entry fixes: "amount, day, envelope, status and note", less what stays open. */
function fixedWords(noteOpen: boolean, envelopeOpen: boolean): string {
	const fixed = [
		"amount",
		"day",
		...(envelopeOpen ? [] : ["envelope"]),
		"status",
		...(noteOpen ? [] : ["note"]),
	];
	return `${fixed.slice(0, -1).join(", ")} and ${fixed.at(-1) ?? ""}`;
}

/** A line with no name: its note is empty (a typed line the bank confirmed, or a bank line from before the pull flagged these). */
function isNameless(note: string): boolean {
	return note.trim() === "";
}

/**
 * Whether a locked entry's envelope can still be picked: a line (bank or typed) that has none, or one whose line "needed
 * filling in" (`neededNote`, set by a nameless pull add, a note that needed one, a nameless line named here, or an envelope
 * given here, so it can be fixed again like a note), that is money out, not split, not a money movement and not a recurring item's typed line. An envelope is a label on spending the
 * bank already took, so it moves no balance and no day (it does change what that envelope shows spent).
 */
function lockedEnvelopeOpen(
	facts: LedgerEntryFacts,
	direction: LedgerDirection,
	envelopeId: string,
	split: boolean,
	recurring: boolean,
	admin = false,
	fundsOpen = false,
): boolean {
	// A typed line that stands for a recurring item (a set-aside, a bill) has no envelope on purpose; only a bank line's
	// own flags can open it, so such a line is never offered one by its lock alone.
	if (recurring && facts.source !== "bank" && facts.neededNote !== true) return false;
	// The admin fixes any money-out line's envelope (MR-141); a member only one that has none or needed filling in (MR-116).
	// Money in takes only a fund (a payback, MR-135), a transfer from savings included.
	return (
		(direction === "out" ? facts.movement !== true : fundsOpen) &&
		!split &&
		(admin || envelopeId === "" || facts.neededNote === true)
	);
}

/** The envelope options, with the entry's own envelope added when it isn't one the viewer could pick today. */
function withCurrent(
	options: readonly EnvelopeOption[],
	envelopeId: string,
	name: string | undefined,
): readonly EnvelopeOption[] {
	if (envelopeId === "" || options.some((o) => o.value === envelopeId)) return options;
	return [...options, { value: envelopeId, label: name ?? "Private" }];
}

// ---------------------------------------------------------------------------------------------------------------
// What an edit writes

/** Everything an edit, a Private change or an Undo may change on one entry. */
export interface LedgerEntryWrite {
	readonly entryId: string;
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly note: string;
	readonly status: EntryStatus;
	readonly parts: readonly EnvelopePart[];
	/** The bank confirmed it. A hand edit never sets this: a hand-set Posted is stored unconfirmed ("Awaiting the bank"). */
	readonly confirmed: boolean;
	/** An admin unlocked it and it is still Posted, unconfirmed (MR-140). Cleared by moving it off Posted, and by locking it again. */
	readonly unlocked: boolean;
	/** The person who ticked Private; none = not private. */
	readonly privateBy?: string;
	/** The entry needed a note once: its note stays open after it locks. */
	readonly neededNote: boolean;
	/** Whose it is now; none = the owner is left as it is. */
	readonly ownerId?: string;
}

/** An entry and its facts: what a store holds for one transaction, and what Undo puts back. */
export interface LedgerEntryState {
	readonly entry: ForecastEntry;
	readonly facts: LedgerEntryFacts;
}

/** The state of one entry in a snapshot, or none when there is no such entry. */
export function ledgerEntryState(snapshot: LedgerSnapshot, entryId: string): LedgerEntryState | undefined {
	const entry = findEntry(snapshot, entryId);
	return entry === undefined ? undefined : { entry, facts: factsOf(snapshot, entryId) };
}

/** The entry and facts after a write: the same code the mock and the Worker apply, so they can't differ. */
export function applyLedgerWrite(state: LedgerEntryState, write: LedgerEntryWrite): LedgerEntryState {
	// Every fact an edit doesn't write is kept; Private and "needed a note" are rewritten from the write.
	const { entryId, source, previousAmountCents, createdBy, postedOn } = state.facts;
	// The household is no owner at all in the facts.
	const owner = write.ownerId ?? state.facts.ownerId;
	const ownerId = owner === HOUSEHOLD ? undefined : owner;
	return {
		entry: {
			...state.entry,
			date: write.date,
			amountCents: write.amountCents,
			note: write.note,
			status: write.status,
			parts: write.parts,
		},
		facts: {
			entryId,
			source,
			...(previousAmountCents === undefined ? {} : { previousAmountCents }),
			...(ownerId === undefined ? {} : { ownerId }),
			...(createdBy === undefined ? {} : { createdBy }),
			...(postedOn === undefined ? {} : { postedOn }),
			confirmed: write.confirmed,
			...(write.unlocked ? { unlocked: true } : {}),
			...(write.privateBy === undefined ? {} : { privateBy: write.privateBy }),
			...(write.neededNote ? { neededNote: true } : {}),
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Checks

/** What the person typed on the edit form of an open transaction. */
export interface LedgerEditRequest {
	readonly entryId: string;
	readonly amountText: string;
	readonly note: string;
	/** `YYYY-MM-DD` text, checked here. */
	readonly date: string;
	/** The picked envelope; "" or none = no envelope. Income has none. */
	readonly envelopeId?: string;
	readonly status: EntryStatus;
	readonly private: boolean;
	/** Whose it is, when picked; none or the same as now = left as it is. */
	readonly ownerId?: string;
}

/** What the person typed on a locked transaction: the Private box, its note when that is open, and its envelope when that is open. */
export interface LedgerPrivateRequest {
	readonly entryId: string;
	readonly private: boolean;
	/** Only on a transaction whose note is open; none = leave it. */
	readonly note?: string;
	/** Only on a locked bank line whose envelope is open; none = leave it. Picking one never moves money. */
	readonly envelopeId?: string;
}

/** What a locked transaction says when its envelope can't change. */
export const ENVELOPE_LOCKED = "The envelope can't change on this locked transaction.";
/** What the Private save says when the envelope isn't one the person can pick. */
export const ENVELOPE_NOT_AVAILABLE = "That envelope isn't available. Pick one from the list.";

/** The write for an edit, with its confirmation and Undo words. */
export interface LedgerEditPlan {
	readonly write: LedgerEntryWrite;
	/** After the write: "Saved. Gloom Coffee, -$6.40, Charged. Moved to Fri Dec 4." */
	readonly confirmation: string;
	/** What Undo says once it has put the entry back: "Undone. Gloom Coffee is back as it was." */
	readonly undone: string;
	/** What Undo's button names: "Undo editing Gloom Coffee". */
	readonly undoName: string;
}

/** A checked edit, or field problems, or a refusal of the whole edit. */
export type LedgerEditResult =
	| { readonly ok: true; readonly plan: LedgerEditPlan }
	| {
			readonly ok: false;
			readonly kind: "fields";
			/** Each on its own field, in the form's order: amount, note, day, envelope. */
			readonly problems: readonly AddProblem[];
			/** Focus goes here. */
			readonly firstField: AddField;
			/** "Nothing was saved. Fix the 2 marked fields and try again." */
			readonly summary: string;
	  }
	| { readonly ok: false; readonly kind: "refused"; readonly message: string };

const refused = (
	message: string,
): { readonly ok: false; readonly kind: "refused"; readonly message: string } => ({
	ok: false,
	kind: "refused",
	message,
});

const fieldsFailed = (problems: readonly AddProblem[]): Extract<LedgerEditResult, { kind: "fields" }> => {
	const fields = new Set(problems.map((p) => p.field));
	return {
		ok: false,
		kind: "fields",
		problems,
		firstField: problems.at(0)?.field ?? "amount",
		summary: `Nothing was saved. Fix the ${String(fields.size)} marked ${fields.size === 1 ? "field" : "fields"} and try again.`,
	};
};

/** Why a Private transaction of someone else's can't be opened. */
const privateWords = (snapshot: LedgerSnapshot, facts: LedgerEntryFacts): string => {
	const who = personName(snapshot, facts.privateBy) ?? "the person who made it";
	return `That one is Private. Only ${who} can change it.`;
};

/** The Private tick as it will be stored: ticked by the person editing, kept by the one who ticked it, or cleared by them. */
function privateByAfter(facts: LedgerEntryFacts, viewerId: string, ticked: boolean): string | undefined {
	if (!ticked) return undefined;
	return facts.privateBy ?? viewerId;
}

/**
 * Checks one edit of an open transaction and plans its write (MR-115). The field checks are the add form's (an amount of
 * whole cents above zero and under the cap, a note, a day from 28 days back to 120 ahead, an envelope that covers the day,
 * tags that agree), and a day that is posted and locked takes nothing moved onto it. The status is Planned, Charged or Pending: a
 * hand move goes through `changeStatus`, which refuses Posted (only the bank posts a line). A locked or someone else's Private
 * transaction is refused (a locked one has {@link ledgerPrivateCheck}).
 */
export function ledgerEditCheck(
	snapshot: LedgerSnapshot,
	request: LedgerEditRequest,
	now: Date,
): LedgerEditResult {
	const entry = findEntry(snapshot, request.entryId);
	if (entry === undefined) return refused(NOT_THERE);
	const facts = factsOf(snapshot, request.entryId);
	const viewerId = snapshot.viewerId;
	if (!canChangePrivate(facts, viewerId)) return refused(privateWords(snapshot, facts));
	const rules = entryOf(entry, facts);
	if (isLocked(rules)) {
		return refused(
			"That one is locked: the bank confirmed it. Only Private, and a note that was needed, can change.",
		);
	}
	// An unlocked line is still the bank's (MR-140): its amount is kept like a bank line's, and its day is not moved.
	const unlocked = isUnlocked(rules);
	if (unlocked && request.date !== entry.date)
		return fieldsFailed([{ field: "day", message: UNLOCKED_DAY_REFUSED }]);
	const direction: LedgerDirection = entry.amountCents < 0 ? "out" : "in";
	const { id: currentEnvelope, split } = envelopeOf(entry);
	const ctx = ledgerContext(snapshot, now);
	// A posted bank amount and a split are kept as they are; everything else is the person's to change.
	const keepAmount = (facts.source === "bank" && entry.status === "posted") || split || unlocked;
	const pickable = (
		direction === "in" ? incomeEnvelopeOptions(ctx.home.envelopeOptions) : ctx.home.envelopeOptions
	).some((o) => o.value === currentEnvelope);
	const keepEnvelope =
		split || (currentEnvelope !== "" && request.envelopeId === currentEnvelope && !pickable);
	// Tags that split the charge across envelopes win over the envelope the line already has (what the alias gave it); an envelope
	// the person picked now still has to agree with the tags.
	const typedAmount = keepAmount ? undefined : parseAmountText(request.amountText);
	const splitCents =
		typedAmount !== undefined && !("problem" in typedAmount)
			? typedAmount.cents
			: Math.abs(entry.amountCents);
	const retag =
		!sameTagList(request.note, entry.note) &&
		(request.envelopeId ?? "") === currentEnvelope &&
		splitOfNote(snapshot, request.note, splitCents, direction).length > 0;
	const checked = checkLedgerFields(
		snapshot,
		{
			direction,
			amount: keepAmount ? { cents: Math.abs(entry.amountCents) } : { text: request.amountText },
			note: request.note,
			date: request.date,
			...(!keepEnvelope && !retag && request.envelopeId !== undefined
				? { envelopeId: request.envelopeId }
				: {}),
			unchangedCents: Math.abs(entry.amountCents),
			// An unlocked line keeps its day (checked above), so an old one is not refused as too far back.
			...(unlocked ? { unchangedDay: entry.date, envelopeOnDay: true } : {}),
		},
		now,
		"moved",
	);
	if (!checked.ok) return fieldsFailed(checked.problems);
	const drafted = checked.plan.entry;
	const ownerNow = facts.ownerId ?? HOUSEHOLD;
	const newOwner = request.ownerId === ownerNow ? undefined : request.ownerId;
	if (newOwner !== undefined) {
		if (!ownerOpen(entry.status, facts.source === "bank")) return refused(OWNER_CARD_DECIDES);
		const problem = ownerProblem(snapshot, newOwner, request.note, Math.abs(drafted.amountCents));
		if (problem === OWNER_UNKNOWN) return refused(problem);
		if (problem !== undefined) return fieldsFailed([{ field: "note", message: problem }]);
	}
	// A status change is a hand move: it is refused for a locked entry (already handled) and never confirms.
	let after: Entry = rules;
	if (request.status !== entry.status) {
		const moved = changeStatus(rules, request.status, "hand");
		if (!moved.ok) return refused(moved.reason);
		after = moved.entry;
	}
	const confirmed = after.confirmed;
	// A split line keeps its parts, unless its note's tags now split the charge another way.
	const parts: readonly EnvelopePart[] =
		(split || keepEnvelope) && !retag
			? entry.parts.map((p) => ({ ...p, cents: split ? p.cents : Math.abs(drafted.amountCents) }))
			: drafted.parts;
	const privateBy = privateByAfter(facts, viewerId, request.private);
	const write: LedgerEntryWrite = {
		entryId: request.entryId,
		date: drafted.date,
		amountCents: keepAmount ? entry.amountCents : drafted.amountCents,
		note: drafted.note,
		status: request.status,
		parts,
		confirmed,
		unlocked: after.unlocked === true,
		...(privateBy === undefined ? {} : { privateBy }),
		...(newOwner === undefined ? {} : { ownerId: newOwner }),
		neededNote: facts.neededNote === true || needsPaymentNote(entry.note),
	};
	const status = STATUS_WORDS[write.status];
	const whose =
		newOwner === undefined
			? ""
			: ` It is ${newOwner === HOUSEHOLD ? "the household" : (personName(snapshot, newOwner) ?? "someone else")}'s now.`;
	const moved = write.date === entry.date ? "" : ` Moved to ${shortDay(write.date)}.`;
	const awaiting =
		write.status === "posted" && !write.confirmed
			? write.unlocked
				? " It stays unlocked until a bank check sees it again, or until it is locked again."
				: " It locks once the bank confirms it."
			: "";
	return {
		ok: true,
		plan: {
			write,
			confirmation: `Saved. ${write.note}, ${signed(write.amountCents)}, ${status}.${moved}${whose}${awaiting}`,
			undone: undoneWords(entry.note),
			undoName: `Undo editing ${entry.note}`,
		},
	};
}

/** What Undo says once an entry is back as it was. */
export const undoneWords = (name: string): string => `Undone. ${name} is back as it was.`;

/** What the admin's save says when a note's #tag and the envelope on a locked line differ. */
export const TAG_ENVELOPE_MISMATCH =
	"The note's #tag and the envelope you picked don't match. Change one of them so they agree.";
/** What the admin's save says when the note would change a locked line's owner tag. */
export const OWNER_TAG_LOCKED = "A locked transaction's owner tag can't change. Keep it as it is.";

const sameTagList = (a: string, b: string): boolean => {
	const list = (note: string): string =>
		noteTags(note)
			.map((t) => t.text)
			.sort()
			.join(" ");
	return list(a) === list(b);
};

/**
 * Checks the Private tick, and the note and envelope of a locked transaction, and plans the write (MR-116, MR-141). Anyone may
 * tick Private; only the person who ticked it may untick it.
 *
 * - **The note** is open to a member only on a locked entry that needed one or has no name (it stays open after it is filled in);
 *   it can't be blank, can't still say nothing (a bare Venmo), can't pass the length and can't add or drop a #tag. **The admin**
 *   can fix the note of any locked line (same blank, length and bare-Venmo rules), and may change its #tags when they still
 *   agree with the envelope and keep the same owner tag.
 * - **The envelope** is open to a member only on a locked line (not a recurring item's typed one) that is money out, not split,
 *   and has none (or was given one here); **the admin** can change it on any such line, and set it back to none. The list is the
 *   envelopes that covered the line's own day, closed ones included (MR-141). It is a label on spending the bank already took,
 *   so no balance or day changes.
 *
 * Nothing else on the entry changes: the amount, day, status and lock are the bank's.
 */
export function ledgerPrivateCheck(
	snapshot: LedgerSnapshot,
	request: LedgerPrivateRequest,
	now: Date,
): LedgerEditResult {
	const entry = findEntry(snapshot, request.entryId);
	if (entry === undefined) return refused(NOT_THERE);
	const facts = factsOf(snapshot, request.entryId);
	const viewerId = snapshot.viewerId;
	if (!canChangePrivate(facts, viewerId)) return refused(privateWords(snapshot, facts));
	const locked = isLocked(entryOf(entry, facts));
	const adminFix = locked && viewerIsAdmin(snapshot);
	const wasNeeded = needsPaymentNote(entry.note);
	const wasNameless = locked && isNameless(entry.note);
	const noteOpen = locked && (adminFix || wasNeeded || wasNameless || facts.neededNote === true);
	let note = entry.note;
	if (request.note !== undefined) {
		const typed = request.note.replace(/\s+/g, " ").trim();
		if (typed !== entry.note) {
			if (!noteOpen) {
				return refused(
					locked
						? "The note can't change on a locked transaction, because it didn't need one."
						: "Use Save changes on the edit form to change the note.",
				);
			}
			const problems: AddProblem[] = [];
			if (typed === "")
				problems.push({ field: "note", message: "Add a short note first, so you know what it was." });
			else if (typed.length > NOTE_MAX_LENGTH) {
				problems.push({
					field: "note",
					message: `Keep the note under ${String(NOTE_MAX_LENGTH)} characters.`,
				});
			} else if (needsPaymentNote(typed)) problems.push({ field: "note", message: STILL_NEEDS_NOTE });
			else if (!adminFix && !sameTagList(typed, entry.note)) {
				problems.push({
					field: "note",
					message: "A locked transaction's #tags can't change. Keep the tags as they are.",
				});
			}
			if (problems.length > 0) return fieldsFailed(problems);
			note = typed;
		}
	}
	let parts = entry.parts;
	let envelopeChanged = false;
	const current = envelopeOf(entry);
	const direction: LedgerDirection = entry.amountCents < 0 ? "out" : "in";
	const dayOptions = envelopeOptionsOn(snapshot, entry.date, now);
	const options = direction === "in" ? incomeEnvelopeOptions(dayOptions) : dayOptions;
	const fundsOpen = direction === "in" && options.some((o) => o.value !== "");
	// What a member could do alone (MR-116): decides whether this save marks the line as one that needed filling in.
	const openToMember = lockedEnvelopeOpen(
		facts,
		direction,
		current.id,
		current.split,
		entry.recurring !== undefined,
		false,
		fundsOpen,
	);
	if (request.envelopeId !== undefined && request.envelopeId !== current.id) {
		if (!locked) return refused("Use Save changes on the edit form to change the envelope.");
		if (
			!lockedEnvelopeOpen(
				facts,
				direction,
				current.id,
				current.split,
				entry.recurring !== undefined,
				adminFix,
				fundsOpen,
			)
		)
			return refused(ENVELOPE_LOCKED);
		if ((request.envelopeId === "" && !adminFix) || !options.some((o) => o.value === request.envelopeId)) {
			return fieldsFailed([{ field: "envelope", message: ENVELOPE_NOT_AVAILABLE }]);
		}
		parts =
			request.envelopeId === ""
				? []
				: [{ envelopeId: request.envelopeId, cents: Math.abs(entry.amountCents) }];
		envelopeChanged = true;
	}
	// Tags that split the charge across two or more envelopes ("#bfund #xmas:30") set the parts, when the envelope itself wasn't
	// changed in this save. Every part has to be an envelope that covered the line's day, and the line has to take an envelope.
	let splitByTags = false;
	if (adminFix && !envelopeChanged && !sameTagList(note, entry.note)) {
		const typed = splitOfNote(snapshot, note, Math.abs(entry.amountCents), direction);
		if (typed.length > 0) {
			if (
				!lockedEnvelopeOpen(
					facts,
					direction,
					current.id,
					false,
					entry.recurring !== undefined,
					true,
					fundsOpen,
				)
			)
				return refused(ENVELOPE_LOCKED);
			if (!typed.every((p) => options.some((o) => o.value === p.envelopeId)))
				return fieldsFailed([{ field: "note", message: ENVELOPE_NOT_AVAILABLE }]);
			parts = typed;
			envelopeChanged = true;
			splitByTags = true;
		}
	}
	// The admin may change a #tag, but the tags still have to say what the line says (MR-141).
	if (adminFix && (envelopeChanged || !sameTagList(note, entry.note))) {
		const now0 = readNoteTags(entry.note, Math.abs(entry.amountCents), snapshot.tagVocabulary);
		const tags = readNoteTags(note, Math.abs(entry.amountCents), snapshot.tagVocabulary);
		const tagProblems = [...tags.splitProblems, ...tags.ownerProblems].map((p) => `The note's tags: ${p}.`);
		if (tagProblems.length > 0) {
			return fieldsFailed(tagProblems.map((message) => ({ field: "note" as const, message })));
		}
		if (tags.owner !== now0.owner) return fieldsFailed([{ field: "note", message: OWNER_TAG_LOCKED }]);
		const finalId = parts.at(0)?.envelopeId;
		const typedParts = tags.envelopeParts;
		if (
			!splitByTags &&
			typedParts !== undefined &&
			!(typedParts.length === 1 && typedParts.at(0)?.envelopeId === finalId)
		) {
			return fieldsFailed([{ field: envelopeChanged ? "envelope" : "note", message: TAG_ENVELOPE_MISMATCH }]);
		}
	}
	const privateBy = privateByAfter(facts, viewerId, request.private);
	const write: LedgerEntryWrite = {
		entryId: request.entryId,
		date: entry.date,
		amountCents: entry.amountCents,
		note,
		status: entry.status,
		parts,
		confirmed: facts.confirmed,
		unlocked: facts.unlocked === true,
		...(privateBy === undefined ? {} : { privateBy }),
		// A bank line a member could fill in stays fixable afterwards, like a note that needed one; the admin's own fix of a line
		// that never needed it does not open it to everyone.
		neededNote:
			facts.neededNote === true ||
			wasNeeded ||
			wasNameless ||
			(envelopeChanged && (!adminFix || openToMember)),
	};
	return {
		ok: true,
		plan: {
			write,
			confirmation:
				`Saved. ${note}${privateBy === undefined ? "" : ", private"}${envelopeChanged ? `, ${envelopeLabel(options, parts)}` : ""}.` +
				(wasNeeded && !needsPaymentNote(note) ? " It no longer needs a note." : ""),
			undone: undoneWords(entry.note),
			undoName: `Undo saving ${entry.note}`,
		},
	};
}

/** Why a line can't be fixed in bulk, in the words the results list shows next to it (MR-180). */
export const BULK_REASONS = {
	notAdmin: "Only the admin can fix envelopes here.",
	notLocked: "Not locked yet. Change it on the Ledger.",
	unlocked: "It is unlocked. Lock it again, or change it on the Ledger.",
	moneyIn: "Money in can only go to a fund, on the Ledger.",
	movement: "A money movement has no envelope.",
	split: "It is split across envelopes. Change it on the Ledger.",
	recurring: "A recurring item's line has no envelope on purpose.",
} as const;

/** Whether one line can have its envelope fixed in bulk, and the envelopes that covered its day when it can. */
export type LockedEnvelopeFix =
	| { readonly ok: true; readonly envelopeIds: readonly string[] }
	| { readonly ok: false; readonly reason: string };

/**
 * Whether the admin can put one locked line in another envelope without the edit form (MR-141, MR-180), and which envelopes
 * covered its own day (closed ones too, never an archived one: `envelopeOptionsOn`). The same rule as the edit form's open
 * envelope: a locked (Posted and confirmed) line that is money out, not split, not a money movement and not a recurring
 * item's typed line. `""` in the list is "No envelope".
 */
export function lockedEnvelopeFix(snapshot: LedgerSnapshot, entryId: string, now: Date): LockedEnvelopeFix {
	const entry = findEntry(snapshot, entryId);
	if (entry === undefined) return { ok: false, reason: NOT_THERE };
	if (!viewerIsAdmin(snapshot)) return { ok: false, reason: BULK_REASONS.notAdmin };
	const facts = factsOf(snapshot, entryId);
	const rules = entryOf(entry, facts);
	if (!isLocked(rules)) {
		return { ok: false, reason: isUnlocked(rules) ? BULK_REASONS.unlocked : BULK_REASONS.notLocked };
	}
	const direction: LedgerDirection = entry.amountCents < 0 ? "out" : "in";
	if (direction === "in") return { ok: false, reason: BULK_REASONS.moneyIn };
	if (facts.movement === true) return { ok: false, reason: BULK_REASONS.movement };
	const { id, split } = envelopeOf(entry);
	if (split) return { ok: false, reason: BULK_REASONS.split };
	if (!lockedEnvelopeOpen(facts, direction, id, split, entry.recurring !== undefined, true)) {
		return { ok: false, reason: BULK_REASONS.recurring };
	}
	return { ok: true, envelopeIds: envelopeOptionsOn(snapshot, entry.date, now).map((o) => o.value) };
}

// ---------------------------------------------------------------------------------------------------------------
// Remove

/** The removal to carry out, with its words. */
export interface LedgerRemovePlan {
	readonly entryId: string;
	/** "Removed. Gloom Coffee is out of the balance. It is deleted for good." */
	readonly confirmation: string;
	/** What Undo's button names: "Undo removing Gloom Coffee". */
	readonly undoName: string;
	/** What Undo says once it has put the transaction back. */
	readonly undone: string;
}

/** A removal to carry out, or why not. */
export type LedgerRemoveResult =
	{ readonly ok: true; readonly plan: LedgerRemovePlan } | { readonly ok: false; readonly message: string };

/** What a remove refuses on a locked transaction. */
export const REMOVE_LOCKED = "That one is locked: the bank confirmed it, so it can't be removed.";

/**
 * Checks a remove (MR-117): anything not Posted, never a bank-confirmed Posted one, never someone else's Private one.
 * A Posted transaction says to set it back to Charged first.
 */
export function ledgerRemoveCheck(snapshot: LedgerSnapshot, entryId: string): LedgerRemoveResult {
	const entry = findEntry(snapshot, entryId);
	if (entry === undefined) return { ok: false, message: NOT_THERE };
	const facts = factsOf(snapshot, entryId);
	if (!canChangePrivate(facts, snapshot.viewerId))
		return { ok: false, message: privateWords(snapshot, facts) };
	if (isLocked(entryOf(entry, facts))) return { ok: false, message: REMOVE_LOCKED };
	if (!canRemoveStatus(entry.status)) return { ok: false, message: REMOVE_NOT_OFFERED };
	return {
		ok: true,
		plan: {
			entryId,
			confirmation: `Removed. ${entry.note} is out of the balance. It is deleted for good.`,
			undoName: `Undo removing ${entry.note}`,
			undone: `Undone. ${entry.note} is back.`,
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------
// Unlock and lock again (MR-140)

/** An admin's unlock or lock-again (MR-140). */
export interface LedgerLockPlan {
	readonly kind: "unlock" | "relock";
	/** The whole entry as it is after: only `confirmed` and `unlocked` differ from what is stored, nothing else is touched. */
	readonly write: LedgerEntryWrite;
	/** After the write: "Unlocked. Hemlock & Co., -$45.00 is open to edit. ..." */
	readonly confirmation: string;
}

/** A lock change to write, or why not. */
export type LedgerLockResult =
	{ readonly ok: true; readonly plan: LedgerLockPlan } | { readonly ok: false; readonly message: string };

/** What an unlock says when the line isn't locked: it never was, or it is open already. */
export const NOT_LOCKED = "That line isn't locked, so there is nothing to unlock.";
/** Refuses a second unlock. */
export const ALREADY_UNLOCKED = "That line is already unlocked.";
/** What a lock again says when the line isn't one the admin unlocked. */
export const NOT_UNLOCKED = "That line isn't unlocked, so there is nothing to lock again.";

/** The write that changes only the lock: everything else of the entry is kept exactly. */
function lockWrite(entry: ForecastEntry, facts: LedgerEntryFacts, next: Entry): LedgerEntryWrite {
	return {
		entryId: entry.id,
		date: entry.date,
		amountCents: entry.amountCents,
		note: entry.note,
		status: next.status,
		parts: entry.parts,
		confirmed: next.confirmed,
		unlocked: next.unlocked === true,
		...(facts.privateBy === undefined ? {} : { privateBy: facts.privateBy }),
		neededNote: facts.neededNote === true,
	};
}

/** The shared front of both checks: only the admin, only a real line, never one whose description is another person's Private. */
function lockGate(
	snapshot: LedgerSnapshot,
	entryId: string,
):
	| { readonly ok: true; readonly entry: ForecastEntry; readonly facts: LedgerEntryFacts }
	| { readonly ok: false; readonly message: string } {
	if (!viewerIsAdmin(snapshot)) {
		return { ok: false, message: onlyAdminWords(adminName(snapshot)) };
	}
	const entry = findEntry(snapshot, entryId);
	if (entry === undefined) return { ok: false, message: NOT_THERE };
	const facts = factsOf(snapshot, entryId);
	if (!canChangePrivate(facts, snapshot.viewerId))
		return { ok: false, message: privateWords(snapshot, facts) };
	return { ok: true, entry, facts };
}

/**
 * Checks an unlock of one line and plans its write (MR-140). Only the admin; only a locked line (Posted and confirmed). Nothing
 * but the lock changes: the line keeps its status (Posted), amount, day, note, envelope, owner, who made it, the day the bank
 * posted it and its source, so it is still the bank's line and a later reconcile finds it where it sits (no second line, no
 * move). It is marked unlocked: open to edit, and locked again by the next bank check that matches it (or by the admin).
 */
export function ledgerUnlockCheck(snapshot: LedgerSnapshot, entryId: string): LedgerLockResult {
	const gate = lockGate(snapshot, entryId);
	if (!gate.ok) return gate;
	const { entry, facts } = gate;
	const rules = entryOf(entry, facts);
	if (isUnlocked(rules)) return { ok: false, message: ALREADY_UNLOCKED };
	const next = unlockEntry(rules);
	if (!next.ok) return { ok: false, message: NOT_LOCKED };
	return {
		ok: true,
		plan: {
			kind: "unlock",
			write: lockWrite(entry, facts, next.entry),
			confirmation: `Unlocked. ${entry.note}, ${signed(entry.amountCents)} is open to edit. Its amount and day stay the bank's. A bank check locks it again if it still sees this line; an older line stays open until you lock it again.`,
		},
	};
}

/**
 * Checks a lock again of one line and plans its write (MR-140). Only the admin; only a line that is unlocked (Posted, not
 * confirmed, marked unlocked): a line the admin never unlocked is never locked by hand, because only the bank confirms a line.
 * The amount can't differ from the bank's here, because an unlocked line keeps the bank's amount (a status moved off Posted ends
 * the unlock first). If the bank changed the amount since, the next check sets it and says so (MR-031), as for any line.
 */
export function ledgerRelockCheck(snapshot: LedgerSnapshot, entryId: string): LedgerLockResult {
	const gate = lockGate(snapshot, entryId);
	if (!gate.ok) return gate;
	const { entry, facts } = gate;
	const next = relockEntry(entryOf(entry, facts));
	if (!next.ok) return { ok: false, message: NOT_UNLOCKED };
	return {
		ok: true,
		plan: {
			kind: "relock",
			write: lockWrite(entry, facts, next.entry),
			confirmation: `Locked again. ${entry.note}, ${signed(entry.amountCents)} is the bank's and fixed once more.`,
		},
	};
}
