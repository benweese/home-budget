/**
 * The spend check: "Can I spend this?". Cash flow first: the purchase comes off the forecast balances from its
 * date to the horizon, and no day may drop under the cushion, except a dip outside the lock window that the
 * mortgage pot can cover (then: ask). With an envelope, only the part beyond what's left in it (plus an accepted
 * pull) goes through cash flow, and an envelope that's over this week offers a pull. Check never moves money.
 */

import { addDays, daysBetween, parseIsoDate, type IsoDate } from "./dates.ts";
import { pullCandidates, type Envelope, type EnvelopeSummary } from "./envelopes.ts";
import { isInLockWindow, mortgagePot, type MortgageEntry } from "./mortgage.ts";

/** A forecast end-of-day balance, in cents. */
export interface DailyBalance {
	readonly date: IsoDate;
	readonly cents: number;
}

/** What the mortgage rules need: pot entries, shifted paydays, and the actual mortgage paydays. */
export interface MortgageFacts {
	readonly entries: readonly MortgageEntry[];
	readonly shifts: ReadonlyMap<IsoDate, IsoDate>;
	readonly paydays: readonly IsoDate[];
}

/** The lowest balance in the window after the purchase. */
export interface LowPoint {
	readonly date: IsoDate;
	readonly cents: number;
}

/**
 * What the forecast says about a purchase: yes, ask (the mortgage pot can cover the dip), no or unknown (MR-061).
 */
export type CashFlowResult =
	/** `lowest` is left out when nothing new leaves the forecast (an amount of 0). */
	| { readonly status: "yes"; readonly horizon: IsoDate; readonly lowest?: LowPoint }
	| { readonly status: "no"; readonly reason: "locked"; readonly horizon: IsoDate; readonly lowest: LowPoint }
	| {
			readonly status: "no";
			readonly reason: "pot too small";
			readonly horizon: IsoDate;
			readonly lowest: LowPoint;
			readonly shortfall: number;
			readonly needBy: IsoDate;
			readonly pot: number;
	  }
	| {
			readonly status: "ask";
			readonly horizon: IsoDate;
			readonly lowest: LowPoint;
			readonly shortfall: number;
			/** How far under the cushion that day already ends before this purchase (0 when it is at or above it); the rest of `shortfall` is the purchase. */
			readonly alreadyUnder: number;
			readonly needBy: IsoDate;
			readonly pot: number;
	  }
	| { readonly status: "unknown"; readonly reason: "forecast too short"; readonly horizon: IsoDate };

/**
 * How far a purchase is checked: a purchase on the 1st–14th through that month's 15th, on the 15th or later
 * through next month's 15th (the balance has to hold through the mortgage lock).
 */
export function spendHorizon(date: IsoDate): IsoDate {
	const year = Number(date.slice(0, 4));
	const month = Number(date.slice(5, 7));
	const fifteenth = (y: number, m: number): IsoDate =>
		parseIsoDate(`${String(y)}-${String(m).padStart(2, "0")}-15`);
	if (Number(date.slice(8, 10)) < 15) return fifteenth(year, month);
	return month === 12 ? fifteenth(year + 1, 1) : fifteenth(year, month + 1);
}

function assertCents(cents: number, what: string): void {
	if (!Number.isSafeInteger(cents)) throw new RangeError(`${what} must be whole cents: ${String(cents)}`);
}

/**
 * The cash-flow check for spending `amountCents` on `date` (0 when an envelope covers it all: always yes). Every day from the later of `date` and
 * `today` through the horizon needs a forecast balance.
 * - yes: no day goes under the cushion (exactly the cushion is fine).
 * - no (locked): a day under the cushion is in the lock window.
 * - no (pot too small): on a day under the cushion, that day's pot can't cover the shortfall.
 * - ask: every dip is outside the lock window and that day's pot covers it.
 * - unknown: the forecast doesn't reach the horizon.
 */
export function checkCashFlow(
	amountCents: number,
	date: IsoDate,
	today: IsoDate,
	cushionCents: number,
	balances: readonly DailyBalance[],
	mortgage: MortgageFacts,
): CashFlowResult {
	assertCents(amountCents, "amountCents");
	assertCents(cushionCents, "cushionCents");
	if (amountCents < 0) throw new RangeError("The amount can't be below $0");
	const start = daysBetween(today, date) > 0 ? date : today;
	const horizon = spendHorizon(start);
	// Nothing new leaves the forecast (an envelope covers it all): yes, whatever the forecast already does.
	if (amountCents === 0) return { status: "yes", horizon };
	const byDate = new Map(balances.map((b) => [b.date, b.cents]));
	const window: LowPoint[] = [];
	for (let day = start; daysBetween(day, horizon) >= 0; day = addDays(day, 1)) {
		const cents = byDate.get(day);
		if (cents === undefined) return { status: "unknown", reason: "forecast too short", horizon };
		assertCents(cents, "balance cents");
		window.push({ date: day, cents: cents - amountCents });
	}
	const lowest = window.reduce((low, p) => (p.cents < low.cents ? p : low));
	const under = window.filter((p) => p.cents < cushionCents);
	if (under.length === 0) return { status: "yes", horizon, lowest };
	if (under.some((p) => isInLockWindow(p.date, mortgage.paydays))) {
		return { status: "no", reason: "locked", horizon, lowest };
	}
	const potOn = (day: IsoDate): number => mortgagePot(mortgage.entries, day, mortgage.shifts);
	const uncovered = under.find((p) => potOn(p.date) < cushionCents - p.cents);
	if (uncovered) {
		return {
			status: "no",
			reason: "pot too small",
			horizon,
			lowest,
			shortfall: cushionCents - uncovered.cents,
			needBy: uncovered.date,
			pot: potOn(uncovered.date),
		};
	}
	return {
		status: "ask",
		horizon,
		lowest,
		shortfall: cushionCents - lowest.cents,
		alreadyUnder: Math.max(0, cushionCents - (lowest.cents + amountCents)),
		needBy: lowest.date,
		pot: potOn(lowest.date),
	};
}

/** Which week the purchase falls in, compared with today. */
export type EnvelopeWhen = "past" | "this" | "future";

/** How a purchase sits in its envelope's period: room, over (with pulls), closed (MR-184), no amount, or past. */
export type EnvelopeCheck =
	/** A past week: no check, it's logged there. */
	| { readonly status: "log"; readonly when: "past"; readonly envelopeId: string }
	/** No amount in force for that period. */
	| { readonly status: "unset"; readonly when: EnvelopeWhen; readonly envelopeId: string }
	/** The weekly envelope is closed for that week (MR-184): it holds nothing back, so cash flow takes the whole purchase. */
	| { readonly status: "closed"; readonly when: EnvelopeWhen; readonly envelopeId: string }
	| {
			readonly status: "ok";
			readonly when: EnvelopeWhen;
			readonly envelopeId: string;
			readonly left: number;
			readonly after: number;
	  }
	| {
			readonly status: "over";
			readonly when: EnvelopeWhen;
			readonly envelopeId: string;
			readonly left: number;
			/** What it's short by: the amount that lands the envelope at exactly 0. */
			readonly shortfall: number;
			/** Envelopes that can cover the shortfall alone (this week only). */
			readonly pulls: readonly EnvelopeSummary[];
	  };

/**
 * The envelope side of the check, for the period the purchase falls in. Over this week → pull candidates; over
 * in a future week → no pulls (cash flow takes the overage).
 */
export function checkEnvelope(
	summary: EnvelopeSummary,
	amountCents: number,
	today: IsoDate,
	summaries: readonly EnvelopeSummary[],
	envelopes: readonly Envelope[],
): EnvelopeCheck {
	assertCents(amountCents, "amountCents");
	if (amountCents < 0) throw new RangeError("The amount can't be below $0");
	const envelopeId = summary.envelopeId;
	const when: EnvelopeWhen =
		daysBetween(summary.period.end, today) > 0
			? "past"
			: daysBetween(today, summary.period.start) > 0
				? "future"
				: "this";
	if (when === "past") return { status: "log", when, envelopeId };
	if (summary.closed === true) return { status: "closed", when, envelopeId };
	if (summary.left === undefined) return { status: "unset", when, envelopeId };
	const after = summary.left - amountCents;
	if (after >= 0) return { status: "ok", when, envelopeId, left: summary.left, after };
	const shortfall = amountCents - summary.left;
	const pulls = when === "this" ? pullCandidates(envelopeId, shortfall, summaries, envelopes, today) : [];
	return { status: "over", when, envelopeId, left: summary.left, shortfall, pulls };
}

/**
 * How much of a purchase of `amountCents` its envelope already covers: what's left (never below 0) plus an
 * accepted pull (this week only), never more than the purchase. That part is already held back in the forecast;
 * `amountCents − covers` goes through {@link checkCashFlow}. Past or unset → 0.
 */
export function envelopeCovers(check: EnvelopeCheck, amountCents: number, pullCents = 0): number {
	assertCents(amountCents, "amountCents");
	assertCents(pullCents, "pullCents");
	if (check.status !== "ok" && check.status !== "over") return 0;
	const pull = check.when === "this" ? Math.max(0, pullCents) : 0;
	return Math.min(amountCents, Math.max(0, check.left) + pull);
}

/** The one answer to "Can I spend this?" (MR-062, MR-063). */
export type SpendAnswer =
	| { readonly answer: "yes"; readonly envelope?: EnvelopeCheck }
	| { readonly answer: "no"; readonly cash: CashFlowResult }
	| { readonly answer: "ask"; readonly reason: "stale data" | "cash flow"; readonly cash?: CashFlowResult }
	| { readonly answer: "unknown"; readonly cash: CashFlowResult }
	| {
			readonly answer: "pull";
			readonly envelope: Extract<EnvelopeCheck, { status: "over" }>;
			/** What a "No thanks" gets: yes, since cash flow already took the overage. */
			readonly decline: "yes";
	  };

/**
 * The answer shown. Stale data → ask. Cash flow first: anything but yes is the cash-flow answer (no pull offered).
 * Then the envelope: over this week with a pull available → offer it; otherwise yes.
 */
export function spendAnswer(
	cash: CashFlowResult,
	envelope: EnvelopeCheck | undefined,
	stale: boolean,
): SpendAnswer {
	if (stale) return { answer: "ask", reason: "stale data" };
	if (cash.status === "no") return { answer: "no", cash };
	if (cash.status === "ask") return { answer: "ask", reason: "cash flow", cash };
	if (cash.status === "unknown") return { answer: "unknown", cash };
	if (envelope?.status === "over" && envelope.pulls.length > 0) {
		return { answer: "pull", envelope, decline: "yes" };
	}
	return envelope === undefined ? { answer: "yes" } : { answer: "yes", envelope };
}

/**
 * Add it re-checks an accepted pull: it's written as a move only if the source envelope still has the shortfall
 * left. Otherwise nothing is written and the check runs again.
 */
export function pullStillCovers(source: EnvelopeSummary, shortfallCents: number): boolean {
	assertCents(shortfallCents, "shortfallCents");
	return source.left !== undefined && source.left >= shortfallCents;
}
