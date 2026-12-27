/**
 * The low-balance warning (MR-350): a few days before the forecast dips under the household's cushion (the Settings number), say so, once.
 *
 * Pure: the snapshot, the moment and the options come in; the answer says what the forecast shows. Nothing here sends anything or
 * remembers anything (the Worker's job posts it and keeps the audit line that stops a repeat). It reads the same forecast the
 * dashboard builds (`buildForecast`), so the warning and the dashboard's own numbers can't disagree.
 *
 * - The window is today and the {@link LOW_BALANCE_LOOK_AHEAD_DAYS} days after it (1 to 14 when a caller asks for another).
 * - A day is **under the cushion** when its ending balance is below it, not equal to it. A cushion of $0.00 warns about a balance below zero.
 * - The warning is for the **first** such day in the window. Its causes are the money-out lines of that day, biggest first, but only when
 *   the day before was still at or above the cushion (a balance already under the cushion has no one bill to blame: `alreadyBelow`).
 * - **Private lines keep their amount and lose their name** (the household's rule for Discord): a cause of a private line has no `name`.
 * - **No verdict on old or missing bank data:** when the dashboard would show its stale banner, or has nothing to judge yet (the bank
 *   hasn't been read, no paycheck is set up), the answer is `unknown`, never a dip and never "all clear".
 * - **Once per dip:** the dip's key is its day. {@link lowBalanceAlertDue} says to ping again only for a new day, or for the same day
 *   when it now ends at least {@link LOW_BALANCE_WORSEN_CENTS} lower than the lowest figure already pinged.
 */

import { dashboardHome, type DashboardSnapshot } from "./dashboard.ts";
import { addDays, compareDates, daysBetween, type IsoDate } from "./dates.ts";
import { buildForecast, type ForecastLine } from "./forecast.ts";
import { PRIVATE_DESCRIPTION } from "./ledger.ts";

/** How many days past today the warning looks when the caller doesn't say. */
export const LOW_BALANCE_LOOK_AHEAD_DAYS = 5;

/** The shortest and the longest look-ahead a caller may ask for. */
export const LOW_BALANCE_MIN_LOOK_AHEAD_DAYS = 1;
/** The furthest ahead a caller may ask the warning to look. */
export const LOW_BALANCE_MAX_LOOK_AHEAD_DAYS = 14;

/** How much lower (in cents) the same dip must end before it is worth a second ping: $50.00. */
export const LOW_BALANCE_WORSEN_CENTS = 5000;

/** The cushion to warn at and how far ahead to look. */
export interface LowBalanceOptions {
	/** The balance to stay at or above, in whole cents, 0 or more. */
	readonly cushionCents: number;
	/** How many days past today to look: a whole number from 1 to 14. */
	readonly lookAheadDays: number;
}

/** One money-out line of the dip's day. A private line has no `name`. */
export interface LowBalanceCause {
	/** Negative: money out. */
	readonly amountCents: number;
	/** The bill's name; left out for a private line. */
	readonly name?: string;
}

/** The first day ahead that ends under the cushion, and what caused it (MR-350). */
export interface LowBalanceDip {
	/** The first day in the window whose ending balance is under the cushion; also the dip's key. */
	readonly date: IsoDate;
	/** That day's ending balance. */
	readonly balanceCents: number;
	/** 0 is today. */
	readonly daysAway: number;
	/** How far under the cushion it ends (always more than 0). */
	readonly shortfallCents: number;
	/** The balance was already under the cushion when the day began (today's opening included), so no bill of this day is the cause. */
	readonly alreadyBelow: boolean;
	/** The day's money-out entries and recurring items, biggest first, then by name; empty when `alreadyBelow`. */
	readonly causes: readonly LowBalanceCause[];
}

/** Why nothing can be said about the days ahead. */
export type LowBalanceUnknownReason = "stale" | "no-data";

/** All clear, unknown, or a dip. */
export type LowBalanceResult =
	/** No day in the window ends under the cushion. */
	| { readonly kind: "clear" }
	/** The bank data is old or missing, so nothing can be said either way. */
	| { readonly kind: "unknown"; readonly reason: LowBalanceUnknownReason }
	| { readonly kind: "dip"; readonly dip: LowBalanceDip };

// The masked tag (privacy.ts PRIVATE_TAG) as a whole word (`#private`, any `:amount` after it), not the start of `#privateschool`.
const HIDDEN_TAG = /(^|[^\w#])#private(?!\w)/i;

/**
 * The entries whose name is kept out of a shared message (the household decision: a private bill shows its day and amount, never its
 * name), found in the Member's-view snapshot the way its masks leave it: an entry with a part in a private envelope (another person's is
 * an opaque `private-N` id with `private: true`), a Private transaction someone else ticked (its note is the whole
 * {@link PRIVATE_DESCRIPTION}), or a note that still carries a hidden tag (`#private`, as a second guard). Recurring items name no
 * envelope, so none can be private.
 */
export function privateEntryIds(snapshot: DashboardSnapshot): ReadonlySet<string> {
	const privateEnvelopes = new Set(snapshot.ledger.envelopes.filter((e) => e.private).map((e) => e.id));
	return new Set(
		snapshot.ledger.entries
			.filter(
				(e) =>
					e.parts.some((p) => privateEnvelopes.has(p.envelopeId)) ||
					e.note === PRIVATE_DESCRIPTION ||
					HIDDEN_TAG.test(e.note),
			)
			.map((e) => e.id),
	);
}

function causeOf(line: ForecastLine, hidden: ReadonlySet<string>): LowBalanceCause | undefined {
	if (line.kind === "reserve" || line.amountCents >= 0) return undefined;
	if (line.kind === "recurring" || line.kind === "planned-cost") {
		return { amountCents: line.amountCents, name: line.name };
	}
	return hidden.has(line.entryId)
		? { amountCents: line.amountCents }
		: { amountCents: line.amountCents, name: line.note };
}

/** Biggest money out first (the most negative), then by name (a nameless private line last), so the order never depends on the forecast's. */
function byWeight(a: LowBalanceCause, b: LowBalanceCause): number {
	if (a.amountCents !== b.amountCents) return a.amountCents - b.amountCents;
	if (a.name === b.name) return 0;
	if (a.name === undefined) return 1;
	if (b.name === undefined) return -1;
	return a.name < b.name ? -1 : 1;
}

/**
 * What the forecast says about the cushion at `now`. Throws a RangeError for a cushion that isn't whole cents (0 or more) or a
 * look-ahead that isn't a whole number from 1 to 14: those are a caller's bug, not data.
 */
export function lowBalanceWarning(
	snapshot: DashboardSnapshot,
	now: Date,
	options: LowBalanceOptions,
): LowBalanceResult {
	const { cushionCents, lookAheadDays } = options;
	if (!Number.isSafeInteger(cushionCents) || cushionCents < 0) {
		throw new RangeError(`The cushion must be whole cents, 0 or more: ${String(cushionCents)}`);
	}
	if (
		!Number.isInteger(lookAheadDays) ||
		lookAheadDays < LOW_BALANCE_MIN_LOOK_AHEAD_DAYS ||
		lookAheadDays > LOW_BALANCE_MAX_LOOK_AHEAD_DAYS
	) {
		throw new RangeError(
			`The look-ahead must be a whole number of days from ${String(LOW_BALANCE_MIN_LOOK_AHEAD_DAYS)} to ${String(LOW_BALANCE_MAX_LOOK_AHEAD_DAYS)}: ${String(lookAheadDays)}`,
		);
	}
	const home = dashboardHome(snapshot, now);
	// The dashboard's own two reasons to say nothing: old numbers, and nothing to judge yet.
	if (home.freshness.stale) return { kind: "unknown", reason: "stale" };
	if (home.verdict.noVerdict !== undefined) return { kind: "unknown", reason: "no-data" };
	const forecast = buildForecast({ ...snapshot.ledger, today: home.today });
	const last = addDays(home.today, lookAheadDays);
	let before = forecast.openingCents;
	for (const day of forecast.days) {
		if (compareDates(day.date, last) > 0) break;
		if (day.endingCents < cushionCents) {
			const alreadyBelow = before < cushionCents;
			const hidden = privateEntryIds(snapshot);
			const causes = alreadyBelow
				? []
				: day.lines.flatMap((line) => causeOf(line, hidden) ?? []).sort(byWeight);
			return {
				kind: "dip",
				dip: {
					date: day.date,
					balanceCents: day.endingCents,
					daysAway: daysBetween(home.today, day.date),
					shortfallCents: cushionCents - day.endingCents,
					alreadyBelow,
					causes,
				},
			};
		}
		before = day.endingCents;
	}
	return { kind: "clear" };
}

/**
 * Whether a dip is worth a message, given the balances this same dip day was already pinged with: yes when it never was, or when it
 * now ends at least {@link LOW_BALANCE_WORSEN_CENTS} below the lowest of them. Getting better, or worse by less, is silent; a dip
 * on another day is a different dip and has no history.
 */
export function lowBalanceAlertDue(dip: LowBalanceDip, alreadyPingedCents: readonly number[]): boolean {
	if (alreadyPingedCents.length === 0) return true;
	return dip.balanceCents <= Math.min(...alreadyPingedCents) - LOW_BALANCE_WORSEN_CENTS;
}
