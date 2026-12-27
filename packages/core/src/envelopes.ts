/**
 * Envelopes: named amounts of household money set aside for one kind of spending. Each is a record with a tag, a
 * kind (budget or fund), a cadence (weekly Tue–Mon, or custom from a start to an end date), open / closed, and a
 * private flag. One run of the cadence is an envelope period. The envelope reserve is computed for the
 * forecast, never stored.
 *
 * Which envelope an entry draws from (the entry's own envelope or split, else its alias's default) is decided
 * before these rules run and comes in as {@link EnvelopePart}s.
 */

import { addDays, compareDates, weekday, type IsoDate } from "./dates.ts";
import type { EntryStatus } from "./entries.ts";
import type { FundGoalTarget } from "./fund-goal.ts";
import { envelopeWeek } from "./weeks.ts";

/** Funded from the household's own cash flow, or by money someone gave the household for a purpose. */
export type EnvelopeKind = "budget" | "fund";

/** A weekly amount and the first day (a period start) it's in force. */
export interface WeeklyAmount {
	readonly from: IsoDate;
	readonly cents: number;
}

/** Every week Tue–Mon, with effective-dated amounts; or once, from `start` to `end` (inclusive), for `cents`. */
export type Cadence =
	| { readonly kind: "weekly"; readonly amounts: readonly WeeklyAmount[] }
	| { readonly kind: "custom"; readonly start: IsoDate; readonly end: IsoDate; readonly cents: number };

/**
 * A correction of what a fund has left (MR-138): the admin types what Left should be, and the app records the difference as
 * one dated line. It is not money: nothing in checking or in the Ledger moves. It counts like spending, so what the fund has
 * left, and what savings owes checking, follow from it. The old movements are never rewritten.
 */
export interface FundCorrection {
	readonly id: string;
	/** The day it counts from: on or after the fund's first day, and not after the day it was made. */
	readonly date: IsoDate;
	/** Whole cents taken off what the fund has left (positive: more was spent than recorded) or put back (negative). Never 0. */
	readonly cents: number;
	/** What the admin typed, or "" when nothing. */
	readonly note: string;
	/** The person who made it. */
	readonly by: string;
}

/** An envelope as the money rules read it. */
export interface Envelope {
	readonly id: string;
	readonly name: string;
	/** The tag that assigns an entry to it, e.g. `groceries`. Unique among envelopes. */
	readonly tag: string;
	readonly kind: EnvelopeKind;
	readonly cadence: Cadence;
	/** The day it was closed; none = open. */
	readonly closedOn?: IsoDate;
	/** Only the creator sees the name. */
	readonly private: boolean;
	/** The person id that created it. */
	readonly createdBy: string;
	/** One of the standing weekly envelopes: never closed, renamed or archived. */
	readonly builtIn: boolean;
	/**
	 * The first days of the weeks a weekly envelope is closed for (MR-184): that week it holds nothing back and shows as closed,
	 * and it opens again by itself the week after. Left out when there is none; a custom envelope never has one.
	 */
	readonly closedWeeks?: readonly IsoDate[];
	/** A fund's corrections that have not been undone (MR-138). Only a fund reads them; absent when there are none. */
	readonly corrections?: readonly FundCorrection[];
	/** Holds a savings plan (MR-220): it starts with nothing set aside, so it never closes by itself for having nothing left. */
	readonly plan?: true;
	/** A fund's goal (MR-320): an amount to reach and, optionally, a day to reach it by. Only a fund has one; absent when none is set. */
	readonly goal?: FundGoalTarget;
}

/** One run of an envelope's cadence: a week, or the custom date range. Both days inclusive. */
export interface EnvelopePeriod {
	readonly start: IsoDate;
	readonly end: IsoDate;
}

/** Part of an entry drawn from one envelope, in cents of spending (positive). */
export interface EnvelopePart {
	readonly envelopeId: string;
	readonly cents: number;
}

/**
 * An entry as the envelope rules see it: its date, amount (integer cents, negative = money out) and parts. `status`
 * and `spentOn` are optional; without them an entry counts on its own date (see {@link spendDay}).
 */
export interface EnvelopeEntry {
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly parts: readonly EnvelopePart[];
	/**
	 * A fund's "check back": money out that goes back to the giver. It is not spending, so a fund counts it as Returned. Only
	 * a fund reads it; on any other envelope it is ignored (MR-135).
	 */
	readonly fundReturn?: true;
	readonly status?: EntryStatus;
	/**
	 * The day the money was spent, for a line the bank pull has rolled forward since (the roll state's origin): a
	 * Charged or Pending line counts in the period holding this day, not the one holding its current date. Absent =
	 * the line never rolled, or the day isn't known.
	 */
	readonly spentOn?: IsoDate;
}

/** Money moved between two envelopes within one period, by a person, on a day. */
export interface EnvelopeMove {
	readonly periodStart: IsoDate;
	readonly from: string;
	readonly to: string;
	readonly cents: number;
	readonly by: string;
	readonly madeOn: IsoDate;
}

/**
 * What a fund holds, in four parts (MR-135): the amount it started with (it sits in savings, never in the Ledger's account),
 * what was spent out of it, what was given back, and what has come back into checking against it. All whole cents, never negative.
 * `adjusted` is the sum of the fund's corrections (MR-138): signed, taken off what is left when positive. It is left out when the
 * fund has no correction, so a fund nobody corrected reads as before.
 */
export interface FundFigures {
	readonly start: number;
	readonly spent: number;
	readonly returned: number;
	readonly paidBack: number;
	readonly adjusted?: number;
}

/**
 * One envelope's numbers for one period. `budget` and `left` are undefined when no amount is in force.
 * A fund (MR-135) reads the same shape: `budget` is its starting amount, `spent` everything that went out (spending and
 * what was given back), `left` the tally, and `fund` splits the money out from the money paid back.
 */
export interface EnvelopeSummary {
	readonly envelopeId: string;
	readonly period: EnvelopePeriod;
	readonly budget: number | undefined;
	readonly spent: number;
	readonly moved: number;
	readonly left: number | undefined;
	readonly over: boolean;
	readonly fund?: FundFigures;
	/** Set only when a weekly envelope is closed for this week (MR-184): its reserve is 0 and a page says "Closed this week". */
	readonly closed?: true;
}

/** A weekly period's reserve stays open through the first Wednesday after it ends (late posts), then is 0. */
const OPEN_THROUGH_WEEKDAY = 3;

/** What a card and a row say of a weekly envelope closed for the week (MR-184): in words, never only a colour. */
export const CLOSED_WEEK_WORDS = "Closed this week";

/** What a card says of a past week the envelope was closed for (MR-184): the week it was viewed for is not the one holding today. */
export const CLOSED_THAT_WEEK_WORDS = "Closed that week";

/** True when a weekly envelope is closed for the week that starts on `period.start` (MR-184). */
export const isWeekClosed = (envelope: Envelope, period: EnvelopePeriod): boolean =>
	envelope.cadence.kind === "weekly" && (envelope.closedWeeks ?? []).some((week) => week === period.start);

const dollars = (cents: number): string => "$" + (cents / 100).toFixed(2);

function assertCents(cents: number, what: string): void {
	if (!Number.isSafeInteger(cents)) throw new RangeError(`${what} must be whole cents: ${String(cents)}`);
}

const within = (date: IsoDate, period: EnvelopePeriod): boolean =>
	compareDates(period.start, date) <= 0 && compareDates(date, period.end) <= 0;

/** Friday, as {@link weekday} numbers days (Sunday = 0). */
const FRIDAY = 5;

/**
 * The day an entry's spend counts on. A Charged or Pending line is money already spent: when the bank pull rolled it
 * forward (`spentOn`, before its current date), it keeps counting on the day it was spent, so a Friday charge rolled
 * to Monday stays in the week it was spent in. Everything else counts on its own date: a Planned line is a plan, not
 * spending, and a Posted one is where the bank put it. A `spentOn` that isn't before the date (the line was moved
 * earlier by hand since) is stale and ignored.
 */
export function spendDay(entry: EnvelopeEntry): IsoDate {
	const spent = entry.status === "charged" || entry.status === "pending" ? entry.spentOn : undefined;
	return spent !== undefined && compareDates(spent, entry.date) < 0 ? spent : entry.date;
}

/** The envelope's period holding `date`, or undefined when a custom envelope doesn't cover it. */
export function envelopePeriod(envelope: Envelope, date: IsoDate): EnvelopePeriod | undefined {
	const cadence = envelope.cadence;
	if (cadence.kind === "weekly") return envelopeWeek(date);
	const period = { start: cadence.start, end: cadence.end };
	return within(date, period) ? period : undefined;
}

/** The amount in force for a period: the weekly amount on its first day, or the custom total. */
export function envelopeAmount(envelope: Envelope, period: EnvelopePeriod): number | undefined {
	const cadence = envelope.cadence;
	if (cadence.kind === "custom") return cadence.cents;
	let best: WeeklyAmount | undefined;
	for (const amount of cadence.amounts) {
		if (compareDates(amount.from, period.start) <= 0 && (!best || compareDates(best.from, amount.from) < 0)) {
			best = amount;
		}
	}
	return best?.cents;
}

/**
 * Problems with a split before it's saved: each part's amount (when given) must be more than 0 in whole cents,
 * one part at most may leave its amount off and take the rest, and the parts must add up to the entry to the
 * cent. Returns the parts with the rest filled in and parts for the same envelope added together, or the
 * problems (which block the save).
 */
export function resolveSplit(
	amountCents: number,
	parts: readonly { readonly envelopeId: string; readonly cents?: number }[],
): { readonly parts: EnvelopePart[] } | { readonly problems: string[] } {
	assertCents(amountCents, "amountCents");
	const total = Math.abs(amountCents);
	const problems: string[] = [];
	const rest = parts.filter((p) => p.cents === undefined);
	if (rest.length > 1) problems.push("only one part can leave its amount off and take the rest");
	let sum = 0;
	for (const part of parts) {
		if (part.cents === undefined) continue;
		if (!Number.isSafeInteger(part.cents) || part.cents <= 0) {
			problems.push(`the ${part.envelopeId} part must be more than $0, in whole cents`);
		} else {
			sum += part.cents;
		}
	}
	if (problems.length > 0) return { problems };
	const restPart = rest[0];
	if (restPart) {
		if (sum >= total) {
			return {
				problems: [
					`the parts add up to ${dollars(sum)}, leaving nothing for the ${restPart.envelopeId} part (the entry is ${dollars(total)})`,
				],
			};
		}
		return {
			parts: mergeParts([
				...parts.flatMap((p) =>
					p.cents === undefined ? [] : [{ envelopeId: p.envelopeId, cents: p.cents }],
				),
				{ envelopeId: restPart.envelopeId, cents: total - sum },
			]),
		};
	}
	if (sum !== total) {
		return { problems: [`the parts add up to ${dollars(sum)} but the entry is ${dollars(total)}`] };
	}
	return {
		parts: mergeParts(
			parts.flatMap((p) => (p.cents === undefined ? [] : [{ envelopeId: p.envelopeId, cents: p.cents }])),
		),
	};
}

/** Parts for the same envelope added together, in first-seen order. */
function mergeParts(parts: readonly EnvelopePart[]): EnvelopePart[] {
	const totals = new Map<string, number>();
	for (const part of parts) totals.set(part.envelopeId, (totals.get(part.envelopeId) ?? 0) + part.cents);
	return [...totals].map(([envelopeId, cents]) => ({ envelopeId, cents }));
}

/**
 * Problems with a move: an amount over 0 in whole cents, two different weekly envelopes, open on the move's day,
 * and made in the period it's for (moves never reach into another week).
 */
export function moveProblems(move: EnvelopeMove, envelopes: readonly Envelope[]): string[] {
	const problems: string[] = [];
	if (!Number.isSafeInteger(move.cents) || move.cents <= 0) problems.push("the amount must be more than $0");
	if (move.from === move.to) problems.push("from and to are the same envelope");
	for (const id of move.from === move.to ? [move.from] : [move.from, move.to]) {
		const envelope = envelopes.find((e) => e.id === id);
		if (!envelope) problems.push(`no envelope ${id}`);
		else if (envelope.cadence.kind !== "weekly") problems.push(`${envelope.name} isn't a weekly envelope`);
		else if (!isOpenOn(envelope, move.madeOn)) problems.push(`${envelope.name} is closed`);
	}
	if (envelopeWeek(move.madeOn).start !== move.periodStart) {
		problems.push(
			`a move can only be for the week it's made in (the week of ${envelopeWeek(move.madeOn).start})`,
		);
	}
	return problems;
}

/**
 * What stops a move into or out of a weekly envelope closed for the move's week (MR-184): it holds nothing back, so there is
 * nothing to move out of it or into it. Kept apart from {@link moveProblems} so a move made before the envelope was closed keeps
 * counting in its figures; only a new move is refused. Empty when neither end is closed that week.
 */
export function closedMoveProblems(move: EnvelopeMove, envelopes: readonly Envelope[]): string[] {
	const ids = move.from === move.to ? [move.from] : [move.from, move.to];
	return ids.flatMap((id) => {
		const envelope = envelopes.find((e) => e.id === id);
		return envelope !== undefined &&
			isWeekClosed(envelope, { start: move.periodStart, end: move.periodStart })
			? [`${envelope.name} is closed this week`]
			: [];
	});
}

/**
 * The last day a closed envelope can still be reopened: the last day of the envelope week (Tuesday to Monday) its closing day
 * falls in (MR-136). The day after, it is archived.
 */
export const reopenableThrough = (closedOn: IsoDate): IsoDate => envelopeWeek(closedOn).end;

/**
 * True when a closed custom envelope has been archived by the passing of its closing week (MR-136): its closing day's week has
 * ended. An archived envelope is hidden from every list and picker; it stays in the history with its entries, and nothing is
 * deleted. It is worked out from the closing day and the date, never stored, so no job has to run for it to be true. The
 * standing weekly envelopes are never closed, so never archived.
 */
export function isArchived(envelope: Pick<Envelope, "closedOn" | "builtIn">, today: IsoDate): boolean {
	return (
		!envelope.builtIn &&
		envelope.closedOn !== undefined &&
		compareDates(reopenableThrough(envelope.closedOn), today) < 0
	);
}

/** True when the envelope is open on `date` (closed from its `closedOn` day). */
export function isOpenOn(envelope: Envelope, date: IsoDate): boolean {
	return envelope.closedOn === undefined || compareDates(date, envelope.closedOn) < 0;
}

/**
 * An envelope's numbers for the period holding `date`. Entries count up to `today` (planned ones from their day;
 * pending ones count), each on its {@link spendDay}: its own date, except that a Charged or Pending line the bank
 * pull rolled forward counts on the day it was spent, even when it now sits after today.
 * - Weekly: spent = the envelope's parts of charges (money out) whose day is in the week; refunds and money in are
 *   ignored.
 * - Custom: spent = its parts of charges minus refunds on or after its start, including late ones after its
 *   end or after it closed (they stay in its history).
 *
 * Moved = net of this period's valid moves made by `today`. Left = budget − spent + moved.
 *
 * One call reads every entry. To summarise many envelopes and weeks over the same entries (the forecast does),
 * index them once with {@link entriesByDate} and call {@link envelopeSummaryIn}: the same numbers.
 */
export function envelopeSummary(
	envelope: Envelope,
	date: IsoDate,
	today: IsoDate,
	entries: readonly EnvelopeEntry[],
	moves: readonly EnvelopeMove[],
	envelopes: readonly Envelope[],
): EnvelopeSummary | undefined {
	const period = envelopePeriod(envelope, date);
	if (!period) return undefined;
	for (const entry of entries) assertCents(entry.amountCents, "amountCents");
	return summarise(envelope, period, today, entries, moves, envelopes);
}

/**
 * Entries in the order of the day each counts on ({@link spendDay}; the same day keeps its order), for reading the
 * ones in a date range without a full scan. Only {@link entriesByDate} may make one: a hand-built list that isn't in
 * that order gives wrong numbers.
 */
export interface EntriesByDate {
	readonly sorted: readonly EnvelopeEntry[];
}

/** Puts `entries` in spend-day order once; throws on an amount that isn't whole cents, as {@link envelopeSummary} does. */
export function entriesByDate(entries: readonly EnvelopeEntry[]): EntriesByDate {
	for (const entry of entries) assertCents(entry.amountCents, "amountCents");
	return { sorted: entries.toSorted((a, b) => compareDates(spendDay(a), spendDay(b))) };
}

/** The index of the first entry whose spend day is on or after `date` (the length when there is none). */
function firstOnOrAfter(sorted: readonly EnvelopeEntry[], date: IsoDate): number {
	let low = 0;
	let high = sorted.length;
	while (low < high) {
		const mid = (low + high) >>> 1;
		const found = sorted.at(mid);
		if (found !== undefined && compareDates(spendDay(found), date) < 0) low = mid + 1;
		else high = mid;
	}
	return low;
}

/**
 * {@link envelopeSummary} over an index: the same numbers, reading only the entries that can count for the period
 * (by spend day, from its start up to its end and `today`) instead of all of them.
 */
export function envelopeSummaryIn(
	envelope: Envelope,
	date: IsoDate,
	today: IsoDate,
	index: EntriesByDate,
	moves: readonly EnvelopeMove[],
	envelopes: readonly Envelope[],
): EnvelopeSummary | undefined {
	const period = envelopePeriod(envelope, date);
	if (!period) return undefined;
	// Nothing after `today` counts, and a weekly period ignores what comes after its end.
	const lastDay =
		envelope.cadence.kind === "weekly" && compareDates(period.end, today) < 0 ? period.end : today;
	const from = firstOnOrAfter(index.sorted, period.start);
	const to = firstOnOrAfter(index.sorted, addDays(lastDay, 1));
	return summarise(envelope, period, today, index.sorted.slice(from, to), moves, envelopes);
}

/**
 * What an entry counts as for one envelope: money spent (a charge), a refund of money spent (it comes off a custom
 * envelope's spent; a weekly envelope ignores it), money paid back against a fund, or money given back from it.
 */
export type EntryEffectKind = "spent" | "refund" | "paidBack" | "returned";

/** One entry's counted share of an envelope: its kind and the sum of the envelope's parts of it (positive cents). */
export interface EntryEffect {
	readonly kind: EntryEffectKind;
	readonly cents: number;
}

/**
 * Whether, and how, one entry counts in an envelope's period as of `today`: the single rule {@link envelopeSummary}
 * adds up, and the one the envelope's charge list reads, so the list and the totals can never disagree. Undefined when
 * the entry isn't counted (not in the period, after `today`, for nothing, a weekly envelope's refund, or no part of it
 * is this envelope's).
 * - A budget envelope counts each entry on its {@link spendDay}: a charge is spent, a refund comes off a custom
 *   envelope's spent (and is ignored by a weekly one).
 * - A fund counts each entry on its own date from the fund's first day: money in is paid back, money out is spent, or
 *   returned when it is marked as a return (MR-135).
 */
export function entryEffect(
	envelope: Envelope,
	period: EnvelopePeriod,
	today: IsoDate,
	entry: EnvelopeEntry,
): EntryEffect | undefined {
	const custom = envelope.cadence.kind === "custom";
	const fund = custom && envelope.kind === "fund";
	const day = fund ? entry.date : spendDay(entry);
	if (compareDates(day, today) > 0 || entry.amountCents === 0) return undefined;
	// A custom envelope (a fund too) counts from its first day on, late ones included; a week only its own days.
	if (custom ? compareDates(period.start, day) > 0 : !within(day, period)) return undefined;
	if (!custom && entry.amountCents > 0) return undefined;
	let cents = 0;
	let found = false;
	for (const part of entry.parts) {
		assertCents(part.cents, "part cents");
		if (part.envelopeId !== envelope.id) continue;
		found = true;
		cents += part.cents;
	}
	if (!found) return undefined;
	if (fund) {
		return {
			kind: entry.amountCents > 0 ? "paidBack" : entry.fundReturn === true ? "returned" : "spent",
			cents,
		};
	}
	return { kind: entry.amountCents < 0 ? "spent" : "refund", cents };
}

function summarise(
	envelope: Envelope,
	period: EnvelopePeriod,
	today: IsoDate,
	entries: readonly EnvelopeEntry[],
	moves: readonly EnvelopeMove[],
	envelopes: readonly Envelope[],
): EnvelopeSummary {
	const custom = envelope.cadence.kind === "custom";
	if (custom && envelope.kind === "fund") return summariseFund(envelope, period, today, entries);
	let spent = 0;
	for (const entry of entries) {
		const effect = entryEffect(envelope, period, today, entry);
		if (effect === undefined) continue;
		spent += effect.kind === "refund" ? -effect.cents : effect.cents;
	}
	let moved = 0;
	for (const move of moves) {
		if (move.periodStart !== period.start || compareDates(move.madeOn, today) > 0) continue;
		if (moveProblems(move, envelopes).length > 0) continue;
		if (move.to === envelope.id) moved += move.cents;
		if (move.from === envelope.id) moved -= move.cents;
	}
	const budget = envelopeAmount(envelope, period);
	const left = budget === undefined ? undefined : budget - spent + moved;
	return {
		envelopeId: envelope.id,
		period,
		budget,
		spent,
		moved,
		left,
		over: left !== undefined && left < 0,
		...(isWeekClosed(envelope, period) ? { closed: true as const } : {}),
	};
}

/**
 * A fund's numbers (MR-135). The fund's money sits in savings, so it is never in the Ledger: it is the amount the fund started
 * with (the form's Total). Money out with a part for the fund is paid from checking: it is spent (or returned, when marked as a
 * return) and comes off the fund. Money in with a part for the fund is checking being paid back from savings: it never raises
 * the fund, it only brings down what checking is owed. Entries count from the fund's first day up to `today`, late ones
 * included. A transfer from savings with no part for the fund is a money movement: internal, it changes nothing here.
 * A correction (MR-138) counts like spending, from its own day: it comes off what is left and adds to what is owed.
 */
function summariseFund(
	envelope: Envelope,
	period: EnvelopePeriod,
	today: IsoDate,
	entries: readonly EnvelopeEntry[],
): EnvelopeSummary {
	const start = envelope.cadence.kind === "custom" ? envelope.cadence.cents : 0;
	let paidBack = 0;
	let spent = 0;
	let returned = 0;
	for (const entry of entries) {
		const effect = entryEffect(envelope, period, today, entry);
		if (effect === undefined) continue;
		if (effect.kind === "paidBack") paidBack += effect.cents;
		else if (effect.kind === "returned") returned += effect.cents;
		else spent += effect.cents;
	}
	let adjusted = 0;
	let corrections = 0;
	for (const correction of envelope.corrections ?? []) {
		assertCents(correction.cents, "correction cents");
		if (compareDates(correction.date, period.start) < 0 || compareDates(correction.date, today) > 0) continue;
		adjusted += correction.cents;
		corrections += 1;
	}
	const left = start - spent - returned - adjusted;
	return {
		envelopeId: envelope.id,
		period,
		budget: start,
		spent: spent + returned + adjusted,
		moved: 0,
		left,
		over: left < 0,
		fund: { start, spent, returned, paidBack, ...(corrections > 0 ? { adjusted } : {}) },
	};
}

/** The last day a weekly period's reserve is open: the first Wednesday after the period ends. */
export function reserveOpenThrough(period: EnvelopePeriod): IsoDate {
	const after = addDays(period.end, 1);
	return addDays(after, (OPEN_THROUGH_WEEKDAY - weekday(after) + 7) % 7);
}

/**
 * The envelope reserve for a period: the full amount before it starts; what's left (0 when over) while it's open;
 * 0 once it's closed. A weekly period stays open through the first Wednesday after it ends; a custom one until the
 * envelope is closed. This is the amount; {@link reserveHoldDay} is the day the forecast holds it on, and the
 * Open total reads it as is.
 */
export function envelopeReserve(envelope: Envelope, summary: EnvelopeSummary, today: IsoDate): number {
	// A fund's money sits in savings, not in the account the forecast reads: it holds nothing back (MR-135).
	if (envelope.kind === "fund") return 0;
	if (!isOpenOn(envelope, today) || summary.budget === undefined) return 0;
	// A weekly envelope closed for this week holds nothing back (MR-184): what was spent still counts, what is unspent is free.
	if (summary.closed === true) return 0;
	if (compareDates(today, summary.period.start) < 0) return summary.budget;
	if (envelope.cadence.kind === "weekly" && compareDates(reserveOpenThrough(summary.period), today) < 0)
		return 0;
	return Math.max(summary.left ?? 0, 0);
}

/**
 * The day the forecast holds a period's reserve on, or undefined when it holds nothing.
 * - A weekly period's money sits on the period's first Friday (the Sheet's "Recurring ENVELOPE" placeholders do), or
 *   on its last day when no Friday falls inside it. When that day is before `today` there is nothing to hold: the
 *   week's money is spent or gone, and what is left of it is no longer the forecast's to hold.
 * - A custom or fund envelope sits on its start day, or on today once that has passed.
 */
export function reserveHoldDay(
	envelope: Envelope,
	period: EnvelopePeriod,
	today: IsoDate,
): IsoDate | undefined {
	if (envelope.cadence.kind === "custom") return compareDates(period.start, today) < 0 ? today : period.start;
	const friday = addDays(period.start, (FRIDAY - weekday(period.start) + 7) % 7);
	// The clamp to the period's end is for a period no Friday falls in; every real weekly period (seven days, or the
	// eight-day bridge) holds one, so it is a guard for hand-made periods, never reached from the calendar.
	const day = compareDates(friday, period.end) > 0 ? period.end : friday;
	return compareDates(day, today) < 0 ? undefined : day;
}

/**
 * True when an open custom budget envelope should close by itself: nothing left. Reopening one at 0 left closes it again
 * unless its total is raised. A fund never closes by itself: at 0 it is all spent, and its total can still be raised (MR-135).
 */
export function shouldAutoClose(envelope: Envelope, summary: EnvelopeSummary): boolean {
	return (
		envelope.cadence.kind === "custom" &&
		envelope.kind !== "fund" &&
		!envelope.builtIn &&
		envelope.plan !== true &&
		envelope.closedOn === undefined &&
		summary.left !== undefined &&
		summary.left <= 0
	);
}

/**
 * Envelopes that can cover a shortfall alone with a pull this period: other open weekly envelopes with at least
 * that much left, most left first. A pull is written as a move.
 */
export function pullCandidates(
	shortOf: string,
	shortfallCents: number,
	summaries: readonly EnvelopeSummary[],
	envelopes: readonly Envelope[],
	today: IsoDate,
): EnvelopeSummary[] {
	if (shortfallCents <= 0) return [];
	return summaries
		.filter((s) => {
			const envelope = envelopes.find((e) => e.id === s.envelopeId);
			return (
				envelope !== undefined &&
				s.envelopeId !== shortOf &&
				envelope.cadence.kind === "weekly" &&
				isOpenOn(envelope, today) &&
				s.closed !== true &&
				s.left !== undefined &&
				s.left >= shortfallCents
			);
		})
		.sort((a, b) => (b.left ?? 0) - (a.left ?? 0));
}

/**
 * Editor checks: a weekly envelope with no amount, a custom range that ends before it starts, and two open
 * envelopes with the same tag (a closed envelope's tag can be used again).
 */
export function envelopeProblems(envelopes: readonly Envelope[]): Map<string, string[]> {
	const problems = new Map<string, string[]>();
	const add = (id: string, problem: string): void => {
		problems.set(id, [...(problems.get(id) ?? []), problem]);
	};
	for (const envelope of envelopes) {
		if (envelope.cadence.kind === "weekly" && envelope.cadence.amounts.length === 0)
			add(envelope.id, "no amount");
		if (
			envelope.cadence.kind === "custom" &&
			compareDates(envelope.cadence.end, envelope.cadence.start) < 0
		) {
			add(envelope.id, "end date is before the start date");
		}
		const twin =
			envelope.closedOn === undefined
				? envelopes.find(
						(e) =>
							e.id !== envelope.id &&
							e.closedOn === undefined &&
							e.tag.toLowerCase() === envelope.tag.toLowerCase(),
					)
				: undefined;
		if (twin) add(envelope.id, `same tag as ${twin.name}`);
	}
	return problems;
}

/** The envelope's name for a viewer: undefined for a private envelope the viewer didn't create. */
export function envelopeNameFor(envelope: Envelope, viewerId: string): string | undefined {
	return envelope.private && envelope.createdBy !== viewerId ? undefined : envelope.name;
}
