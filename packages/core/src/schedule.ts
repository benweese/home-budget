/**
 * The schedule engine: when a recurring item falls. A schedule is a unit (week / month / year) repeated every N
 * units from a start date, with an optional end date, on a weekday (weeks) or a day of the month or "last"
 * (months, years), then shifted to a business day or not. Start and end are inclusive and apply to the
 * scheduled date. A rule change ends the old schedule and starts a new one ({@link changeSchedule}).
 */

import { businessDayOnOrAfter, businessDayOnOrBefore } from "./bank-calendar.ts";
import { addDays, daysBetween, parseIsoDate, weekday, type IsoDate, type Weekday } from "./dates.ts";

/** What happens when a date lands on a closed bank day: move to the business day before or after, or stay. */
export type Shift = "before" | "after" | "none";

interface ScheduleBase {
	/** Repeat every this many units: a whole number, 1 or more. */
	readonly every: number;
	/** The first day the schedule can fall on (inclusive). */
	readonly start: IsoDate;
	/** The last day the schedule can fall on (inclusive); none = no end. */
	readonly end?: IsoDate;
	readonly shift: Shift;
}

/** Every N weeks on a weekday, from the first such weekday on or after the start. */
export interface WeeklySchedule extends ScheduleBase {
	readonly unit: "week";
	readonly weekday: Weekday;
}

/**
 * Every N months (or years) on a day of the month, from the start's month. A day past the month's end falls on
 * its last day; `"last"` is always the last day. Years repeat in the start's month.
 */
export interface MonthlySchedule extends ScheduleBase {
	readonly unit: "month" | "year";
	readonly day: number | "last";
}

/** When something recurs: weekly on a weekday, or monthly or yearly on a day (MR-020). */
export type Schedule = WeeklySchedule | MonthlySchedule;

/** One time a schedule falls: the date it's scheduled for and the date it lands on after the shift. */
export interface Occurrence {
	readonly scheduled: IsoDate;
	readonly actual: IsoDate;
}

/** A shift never moves a date further than this, so searches widen the range by it. */
const SHIFT_WINDOW_DAYS = 7;

/** Everything wrong with a schedule, in plain words. Empty = valid. */
export function scheduleProblems(schedule: Schedule): string[] {
	const problems: string[] = [];
	if (!Number.isInteger(schedule.every) || schedule.every < 1) {
		problems.push('"every" must be a whole number of 1 or more');
	}
	if (schedule.end !== undefined && daysBetween(schedule.start, schedule.end) < 0) {
		problems.push("end date is before the start date");
	}
	if (
		schedule.unit === "week" &&
		!(Number.isInteger(schedule.weekday) && schedule.weekday >= 0 && schedule.weekday <= 6)
	) {
		problems.push("weekday must be 0 (Sunday) to 6 (Saturday)");
	}
	if (
		schedule.unit !== "week" &&
		schedule.day !== "last" &&
		!(Number.isInteger(schedule.day) && schedule.day >= 1 && schedule.day <= 31)
	) {
		problems.push('day must be 1–31 or "last"');
	}
	return problems;
}

/** The later of two dates. */
function later(a: IsoDate, b: IsoDate): IsoDate {
	return daysBetween(a, b) > 0 ? b : a;
}

/** The earlier of two dates. */
function earlier(a: IsoDate, b: IsoDate): IsoDate {
	return daysBetween(a, b) < 0 ? b : a;
}

function weeklyDates(schedule: WeeklySchedule, lo: IsoDate, hi: IsoDate): IsoDate[] {
	const anchor = addDays(schedule.start, (schedule.weekday - weekday(schedule.start) + 7) % 7);
	const step = 7 * schedule.every;
	const skip = Math.max(0, Math.ceil(daysBetween(anchor, lo) / step));
	const out: IsoDate[] = [];
	for (let date = addDays(anchor, skip * step); daysBetween(date, hi) >= 0; date = addDays(date, step)) {
		out.push(date);
	}
	return out;
}

/** Months since year 0 for a date: year × 12 + (month − 1). */
function monthIndex(date: IsoDate): number {
	return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
}

function firstOfMonth(index: number): IsoDate {
	const month = (index % 12) + 1;
	return parseIsoDate(`${String(Math.floor(index / 12))}-${String(month).padStart(2, "0")}-01`);
}

/** The `day` (clamped to the month's end) or last day of the month at `index`. */
function monthDay(index: number, day: number | "last"): IsoDate {
	const first = firstOfMonth(index);
	const last = index % 12 === 11 ? addDays(first, 30) : addDays(firstOfMonth(index + 1), -1);
	const target = day === "last" ? last : addDays(first, day - 1);
	return daysBetween(target, last) < 0 ? last : target;
}

function monthlyDates(schedule: MonthlySchedule, lo: IsoDate, hi: IsoDate): IsoDate[] {
	const step = schedule.unit === "year" ? 12 * schedule.every : schedule.every;
	const base = monthIndex(schedule.start);
	const out: IsoDate[] = [];
	for (let k = Math.max(0, Math.floor((monthIndex(lo) - base) / step)); ; k++) {
		const index = base + k * step;
		if (index > monthIndex(hi)) break;
		const date = monthDay(index, schedule.day);
		if (daysBetween(lo, date) >= 0 && daysBetween(date, hi) >= 0) out.push(date);
	}
	return out;
}

function shiftDate(date: IsoDate, shift: Shift): IsoDate {
	if (shift === "before") return businessDayOnOrBefore(date);
	if (shift === "after") return businessDayOnOrAfter(date);
	return date;
}

/**
 * The times `schedule` falls whose shifted (actual) date is in `from`–`to` (inclusive), sorted by actual date.
 * A scheduled date just outside the range still counts when its shift moves it in. An invalid schedule
 * ({@link scheduleProblems}) gives none.
 */
export function scheduledDates(schedule: Schedule, from: IsoDate, to: IsoDate): Occurrence[] {
	if (scheduleProblems(schedule).length > 0) return [];
	const lo = later(addDays(from, -SHIFT_WINDOW_DAYS), schedule.start);
	const searchTo = addDays(to, SHIFT_WINDOW_DAYS);
	const hi = schedule.end === undefined ? searchTo : earlier(searchTo, schedule.end);
	if (daysBetween(lo, hi) < 0) return [];
	const dates = schedule.unit === "week" ? weeklyDates(schedule, lo, hi) : monthlyDates(schedule, lo, hi);
	return dates
		.map((scheduled) => ({ scheduled, actual: shiftDate(scheduled, schedule.shift) }))
		.filter(({ actual }) => daysBetween(from, actual) >= 0 && daysBetween(actual, to) >= 0)
		.sort((a, b) => daysBetween(b.actual, a.actual));
}

/** The new rule in a change: a schedule without its start, which the change sets. */
export type ScheduleChange = Omit<WeeklySchedule, "start"> | Omit<MonthlySchedule, "start">;

/** The two rules after a change. */
export interface ChangedSchedule {
	readonly ended: Schedule;
	readonly started: Schedule;
}

/**
 * A rule change: `current` ends the day before `from`, and `next` starts on `from`, so the two never overlap
 * and leave no gap. The new rule's cycle starts again from `from` (an every-2-weeks rule anchors on the first
 * matching weekday on or after it; an every-3-months rule counts from its month), so pick a `from` that keeps
 * the cycle. Throws when `from` isn't after `current`'s start, `current` has already ended before it, or the
 * new rule is invalid ({@link scheduleProblems}).
 */
export function changeSchedule(current: Schedule, from: IsoDate, next: ScheduleChange): ChangedSchedule {
	if (daysBetween(current.start, from) <= 0) {
		throw new RangeError(`A change must start after the current rule's start (${current.start})`);
	}
	if (current.end !== undefined && daysBetween(current.end, from) > 1) {
		throw new RangeError(`The current rule already ended on ${current.end}`);
	}
	const started: Schedule = { ...next, start: from };
	const problems = scheduleProblems(started);
	if (problems.length > 0) throw new RangeError(`The new rule is invalid: ${problems.join("; ")}`);
	return { ended: { ...current, end: addDays(from, -1) }, started };
}
