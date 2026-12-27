/**
 * Undo the last reconcile run (MR-370, MR-371). Pure: the run history, what each live run wrote to each entry and what those entries
 * look like now go in; what can be taken back, what must be left alone and the plain words for both come out. Nothing here writes.
 *
 * - **Which run.** Only the newest live run that worked and wrote something (`added + updated > 0`), and only once. Hourly runs that
 *   find nothing new write nothing and are skipped over; a dry run or a failed run wrote nothing either. A run made before the
 *   change rows existed (`recorded` doesn't list it) can't be taken back.
 * - **Which lines.** A line is taken back only if nothing has touched it since the run: its `updatedAt` is still the run's own moment.
 *   Every edit by a person, an unlock, a later run and an earlier undo moves `updatedAt`, so one comparison covers them all. A line
 *   that was edited since is left alone ("edited"); one that is archived or missing is already gone ("gone").
 * - **Locked lines.** The lines a run adds are Posted and confirmed, so they are locked the moment they exist. The run made them, and
 *   undoing the run is the one thing that takes them back, so a lock alone is not a reason to leave one.
 * - **Never added again.** The bank lines of the entries an undo hid are remembered (`skippedBankLines`). The next pull still reads
 *   and matches them like any other line (an alias fix may let one confirm a planned entry), but never creates a new entry for one
 *   (`withoutSkippedAdds`), so the hourly pull does not put them straight back.
 */

import type { IsoDate } from "./dates.ts";
import { formatMoment } from "./format.ts";
import { updatedAtOf } from "./freshness.ts";

/** What the Worker keeps for each entry a live run wrote. */
export type UndoChangeKind = "added" | "changed";

/** What an undo did with one row. */
export type UndoRowResult = "reverted" | "edited" | "gone";

/** A run, as far as undo cares. */
export interface UndoRunFacts {
	readonly id: string;
	/** ISO moment the run started: it is also the `updatedAt` the run left on every entry it wrote. */
	readonly startedAt: string;
	readonly mode: "live" | "dry-run";
	readonly outcome: "ok" | "error" | "needs-relogin";
	readonly added: number;
	readonly updated: number;
}

/** One row of what a run wrote. `undone` is set only after an undo has dealt with it. */
export interface UndoChangeFacts {
	readonly entryId: string;
	readonly kind: UndoChangeKind;
	readonly undone: UndoRowResult | null;
}

/** What the entry is now. An entry that isn't in the map is gone. */
export interface UndoEntryNow {
	readonly archived: boolean;
	readonly updatedAt: string;
}

/**
 * What the Worker reads before an undo (MR-370): the run history, what each run wrote and how those entries look
 * now.
 */
export interface UndoInput {
	readonly runs: readonly UndoRunFacts[];
	/** The ids of the runs that have change rows. */
	readonly recorded: ReadonlySet<string>;
	/** The runs that were already undone, with the moment. */
	readonly undone: ReadonlyMap<
		string,
		{ readonly at: string; readonly reverted: number; readonly leftAlone: number }
	>;
	/** The rows of each run (only the target's are read). */
	readonly changes: readonly (UndoChangeFacts & { readonly runId: string })[];
	readonly entries: ReadonlyMap<string, UndoEntryNow>;
}

/** The run an undo is about, with its counts taken from the change rows. */
export interface UndoRunSummary {
	readonly runId: string;
	readonly startedAt: string;
	readonly added: number;
	readonly changed: number;
}

/** Why there is no undo to press. */
export type UndoNoneReason = "never" | "not-recorded" | "nothing-left";

/** What the page is told: nothing to undo (and why), ready, or already done. */
export type UndoOffer =
	| { readonly kind: "none"; readonly reason: UndoNoneReason; readonly run?: UndoRunSummary }
	| {
			readonly kind: "ready";
			readonly run: UndoRunSummary;
			readonly revertAdded: number;
			readonly revertChanged: number;
			readonly leftEdited: number;
			readonly leftGone: number;
	  }
	| {
			readonly kind: "undone";
			readonly run: UndoRunSummary;
			readonly at: string;
			readonly reverted: number;
			readonly leftAlone: number;
	  };

/** A line a run wrote, as the undo plan names it. */
export interface UndoRowPlan {
	readonly entryId: string;
	readonly kind: UndoChangeKind;
}

/** A line the undo won't touch, and whether that is because it was edited or is already gone. */
export interface UndoLeftPlan extends UndoRowPlan {
	readonly why: Exclude<UndoRowResult, "reverted">;
}

/** `planUndo`'s answer: the offer for the page, and for the Worker which lines to take back and which to leave. */
export interface UndoPlan {
	readonly offer: UndoOffer;
	/** The run the plan is for (the target), or none. */
	readonly runId?: string;
	/** The ISO moment the target started: the `updatedAt` a line must still carry. */
	readonly stamp?: string;
	readonly revert: readonly UndoRowPlan[];
	readonly leave: readonly UndoLeftPlan[];
}

/** Newest start first; the same moment (run ids are unique) puts the smaller id first. */
const newestFirst = (a: UndoRunFacts, b: UndoRunFacts): number =>
	Date.parse(b.startedAt) - Date.parse(a.startedAt) || (a.id < b.id ? -1 : 1);

/** The run an undo would take back: the newest live run that worked and wrote something. */
export function undoTarget(runs: readonly UndoRunFacts[]): UndoRunFacts | undefined {
	return runs
		.filter((r) => r.mode === "live" && r.outcome === "ok" && r.added + r.updated > 0)
		.sort(newestFirst)
		.at(0);
}

const NONE: UndoPlan = { offer: { kind: "none", reason: "never" }, revert: [], leave: [] };

/**
 * What an undo would do right now. A row is taken back when its entry is still not archived and still carries the run's own
 * `updatedAt`. A run that already has an undo answers `undone` and plans nothing.
 */
export function planUndo(input: UndoInput): UndoPlan {
	const target = undoTarget(input.runs);
	if (target === undefined) return NONE;
	const rows = input.changes.filter((c) => c.runId === target.id);
	const summary: UndoRunSummary = {
		runId: target.id,
		startedAt: target.startedAt,
		added: rows.filter((r) => r.kind === "added").length,
		changed: rows.filter((r) => r.kind === "changed").length,
	};
	const done = input.undone.get(target.id);
	if (done !== undefined) {
		return {
			offer: {
				kind: "undone",
				run: summary,
				at: done.at,
				reverted: done.reverted,
				leftAlone: done.leftAlone,
			},
			runId: target.id,
			revert: [],
			leave: [],
		};
	}
	if (!input.recorded.has(target.id) || rows.length === 0) {
		return { offer: { kind: "none", reason: "not-recorded" }, runId: target.id, revert: [], leave: [] };
	}
	const revert: UndoRowPlan[] = [];
	const leave: UndoLeftPlan[] = [];
	for (const row of rows) {
		const now = input.entries.get(row.entryId);
		const plan = { entryId: row.entryId, kind: row.kind };
		if (now === undefined || now.archived) leave.push({ ...plan, why: "gone" });
		else if (now.updatedAt !== target.startedAt) leave.push({ ...plan, why: "edited" });
		else revert.push(plan);
	}
	const count = (rowsOf: readonly UndoRowPlan[], kind: UndoChangeKind): number =>
		rowsOf.filter((r) => r.kind === kind).length;
	const offer: UndoOffer =
		revert.length === 0
			? { kind: "none", reason: "nothing-left", run: summary }
			: {
					kind: "ready",
					run: summary,
					revertAdded: count(revert, "added"),
					revertChanged: count(revert, "changed"),
					leftEdited: leave.filter((l) => l.why === "edited").length,
					leftGone: leave.filter((l) => l.why === "gone").length,
				};
	return { offer, runId: target.id, stamp: target.startedAt, revert, leave };
}

// ---------------------------------------------------------------------------------------------------------------
// Never added again

/** The bank lines a pull leaves out: those whose added entry an undo took back (MR-371). */
export function skippedBankLines(
	changes: readonly {
		readonly kind: UndoChangeKind;
		readonly undone: UndoRowResult | null;
		readonly bankLineId: string | null;
	}[],
): ReadonlySet<string> {
	const ids = new Set<string>();
	for (const c of changes) {
		// A blank id names no line in particular: remembering it would hide every later line the bank sends without one.
		if (
			c.kind === "added" &&
			c.undone === "reverted" &&
			c.bankLineId !== null &&
			c.bankLineId.trim() !== ""
		) {
			ids.add(c.bankLineId);
		}
	}
	return ids;
}

/**
 * The adds a pull may make, without the ones for a bank line an undo took back. Only the add is suppressed: the line was still read
 * and matched, so it can confirm a planned entry (the usual reason to undo is a wrong alias) but is never created again.
 */
export function withoutSkippedAdds<T extends { readonly bank: { readonly id: string } }>(
	adds: readonly T[],
	skipped: ReadonlySet<string> | undefined,
): readonly T[] {
	if (skipped === undefined || skipped.size === 0) return adds;
	return adds.filter((a) => !skipped.has(a.bank.id));
}

// ---------------------------------------------------------------------------------------------------------------
// Words

const lines = (n: number): string => `${String(n)} ${n === 1 ? "line" : "lines"}`;

/** What the run wrote, in words: "added 3 lines and changed 2 lines". */
export function wroteWords(added: number, changed: number): string {
	const parts: string[] = [];
	if (added > 0) parts.push(`added ${lines(added)}`);
	if (changed > 0) parts.push(`changed ${lines(changed)}`);
	return parts.length === 0 ? "wrote nothing" : parts.join(" and ");
}

/** The Undo card's sentence for each reason there is nothing to undo. */
export const UNDO_NONE_WORDS: Readonly<Record<UndoNoneReason, string>> = {
	never: "Reconcile hasn't added or changed anything yet, so there is nothing to undo.",
	"not-recorded":
		"The last run that wrote anything left no record Undo can use (it may be from before Undo existed), so it can't be taken back. The next one can.",
	"nothing-left":
		"Every line the last run wrote has been edited or removed since, so nothing can be taken back.",
};

/** Said before the press when the run added lines: they are not created again, but a planned line can still match them. */
const UNDO_ADDED_NOTE =
	"The bank lines it added will not be added again as new lines, but they can still match a planned line.";
/** Said before the press when the run changed lines: for those, Undo is a pause until the bank stops showing them that way. */
const UNDO_CHANGED_NOTE =
	"A line it changed goes back, but the next pull can change it again while the bank still shows it the same way, so for those lines Undo is a pause.";
/** What a press for a run that is no longer the newest says (nothing is written). */
export const UNDO_STALE_WORDS =
	"Reconcile ran again, or a line changed while you were pressing. Nothing was undone. Read the page again and try once more.";

/** The Undo card's heading. */
export const UNDO_HEADING = "Undo the last reconcile";
/** The button that opens the question. */
export const UNDO_BUTTON = "Undo the last reconcile";
/** The button that goes through with the undo. */
export const UNDO_YES = "Yes, undo it";
/** The button that backs out. */
export const UNDO_NO = "No, keep it";
/** Asked before anything is taken back. */
export const UNDO_QUESTION = "Undo the last reconcile?";

/** The Undo card on the Reconcile page, in words. */
export interface UndoView {
	readonly kind: UndoOffer["kind"] | "none";
	readonly heading: string;
	/** The sentence under the heading. */
	readonly summary: string;
	/** Present only when an undo is ready: the question, what it does in plain words, and its two buttons. */
	readonly confirm?: {
		readonly question: string;
		readonly details: readonly string[];
		readonly yes: string;
		readonly no: string;
	};
	readonly buttonLabel?: string;
}

const whenOf = (moment: string, timeZone: string, today: IsoDate): string =>
	formatMoment(updatedAtOf(Date.parse(moment), today, timeZone));

/** What a finished undo says, from its counts. */
export function undoDoneWords(reverted: number, leftEdited: number, leftGone: number): string {
	const parts = [`Undone. ${lines(reverted)} taken back.`];
	if (leftEdited > 0) {
		parts.push(
			`${lines(leftEdited)} ${leftEdited === 1 ? "was" : "were"} edited since, so ${leftEdited === 1 ? "it was" : "they were"} left alone.`,
		);
	}
	if (leftGone > 0) {
		parts.push(`${lines(leftGone)} ${leftGone === 1 ? "was" : "were"} already removed.`);
	}
	return parts.join(" ");
}

/** The Undo card's words for an offer. `today` and `timeZone` put the run's moment on the household's clock. */
export function undoView(offer: UndoOffer | undefined, timeZone: string, today: IsoDate): UndoView {
	if (offer === undefined || offer.kind === "none") {
		const reason = offer?.reason ?? "never";
		// eslint-disable-next-line security/detect-object-injection -- reason is one of the three UndoNoneReason keys
		return { kind: "none", heading: UNDO_HEADING, summary: UNDO_NONE_WORDS[reason] };
	}
	const when = whenOf(offer.run.startedAt, timeZone, today);
	const wrote = wroteWords(offer.run.added, offer.run.changed);
	if (offer.kind === "undone") {
		const at = whenOf(offer.at, timeZone, today);
		return {
			kind: "undone",
			heading: UNDO_HEADING,
			summary: `Undone ${at}: the run from ${when} ${wrote}. ${lines(offer.reverted)} taken back${offer.leftAlone > 0 ? `, ${lines(offer.leftAlone)} left alone` : ""}.`,
		};
	}
	const details = [
		`The run from ${when} ${wrote}.`,
		"Undoing it takes back only what that run wrote. Lines it added are hidden from your lists (they stay in the record), and lines it changed go back the way they were.",
	];
	if (offer.leftEdited > 0) {
		details.push(
			`${lines(offer.leftEdited)} ${offer.leftEdited === 1 ? "was" : "were"} edited since, so ${offer.leftEdited === 1 ? "it" : "they"} will be left alone.`,
		);
	}
	if (offer.leftGone > 0) {
		details.push(
			`${lines(offer.leftGone)} ${offer.leftGone === 1 ? "is" : "are"} already removed, so there is nothing to take back.`,
		);
	}
	if (offer.revertAdded > 0) {
		details.push(UNDO_ADDED_NOTE);
	}
	if (offer.revertChanged > 0) {
		details.push(UNDO_CHANGED_NOTE);
	}
	details.push("You can undo a run once, and an undo can't be undone.");
	return {
		kind: "ready",
		heading: UNDO_HEADING,
		summary: `The last run that wrote anything was ${when}: it ${wrote}.`,
		buttonLabel: UNDO_BUTTON,
		confirm: { question: UNDO_QUESTION, details, yes: UNDO_YES, no: UNDO_NO },
	};
}
