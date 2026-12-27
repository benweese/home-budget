/**
 * The week ahead: the bills due from today through the next six days, how much they come to, where the balance is lowest in
 * those days and whether it dips under the cushion or below zero. Built on {@link upcomingBills} over the same forecast the
 * dashboard builds, so no balance is worked out twice; this only picks, counts and words.
 *
 * Private bills keep their amount and day and lose their name (see `upcoming-bills.ts`). The Member's snapshot is what
 * the Partner page reads, so a Member sees exactly what the Partner page's facts allow.
 */

import { addDays, dateInZone, type IsoDate } from "./dates.ts";
import { buildForecast } from "./forecast.ts";
import { formatDay, formatMoney, signedMoney } from "./format.ts";
import type { PartnerSnapshot } from "./partner.ts";
import { hiddenEntryIdsOf, upcomingBills, type BillDay, type UpcomingBills } from "./upcoming-bills.ts";

/** How many days the week ahead covers, today included. */
export const WEEK_AHEAD_DAYS = 7;

/** The next seven days' bills and lowest balance, with a sentence. */
export interface WeekAhead {
	readonly from: IsoDate;
	readonly to: IsoDate;
	/** Each day of the week with its bills and ending balance. */
	readonly days: readonly BillDay[];
	/** Only the days that have a bill: which bills fall on which day. */
	readonly billDays: readonly BillDay[];
	readonly count: number;
	/** What the bills add up to (zero or below). */
	readonly totalCents: number;
	readonly cushionCents: number;
	readonly lowest: NonNullable<UpcomingBills["lowest"]>;
	/** The lowest day is under the cushion or below zero. */
	readonly dips: boolean;
	/** One line in plain words: "3 bills due this week, $412.00 in all; ...". */
	readonly sentence: string;
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/** The week's one line. The bills' total is a size ("$412.00 in all"); the balance is a figure and wears its minus. */
export function weekAheadSentence(week: Omit<WeekAhead, "sentence">, today: IsoDate): string {
	const only = week.billDays.length === 1 ? week.billDays.at(0) : undefined;
	const when =
		only === undefined ? "this week" : only.date === today ? "today" : `on ${formatDay(only.date)}`;
	const bills =
		week.count === 0
			? "No bills due this week"
			: `${plural(week.count, "bill", "bills")} due ${when}, ${formatMoney(Math.abs(week.totalCents))} in all`;
	const { date, cents, level } = week.lowest;
	const low = signedMoney(cents).text;
	const cushion = formatMoney(week.cushionCents);
	const balance =
		level === "below-zero"
			? `balance dips below zero to ${low} on ${formatDay(date)}`
			: level === "under-cushion"
				? `balance dips to ${low} on ${formatDay(date)}, under the ${cushion} cushion`
				: `lowest balance is ${low} on ${formatDay(date)}, above the ${cushion} cushion`;
	return `${bills}; ${balance}.`;
}

/** The week ahead at `now`, in the household's time zone. Throws only where the forecast does (a non-whole-cents amount). */
export function weekAhead(snapshot: PartnerSnapshot, now: Date): WeekAhead {
	const today = dateInZone(now, snapshot.timeZone);
	const forecast = buildForecast({ ...snapshot.ledger, today });
	const result = upcomingBills(forecast, today, addDays(today, WEEK_AHEAD_DAYS - 1), {
		cushionCents: snapshot.cushionCents,
		hiddenEntryIds: hiddenEntryIdsOf(snapshot.ledger),
	});
	// The forecast always covers the week, so there is a lowest day.
	const lowest = result.lowest;
	if (lowest === undefined) throw new RangeError("The forecast has no days");
	const parts = {
		from: result.from,
		to: result.to,
		days: result.days,
		billDays: result.days.filter((day) => day.bills.length > 0),
		count: result.count,
		totalCents: result.totalCents,
		cushionCents: snapshot.cushionCents,
		lowest,
		dips: lowest.level !== "ok",
	};
	return { ...parts, sentence: weekAheadSentence(parts, today) };
}
