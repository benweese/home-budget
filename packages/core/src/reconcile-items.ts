/**
 * The Reconcile page's items, worked out from the entries alone (the bank's lines are not kept): what the admin has
 * to decide, which buttons each kind of item offers, and what a button does. Pure: the Worker loads the rows, asks
 * these functions, and writes only what {@link planReconcileAction} says (archive, never delete).
 *
 * Kinds and their buttons:
 * - `didnt-post`: an unposted entry that rolled its cap and stays put (MR-083). Still coming / Skip this one / Ended.
 * - `drop-ask`: a pending entry that vanished at the bank a week or more ago (MR-082). Drop this?
 * - `not-at-bank`: an entry typed as Posted that no live run could pair with a bank line. A link to the entry, no button.
 * - `amount-differs`: reconcile set the bank's amount ("was $X"). Shows both amounts, no button.
 *
 * What the lists read is what the last LIVE run left behind (the roll state it kept, the entries it confirmed): a dry
 * run writes nothing, so it can't say which entries were missed.
 */

import { businessDaysBetween } from "./bank-calendar.ts";
import { addDays, daysBetween, type IsoDate } from "./dates.ts";
import type { EntrySource, EntryStatus } from "./entries.ts";
import { hasPaycheckWord } from "./placement.ts";
import { RECONCILE_TOLERANCE_DAYS } from "./reconcile.ts";
import { DROP_ASK_DAYS, type RollState } from "./roll.ts";
import { scheduledDates, type Schedule } from "./schedule.ts";

/** The kinds of thing the Reconcile page lists (MR-103). */
export const RECONCILE_ITEM_KINDS = ["amount-differs", "not-at-bank", "didnt-post", "drop-ask"] as const;
/** One of {@link RECONCILE_ITEM_KINDS}. */
export type ReconcileItemKind = (typeof RECONCILE_ITEM_KINDS)[number];

/** A button's id on the wire. */
export const RECONCILE_ACTIONS = ["still-coming", "skip", "ended", "drop"] as const;
/** A button an item can offer. */
export type ReconcileAction = (typeof RECONCILE_ACTIONS)[number];

/** What each button says on the page. */
export const RECONCILE_ACTION_LABELS: Readonly<Record<ReconcileAction, string>> = {
	"still-coming": "Still coming",
	skip: "Skip this one",
	ended: "Ended",
	drop: "Drop this?",
};

/** A button's words. */
export function actionLabel(action: ReconcileAction): string {
	switch (action) {
		case "still-coming":
			return "Still coming";
		case "skip":
			return "Skip this one";
		case "ended":
			return "Ended";
		case "drop":
			return "Drop this?";
	}
}

/** The buttons an item of this kind offers, in the order they show. */
export function actionsFor(kind: ReconcileItemKind): readonly ReconcileAction[] {
	switch (kind) {
		case "didnt-post":
			return ["still-coming", "skip", "ended"];
		case "drop-ask":
			return ["drop"];
		case "not-at-bank":
		case "amount-differs":
			return [];
	}
}

/** Whether a button belongs to an item's kind. */
export const actionOffered = (kind: ReconcileItemKind, action: ReconcileAction): boolean =>
	actionsFor(kind).includes(action);

const isKind = (value: string): value is ReconcileItemKind => RECONCILE_ITEM_KINDS.some((k) => k === value);

/** An item's id: its kind and the entry it is about, `didnt-post:entry-007`. One entry has at most one item of a kind. */
export const reconcileItemId = (kind: ReconcileItemKind, entryId: string): string => `${kind}:${entryId}`;

/** An item id back into its kind and entry, or undefined when it isn't one. */
export function parseReconcileItemId(id: string): { kind: ReconcileItemKind; entryId: string } | undefined {
	const cut = id.indexOf(":");
	if (cut < 1) return undefined;
	const kind = id.slice(0, cut);
	const entryId = id.slice(cut + 1);
	return isKind(kind) && entryId.length > 0 ? { kind, entryId } : undefined;
}

/** What the lists read of an entry. */
export interface ReconcileEntryFacts {
	readonly id: string;
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly note: string;
	readonly status: EntryStatus;
	readonly source: EntrySource;
	readonly confirmed: boolean;
	/** The admin unlocked it (MR-140). True or absent. */
	readonly unlocked?: boolean;
	/** When it was added (ISO moment): a run that came before it can't have missed it. */
	readonly createdAt: string;
}

/** The newest live run that worked: what "missed by the bank" is measured against. */
export interface LiveRunFacts {
	/** ISO moment the run started. */
	readonly startedAt: string;
	readonly windowFrom: IsoDate;
	readonly windowTo: IsoDate;
}

/** What the lists are worked out from. */
export interface ReconcileListsInput {
	readonly entries: readonly ReconcileEntryFacts[];
	/** The roll state reconcile kept, by entry id. */
	readonly rollStates: ReadonlyMap<string, RollState>;
	/** The newest live run that ended ok; none means nothing is listed as missed. */
	readonly lastLiveRun: LiveRunFacts | undefined;
	readonly today: IsoDate;
	readonly rollCapDays: number;
	readonly paycheckWords: readonly string[];
}

interface ItemBase {
	/** `reconcileItemId(kind, entryId)`. */
	readonly id: string;
	readonly entryId: string;
	/** The buttons this item offers (empty: read only). */
	readonly actions: readonly ReconcileAction[];
}

/** An unposted entry that rolled its cap and stays put. */
export interface DidntPostItem extends ItemBase {
	readonly kind: "didnt-post";
	/** The day it sat on before it first rolled. */
	readonly origin: IsoDate;
	/** Business days it has waited since `origin`. */
	readonly businessDays: number;
	/** Money in with a paycheck word: one business day, not the cap. */
	readonly paycheck: boolean;
}

/** A pending entry that vanished at the bank a week or more ago. */
export interface DropAskItem extends ItemBase {
	readonly kind: "drop-ask";
	readonly vanishedOn: IsoDate;
	/** Days since it vanished. */
	readonly days: number;
}

/** An entry typed as Posted that the bank never showed. */
export interface NotAtBankItem extends ItemBase {
	readonly kind: "not-at-bank";
	/** Days from its date to today. */
	readonly daysAgo: number;
}

/** The items that have something to decide or check. */
export interface ReconcileLists {
	readonly didntPost: DidntPostItem[];
	readonly dropAsks: DropAskItem[];
	readonly notAtBank: NotAtBankItem[];
}

const rolls = (e: ReconcileEntryFacts): boolean => e.status !== "posted";

/**
 * What needs the admin's decision, from the entries and the roll state a live run kept (oldest first within a list).
 *
 * - **Didn't post:** not Posted and not Pending (the bank has a pending one), rolled (the state has an origin), its
 *   bank item never vanished, and it has waited more than the roll cap in business days since the day it started
 *   (a paycheck: more than one). The state only exists because a live run rolled it, so an entry nobody has rolled
 *   isn't listed.
 * - **Drop this?:** the state says its bank item vanished at least {@link DROP_ASK_DAYS} days ago and the entry is
 *   still not Posted.
 * - **Not at bank:** typed, Posted, never confirmed (and not one the admin unlocked: it was), dated inside the last live run's window and older than the
 *   matching tolerance (so it had every chance to pair), and added before that run started.
 */
export function reconcileLists(input: ReconcileListsInput): ReconcileLists {
	const { entries, rollStates, lastLiveRun, today, rollCapDays, paycheckWords } = input;
	const oldestFirst = (a: ReconcileEntryFacts, b: ReconcileEntryFacts): number =>
		a.date === b.date ? a.id.localeCompare(b.id) : a.date.localeCompare(b.date);
	const didntPost: DidntPostItem[] = [];
	const dropAsks: DropAskItem[] = [];
	for (const e of [...entries].sort(oldestFirst)) {
		const state = rollStates.get(e.id);
		if (state === undefined || !rolls(e)) continue;
		if (state.vanishedOn !== undefined) {
			const days = daysBetween(state.vanishedOn, today);
			if (days >= DROP_ASK_DAYS) {
				dropAsks.push({
					id: reconcileItemId("drop-ask", e.id),
					kind: "drop-ask",
					entryId: e.id,
					actions: actionsFor("drop-ask"),
					vanishedOn: state.vanishedOn,
					days,
				});
			}
			continue;
		}
		// A Pending entry is one the bank has: its origin is only the day it was spent (it rolls as pending), not a miss.
		if (state.origin === undefined || e.status === "pending") continue;
		const paycheck = e.amountCents > 0 && hasPaycheckWord(e.note, paycheckWords);
		const businessDays = businessDaysBetween(state.origin, today);
		if (businessDays > (paycheck ? 1 : rollCapDays)) {
			didntPost.push({
				id: reconcileItemId("didnt-post", e.id),
				kind: "didnt-post",
				entryId: e.id,
				actions: actionsFor("didnt-post"),
				origin: state.origin,
				businessDays,
				paycheck,
			});
		}
	}
	const notAtBank: NotAtBankItem[] = [];
	if (lastLiveRun !== undefined) {
		const latest = addDays(lastLiveRun.windowTo, -RECONCILE_TOLERANCE_DAYS);
		for (const e of [...entries].sort(oldestFirst)) {
			const inWindow = e.date >= lastLiveRun.windowFrom && e.date <= latest;
			// An entry the admin unlocked (MR-140) was matched to the bank before: it is waiting to be locked again, not missing.
			if (e.status !== "posted" || e.confirmed || e.unlocked === true || e.source !== "typed" || !inWindow)
				continue;
			if (Date.parse(e.createdAt) >= Date.parse(lastLiveRun.startedAt)) continue;
			notAtBank.push({
				id: reconcileItemId("not-at-bank", e.id),
				kind: "not-at-bank",
				entryId: e.id,
				actions: actionsFor("not-at-bank"),
				daysAgo: daysBetween(e.date, today),
			});
		}
	}
	return { didntPost, dropAsks, notAtBank };
}

// ---------------------------------------------------------------------------------------------------------------
// What a button does

/** The recurring item an entry came from, as far as "Ended" needs it. */
export interface RecurringFacts {
	readonly id: string;
	/** Its schedule: the first and last day, and the shifts that move an occurrence off its scheduled day. */
	readonly schedule: Schedule;
}

/** One button press, with the lists and the entry as they are now. */
export interface ReconcileActionInput {
	readonly itemId: string;
	readonly action: ReconcileAction;
	/** The lists as they stand now: a button only works on an item that is still waiting. */
	readonly lists: ReconcileLists;
	/** The entry the item is about, as the Worker holds it right now. */
	readonly entry:
		| {
				readonly id: string;
				readonly date: IsoDate;
				readonly scheduledDate?: IsoDate;
				readonly locked: boolean;
				readonly recurring?: RecurringFacts;
		  }
		| undefined;
	readonly today: IsoDate;
}

/** What a button writes: only these, and never a delete. */
export type ReconcileActionPlan =
	| { readonly ok: false; readonly message: string }
	| {
			readonly ok: true;
			readonly kind: ReconcileItemKind;
			readonly entryId: string;
			/** Archive the entry (it leaves every list; history keeps it). */
			readonly archive: boolean;
			/** Start the roll cap over from this day (the item waits again). */
			readonly restartRollOn?: IsoDate;
			/** End the recurring item on this day (its last day), so no later occurrence is expected. */
			readonly endRecurring?: { readonly id: string; readonly on: IsoDate };
			/** The item ended on its first occurrence, so it has no earlier day to end on: archive the item itself. */
			readonly archiveRecurring?: { readonly id: string };
			/** What the page tells the admin. */
			readonly message: string;
	  };

/**
 * The day a recurring entry's occurrence was scheduled for: the entry's own scheduled day, else the occurrence of its
 * schedule that landed on the day the entry started rolling (a shift can move it off its scheduled day), else that
 * day.
 */
function occurrenceDay(
	entry: { readonly date: IsoDate; readonly scheduledDate?: IsoDate },
	schedule: Schedule,
	origin: IsoDate | undefined,
): IsoDate {
	if (entry.scheduledDate !== undefined) return entry.scheduledDate;
	const landed = origin ?? entry.date;
	return scheduledDates(schedule, landed, landed).find((o) => o.actual === landed)?.scheduled ?? landed;
}

const GONE = "That item isn't waiting on you any more. Reload the page.";

const stillOpen = (lists: ReconcileLists, kind: ReconcileItemKind, entryId: string): boolean => {
	const rows: readonly { readonly entryId: string }[] =
		kind === "didnt-post" ? lists.didntPost : kind === "drop-ask" ? lists.dropAsks : [];
	return rows.some((r) => r.entryId === entryId);
};

/**
 * Checks a button press and says what it writes. Each press works only on an item that is still waiting and offers
 * that button; a locked entry never changes.
 *
 * - **Still coming:** the roll cap starts over from today.
 * - **Skip this one:** the entry is archived; the recurring item it came from carries on.
 * - **Ended:** the entry is archived, and the recurring item it came from ends the day before the occurrence it
 *   stands for, unless it already ends sooner. The occurrence is the entry's scheduled day, else the schedule's
 *   occurrence that landed on the day the entry started rolling (so a shifted day still counts); an item that ended on
 *   its first occurrence has no earlier day to end on, so the item itself is archived.
 * - **Drop this?:** the entry is archived.
 */
export function planReconcileAction(input: ReconcileActionInput): ReconcileActionPlan {
	const { itemId, action, lists, entry, today } = input;
	const parsed = parseReconcileItemId(itemId);
	if (parsed === undefined) return { ok: false, message: GONE };
	const { kind, entryId } = parsed;
	if (!actionOffered(kind, action)) {
		return { ok: false, message: `${actionLabel(action)} isn't a choice for this item.` };
	}
	if (entry === undefined || entry.id !== entryId || !stillOpen(lists, kind, entryId)) {
		return { ok: false, message: GONE };
	}
	if (entry.locked) return { ok: false, message: "That entry is locked, so it can't change here." };
	switch (action) {
		case "still-coming":
			return {
				ok: true,
				kind,
				entryId,
				archive: false,
				restartRollOn: today,
				message: "Okay, it's still coming. It will roll forward again.",
			};
		case "skip":
			return {
				ok: true,
				kind,
				entryId,
				archive: true,
				message: "Skipped. It's archived, not deleted, and the item it came from carries on.",
			};
		case "drop":
			return { ok: true, kind, entryId, archive: true, message: "Dropped. It's archived, not deleted." };
		case "ended": {
			const recurring = entry.recurring;
			if (recurring === undefined) {
				return { ok: true, kind, entryId, archive: true, message: "Ended. It's archived, not deleted." };
			}
			const { schedule } = recurring;
			const origin = lists.didntPost.find((i) => i.entryId === entryId)?.origin;
			const lastDay = addDays(occurrenceDay(entry, schedule, origin), -1);
			if (lastDay < schedule.start) {
				return {
					ok: true,
					kind,
					entryId,
					archive: true,
					archiveRecurring: { id: recurring.id },
					message: "Ended. It ended on its first day, so it is gone from the list. Nothing is deleted.",
				};
			}
			const already = schedule.end !== undefined && schedule.end <= lastDay;
			return {
				ok: true,
				kind,
				entryId,
				archive: true,
				...(already ? {} : { endRecurring: { id: recurring.id, on: lastDay } }),
				message: already
					? "Ended. It's archived, not deleted."
					: "Ended. It's archived, and the item it came from ends here.",
			};
		}
	}
}
