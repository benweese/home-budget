/**
 * When a plan sets money aside, and how much the household can carry (MR-200, MR-201). A set-aside lands on a PAYDAY (a day a
 * paycheck item falls, after the weekend and holiday shift) or on the first day of an ENVELOPE WEEK (Tuesday to Monday, MR-054).
 * All of it is calendar-date math, so a daylight-saving change can never move a day.
 *
 * The headroom is read from the forecast (MR-100), not worked out again: what the forecast says each day ends with already has
 * the paychecks, the bills, the envelope reserves and the saved money of the plans (which sit in envelopes) taken out.
 */

import { addDays, compareDates, daysBetween, type IsoDate } from "../dates.ts";
import type { Forecast, ForecastInput } from "../forecast.ts";
import { PLAN_MAX_DAYS } from "./types.ts";
import { scheduledDates } from "../schedule.ts";
import { envelopeWeek } from "../weeks.ts";
import { type PlanPeriod, type PlanningFacts } from "./types.ts";

/** The days between paychecks when fewer than two are known. */
export const DEFAULT_PAY_GAP_DAYS = 14;

/** Every payday in `from`–`to`: each recurring item marked as a paycheck, on the day it really lands. Sorted, each day once. */
export function paydaysBetween(recurring: ForecastInput["recurring"], from: IsoDate, to: IsoDate): IsoDate[] {
	const days = new Set<IsoDate>();
	for (const item of recurring) {
		if (item.paycheck === undefined) continue;
		for (const { actual } of scheduledDates(item.schedule, from, to)) days.add(actual);
	}
	return [...days].sort(compareDates);
}

/** The first day of each envelope week that starts in `from`–`to`, in order. */
export function weekStartsBetween(from: IsoDate, to: IsoDate): IsoDate[] {
	const starts: IsoDate[] = [];
	let start = envelopeWeek(from).start;
	if (compareDates(start, from) < 0) start = addDays(envelopeWeek(from).end, 1);
	while (compareDates(start, to) <= 0) {
		starts.push(start);
		start = addDays(envelopeWeek(start).end, 1);
	}
	return starts;
}

/** How many days a typical paycheck period lasts: the paydays' span over their count less one, rounded down (14 when fewer than two). */
export function payGapDays(paydays: readonly IsoDate[]): number {
	const first = paydays.at(0);
	const last = paydays.at(-1);
	if (first === undefined || last === undefined || paydays.length < 2) return DEFAULT_PAY_GAP_DAYS;
	return Math.max(1, Math.floor(daysBetween(first, last) / (paydays.length - 1)));
}

/** The days a plan of this kind sets money aside in `from`–`to`. */
export function setAsideDays(
	period: PlanPeriod,
	planning: Pick<PlanningFacts, "paydays">,
	from: IsoDate,
	to: IsoDate,
): IsoDate[] {
	return period === "week"
		? weekStartsBetween(from, to)
		: planning.paydays.filter((d) => compareDates(d, from) >= 0 && compareDates(d, to) <= 0);
}

/** The days a new plan can set money aside: today through the longest a plan may run. */
export const futureSlots = (
	period: PlanPeriod,
	planning: Pick<PlanningFacts, "paydays">,
	today: IsoDate,
): IsoDate[] => setAsideDays(period, planning, today, addDays(today, PLAN_MAX_DAYS));

/**
 * The most that can be set aside on each of `slots` (days in order) while every day of the forecast still ends at or above the
 * cushion: for each day with at least one set-aside on or before it, the room above the cushion shared over the set-asides so
 * far, rounded down; the smallest of those. 0 when a day is already under the cushion or there is no slot in the forecast.
 */
export function headroomOver(forecast: Forecast, cushionCents: number, slots: readonly IsoDate[]): number {
	let best: number | undefined;
	let count = 0;
	let next = 0;
	for (const day of forecast.days) {
		while (next < slots.length && compareDates(slots.at(next) ?? day.date, day.date) <= 0) {
			count += 1;
			next += 1;
		}
		if (count === 0) continue;
		const room = day.endingCents - cushionCents;
		const each = room <= 0 ? 0 : Math.floor(room / count);
		best = best === undefined ? each : Math.min(best, each);
	}
	return best ?? 0;
}
