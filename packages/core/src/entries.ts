/**
 * Entries: one amount on one day in the household's cash flow, typed by someone or brought in from the bank.
 * Each has exactly one status, a source, and (once reconcile has set the bank's amount) the amount it had
 * before. Locks are computed, never stored: an entry is locked while it's Posted and confirmed by reconcile.
 */

import { daysBetween, type IsoDate } from "./dates.ts";

/** Planned (expected) → Charged (happened, the bank doesn't show it) → Pending (the bank shows it) → Posted. */
export type EntryStatus = "planned" | "charged" | "pending" | "posted";

/** Typed by a person (or placed by the forecast from a recurring item), or brought in from the bank. */
export type EntrySource = "typed" | "bank";

/** Who moves an entry to a new status: a person by hand, or the bank (through reconcile). */
export type StatusChangeBy = "hand" | "bank";

/** The part of a transaction the money rules read: status, lock and bank facts. */
export interface Entry {
	readonly date: IsoDate;
	/** Integer cents: negative = money out, positive = money in. */
	readonly amountCents: number;
	readonly status: EntryStatus;
	readonly source: EntrySource;
	/** Set when reconcile changed the amount to the bank's: what the entry was before (shown as "was $X"). */
	readonly previousAmountCents?: number;
	/** Reconcile matched this Posted entry to the bank. Cleared when an admin unlocks it. */
	readonly confirmed: boolean;
	/**
	 * An admin unlocked this bank-matched Posted entry (MR-140): it is open to edit but still the bank's line, so the bank's
	 * amount and day stay, and the next reconcile that matches it locks it again without moving it. Only ever true while the
	 * entry is Posted and not confirmed; any move of its status away from Posted, the bank's amount changing it, and a lock
	 * all clear it. Absent (never `false`) on every other entry.
	 */
	readonly unlocked?: true;
	/**
	 * The day the bank posted it, kept when reconcile brings in or posts an entry. An entry can sit on another day than the
	 * one the bank posted it (a weekend spread, an older record, a line moved by hand), so this is how the app says when the
	 * bank actually posted it. None for an entry the bank hasn't posted or that was written before this was kept. Only
	 * a fact for display: it changes no balance, lock or placement.
	 */
	readonly postedOn?: IsoDate;
}

/** The result of a change: the new entry, or why it can't happen. */
export type EntryChange =
	{ readonly ok: true; readonly entry: Entry } | { readonly ok: false; readonly reason: string };

function assertCents(cents: number, what: string): void {
	if (!Number.isSafeInteger(cents)) throw new RangeError(`${what} must be whole cents: ${String(cents)}`);
}

/**
 * A new entry: Charged when its date is today or earlier (it has happened), Planned when it's in the future.
 * Bank entries come in through reconcile with their own status instead.
 */
export function newTypedEntry(date: IsoDate, amountCents: number, today: IsoDate): Entry {
	assertCents(amountCents, "amountCents");
	return {
		date,
		amountCents,
		status: daysBetween(date, today) >= 0 ? "charged" : "planned",
		source: "typed",
		confirmed: false,
	};
}

/** True while the entry is Posted and confirmed by reconcile: no edit or move, and reconcile never re-places it. */
export function isLocked(entry: Entry): boolean {
	return entry.status === "posted" && entry.confirmed;
}

/** True while an admin has unlocked a bank-matched Posted entry and it has not been locked again (MR-140). */
export function isUnlocked(entry: Entry): boolean {
	return entry.unlocked === true && entry.status === "posted" && !entry.confirmed;
}

/** The entry without its `unlocked` mark: what every change that ends the unlocked state returns. */
function withoutUnlocked(entry: Entry): Entry {
	// eslint-disable-next-line @typescript-eslint/no-unused-vars -- removed on purpose
	const { unlocked, ...rest } = entry;
	return rest;
}

/**
 * The moves the bank makes (through reconcile): it matches a Planned or Charged entry to a bank item (Pending, or Posted),
 * moves a Pending one to Posted when the item posts, and moves a Pending one back to Charged when the item vanishes.
 */
const BANK_MOVES: readonly (readonly [EntryStatus, EntryStatus])[] = [
	["planned", "pending"],
	["planned", "posted"],
	["charged", "pending"],
	["charged", "posted"],
	["pending", "posted"],
	["pending", "charged"],
];

/** What a refused move to Posted by hand says: only the bank's check posts a line. */
export const ONLY_BANK_POSTS =
	"Only the bank posts a line. It moves to Posted when the bank's check sees it.";

/**
 * Moves an entry to a new status (MR-030). A person can move an entry that is not locked to Planned, Charged or Pending, both
 * ways, by hand, but never to Posted: only the bank (reconcile) posts a line, so the posted balance is always the bank's. The
 * bank moves a Planned or Charged entry on to Pending or Posted, a Pending one to Posted, and a Pending one back to
 * Charged when its bank item vanishes; it never moves an entry backwards otherwise. A locked entry (Posted and confirmed) can't change, by anyone.
 */
export function changeStatus(entry: Entry, to: EntryStatus, by: StatusChangeBy): EntryChange {
	if (isLocked(entry)) return { ok: false, reason: "The entry is locked" };
	if (entry.status === to) return { ok: false, reason: `An entry can't go from ${entry.status} to ${to}` };
	if (by === "hand" && to === "posted") return { ok: false, reason: ONLY_BANK_POSTS };
	// A move by hand ends an unlock: the entry is no longer a Posted bank-matched one.
	if (by === "hand") return { ok: true, entry: { ...withoutUnlocked(entry), status: to, confirmed: false } };
	if (!BANK_MOVES.some(([from, next]) => from === entry.status && next === to)) {
		return { ok: false, reason: `${entry.status} → ${to} happens only by hand` };
	}
	return { ok: true, entry: { ...entry, status: to } };
}

/**
 * Reconcile sets the bank's amount. When it differs, the entry is marked Amount changed and keeps the amount it
 * had before; a second change keeps the first "before", the amount the person typed, and a change back to that
 * amount clears the mark.
 */
export function setBankAmount(entry: Entry, bankCents: number): EntryChange {
	assertCents(bankCents, "bankCents");
	if (isLocked(entry)) return { ok: false, reason: "The entry is locked" };
	if (entry.status === "planned") return { ok: false, reason: "A Planned entry has no bank amount" };
	if (bankCents === entry.amountCents) return { ok: true, entry };
	if (bankCents === entry.previousAmountCents) {
		// Drop the mark, keep every other field.
		// eslint-disable-next-line @typescript-eslint/no-unused-vars -- removed on purpose
		const { previousAmountCents, ...rest } = withoutUnlocked(entry);
		return { ok: true, entry: { ...rest, amountCents: bankCents } };
	}
	return {
		ok: true,
		entry: {
			...withoutUnlocked(entry),
			amountCents: bankCents,
			previousAmountCents: entry.previousAmountCents ?? entry.amountCents,
		},
	};
}

/** True when reconcile set the bank's amount on this entry. */
export function isAmountChanged(entry: Entry): boolean {
	return entry.previousAmountCents !== undefined;
}

/** Reconcile matched a Posted entry to the bank, which locks it. Only Posted entries can be confirmed. */
export function confirmByReconcile(entry: Entry): EntryChange {
	if (entry.status !== "posted") return { ok: false, reason: "Only a Posted entry can be confirmed" };
	return { ok: true, entry: { ...withoutUnlocked(entry), confirmed: true } };
}

/**
 * An admin unlocks a locked entry (MR-140): the confirmation goes and the entry is marked unlocked, so it is open to edit but
 * still the bank's line (its day and amount stay, reconcile finds it again and locks it again without moving it). Only a locked
 * entry can be unlocked. Who may is the Worker's check (admin only), not core's.
 */
export function unlockEntry(entry: Entry): EntryChange {
	if (!isLocked(entry)) return { ok: false, reason: "Only a locked entry can be unlocked" };
	return { ok: true, entry: { ...entry, confirmed: false, unlocked: true } };
}

/** An admin locks an unlocked entry again (MR-140), without waiting for the next bank pull. Only an unlocked entry can be. */
export function relockEntry(entry: Entry): EntryChange {
	if (!isUnlocked(entry)) return { ok: false, reason: "Only an unlocked entry can be locked again" };
	return confirmByReconcile(entry);
}

/**
 * The bank's balance at the end of `day` (today or earlier): today's posted balance minus the posted bank
 * amounts dated after `day` up to today. Items after today aren't in today's balance, so they're ignored.
 */
export function bankBalanceOnDay(
	day: IsoDate,
	today: IsoDate,
	todayPostedBalanceCents: number,
	postedBankItems: readonly { readonly date: IsoDate; readonly amountCents: number }[],
): number {
	assertCents(todayPostedBalanceCents, "todayPostedBalanceCents");
	if (daysBetween(day, today) < 0)
		throw new RangeError(`No bank balance yet for ${day}, after today (${today})`);
	let balance = todayPostedBalanceCents;
	for (const item of postedBankItems) {
		assertCents(item.amountCents, "amountCents");
		if (daysBetween(day, item.date) > 0 && daysBetween(item.date, today) >= 0) balance -= item.amountCents;
	}
	return balance;
}

/**
 * The record's balance at the end of `day` (today or earlier), worked back from today's posted bank balance: a
 * Posted entry dated today or earlier is already in that balance, so each one after `day` comes off; an entry that
 * hasn't posted isn't in it, so each one on or before `day` goes on (the record counts it from its day). An entry
 * dated after today isn't in either. So the record matches the bank on a day exactly when nothing unposted sits on
 * or before it and the Posted entries after it are the bank's own (see {@link bankBalanceOnDay}).
 */
export function recordBalanceOnDay(
	day: IsoDate,
	today: IsoDate,
	todayPostedBalanceCents: number,
	entries: readonly Pick<Entry, "date" | "amountCents" | "status">[],
): number {
	assertCents(todayPostedBalanceCents, "todayPostedBalanceCents");
	if (daysBetween(day, today) < 0) throw new RangeError(`No balance yet for ${day}, after today (${today})`);
	let balance = todayPostedBalanceCents;
	for (const entry of entries) {
		assertCents(entry.amountCents, "amountCents");
		if (entry.status === "posted") {
			if (daysBetween(day, entry.date) > 0 && daysBetween(entry.date, today) >= 0)
				balance -= entry.amountCents;
		} else if (daysBetween(entry.date, day) >= 0) {
			balance += entry.amountCents;
		}
	}
	return balance;
}

/**
 * A locked day: every entry on it is locked (Posted and confirmed by reconcile), and the day's ending balance
 * matches the bank's. A day with no entries never locks (there'd be nothing to unlock). Unlocking a day
 * unlocks its entries.
 */
export function isLockedDay(
	entriesOnDay: readonly Entry[],
	endingBalanceCents: number,
	bankBalanceCents: number,
): boolean {
	assertCents(endingBalanceCents, "endingBalanceCents");
	assertCents(bankBalanceCents, "bankBalanceCents");
	return entriesOnDay.length > 0 && endingBalanceCents === bankBalanceCents && entriesOnDay.every(isLocked);
}
