/**
 * The rolling forecast: the next 90 days of the checking balance, from today. Computed from what's known, never
 * stored: no month tabs, no placeholder rows.
 *
 * Each day's ending balance is the opening balance (the bank's posted balance at the end of today) plus everything
 * that hasn't hit it yet:
 * - **Entries** of any status. A Posted entry dated today or earlier is already in the bank's balance, so it
 *   isn't counted again; everything else counts on its day. An entry dated before today that hasn't posted
 *   (Planned, Charged or Pending that never rolled) counts today and is marked past due.
 * - **Recurring items** on their schedule (after the weekend / holiday shift), except an occurrence an entry
 *   already stands for (the entry names the item and the scheduled date, so a rolled entry still counts once).
 *   While the Escrow split covers a month, an old mortgage set-aside item is left out of it (MR-181).
 * - **Envelope reserves** ({@link envelopeReserve}): a weekly period's reserve lands on the week's first Friday on
 *   or after its first day ({@link reserveHoldDay}), and nothing once that Friday has passed; a custom or fund
 *   envelope's lands on its start day, or today when that has passed. It holds what's left as of today (a Planned
 *   charge dated after today doesn't reduce it), so a planned charge dated later this week or in a future week
 *   counts on top of the reserve: the forecast leans cautious there, as the Sheet's placeholders did. A Charged or
 *   Pending line the bank pull rolled forward counts through its `spendDay`: the day it was spent, so it is in the
 *   week it was spent in and the reserve is not held for it a second time.
 *
 * The result carries the balances in the shape the spend check reads ({@link DailyBalance}) and the mortgage
 * facts it needs, so `checkCashFlow` runs over it unchanged.
 */

import { bankHolidayName } from "./bank-calendar.ts";
import { addDays, compareDates, daysBetween, parseIsoDate, weekday, type IsoDate } from "./dates.ts";
import {
	envelopeReserve,
	entriesByDate,
	envelopeSummaryIn,
	reserveHoldDay,
	type Envelope,
	type EnvelopeEntry,
	type EnvelopeMove,
} from "./envelopes.ts";
import { envelopeWeek } from "./weeks.ts";
import { mortgagePaydayShifts, type MortgageEntry, type MortgageKind } from "./mortgage.ts";
import {
	MORTGAGE_SPLIT_MIN_PAYCHECK_CENTS,
	MORTGAGE_TRANSFER_ID,
	MORTGAGE_TRANSFER_NAME,
	mortgageSplit,
	monthlyMortgageForMonth,
} from "./mortgage-split.ts";
import {
	occurrenceKey,
	occurrenceLookback,
	overridesByOccurrence,
	OCCURRENCE_MOVE_DAYS,
	type OccurrenceOverride,
} from "./occurrence-overrides.ts";
import { scheduledDates, type Occurrence, type Schedule } from "./schedule.ts";
import { spendHorizon, type DailyBalance, type MortgageFacts } from "./spend.ts";
import type { EntryStatus } from "./entries.ts";
import type { RecurringItemKind } from "./recurring-page.ts";

/** How many days the forecast covers, today included. */
export const FORECAST_DAYS = 90;

/** What a paycheck is: any paycheck sets a payday, a mortgage paycheck also moves the lock window. */
export type PaycheckKind = "paycheck" | "mortgage paycheck";

/** The occurrence of a recurring item an entry stands for. */
export interface RecurringLink {
	readonly itemId: string;
	/** The date the schedule put it on, before the shift (and before any rolling). */
	readonly scheduled: IsoDate;
}

/** An entry as the forecast reads it. `amountCents` is signed: negative = money out. */
export interface ForecastEntry extends EnvelopeEntry {
	readonly id: string;
	readonly status: EntryStatus;
	readonly note: string;
	/** Set when the entry stands for an occurrence of a recurring item: the forecast won't add that one again. */
	readonly recurring?: RecurringLink;
	/** Set when the entry is a mortgage pot entry (a set-aside, borrow or payback). */
	readonly mortgage?: MortgageKind;
}

/** A recurring item as the forecast reads it. `amountCents` is signed. */
export interface ForecastRecurring {
	readonly id: string;
	readonly name: string;
	readonly amountCents: number;
	readonly schedule: Schedule;
	readonly paycheck?: PaycheckKind;
	/** What the item is on the Recurring page (Bill, Subscription, Income...): a line made from it shows the same kind (MR-195). */
	readonly kind?: RecurringItemKind;
	/** The item reads as the old mortgage set-aside: it feeds the pot, and the Escrow split replaces it (MR-181). */
	readonly setAside?: boolean;
	/**
	 * Whose it is, when the item's name fits an alias with a usual owner (MR-186): a person id or `household`. Set by the Worker,
	 * which holds the aliases; the forecast only carries it onto the item's lines.
	 */
	readonly ownerId?: string;
	/**
	 * What the bank last posted for this item, signed (MR-255). Set by the Worker for a variable bill only: when it is not the rule's
	 * amount, the planned lines use it until the bank posts a new one. A single date can still be changed on its own (MR-251).
	 */
	readonly lastActualCents?: number;
}

/** A setting's amount from a day on (inclusive). The one in force is the latest `from`. */
export interface DatedAmount {
	readonly from: IsoDate;
	readonly cents: number;
	/** The setting was turned off from this day: nothing is in force. `cents` is 0 and not read. Only the Worker's optional-setting readers made one; no setting does now. */
	readonly off?: true;
}

/**
 * A planned need as the forecast reads it (MR-430): a cost the household knows is coming on a day. `costCents` is the cost itself (above 0);
 * the forecast counts it as money out. A want is never here, and a need with no day is left out by the caller.
 */
export interface ForecastPlannedCost {
	readonly id: string;
	readonly name: string;
	readonly costCents: number;
	readonly date: IsoDate;
}

/** Everything the 90-day forecast is built from. */
export interface ForecastInput {
	/** The first day of the forecast, in the household time zone. */
	readonly today: IsoDate;
	/** The bank's posted checking balance at the end of today, in cents. */
	readonly openingCents: number;
	/** Every entry that isn't archived, from before today as well (their envelope and pot facts count). */
	readonly entries: readonly ForecastEntry[];
	readonly recurring: readonly ForecastRecurring[];
	readonly envelopes: readonly Envelope[];
	readonly moves: readonly EnvelopeMove[];
	/**
	 * The monthly mortgage amount's history: the Escrow (MR-181). While one is in force, each paycheck of $2,000 or more
	 * gets a share of it as a "Mortgage to trust" transfer, and an old set-aside item is not counted (the split replaces it).
	 */
	readonly mortgageMonthly?: readonly DatedAmount[];
	/**
	 * Single dates of a recurring item changed or skipped on their own (MR-251). The item's rule is untouched; an override
	 * applies only while no entry stands for its occurrence.
	 */
	readonly overrides?: readonly OccurrenceOverride[];
	/** The planned needs that have a day (MR-430). Each is money out on its day; one dated before today counts today. */
	readonly plannedCosts?: readonly ForecastPlannedCost[];
}

/** An entry that counts on a day. */
export interface EntryLine {
	readonly kind: "entry";
	readonly entryId: string;
	readonly note: string;
	readonly status: EntryStatus;
	readonly amountCents: number;
	/** The day the entry sits on. Differs from the line's day only when it's past due. */
	readonly entryDate: IsoDate;
	/** Dated before today and not posted: counted today. */
	readonly pastDue: boolean;
	readonly paycheck?: PaycheckKind;
}

/** A recurring occurrence no entry stands for yet. */
export interface RecurringLine {
	readonly kind: "recurring";
	readonly itemId: string;
	readonly name: string;
	readonly scheduled: IsoDate;
	readonly amountCents: number;
	readonly paycheck?: PaycheckKind;
	/** Whose it is (see {@link ForecastRecurring.ownerId}). */
	readonly ownerId?: string;
	/** Set when this date was changed on its own (MR-251): what the rule says for it, so the line can say "was". */
	readonly rule?: { readonly name: string; readonly amountCents: number; readonly actual: IsoDate };
	/** The item is a variable bill: its amount changes from month to month (MR-255). */
	readonly variable?: true;
	/** Set when the amount is the last charge the bank posted, not the rule's (MR-255): what the rule says. */
	readonly lastCharge?: { readonly ruleCents: number };
}

/** A recurring occurrence a person skipped (MR-251): it counts nothing, and is kept to be put back. */
export interface SkippedOccurrence {
	readonly itemId: string;
	readonly name: string;
	readonly scheduled: IsoDate;
	/** The day it would have fallen on (shift applied). */
	readonly actual: IsoDate;
	/** What it would have been, signed. */
	readonly amountCents: number;
}

/** An envelope's reserve (negative: money held back). */
export interface ReserveLine {
	readonly kind: "reserve";
	readonly envelopeId: string;
	readonly periodStart: IsoDate;
	readonly amountCents: number;
}

/** A planned need (MR-430): money out on its day, with no entry or recurring item behind it. */
export interface PlannedCostLine {
	readonly kind: "planned-cost";
	readonly plannedId: string;
	readonly name: string;
	/** Negative: money out. */
	readonly amountCents: number;
	/** The day the need was planned for. Differs from the line's day only when it's past due. */
	readonly plannedFor: IsoDate;
	/** Dated before today: counted today. */
	readonly pastDue: boolean;
	readonly paycheck?: undefined;
}

/** One thing that moves a day's balance, told apart by `kind`. */
export type ForecastLine = EntryLine | RecurringLine | ReserveLine | PlannedCostLine;

/** What is special about a forecast day. */
export interface DayFlags {
	readonly today: boolean;
	readonly payday: boolean;
	readonly mortgagePayday: boolean;
	readonly weekend: boolean;
	/** The bank holiday's name. */
	readonly holiday?: string;
}

/** One day of the forecast: its end balance and what made it. */
export interface ForecastDay {
	readonly date: IsoDate;
	/** The balance at the end of the day, in cents. */
	readonly endingCents: number;
	/** The sum of the day's lines. */
	readonly changeCents: number;
	readonly flags: DayFlags;
	/** What makes up the day: entries first, then recurring items, then planned needs, then reserves. */
	readonly lines: readonly ForecastLine[];
}

/** The next 90 days of checking, computed fresh and never stored. */
export interface Forecast {
	readonly today: IsoDate;
	/** The last day: today + 89. */
	readonly last: IsoDate;
	readonly openingCents: number;
	readonly days: readonly ForecastDay[];
	/** Each day's ending balance, as the spend check reads them. */
	readonly balances: readonly DailyBalance[];
	/** Pot entries (all dates, plus the forecast's own trust transfers), shifted paydays and mortgage paydays. */
	readonly mortgage: MortgageFacts;
	/** The occurrences in the window a person skipped (MR-251), by the day they would have fallen on. They count nothing. */
	readonly skipped: readonly SkippedOccurrence[];
}

function assertCents(cents: number, what: string): void {
	if (!Number.isSafeInteger(cents)) throw new RangeError(`${what} must be whole cents: ${String(cents)}`);
}

const monthStart = (date: IsoDate): IsoDate => parseIsoDate(`${date.slice(0, 8)}01`);
const monthEnd = (date: IsoDate): IsoDate => addDays(monthStart(addDays(monthStart(date), 31)), -1);

/**
 * The amount of a dated setting in force on `day`: the latest `from` on or before it (the escrow, the
 * family-loan total: every effective-dated money setting has this shape). None when no amount has started yet.
 */
export function amountInForce(amounts: readonly DatedAmount[], day: IsoDate): number | undefined {
	let best: DatedAmount | undefined;
	for (const amount of amounts) {
		if (compareDates(amount.from, day) <= 0 && (!best || compareDates(best.from, amount.from) < 0)) {
			best = amount;
		}
	}
	return best?.off === true ? undefined : best?.cents;
}

/**
 * The 90 days from `input.today`. Pure: the same input always gives the same forecast. Throws on amounts that
 * aren't whole cents.
 */
export function buildForecast(input: ForecastInput): Forecast {
	const { today } = input;
	assertCents(input.openingCents, "openingCents");
	const last = addDays(today, FORECAST_DAYS - 1);
	const lines: ForecastLine[][] = Array.from({ length: FORECAST_DAYS }, () => []);
	const paydays = new Set<number>();
	const mortgagePaydays = new Set<number>();
	const index = (date: IsoDate): number => daysBetween(today, date);
	const put = (i: number, line: ForecastLine): void => {
		// Past the window: nothing to show. (Negative never comes in, but `.at` would wrap it.)
		if (i >= 0) lines.at(i)?.push(line);
	};
	const mark = (date: IsoDate, paycheck: PaycheckKind | undefined): void => {
		if (paycheck === undefined) return;
		// Days outside the window are never read.
		paydays.add(index(date));
		if (paycheck === "mortgage paycheck") mortgagePaydays.add(index(date));
	};

	const items = new Map(input.recurring.map((item) => [item.id, item]));
	const overrides = overridesByOccurrence(input.overrides);
	const skipped: SkippedOccurrence[] = [];
	const represented = new Set<string>();
	const potEntries: MortgageEntry[] = [];

	for (const entry of input.entries) {
		assertCents(entry.amountCents, "amountCents");
		if (entry.recurring) represented.add(occurrenceKey(entry.recurring.itemId, entry.recurring.scheduled));
		if (entry.mortgage) {
			potEntries.push({ date: entry.date, amountCents: entry.amountCents, kind: entry.mortgage });
		}
		const paycheck = entry.recurring ? items.get(entry.recurring.itemId)?.paycheck : undefined;
		const postedByToday = entry.status === "posted" && compareDates(entry.date, today) <= 0;
		const pastDue = !postedByToday && compareDates(entry.date, today) < 0;
		// A past-due paycheck lands today, so today is its payday; one posted before today is no payday here.
		mark(pastDue ? today : entry.date, paycheck);
		// Posted by today: the bank's balance already has it.
		if (postedByToday) continue;
		const line: EntryLine = {
			kind: "entry",
			entryId: entry.id,
			note: entry.note,
			status: entry.status,
			amountCents: entry.amountCents,
			entryDate: entry.date,
			pastDue,
			...(paycheck ? { paycheck } : {}),
		};
		put(pastDue ? 0 : index(entry.date), line);
	}

	const lockFrom = addDays(monthStart(today), -7);
	const lockTo = monthEnd(last);
	const mortgageOccurrences: Occurrence[] = [];
	const monthly = input.mortgageMonthly ?? [];
	for (const amount of monthly) {
		if (amount.off === true) continue;
		assertCents(amount.cents, "monthly mortgage cents");
		if (amount.cents < 0) throw new RangeError("The monthly mortgage can't be below $0");
	}
	// The split reads every qualifying paycheck from the lock window's start (a shifted payday before today still moves a
	// set-aside to its scheduled month) to the end of the month after the forecast's last (a next-month paycheck paid early
	// inside the window must see all of its month's paychecks), plus a week for a shift after.
	const splitOn = monthly.some((row) => row.off !== true && row.cents > 0);
	const splitTo = addDays(monthEnd(addDays(lockTo, 1)), 7);
	const splitPaychecks: Occurrence[] = [];
	if (splitOn) {
		for (const item of input.recurring) {
			if (item.paycheck !== undefined && item.amountCents >= MORTGAGE_SPLIT_MIN_PAYCHECK_CENTS) {
				splitPaychecks.push(...scheduledDates(item.schedule, lockFrom, splitTo));
			}
		}
	}
	// The months the split covers: a set-aside item is replaced only in these, so a month with no qualifying paycheck
	// keeps its set-asides rather than losing the money.
	const splitMonths = new Set(splitPaychecks.map((p) => p.scheduled.slice(0, 7)));
	for (const item of input.recurring) {
		assertCents(item.amountCents, "amountCents");
		if (item.paycheck === "mortgage paycheck") {
			mortgageOccurrences.push(...scheduledDates(item.schedule, lockFrom, lockTo));
		}
		// An item with an override is searched wider: one moved to a later day may start before today (MR-251).
		const hasOverride = input.overrides?.some((o) => o.itemId === item.id) === true;
		const found = hasOverride
			? scheduledDates(item.schedule, occurrenceLookback(today), addDays(last, OCCURRENCE_MOVE_DAYS))
			: scheduledDates(item.schedule, today, last);
		for (const { scheduled, actual: ruleActual } of found) {
			if (represented.has(occurrenceKey(item.id, scheduled))) continue;
			// The monthly amount replaces the set-aside items: counting both would put the money in twice.
			if (
				item.setAside &&
				splitMonths.has(scheduled.slice(0, 7)) &&
				monthlyMortgageForMonth(monthly, scheduled, today) !== undefined
			) {
				continue;
			}
			const override = overrides.get(occurrenceKey(item.id, scheduled));
			if (override?.action === "skip") {
				if (compareDates(ruleActual, today) >= 0 && compareDates(ruleActual, last) <= 0) {
					skipped.push({
						itemId: item.id,
						name: item.name,
						scheduled,
						actual: ruleActual,
						amountCents: item.amountCents,
					});
				}
				continue;
			}
			const actual = override?.day ?? ruleActual;
			// Past the window, or already gone by: nothing to show (an unplaced occurrence of a past day is not counted).
			if (compareDates(actual, today) < 0 || compareDates(actual, last) > 0) continue;
			const variable = item.kind === "variable bill";
			// A variable bill plans what the bank last posted for it, when that is another amount (MR-255).
			const lastCharge =
				variable &&
				item.lastActualCents !== undefined &&
				item.lastActualCents !== item.amountCents &&
				Math.sign(item.lastActualCents) === Math.sign(item.amountCents)
					? item.lastActualCents
					: undefined;
			const amountCents = override?.amountCents ?? lastCharge ?? item.amountCents;
			const name = override?.name ?? item.name;
			assertCents(amountCents, "amountCents");
			mark(actual, item.paycheck);
			put(index(actual), {
				kind: "recurring",
				itemId: item.id,
				name,
				scheduled,
				amountCents,
				...(item.paycheck ? { paycheck: item.paycheck } : {}),
				...(item.ownerId === undefined ? {} : { ownerId: item.ownerId }),
				...(override === undefined
					? {}
					: { rule: { name: item.name, amountCents: item.amountCents, actual: ruleActual } }),
				...(variable ? { variable: true as const } : {}),
				...(lastCharge === undefined || override?.amountCents !== undefined
					? {}
					: { lastCharge: { ruleCents: item.amountCents } }),
			});
			if (item.setAside) potEntries.push({ date: actual, amountCents, kind: "set-aside" });
		}
	}

	// The split's own paydays join the shift map only while it is on, so a household without it reads exactly as before.
	const shifts = mortgagePaydayShifts(
		splitOn ? [...mortgageOccurrences, ...splitPaychecks] : mortgageOccurrences,
	);
	for (const transfer of mortgageSplit({ today, monthly, paychecks: splitPaychecks, potEntries, shifts })) {
		if (compareDates(transfer.actual, last) > 0) continue;
		put(index(transfer.actual), {
			kind: "recurring",
			itemId: MORTGAGE_TRANSFER_ID,
			name: MORTGAGE_TRANSFER_NAME,
			scheduled: transfer.scheduled,
			amountCents: -transfer.cents,
		});
		potEntries.push({ date: transfer.actual, amountCents: -transfer.cents, kind: "set-aside" });
	}

	for (const cost of input.plannedCosts ?? []) {
		assertCents(cost.costCents, "costCents");
		if (cost.costCents <= 0)
			throw new RangeError(`A planned cost must be above $0: ${String(cost.costCents)}`);
		if (compareDates(cost.date, last) > 0) continue;
		const pastDue = compareDates(cost.date, today) < 0;
		put(pastDue ? 0 : index(cost.date), {
			kind: "planned-cost",
			plannedId: cost.id,
			name: cost.name,
			amountCents: -cost.costCents,
			plannedFor: cost.date,
			pastDue,
		});
	}

	const entriesIndex = entriesByDate(input.entries);
	for (const envelope of input.envelopes) {
		// From the week holding today: an earlier week's Friday has passed, so it holds nothing.
		const periods = envelope.cadence.kind === "custom" ? [envelope.cadence.start] : weekStarts(today, last);
		for (const date of periods) {
			const summary = envelopeSummaryIn(envelope, date, today, entriesIndex, input.moves, input.envelopes);
			if (!summary) continue;
			// A period that starts on or after the envelope's closing day never opens.
			if (envelope.closedOn !== undefined && compareDates(summary.period.start, envelope.closedOn) >= 0) {
				continue;
			}
			const day = reserveHoldDay(envelope, summary.period, today);
			if (day === undefined) continue;
			const reserve = envelopeReserve(envelope, summary, today);
			if (reserve <= 0) continue;
			put(index(day), {
				kind: "reserve",
				envelopeId: envelope.id,
				periodStart: summary.period.start,
				amountCents: -reserve,
			});
		}
	}

	const days: ForecastDay[] = [];
	let balance = input.openingCents;
	for (let i = 0; i < FORECAST_DAYS; i++) {
		const date = addDays(today, i);
		const dayLines = lines.at(i) ?? [];
		const ordered = [
			...dayLines.filter((l) => l.kind === "entry"),
			...dayLines.filter((l) => l.kind === "recurring"),
			...dayLines.filter((l) => l.kind === "planned-cost"),
			...dayLines.filter((l) => l.kind === "reserve"),
		];
		const changeCents = ordered.reduce((sum, l) => sum + l.amountCents, 0);
		balance += changeCents;
		const holiday = bankHolidayName(date);
		days.push({
			date,
			endingCents: balance,
			changeCents,
			flags: {
				today: i === 0,
				payday: paydays.has(i),
				mortgagePayday: mortgagePaydays.has(i),
				weekend: weekday(date) === 0 || weekday(date) === 6,
				...(holiday === undefined ? {} : { holiday }),
			},
			lines: ordered,
		});
	}

	const paydayDates = [...new Set(mortgageOccurrences.map((o) => o.actual))];
	return {
		today,
		last,
		openingCents: input.openingCents,
		days,
		balances: days.map((day) => ({ date: day.date, cents: day.endingCents })),
		mortgage: {
			entries: potEntries,
			shifts,
			paydays: paydayDates,
		},
		skipped: skipped.sort((a, b) => compareDates(a.actual, b.actual)),
	};
}

/** The first day of every envelope week from the one holding `from` through `to`. */
function weekStarts(from: IsoDate, to: IsoDate): IsoDate[] {
	const out: IsoDate[] = [];
	for (
		let week = envelopeWeek(from);
		daysBetween(week.start, to) >= 0;
		week = envelopeWeek(addDays(week.end, 1))
	) {
		out.push(week.start);
	}
	return out;
}

/** The lowest ending balance from today on; the earliest day when two tie. */
export function scariestDay(forecast: Forecast): DailyBalance {
	let low = forecast.balances.at(0);
	for (const balance of forecast.balances) if (low === undefined || balance.cents < low.cents) low = balance;
	if (low === undefined) throw new RangeError("A forecast has no days");
	return low;
}

/** The first payday after today and what the day's paychecks add up to (today's pay is already in the balance). */
export function nextPayday(forecast: Forecast): DailyBalance | undefined {
	const day = nextPaydayDay(forecast);
	return day ? { date: day.date, cents: paydayCents(day) } : undefined;
}

/** The first payday after today as a forecast day (its lines say which paychecks land); none when no payday is set up. */
export function nextPaydayDay(forecast: Forecast): ForecastDay | undefined {
	return forecast.days.find((d) => !d.flags.today && d.flags.payday);
}

/** The paychecks that land on a day (money in only; a paycheck already posted today is in the balance, not here). */
function paychecksOn(day: ForecastDay): ForecastLine[] {
	return day.lines.filter((l) => l.kind !== "reserve" && l.paycheck !== undefined && l.amountCents > 0);
}

/** What a day's paychecks add up to (see {@link paychecksOn}). */
export function paydayCents(day: ForecastDay): number {
	return paychecksOn(day).reduce((sum, l) => sum + l.amountCents, 0);
}

/** How many paychecks land on a day (a day with two shows "(2 checks)"). */
export function paydayChecks(day: ForecastDay): number {
	return paychecksOn(day).length;
}

/** The days that end under `thresholdCents` (strictly), earliest first. Under 0 is the overdraft days. */
export function daysUnder(forecast: Forecast, thresholdCents: number): DailyBalance[] {
	assertCents(thresholdCents, "thresholdCents");
	return forecast.balances.filter((b) => b.cents < thresholdCents);
}

/**
 * The latest purchase date the spend check can answer from a forecast starting `today`: its horizon
 * ({@link spendHorizon}) is the last forecast day or earlier. A purchase today always fits (the horizon is at most
 * a month and a half out), so the spend check never has to say the month isn't set up.
 */
export function latestSpendDate(today: IsoDate): IsoDate {
	const last = addDays(today, FORECAST_DAYS - 1);
	for (let day = last; daysBetween(today, day) >= 0; day = addDays(day, -1)) {
		if (daysBetween(spendHorizon(day), last) >= 0) return day;
	}
	throw new RangeError(`The forecast from ${today} doesn't reach a purchase's horizon`);
}
