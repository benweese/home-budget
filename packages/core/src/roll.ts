/**
 * Reconcile, roll forward: entries the bank hasn't posted move forward with it. An entry matched to a pending item
 * moves up to the day after the bank's posted-through day, or yesterday when that's later; an entry with no bank item moves to the next business day,
 * up to a cap, then stays and is listed as "Didn't post"; a Pending entry whose bank item vanished goes back to
 * Charged and keeps rolling, and after a week asks "Drop this?". Pure: the caller keeps each entry's roll state and
 * applies the moves.
 */

import { businessDaysBetween, nextBusinessDay } from "./bank-calendar.ts";
import { addDays, daysBetween, type IsoDate } from "./dates.ts";
import { hasPaycheckWord } from "./placement.ts";
import { postedThrough, type BankItem, type ReconcileMatch } from "./reconcile.ts";
import type { ReconcileEntry } from "./writes.ts";

/** Business days an entry with no bank item may roll before it's listed as "Didn't post", unless set. */
export const DEFAULT_ROLL_CAP_DAYS = 3;
/** Days after a pending item vanished that reconcile asks "Drop this?". */
export const DROP_ASK_DAYS = 7;

/** What the caller keeps for an entry between runs, by entry id. */
export interface RollState {
	/** The day the entry sat on before it first rolled. */
	readonly origin?: IsoDate;
	/** The day its pending bank item vanished. */
	readonly vanishedOn?: IsoDate;
}

/** Move an entry to a new day. */
export interface RollMove {
	readonly entryId: string;
	readonly to: IsoDate;
	readonly reason: "pending" | "not posted" | "vanished";
}

/** An entry that rolled its cap and stays put. */
export interface DidntPost {
	readonly entryId: string;
	readonly origin: IsoDate;
	/** Business days from where it started to where it is. */
	readonly businessDays: number;
	readonly paycheck: boolean;
}

/** A vanished pending entry old enough to ask "Drop this?" (archive, never delete). */
export interface DropAsk {
	readonly entryId: string;
	readonly vanishedOn: IsoDate;
	readonly days: number;
}

/** What a run would roll. */
export interface RollPlan {
	readonly moves: RollMove[];
	/** Pending entries whose bank item vanished: the bank moves them back to Charged. */
	readonly vanished: string[];
	readonly didntPost: DidntPost[];
	readonly dropAsk: DropAsk[];
	/**
	 * The state to keep for the next run: every entry's state from this run, less entries that matched a posted item or
	 * are Posted, plus what changed. An entry that matches a pending item keeps (or, when this run moves it, starts) its
	 * origin and loses a vanish. An entry moved past today keeps its state though the run can't see it.
	 */
	readonly nextState: Map<string, RollState>;
}

/** Posted entries (locked or not) never roll. */
const rolls = (e: ReconcileEntry): boolean => e.status !== "posted";

/**
 * The roll plan for one run.
 * - **Pending:** an entry (not Posted) matched to a pending bank item moves to the later of the day after the
 *   posted-through day and yesterday, when it's before that day, so a quiet bank can't leave it out of the matcher's
 *   reach of today.
 * - **Vanished:** a Pending entry with no bank item goes back to Charged; it and any entry that vanished before move
 *   the same way, with no cap, and ask "Drop this?" from {@link DROP_ASK_DAYS} after the day it vanished.
 * - **Not posted:** any other unmatched entry (not Posted) on or before the posted-through day moves to the next
 *   business day after it, while that's within the cap in business days from where it started (`rollCapDays`; a
 *   paycheck, money in with a paycheck word in its note, gets 1). Past the cap it stays and is listed as "Didn't post".
 * With no posted-through day nothing rolls. State for entries that matched a posted item or are Posted is dropped; one
 * matched to a pending item keeps its origin (the day it was spent) and loses any vanish. Apply the
 * write plan's updates before these moves: an update carries the entry's day from before the run.
 *
 * @param bankItems The run's bank items.
 * @param match What {@link reconcileMatch} made of them.
 * @param today The run's day.
 * @param state Each rolling entry's state from the last run, by entry id.
 * @param opts The roll cap and the paycheck words.
 */
export function rollPlan<T extends ReconcileEntry>(
	bankItems: readonly BankItem[],
	match: ReconcileMatch<T>,
	today: IsoDate,
	state: ReadonlyMap<string, RollState>,
	opts: { readonly rollCapDays: number; readonly paycheckWords: readonly string[] },
): RollPlan {
	const plan: RollPlan = { moves: [], vanished: [], didntPost: [], dropAsk: [], nextState: new Map(state) };
	for (const p of [...match.matched, ...match.amountDiffers]) plan.nextState.delete(p.entry.id);
	for (const e of match.extra) if (!rolls(e)) plan.nextState.delete(e.id);
	const through = postedThrough(bankItems);
	if (through === undefined) return plan;
	const afterThrough = addDays(through, 1);
	const yesterday = addDays(today, -1);
	const keepUp = daysBetween(afterThrough, yesterday) > 0 ? yesterday : afterThrough;
	const moveUp = (e: T, reason: RollMove["reason"]): boolean => {
		if (daysBetween(e.date, keepUp) <= 0) return false;
		plan.moves.push({ entryId: e.id, to: keepUp, reason });
		return true;
	};

	const seen = new Set<string>();
	for (const p of [...match.matched, ...match.amountDiffers]) {
		if (!p.bank.pending || seen.has(p.entry.id) || !rolls(p.entry)) continue;
		seen.add(p.entry.id);
		// Still waiting on the bank, so the day it was spent stays on record (a Charged line that rolled keeps counting
		// in the week it was spent in): the roll's own start, or the day this move takes it from. Not "Didn't post": the
		// bank has it, and the Reconcile lists skip a Pending entry.
		const moved = moveUp(p.entry, "pending");
		const origin = state.get(p.entry.id)?.origin ?? (moved ? p.entry.date : undefined);
		if (origin !== undefined) plan.nextState.set(p.entry.id, { origin });
	}

	const next = nextBusinessDay(through);
	for (const e of match.extra) {
		if (!rolls(e)) continue;
		const kept = state.get(e.id) ?? {};
		if (e.status === "pending" || kept.vanishedOn !== undefined) {
			const vanishedOn = kept.vanishedOn ?? today;
			if (e.status === "pending") plan.vanished.push(e.id);
			plan.nextState.set(e.id, { ...kept, vanishedOn });
			moveUp(e, "vanished");
			const days = daysBetween(vanishedOn, today);
			if (days >= DROP_ASK_DAYS) plan.dropAsk.push({ entryId: e.id, vanishedOn, days });
			continue;
		}
		const origin = kept.origin ?? e.date;
		if (daysBetween(e.date, through) < 0) continue;
		plan.nextState.set(e.id, { ...kept, origin });
		const paycheck = e.amountCents > 0 && hasPaycheckWord(e.note, opts.paycheckWords);
		const cap = paycheck ? 1 : opts.rollCapDays;
		if (businessDaysBetween(origin, next) > cap) {
			plan.didntPost.push({
				entryId: e.id,
				origin,
				businessDays: businessDaysBetween(origin, e.date),
				paycheck,
			});
		} else {
			plan.moves.push({ entryId: e.id, to: next, reason: "not posted" });
		}
	}
	return plan;
}
