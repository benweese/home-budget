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

export interface Entry {
	readonly date: IsoDate;
	/** Integer cents: negative = money out, positive = money in. */
	readonly amountCents: number;
	readonly status: EntryStatus;
	readonly source: EntrySource;
	/** Set when reconcile changed the amount to the bank's: what the entry was before (shown as "was $X"). */
	readonly previousAmountCents?: number;
	/** Reconcile matched this Posted entry to the bank. Cleared when Ben unlocks it. */
	readonly confirmed: boolean;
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

/** Allowed status changes: from, to, and who may make each. */
const TRANSITIONS: readonly (readonly [EntryStatus, EntryStatus, readonly StatusChangeBy[]])[] = [
	["planned", "charged", ["hand"]],
	["charged", "pending", ["hand", "bank"]],
	["charged", "posted", ["hand", "bank"]],
	["pending", "posted", ["hand", "bank"]],
	["pending", "charged", ["bank"]],
];

/**
 * Moves an entry to a new status. Planned → Charged is by hand only; Charged → Pending, Pending → Posted and
 * Charged → Posted by hand or the bank; Pending → Charged only when the bank item vanishes. A locked entry
 * can't change.
 */
export function changeStatus(entry: Entry, to: EntryStatus, by: StatusChangeBy): EntryChange {
	if (isLocked(entry)) return { ok: false, reason: "The entry is locked" };
	const allowed = TRANSITIONS.find(([from, next]) => from === entry.status && next === to)?.[2];
	if (!allowed) return { ok: false, reason: `An entry can't go from ${entry.status} to ${to}` };
	if (!allowed.includes(by))
		return { ok: false, reason: `Only the bank moves an entry from ${entry.status} to ${to}` };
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
	if (bankCents === entry.amountCents) return { ok: true, entry };
	if (bankCents === entry.previousAmountCents) {
		const { date, status, source, confirmed } = entry;
		return { ok: true, entry: { date, amountCents: bankCents, status, source, confirmed } };
	}
	return {
		ok: true,
		entry: {
			...entry,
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
	return { ok: true, entry: { ...entry, confirmed: true } };
}

/** Ben unlocks an entry: it can be edited again, and relocks the next time reconcile matches it. */
export function unlock(entry: Entry): Entry {
	return { ...entry, confirmed: false };
}

/**
 * The bank's balance at the end of `day`: today's posted balance minus the posted bank amounts dated after
 * `day`.
 */
export function bankBalanceOnDay(
	day: IsoDate,
	todayPostedBalanceCents: number,
	postedBankItems: readonly { readonly date: IsoDate; readonly amountCents: number }[],
): number {
	assertCents(todayPostedBalanceCents, "todayPostedBalanceCents");
	let balance = todayPostedBalanceCents;
	for (const item of postedBankItems) {
		assertCents(item.amountCents, "amountCents");
		if (daysBetween(day, item.date) > 0) balance -= item.amountCents;
	}
	return balance;
}

/**
 * A locked day: every entry on it is locked (Posted and confirmed by reconcile), and the day's ending balance
 * matches the bank's. A day with no entries locks on the balance alone. Unlocking a day unlocks its entries.
 */
export function isLockedDay(
	entriesOnDay: readonly Entry[],
	endingBalanceCents: number,
	bankBalanceCents: number,
): boolean {
	assertCents(endingBalanceCents, "endingBalanceCents");
	assertCents(bankBalanceCents, "bankBalanceCents");
	return endingBalanceCents === bankBalanceCents && entriesOnDay.every(isLocked);
}
