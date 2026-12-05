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

/** One envelope's numbers for one period. `budget` and `left` are undefined when no amount is in force. */
export interface EnvelopeSummary {
	readonly envelopeId: string;
	readonly period: EnvelopePeriod;
	readonly budget: number | undefined;
	readonly spent: number;
	readonly moved: number;
	readonly left: number | undefined;
	readonly over: boolean;
}

/** A weekly period's reserve stays open through the first Wednesday after it ends (late posts), then is 0. */
const OPEN_THROUGH_WEEKDAY = 3;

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

function summarise(
	envelope: Envelope,
	period: EnvelopePeriod,
	today: IsoDate,
	entries: readonly EnvelopeEntry[],
	moves: readonly EnvelopeMove[],
	envelopes: readonly Envelope[],
): EnvelopeSummary {
	const custom = envelope.cadence.kind === "custom";
	let spent = 0;
	for (const entry of entries) {
		const day = spendDay(entry);
		if (compareDates(day, today) > 0 || entry.amountCents === 0) continue;
		const inRange = custom ? compareDates(period.start, day) <= 0 : within(day, period);
		if (!inRange || (!custom && entry.amountCents > 0)) continue;
		const sign = entry.amountCents < 0 ? 1 : -1;
		for (const part of entry.parts) {
			assertCents(part.cents, "part cents");
			// Parts are positive spending, as resolveSplit returns them; the entry's sign says charge or refund.
			if (part.envelopeId === envelope.id) spent += sign * part.cents;
		}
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
	if (!isOpenOn(envelope, today) || summary.budget === undefined) return 0;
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
 * True when an open custom envelope should close by itself: nothing left. Reopening one at 0 left closes it again
 * unless its total is raised.
 */
export function shouldAutoClose(envelope: Envelope, summary: EnvelopeSummary): boolean {
	return (
		envelope.cadence.kind === "custom" &&
		!envelope.builtIn &&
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
