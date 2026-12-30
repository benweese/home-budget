/**
 * "Follow today": the demo household moved forward by whole weeks so the public demo reads as if it were this week.
 *
 * The fixtures are written for one Thursday (`demoToday`). A whole number of weeks keeps every weekday and every
 * every-N-weeks rhythm (paydays, the set-aside, the manicure) exactly as the fixtures have them, so the shift is one
 * number of days added to everything that is a moment in the week: entry days, envelope periods and moves, the
 * weekly rules' first and last day, the reconcile runs and the clock facts. Things that belong to the calendar, not the
 * week, stay where they are, and core works them out for the new day by itself:
 *
 *  - monthly and yearly rules (their day of the month, and the month they count from),
 *  - a setting that takes effect from a day (escrow, what is owed),
 *  - a weekly envelope amount's first day (always in the past, and always a Tuesday).
 *
 * A weekly rule's entry is not just moved: its day is asked from the rule again (`scheduledDates`), so an occurrence
 * that now lands on a bank holiday sits on the business day before it, exactly where the forecast would put it.
 *
 * Nothing here reads a clock: the caller passes the real moment in, so a test can pin it. Every name and number is
 * made up.
 */

import {
	addDays,
	dateInZone,
	isMemberFreshness,
	daysBetween,
	scheduledDates,
	type AddedFact,
	type DashboardSnapshot,
	type Envelope,
	type EnvelopeMove,
	type ForecastEntry,
	type ForecastRecurring,
	type JobHealthFacts,
	type MemberFreshnessFacts,
	type IsoDate,
	type LedgerSnapshot,
	type PartnerSnapshot,
	type BankAccountFacts,
	type PullFacts,
	type ReconcilePageEntry,
	type ReconcileSnapshot,
	type UndoOffer,
	type RecurringFacts,
	type RunFacts,
	type Schedule,
} from "@home-budget/core";
import { demoToday, settings } from "./addams.ts";

const DAY_MS = 86_400_000;

/**
 * How many days the demo moves so that its Thursday is the latest Thursday on or before `realNow`'s day in the household's
 * zone. Always a multiple of 7, and never negative (a clock before the fixtures' own Thursday leaves them as written).
 */
export function followDays(realNow: Date, timeZone: string = settings.timeZone): number {
	const behind = daysBetween(demoToday, dateInZone(realNow, timeZone));
	return behind <= 0 ? 0 : Math.floor(behind / 7) * 7;
}

/** A day moved by `days`. */
export function shiftDay(date: IsoDate, days: number): IsoDate {
	return days === 0 ? date : addDays(date, days);
}

/** An epoch-millisecond moment moved by `days`. */
export function shiftEpoch(ms: number, days: number): number {
	return ms + days * DAY_MS;
}

/** An instant as text (`2026-12-03T08:00:00Z` or with milliseconds) moved by `days`, written the way it was. */
export function shiftInstant(text: string, days: number): string {
	if (days === 0) return text;
	const moved = new Date(Date.parse(text) + days * DAY_MS);
	if (Number.isNaN(moved.getTime())) throw new RangeError(`Not an instant: ${text}`);
	const iso = moved.toISOString();
	return text.includes(".") ? iso : iso.replace(".000Z", "Z");
}

/** A rule moved by `days`: a weekly one keeps its rhythm; a monthly or yearly one is a calendar rule and stays. */
export function shiftSchedule(schedule: Schedule, days: number): Schedule {
	if (schedule.unit !== "week" || days === 0) return schedule;
	return {
		...schedule,
		start: shiftDay(schedule.start, days),
		...(schedule.end === undefined ? {} : { end: shiftDay(schedule.end, days) }),
	};
}

function shiftEntry(
	entry: ForecastEntry,
	days: number,
	rules: ReadonlyMap<string, ForecastRecurring>,
): ForecastEntry {
	const link = entry.recurring;
	if (link === undefined) return { ...entry, date: shiftDay(entry.date, days) };
	const rule = rules.get(link.itemId);
	// A rule the snapshot doesn't carry (a household with no paycheck set up) leaves nothing to ask: the entry just moves.
	if (rule === undefined) {
		return {
			...entry,
			date: shiftDay(entry.date, days),
			recurring: { ...link, scheduled: shiftDay(link.scheduled, days) },
		};
	}
	// An entry for a calendar rule's occurrence has nowhere to go (the rule keeps its day of the month): it stays, an
	// old occurrence. The fixtures have none; a test says so.
	if (rule.schedule.unit !== "week") return entry;
	const scheduled = shiftDay(link.scheduled, days);
	const occurrenceOf = (schedule: Schedule, on: IsoDate) =>
		scheduledDates(schedule, addDays(on, -7), addDays(on, 7)).find((o) => o.scheduled === on);
	const was = occurrenceOf(rule.schedule, link.scheduled);
	const occurrence = occurrenceOf(shiftSchedule(rule.schedule, days), scheduled);
	// An entry that sat on its rule's day is put on the rule's day again (a holiday moves it to the business day before). One
	// that had been moved off it (rolled forward by a reconcile) moves by the shift like any other entry.
	const date =
		occurrence !== undefined && was !== undefined && was.actual === entry.date
			? occurrence.actual
			: shiftDay(entry.date, days);
	return {
		...entry,
		date,
		recurring: { ...link, scheduled },
	};
}

function shiftEnvelope(envelope: Envelope, days: number): Envelope {
	const { cadence } = envelope;
	return {
		...envelope,
		// A weekly envelope's amounts stay: each is "from" a day long past. A one-off period is a stretch of days.
		cadence:
			cadence.kind === "custom"
				? { ...cadence, start: shiftDay(cadence.start, days), end: shiftDay(cadence.end, days) }
				: cadence,
		...(envelope.closedOn === undefined ? {} : { closedOn: shiftDay(envelope.closedOn, days) }),
	};
}

function shiftMove(move: EnvelopeMove, days: number): EnvelopeMove {
	return { ...move, periodStart: shiftDay(move.periodStart, days), madeOn: shiftDay(move.madeOn, days) };
}

function shiftFreshness(
	facts: JobHealthFacts | MemberFreshnessFacts,
	days: number,
): JobHealthFacts | MemberFreshnessFacts {
	const liveOk =
		facts.lastLiveOkAt === undefined ? {} : { lastLiveOkAt: shiftEpoch(facts.lastLiveOkAt, days) };
	if (isMemberFreshness(facts)) return { ...facts, ...liveOk };
	return {
		...facts,
		...liveOk,
		...(facts.lastFailedAt === undefined ? {} : { lastFailedAt: shiftEpoch(facts.lastFailedAt, days) }),
		...(facts.lastGoodPullAt === undefined ? {} : { lastGoodPullAt: shiftEpoch(facts.lastGoodPullAt, days) }),
		...(facts.bankDate === undefined ? {} : { bankDate: shiftDay(facts.bankDate, days) }),
	};
}

function shiftAdded(fact: AddedFact, days: number): AddedFact {
	return {
		...fact,
		addedAt: shiftInstant(fact.addedAt, days),
		updatedAt: shiftInstant(fact.updatedAt, days),
	};
}

/** Partner's snapshot (or the dashboard's, which is one with more) moved by `days`. The clock moves by the same days. */
export function shiftPartnerSnapshot<S extends PartnerSnapshot>(snapshot: S, days: number): S {
	if (days === 0) return snapshot;
	const { ledger } = snapshot;
	const rules = new Map(ledger.recurring.map((r) => [r.id, r]));
	return {
		...snapshot,
		freshness: shiftFreshness(snapshot.freshness, days),
		...(snapshot.added === undefined ? {} : { added: snapshot.added.map((a) => shiftAdded(a, days)) }),
		ledger: {
			...ledger,
			entries: ledger.entries.map((e) => shiftEntry(e, days, rules)),
			recurring: ledger.recurring.map((r) => ({ ...r, schedule: shiftSchedule(r.schedule, days) })),
			envelopes: ledger.envelopes.map((e) => shiftEnvelope(e, days)),
			moves: ledger.moves.map((m) => shiftMove(m, days)),
		},
	};
}

/**
 * The dashboard's own facts moved by `days`: when the savings balance was last read. Escrow and what is owed take effect
 * from a day and stay. Use it on a snapshot whose Partner half is already moved (the mock builds the two in that order).
 */
export function shiftDashboardFacts<S extends DashboardSnapshot>(snapshot: S, days: number): S {
	if (days === 0 || snapshot.savings === undefined) return snapshot;
	return { ...snapshot, savings: { ...snapshot.savings, asOfAt: shiftEpoch(snapshot.savings.asOfAt, days) } };
}

/** The whole dashboard snapshot moved by `days`: Partner's half, then its own facts. */
export function shiftDashboardSnapshot(snapshot: DashboardSnapshot, days: number): DashboardSnapshot {
	return shiftDashboardFacts(shiftPartnerSnapshot(snapshot, days), days);
}

/**
 * The Lynx Ledger's snapshot moved by `days`: the dashboard's snapshot (its entries, rules, envelopes, moves and clock facts),
 * then the one date its per-entry facts hold, the day the bank posted a bank entry (`postedOn`). Everything else in the
 * facts is not a date. Like the others it is the same snapshot back when `days` is 0.
 */
export function shiftLedgerSnapshot<S extends LedgerSnapshot>(snapshot: S, days: number): S {
	if (days === 0) return snapshot;
	const moved = shiftDashboardFacts(shiftPartnerSnapshot(snapshot, days), days);
	return {
		...moved,
		entryFacts: moved.entryFacts.map((f) =>
			f.postedOn === undefined ? f : { ...f, postedOn: shiftDay(f.postedOn, days) },
		),
	};
}

function shiftPageEntry(entry: ReconcilePageEntry, days: number): ReconcilePageEntry {
	return { ...entry, date: shiftDay(entry.date, days) };
}

function shiftRun(run: RunFacts, days: number): RunFacts {
	return {
		...run,
		startedAt: shiftInstant(run.startedAt, days),
		...(run.undoneAt === undefined ? {} : { undoneAt: shiftInstant(run.undoneAt, days) }),
	};
}

function shiftUndo(undo: UndoOffer | undefined, days: number): UndoOffer | undefined {
	if (undo === undefined || undo.kind === "none") return undo;
	const run = { ...undo.run, startedAt: shiftInstant(undo.run.startedAt, days) };
	return undo.kind === "ready" ? { ...undo, run } : { ...undo, run, at: shiftInstant(undo.at, days) };
}

function shiftPull(pull: PullFacts, days: number): PullFacts {
	return {
		...pull,
		pulledAt: shiftInstant(pull.pulledAt, days),
		bankUpdatedOn: pull.bankUpdatedOn === null ? null : shiftDay(pull.bankUpdatedOn, days),
	};
}

const shiftBankAccount = (account: BankAccountFacts, days: number): BankAccountFacts => ({
	...account,
	balanceAt: account.balanceAt === null ? null : shiftInstant(account.balanceAt, days),
	stuckSince: account.stuckSince === null ? null : shiftInstant(account.stuckSince, days),
});

/** The Reconcile page's snapshot moved by `days`. */
export function shiftReconcileSnapshot(snapshot: ReconcileSnapshot, days: number): ReconcileSnapshot {
	if (days === 0) return snapshot;
	const { needsAdmin } = snapshot;
	const undo = shiftUndo(snapshot.undo, days);
	return {
		...snapshot,
		...(undo === undefined ? {} : { undo }),
		runs: snapshot.runs.map((r) => shiftRun(r, days)),
		pulls: snapshot.pulls.map((p) => shiftPull(p, days)),
		bankAccounts: snapshot.bankAccounts.map((a) => shiftBankAccount(a, days)),
		needsAdmin: {
			amountDiffers: needsAdmin.amountDiffers.map((e) => shiftPageEntry(e, days)),
			dropAsks: needsAdmin.dropAsks.map((i) => ({
				...i,
				vanishedOn: shiftDay(i.vanishedOn, days),
				entry: shiftPageEntry(i.entry, days),
			})),
			didntPost: needsAdmin.didntPost.map((i) => ({
				...i,
				origin: shiftDay(i.origin, days),
				entry: shiftPageEntry(i.entry, days),
			})),
			notAtBank: needsAdmin.notAtBank.map((i) => ({ ...i, entry: shiftPageEntry(i.entry, days) })),
		},
	};
}

/** The recurring items the Reconcile page's entries came from, moved by `days`. */
export function shiftReconcileRecurring(
	recurring: ReadonlyMap<string, RecurringFacts>,
	days: number,
): ReadonlyMap<string, RecurringFacts> {
	if (days === 0) return recurring;
	return new Map([...recurring].map(([id, r]) => [id, { ...r, schedule: shiftSchedule(r.schedule, days) }]));
}
