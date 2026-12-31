/**
 * Warning flags on the mock data source (the public demo and every test): core's `computeFlags` and `flagsFor` run on the Addams
 * household's flags input (`@home-budget/mocks`, one planted flag of each kind), with the dismissals kept in memory. It answers
 * what the Worker answers: a dismiss or an undo of an id that nothing raises is `unknown` and writes nothing, the same request id
 * answers `repeat`, another press under it is a conflict, and a dismissal hides the flag for both people (it is the household's).
 * A dismissal may carry a last day (a reminder): it hides through that day, is raised again the day after, and a day that is not
 * after today or is more than a year out is refused as the Worker refuses it. The newest answer for a flag decides.
 * The flags are worked out for the demo's Thursday and do not follow today's date (the household's lines are fixed days).
 *
 * "Look at this later" marks (MR-248 to MR-250) are kept in memory the way the Worker keeps its log: the newest press for a line
 * says marked or not, a press that changes nothing writes nothing, a new mark after one was taken off has a new id (so it is a
 * new flag, and an answer to the old one doesn't hide it), and a line the Ledger no longer has answers `unknown`. The demo starts
 * with one mark (Morticia's, `demoMarks`); a new mark when {@link MARK_LIMIT} are on is refused with words, as the Worker refuses it. A line added in this visit can be marked too (`lineOf` gives its entry).
 */

import {
	MARK_LIMIT,
	SNOOZE_REFUSED_WORDS,
	computeFlags,
	daysBetween,
	dateInZone,
	flagsFor,
	hidesOn,
	snoozeAllowed,
	type FlagAskedBy,
	type FlagEntry,
	type FlagsInput,
	type FlagMark,
	type FlagsView,
	type IsoDate,
} from "@home-budget/core";
import {
	FLAG_UNKNOWN_WORDS,
	MARK_LIMIT_WORDS,
	MARK_UNKNOWN_WORDS,
	type FlagMarkAnswer,
	type FlagWriteAnswer,
} from "@home-budget/core/wire";
import { demoMarks, flagsInput, people } from "@home-budget/mocks";
import { DataSourceError } from "./data-source.ts";

/** Who is looking and what the mock flags read from the rest of the mock. */
export interface MockFlagsParts {
	/** The signed-in person. */
	readonly personId: string;
	/** The moment the flags are checked at (the demo's Thursday). */
	readonly now: Date;
	readonly timeZone: string;
	/** Whether the signed-in person is the admin (the admin updates the amount themselves, so they have no ask). */
	readonly isAdmin: boolean;
	/** The mock's own failure switch (the `error` scenario rejects everything). */
	readonly fail: () => Promise<never> | undefined;
	/**
	 * A Ledger line as it is now (a line written in this visit, or one that was edited), or none when the Ledger doesn't have it (it
	 * was removed, or never existed). A mark can only be put on a line this knows.
	 */
	readonly lineOf?: (entryId: string) => FlagEntry | undefined;
	/** The debts' missed payments and closed-card charges, from the mock debts store (MR-624). */
	readonly debtAlerts?: () => Pick<FlagsInput, "missedPayments" | "closedCardCharges" | "today">;
	/** Connected accounts in trouble (MR-601), from the mock Bank page; left out = none. */
	readonly bankTroubles?: () => NonNullable<FlagsInput["bankTroubles"]>;
}

/** The warning-flag and "Look at this later" calls of the mock data source. */
export interface MockFlags {
	flagsSnapshot(): Promise<FlagsView>;
	dismissFlag(flagId: string, requestId: string, snoozeUntil?: IsoDate): Promise<FlagWriteAnswer>;
	undoDismissFlag(flagId: string, requestId: string): Promise<FlagWriteAnswer>;
	markEntryForLater(entryId: string, marked: boolean, requestId: string): Promise<FlagMarkAnswer>;
	askAdminToUpdateFlag(flagId: string, requestId: string): Promise<FlagWriteAnswer>;
}

const USED = "That request id was already used. Make a new request.";

/** Builds the mock flags over the Addams household's planted ones. */
export function createMockFlags(parts: MockFlagsParts): MockFlags {
	const base = flagsInput();
	const baseLines = new Set(base.entries.map((entry) => entry.id));
	/** The marks that are on, one per line (the newest press says which), and what each request id did. */
	const marksOn = new Map<string, FlagMark>(demoMarks.map((mark) => [mark.entryId, mark]));
	const markPresses = new Map<string, { readonly entryId: string; readonly marked: boolean }>();
	let markCount = demoMarks.length;
	/** Whether the Ledger has the line now (the demo's own, edited, or written in this visit); it doesn't once it is removed. */
	const known = (entryId: string): boolean =>
		parts.lineOf === undefined ? baseLines.has(entryId) : parts.lineOf(entryId) !== undefined;
	const raisedNow = () => {
		const marks = [...marksOn.values()].filter((mark) => known(mark.entryId));
		const alerts = parts.debtAlerts?.();
		const raised = computeFlags({
			...base,
			...(alerts === undefined
				? {}
				: { missedPayments: alerts.missedPayments, closedCardCharges: alerts.closedCardCharges }),
			...(parts.bankTroubles === undefined ? {} : { bankTroubles: parts.bankTroubles() }),
			marks,
			// The line as it is now, so an edit shows in the flag.
			markedEntries: marks.flatMap((mark) => {
				const line = parts.lineOf?.(mark.entryId);
				return line === undefined ? [] : [line];
			}),
		});
		// A missed payment's days late count from the debts' own day: the public demo moves that one, not the planted flags' day.
		return raised.map((flag) =>
			alerts !== undefined && flag.facts.rule === "debt-payment"
				? { ...flag, facts: { ...flag.facts, daysLate: daysBetween(flag.facts.dueDate, alerts.today) } }
				: flag,
		);
	};
	/** The newest answer for each flag (a reminder's last day, or none for good); an Undo is the newest answer `undone`. */
	const newest = new Map<
		string,
		{ readonly kind: "dismissed" | "undone"; readonly snoozeUntil: IsoDate | null }
	>();
	const today = (): IsoDate => dateInZone(parts.now, parts.timeZone);
	/** What each request id did, so a repeat writes nothing and another press under it is refused. */
	const seen = new Map<string, { readonly kind: "dismissed" | "undone"; readonly flagId: string }>();
	const write = (
		kind: "dismissed" | "undone",
		flagId: string,
		requestId: string,
		snoozeUntil?: IsoDate,
	): Promise<FlagWriteAnswer> => {
		const failed = parts.fail();
		if (failed !== undefined) return failed;
		const before = seen.get(requestId);
		if (before !== undefined) {
			if (before.kind !== kind || before.flagId !== flagId) {
				return Promise.reject(new DataSourceError(USED, { status: 409, code: "conflict" }));
			}
			return Promise.resolve({ kind: "done", flagId, repeat: true });
		}
		if (snoozeUntil !== undefined && !snoozeAllowed(today(), snoozeUntil)) {
			return Promise.reject(
				new DataSourceError(SNOOZE_REFUSED_WORDS, { status: 400, code: "invalid_request" }),
			);
		}
		if (!raisedNow().some((flag) => flag.id === flagId)) {
			return Promise.resolve({ kind: "unknown", message: FLAG_UNKNOWN_WORDS });
		}
		seen.set(requestId, { kind, flagId });
		newest.set(flagId, { kind, snoozeUntil: snoozeUntil ?? null });
		return Promise.resolve({ kind: "done", flagId, repeat: false });
	};
	/** Who asked the admin about each price flag (one per flag, the first press), and what each request id did. */
	const asks = new Map<string, FlagAskedBy>();
	// The demo is one person at a time, so the admin's side starts with Morticia's ask already made (a Member's starts with none and can press it).
	if (parts.isAdmin) {
		for (const flag of raisedNow()) {
			if (flag.rule === "price-up") asks.set(flag.id, { byId: "morticia", byName: "Morticia" });
		}
	}
	const askPresses = new Map<string, { readonly flagId: string; readonly byId: string }>();
	const ask = (flagId: string, requestId: string): Promise<FlagWriteAnswer> => {
		const failed = parts.fail();
		if (failed !== undefined) return failed;
		if (parts.isAdmin) {
			return Promise.reject(
				new DataSourceError("The admin can update the recurring amount directly. Nothing was changed.", {
					status: 403,
					code: "forbidden",
				}),
			);
		}
		const before = askPresses.get(requestId);
		if (before !== undefined) {
			if (before.flagId !== flagId || before.byId !== parts.personId) {
				return Promise.reject(new DataSourceError(USED, { status: 409, code: "conflict" }));
			}
			return Promise.resolve({ kind: "done", flagId, repeat: true });
		}
		if (!raisedNow().some((flag) => flag.id === flagId && flag.rule === "price-up")) {
			return Promise.resolve({ kind: "unknown", message: FLAG_UNKNOWN_WORDS });
		}
		// One ask per flag: a second press, by anyone, tells the admin nothing new.
		if (asks.has(flagId)) return Promise.resolve({ kind: "done", flagId, repeat: true });
		askPresses.set(requestId, { flagId, byId: parts.personId });
		asks.set(flagId, {
			byId: parts.personId,
			byName: people.find((person) => person.id === parts.personId)?.name ?? "Someone",
		});
		return Promise.resolve({ kind: "done", flagId, repeat: false });
	};
	const mark = (entryId: string, marked: boolean, requestId: string): Promise<FlagMarkAnswer> => {
		const failed = parts.fail();
		if (failed !== undefined) return failed;
		const before = markPresses.get(requestId);
		if (before !== undefined) {
			if (before.entryId !== entryId || before.marked !== marked) {
				return Promise.reject(new DataSourceError(USED, { status: 409, code: "conflict" }));
			}
			return Promise.resolve({ kind: "done", entryId, marked, repeat: true });
		}
		if (!known(entryId)) return Promise.resolve({ kind: "unknown", message: MARK_UNKNOWN_WORDS });
		// A line already that way writes nothing: a second mark would be a second flag and lose the first one's answer.
		if (marksOn.has(entryId) === marked)
			return Promise.resolve({ kind: "done", entryId, marked, repeat: true });
		// A new mark past the most at once is refused with words and writes nothing (the Worker does the same: it would never be read).
		if (marked && [...marksOn.keys()].filter(known).length >= MARK_LIMIT) {
			return Promise.resolve({ kind: "unknown", message: MARK_LIMIT_WORDS });
		}
		markPresses.set(requestId, { entryId, marked });
		if (marked) {
			markCount += 1;
			marksOn.set(entryId, {
				id: `mock-mark-${String(markCount)}`,
				entryId,
				markedBy: parts.personId,
				markedByName: people.find((person) => person.id === parts.personId)?.name ?? "Someone",
				markedOn: today(),
			});
		} else {
			marksOn.delete(entryId);
		}
		return Promise.resolve({ kind: "done", entryId, marked, repeat: false });
	};
	return {
		markEntryForLater: mark,
		askAdminToUpdateFlag: ask,
		flagsSnapshot: () =>
			parts.fail() ??
			Promise.resolve(
				flagsFor(raisedNow(), {
					viewerId: parts.personId,
					viewerIsAdmin: parts.isAdmin,
					dismissed: new Set(
						[...newest].filter(([, row]) => hidesOn(row, today())).map(([flagId]) => flagId),
					),
					asked: asks,
					now: parts.now,
					timeZone: parts.timeZone,
				}),
			),
		dismissFlag: (flagId, requestId, snoozeUntil) => write("dismissed", flagId, requestId, snoozeUntil),
		undoDismissFlag: (flagId, requestId) => write("undone", flagId, requestId),
	};
}
