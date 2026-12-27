/**
 * The bill calendar: one month, day by day, of what is due and what comes in, with each day's ending balance and where it
 * stands against the cushion. It stands on {@link upcomingBills} (the bills, the day balances, the levels and the lowest day) over the
 * forecast the dashboard builds, so no balance is worked out twice; this adds the money coming in, lays the days out as weeks
 * and says how much of the month the forecast covers.
 *
 * The forecast covers {@link FORECAST_DAYS} days from today. A day before today or after the forecast has no balance and no
 * bills here: nothing is invented, the day says which side of the forecast it is on. Private bills keep their amount and day
 * and lose their name (see `upcoming-bills.ts`); so do private money-in lines.
 *
 * Money in is a planned entry or a recurring occurrence with a positive amount (a paycheck). Envelope reserves, zero amounts
 * and Charged / Pending lines are neither. No money rule is added.
 */

import {
	addDays,
	compareDates,
	dateInZone,
	parseIsoDate,
	weekday,
	type IsoDate,
	type Weekday,
} from "./dates.ts";
import { buildForecast, FORECAST_DAYS, type ForecastLine } from "./forecast.ts";
import type { PartnerSnapshot } from "./partner.ts";
import { hiddenEntryIdsOf, upcomingBills, type BalanceLevel, type UpcomingBill } from "./upcoming-bills.ts";

/** A month as `YYYY-MM`. */
export type CalendarMonth = string;

const MONTH = /^([1-9]\d{3})-(0[1-9]|1[0-2])$/;

const MONTH_NAMES = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
] as const;

/** True for a real month written `YYYY-MM` (years 1000 to 9999). */
export function isCalendarMonth(value: string): boolean {
	return MONTH.test(value);
}

/** The month a day is in. */
export function monthOf(date: IsoDate): CalendarMonth {
	return date.slice(0, 7);
}

/** The month `months` after `month` (before for a negative number). */
export function addMonths(month: CalendarMonth, months: number): CalendarMonth {
	if (!isCalendarMonth(month)) throw new RangeError(`Not a YYYY-MM month: ${JSON.stringify(month)}`);
	const index = Number(month.slice(0, 4)) * 12 + (Number(month.slice(5, 7)) - 1) + months;
	const year = Math.floor(index / 12);
	if (year < 1000 || year > 9999) throw new RangeError("Month out of range: years 1000 to 9999 only");
	return `${String(year)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** "December 2026". */
export function calendarMonthLabel(month: CalendarMonth): string {
	if (!isCalendarMonth(month)) throw new RangeError(`Not a YYYY-MM month: ${JSON.stringify(month)}`);
	return `${MONTH_NAMES.at(Number(month.slice(5, 7)) - 1) ?? ""} ${month.slice(0, 4)}`;
}

/** Where a day sits against the forecast: before today (nothing is known), inside it, or after its last day. */
export type DayState = "past" | "forecast" | "beyond";

/** How much of the month the forecast covers: none of it (all before today, or all after the forecast), some, or all. */
export type MonthCoverage = "past" | "beyond" | "partial" | "full";

/** A planned amount coming in: signed cents above zero. */
export interface IncomeLine {
	/** Unique in the result, never an id (so a private line leaks none). */
	readonly key: string;
	readonly date: IsoDate;
	/** None for a private line. */
	readonly name?: string;
	readonly amountCents: number;
	readonly private: boolean;
}

/** One day of the bill calendar: what is due, what comes in and where the balance ends. */
export interface CalendarDay {
	readonly date: IsoDate;
	readonly dayOfMonth: number;
	readonly weekday: Weekday;
	readonly today: boolean;
	readonly state: DayState;
	/** The bills due (money out); none outside the forecast. */
	readonly bills: readonly UpcomingBill[];
	/** The money coming in; none outside the forecast. */
	readonly income: readonly IncomeLine[];
	/** What the day's bills add up to (zero or below). */
	readonly billsCents: number;
	/** What comes in (zero or above). */
	readonly incomeCents: number;
	/** The forecast's balance at the end of the day; none outside the forecast. */
	readonly endingCents?: number;
	/** None outside the forecast. */
	readonly level?: BalanceLevel;
	/** The lowest day of the month's forecast days (the earliest when two tie). */
	readonly lowest: boolean;
}

/** One month of the bill calendar, ready to draw as a grid or a list. */
export interface BillCalendar {
	readonly month: CalendarMonth;
	/** "December 2026". */
	readonly label: string;
	readonly first: IsoDate;
	readonly last: IsoDate;
	readonly today: IsoDate;
	/** The first and last day the forecast covers. */
	readonly forecastFrom: IsoDate;
	readonly forecastTo: IsoDate;
	readonly coverage: MonthCoverage;
	readonly cushionCents: number;
	/** Every day of the month. */
	readonly days: readonly CalendarDay[];
	/** The month as Sunday-first rows of seven; a day outside the month is `undefined`. */
	readonly weeks: readonly (readonly (CalendarDay | undefined)[])[];
	/** The bills due in the month's forecast days. */
	readonly count: number;
	/** What those bills add up to (zero or below). */
	readonly totalCents: number;
	/** What comes in over the same days (zero or above). */
	readonly incomeCents: number;
	/** The lowest ending balance of the month's forecast days; none when none are covered. */
	readonly lowest?: { readonly date: IsoDate; readonly cents: number; readonly level: BalanceLevel };
	/** The month before, unless it is wholly before today; none then. */
	readonly previous?: CalendarMonth;
	/** The month after, up to the first one wholly beyond the forecast; none after that. */
	readonly next?: CalendarMonth;
}

/** The month's last day: the day before the first of the next, or December 31 at the end of the calendar (9999-12). */
function lastDayOf(month: CalendarMonth): IsoDate {
	if (month === "9999-12") return parseIsoDate("9999-12-31");
	return addDays(parseIsoDate(`${addMonths(month, 1)}-01`), -1);
}

/** The month `months` away, or none past the ends of the calendar (years 1000 to 9999). */
function neighbour(month: CalendarMonth, months: number): CalendarMonth | undefined {
	try {
		return addMonths(month, months);
	} catch {
		return undefined;
	}
}

const SUNDAY_FIRST = 7;

function incomeOf(
	line: ForecastLine,
	date: IsoDate,
	key: string,
	hidden: ReadonlySet<string>,
): IncomeLine | undefined {
	if (line.kind === "recurring") {
		if (line.amountCents <= 0) return undefined;
		return { key, date, name: line.name, amountCents: line.amountCents, private: false };
	}
	if (line.kind === "entry" && line.status === "planned" && line.amountCents > 0) {
		if (hidden.has(line.entryId)) return { key, date, amountCents: line.amountCents, private: true };
		return { key, date, name: line.note, amountCents: line.amountCents, private: false };
	}
	return undefined;
}

/**
 * `month` (default: the month of today) at `now`, in the household's time zone, from the same snapshot Partner's page reads, so
 * both people see exactly what its facts allow. Throws on a month that is not `YYYY-MM`, and where the forecast does (a
 * non-whole-cents amount).
 */
export function billCalendar(snapshot: PartnerSnapshot, now: Date, month?: CalendarMonth): BillCalendar {
	const today = dateInZone(now, snapshot.timeZone);
	const shown = month ?? monthOf(today);
	if (!isCalendarMonth(shown)) throw new RangeError(`Not a YYYY-MM month: ${JSON.stringify(shown)}`);
	const first = parseIsoDate(`${shown}-01`);
	const last = lastDayOf(shown);
	const forecast = buildForecast({ ...snapshot.ledger, today });
	const hidden = hiddenEntryIdsOf(snapshot.ledger);
	const window = upcomingBills(forecast, first, last, {
		cushionCents: snapshot.cushionCents,
		hiddenEntryIds: hidden,
	});
	const forecastDays = new Map(forecast.days.map((day) => [day.date, day]));
	const billDays = new Map(window.days.map((day) => [day.date, day]));
	const days: CalendarDay[] = [];
	// Count the days rather than step past the last one, which does not exist on 9999-12-31.
	for (let dayOfMonth = 1; dayOfMonth <= Number(last.slice(8, 10)); dayOfMonth++) {
		const date = addDays(first, dayOfMonth - 1);
		const base = { date, dayOfMonth, weekday: weekday(date), today: date === today };
		const billDay = billDays.get(date);
		const forecastDay = forecastDays.get(date);
		if (billDay === undefined || forecastDay === undefined) {
			days.push({
				...base,
				state: compareDates(date, today) < 0 ? "past" : "beyond",
				bills: [],
				income: [],
				billsCents: 0,
				incomeCents: 0,
				lowest: false,
			});
			continue;
		}
		const income = forecastDay.lines.flatMap(
			(line, i) => incomeOf(line, date, `${date}+${String(i)}`, hidden) ?? [],
		);
		days.push({
			...base,
			state: "forecast",
			bills: billDay.bills,
			income,
			billsCents: billDay.billsCents,
			incomeCents: income.reduce((sum, line) => sum + line.amountCents, 0),
			endingCents: billDay.endingCents,
			level: billDay.level,
			lowest: billDay.lowest,
		});
	}
	const covered = days.filter((day) => day.state === "forecast").length;
	const coverage: MonthCoverage =
		covered === days.length
			? "full"
			: covered > 0
				? "partial"
				: compareDates(last, today) < 0
					? "past"
					: "beyond";
	const lead = weekday(first);
	const cells: (CalendarDay | undefined)[] = [...Array.from({ length: lead }, () => undefined), ...days];
	while (cells.length % SUNDAY_FIRST !== 0) cells.push(undefined);
	const weeks = Array.from({ length: cells.length / SUNDAY_FIRST }, (_, i) =>
		cells.slice(i * SUNDAY_FIRST, (i + 1) * SUNDAY_FIRST),
	);
	const previous = shown > monthOf(today) ? neighbour(shown, -1) : undefined;
	const next = shown <= monthOf(forecast.last) ? neighbour(shown, 1) : undefined;
	return {
		month: shown,
		label: calendarMonthLabel(shown),
		first,
		last,
		today,
		forecastFrom: forecast.today,
		forecastTo: addDays(forecast.today, FORECAST_DAYS - 1),
		coverage,
		cushionCents: snapshot.cushionCents,
		days,
		weeks,
		count: window.count,
		totalCents: window.totalCents,
		incomeCents: days.reduce((sum, day) => sum + day.incomeCents, 0),
		...(window.lowest === undefined ? {} : { lowest: window.lowest }),
		...(previous === undefined ? {} : { previous }),
		...(next === undefined ? {} : { next }),
	};
}
