/**
 * Reconcile, the write plan: what a run would add and change, from the matcher's result and the placement days.
 * Every change goes through the entry rules ({@link changeStatus}, {@link setBankAmount},
 * {@link confirmByReconcile}); what they refuse is listed as skipped with the reason. Pure: nothing is written here.
 */

import { readTransferLine } from "./accounts.ts";
import { daysBetween, type IsoDate } from "./dates.ts";
import {
	changeStatus,
	confirmByReconcile,
	isAmountChanged,
	isLocked,
	setBankAmount,
	type Entry,
	type EntryStatus,
} from "./entries.ts";
import { matchLine, movementName } from "./matching.ts";
import { placementDates } from "./placement.ts";
import { stripNoteTags } from "./tags.ts";
import type { BankItem, MatchContext, ReconcileMatch, ReconcileWindow, RecordEntry } from "./reconcile.ts";

/** An entry as reconcile sees it: its id and note, and its status fields. */
export type ReconcileEntry = RecordEntry & Entry;

/** A bank item missing from the record, to add as a new entry. */
export interface ReconcileAdd {
	readonly bank: BankItem;
	readonly entry: Entry;
	readonly note: string;
}

/** An entry the bank changes: its status, amount, day or confirmation. */
export interface ReconcileUpdate<T extends ReconcileEntry> {
	/** The bank item (for a split, its first part). */
	readonly bank: BankItem;
	readonly before: T;
	readonly after: Entry;
}

/** A change the entry rules refused. */
export interface ReconcileSkip<T extends ReconcileEntry> {
	readonly bank: BankItem;
	readonly entry: T;
	readonly reason: string;
}

/** What a run would write. */
export interface ReconcilePlan<T extends ReconcileEntry> {
	readonly adds: ReconcileAdd[];
	readonly updates: ReconcileUpdate<T>[];
	readonly skipped: ReconcileSkip<T>[];
}

/**
 * The note for an entry reconcile adds, written so the next run reads it as the same merchant: a trust or savings
 * transfer's movement ("Savings in"; money into the mortgage trust is "Mortgage to trust"), else the Money movements row's
 * match, else the alias's merchant, else the merchant part of the line.
 */
export function reconcileNote(bank: BankItem, ctx: MatchContext): string {
	const transfer = readTransferLine(
		bank.description,
		bank.amountCents,
		ctx.accounts,
		ctx.words,
		ctx.mortgageWords,
	);
	if (transfer) return transfer.kind === "set-aside" ? "Mortgage to trust" : movementName(transfer.movement);
	const read = matchLine(bank.description, bank.amountCents, ctx.aliases, ctx.movements, ctx.words);
	// A Match that is only tags (`#cousin`) would read back as an empty note, so the kind's own name stands in. A Match with
	// words as well (`venmo #cousin`) is written as typed: its words keep the note readable and the tag still counts.
	if (read.kind === "movement")
		return stripNoteTags(read.row.match).trim() === "" ? movementName(read.movement) : read.row.match;
	return read.merchant;
}

const sameEntry = (a: Entry, b: Entry): boolean =>
	a.date === b.date &&
	a.amountCents === b.amountCents &&
	a.status === b.status &&
	a.previousAmountCents === b.previousAmountCents &&
	a.confirmed === b.confirmed &&
	a.unlocked === b.unlocked &&
	a.postedOn === b.postedOn;

/** The status fields of a reconcile entry. */
function entryOf(e: ReconcileEntry): Entry {
	return {
		date: e.date,
		amountCents: e.amountCents,
		status: e.status,
		source: e.source,
		...(e.previousAmountCents === undefined ? {} : { previousAmountCents: e.previousAmountCents }),
		confirmed: e.confirmed,
		...(e.unlocked === true ? { unlocked: true as const } : {}),
		...(e.postedOn === undefined ? {} : { postedOn: e.postedOn }),
	};
}

/**
 * The plan for one run.
 * - **Adds:** a missing posted item goes on its placement day (its posted day when that's before the window), Posted
 *   and confirmed; a missing pending item goes on today as Pending.
 * - **Posted day:** an entry the bank posts keeps the day the bank posted it (`postedOn`), wherever placement put it.
 *   A pending one has none yet; a locked one is left as it is, so an older one stays without.
 * - **Updates:** a matched entry goes to Pending while its bank item is pending (amount and day untouched), and to
 *   Posted once it posts, with the bank's amount when it differs. A posted entry moves to its placement day unless
 *   that's before the window, it's a split, or it was locked, unlocked by the admin (MR-140) or amount-changed before this
 *   run. It's confirmed unless its amount is changed (so an unlocked entry the bank still shows is locked again, where it
 *   sits). A split updates its entry once and stays Pending while any part is pending.
 * - **Skipped:** changes the entry rules refuse (a locked entry the bank changed or shows pending, a hand-posted entry
 *   gone pending).
 *
 * @param bankItems The run's bank items, in the bank's order.
 * @param match What {@link reconcileMatch} made of them.
 * @param window The run's window and today.
 * @param ctx The household's matching tables and words.
 * @param paycheckWords Words that make money in a paycheck (kept on its posted day).
 */
export function reconcilePlan<T extends ReconcileEntry>(
	bankItems: readonly BankItem[],
	match: ReconcileMatch<T>,
	window: ReconcileWindow,
	ctx: MatchContext,
	paycheckWords: readonly string[],
): ReconcilePlan<T> {
	const days = placementDates(bankItems, match, paycheckWords);
	const inWindow = (day: IsoDate | undefined): day is IsoDate =>
		day !== undefined && daysBetween(window.from, day) >= 0;

	const adds = match.missing.map((bank): ReconcileAdd => {
		const placed = days.get(bank.id);
		const date =
			bank.pending || bank.posted === undefined ? window.today : inWindow(placed) ? placed : bank.posted;
		const status: EntryStatus = bank.pending ? "pending" : "posted";
		return {
			bank,
			note: reconcileNote(bank, ctx),
			entry: {
				date,
				amountCents: bank.amountCents,
				status,
				source: "bank",
				confirmed: status === "posted",
				...(status === "posted" && bank.posted !== undefined ? { postedOn: bank.posted } : {}),
			},
		};
	});

	const pairs = [
		...match.matched.map((p) => ({ bank: p.bank, entry: p.entry, split: p.how === "split", differs: false })),
		...match.amountDiffers.map((p) => ({ bank: p.bank, entry: p.entry, split: false, differs: true })),
	];
	const updates: ReconcileUpdate<T>[] = [];
	const skipped: ReconcileSkip<T>[] = [];
	const seen = new Set<string>();
	for (const pair of pairs) {
		if (seen.has(pair.entry.id)) continue;
		seen.add(pair.entry.id);
		const parts = pair.split
			? pairs.filter((p) => p.entry.id === pair.entry.id).map((p) => p.bank)
			: [pair.bank];
		const posted = parts.every((b) => !b.pending);
		const before = entryOf(pair.entry);
		const skip = (reason: string): void => {
			skipped.push({ bank: pair.bank, entry: pair.entry, reason });
		};
		if (isLocked(before) && posted && !pair.differs) continue;
		let after = before;
		const target: EntryStatus = posted ? "posted" : "pending";
		if (after.status !== target) {
			const r = changeStatus(after, target, "bank");
			if (!r.ok) {
				skip(r.reason);
				continue;
			}
			after = r.entry;
		}
		if (posted) {
			if (pair.differs) {
				const r = setBankAmount(after, pair.bank.amountCents);
				if (!r.ok) {
					skip(r.reason);
					continue;
				}
				after = r.entry;
			}
			const placed = days.get(pair.bank.id);
			// An unlocked entry (MR-140) keeps the day it has: the admin opened it, reconcile does not re-place it.
			if (!pair.split && !isAmountChanged(before) && before.unlocked !== true && inWindow(placed)) {
				after = { ...after, date: placed };
			}
			if (!isAmountChanged(after)) {
				const r = confirmByReconcile(after);
				if (r.ok) after = r.entry;
			}
			// The bank's own day, kept as a fact (a split's is its first matched part's; it is only a display fact).
			if (pair.bank.posted !== undefined) after = { ...after, postedOn: pair.bank.posted };
		}
		if (!sameEntry(before, after)) updates.push({ bank: pair.bank, before: pair.entry, after });
	}
	return { adds, updates, skipped };
}
