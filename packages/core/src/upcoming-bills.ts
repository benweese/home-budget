/**
 * The bills in a stretch of the forecast, day by day: the one reading "Week ahead" (`week-ahead.ts`) stands on and a bill
 * calendar can reuse. It reads the forecast's own lines and day balances and never adds a balance of its own: a bill is a
 * line that is money out and not yet happened, a day's ending balance is the forecast's.
 *
 * A **bill** is a planned entry (money out, status Planned) or a recurring occurrence no entry stands for yet (money out).
 * Not bills: money in, paychecks, zero amounts, Charged / Pending lines (already spent) and envelope reserves (money held
 * back, not owed). A planned bill whose day has passed counts today, as the forecast counts it, and says the day it was due.
 *
 * A **private** bill keeps its day and amount and nothing that names it (no name, note, id or tag): the household decided
 * amounts may show, never names (`hiddenEntryIdsOf`, the rule the Discord brief uses).
 */

import { compareDates, type IsoDate } from "./dates.ts";
import type { EntryStatus } from "./entries.ts";
import type { ForecastEntry, Forecast, ForecastLine } from "./forecast.ts";
import type { Envelope } from "./envelopes.ts";
import { PRIVATE_DESCRIPTION } from "./ledger.ts";

/** How a day's ending balance stands: fine, under the cushion (strictly), or below zero (strictly). */
export type BalanceLevel = "ok" | "under-cushion" | "below-zero";

/** One bill: signed cents (money out is negative). */
export interface UpcomingBill {
	/** Unique in the result: the day and the bill's place in it. Never an id, so a private bill leaks none. */
	readonly key: string;
	readonly date: IsoDate;
	/** What it is called; none for a private bill. A planned entry's name is its note. */
	readonly name?: string;
	readonly source: "recurring" | "entry";
	readonly amountCents: number;
	readonly private: boolean;
	/** A planned bill whose own day has passed (the forecast counts it today): the day it was due. */
	readonly wasDue?: IsoDate;
}

/** One day of the window with its bills and the forecast's ending balance. */
export interface BillDay {
	readonly date: IsoDate;
	readonly bills: readonly UpcomingBill[];
	/** What the day's bills add up to (zero or below). */
	readonly billsCents: number;
	/** The forecast's balance at the end of the day. */
	readonly endingCents: number;
	readonly level: BalanceLevel;
	/** The lowest ending balance in the window (the earliest day when two tie). */
	readonly lowest: boolean;
}

/** The bills of a stretch of the forecast. */
export interface UpcomingBills {
	readonly from: IsoDate;
	readonly to: IsoDate;
	/** Every day of the window the forecast covers, bills or not. */
	readonly days: readonly BillDay[];
	/** Every bill, in day order. */
	readonly bills: readonly UpcomingBill[];
	readonly count: number;
	/** What every bill adds up to (zero or below). */
	readonly totalCents: number;
	/** The lowest day of the window; none when the window holds no day. */
	readonly lowest?: { readonly date: IsoDate; readonly cents: number; readonly level: BalanceLevel };
}

/** What `upcomingBills` needs besides the forecast. */
export interface UpcomingBillsOptions {
	readonly cushionCents: number;
	/** Entries whose names are kept out (`hiddenEntryIdsOf`). */
	readonly hiddenEntryIds?: ReadonlySet<string>;
}

/** Where a balance stands against the cushion: below zero first, then under the cushion, both strict. */
export function balanceLevel(cents: number, cushionCents: number): BalanceLevel {
	return cents < 0 ? "below-zero" : cents < cushionCents ? "under-cushion" : "ok";
}

// The masked tag as a whole word (`#private`, any `:amount` after it), not the start of `#privateschool`.
const HIDDEN_TAG = /(^|[^\w#])#private(?!\w)/i;

/**
 * The entries that keep their names out of a sentence, found in the Member's-view snapshot the way its masks leave them: an
 * entry with a part in a private envelope, a Private transaction someone ticked (its note is the whole
 * {@link PRIVATE_DESCRIPTION}), or a note that still carries a hidden tag. Recurring items name no envelope, so none can be private.
 */
export function hiddenEntryIdsOf(ledger: {
	readonly envelopes: readonly Pick<Envelope, "id" | "private">[];
	readonly entries: readonly Pick<ForecastEntry, "id" | "note" | "parts">[];
}): ReadonlySet<string> {
	const privateEnvelopes = new Set(ledger.envelopes.filter((e) => e.private).map((e) => e.id));
	return new Set(
		ledger.entries
			.filter(
				(e) =>
					e.parts.some((p) => privateEnvelopes.has(p.envelopeId)) ||
					e.note === PRIVATE_DESCRIPTION ||
					HIDDEN_TAG.test(e.note),
			)
			.map((e) => e.id),
	);
}

const PLANNED: EntryStatus = "planned";

function billOf(
	line: ForecastLine,
	date: IsoDate,
	key: string,
	hidden: ReadonlySet<string>,
): UpcomingBill | undefined {
	if (line.kind === "recurring") {
		if (line.amountCents >= 0) return undefined;
		return { key, date, name: line.name, source: "recurring", amountCents: line.amountCents, private: false };
	}
	if (line.kind === "entry" && line.status === PLANNED && line.amountCents < 0) {
		const wasDue = line.pastDue ? { wasDue: line.entryDate } : {};
		if (hidden.has(line.entryId)) {
			return { key, date, source: "entry", amountCents: line.amountCents, private: true, ...wasDue };
		}
		return {
			key,
			date,
			name: line.note,
			source: "entry",
			amountCents: line.amountCents,
			private: false,
			...wasDue,
		};
	}
	return undefined;
}

/**
 * The bills from `from` to `to` (both days included), clipped to the days the forecast covers, grouped by day with each day's
 * ending balance, its level against the cushion and a mark on the lowest day. A backwards or outside window is empty.
 */
export function upcomingBills(
	forecast: Forecast,
	from: IsoDate,
	to: IsoDate,
	options: UpcomingBillsOptions,
): UpcomingBills {
	const hidden = options.hiddenEntryIds ?? new Set<string>();
	const first = compareDates(from, forecast.today) < 0 ? forecast.today : from;
	const last = compareDates(to, forecast.last) > 0 ? forecast.last : to;
	const inWindow = forecast.days.filter(
		(day) => compareDates(day.date, first) >= 0 && compareDates(day.date, last) <= 0,
	);
	let low: { date: IsoDate; cents: number } | undefined;
	for (const day of inWindow) {
		if (low === undefined || day.endingCents < low.cents) low = { date: day.date, cents: day.endingCents };
	}
	const days: BillDay[] = inWindow.map((day) => {
		const bills = day.lines.flatMap(
			(line, i) => billOf(line, day.date, `${day.date}#${String(i)}`, hidden) ?? [],
		);
		return {
			date: day.date,
			bills,
			billsCents: bills.reduce((sum, b) => sum + b.amountCents, 0),
			endingCents: day.endingCents,
			level: balanceLevel(day.endingCents, options.cushionCents),
			lowest: day.date === low?.date,
		};
	});
	const bills = days.flatMap((day) => day.bills);
	return {
		from: first,
		to: last,
		days,
		bills,
		count: bills.length,
		totalCents: days.reduce((sum, day) => sum + day.billsCents, 0),
		...(low === undefined
			? {}
			: {
					lowest: { date: low.date, cents: low.cents, level: balanceLevel(low.cents, options.cushionCents) },
				}),
	};
}
