/**
 * Calendar dates as `'YYYY-MM-DD'` strings: no time of day and no time zone, so day math can't drift across a
 * daylight-saving change. A moment in time becomes a date only through {@link dateInZone}.
 */

declare const isoDateBrand: unique symbol;

/**
 * A valid calendar date written `'YYYY-MM-DD'`, years 1000–9999. Get one from {@link parseIsoDate} or
 * {@link dateInZone}.
 */
export type IsoDate = string & { readonly [isoDateBrand]: true };

/** Day of the week, Sunday = 0 through Saturday = 6. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const MS_PER_DAY = 86_400_000;
const ISO_DATE = /^([1-9]\d{3})-(\d{2})-(\d{2})$/;

/** True when `value` is a real calendar date written `'YYYY-MM-DD'`, years 1000–9999 (`'2026-02-30'` is false). */
export function isIsoDate(value: string): value is IsoDate {
	const match = ISO_DATE.exec(value);
	if (!match) return false;
	const [, y, m, d] = match;
	const ms = Date.UTC(Number(y), Number(m) - 1, Number(d));
	return new Date(ms).toISOString().slice(0, 10) === value;
}

/** Checks and returns `value` as an {@link IsoDate}; throws on anything else. */
export function parseIsoDate(value: string): IsoDate {
	if (!isIsoDate(value)) throw new RangeError(`Not a YYYY-MM-DD date: ${JSON.stringify(value)}`);
	return value;
}

// Read the year, month and day by position: re-parsing a whole date string for each comparison was most of the time
// a page with years of history spent in the forecast. An IsoDate is always a valid `YYYY-MM-DD`, so this is exact.
function toUtcMs(date: IsoDate): number {
	return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
}

function fromUtcMs(ms: number): IsoDate {
	const value = new Date(ms).toISOString().slice(0, 10);
	if (!isIsoDate(value)) throw new RangeError("Date out of range: years 1000–9999 only");
	return value;
}

/** The date `days` days after `date` (negative for before). */
export function addDays(date: IsoDate, days: number): IsoDate {
	if (!Number.isInteger(days)) throw new RangeError(`days must be a whole number: ${String(days)}`);
	return fromUtcMs(toUtcMs(date) + days * MS_PER_DAY);
}

/** Whole days from `from` to `to`: positive when `to` is later. */
export function daysBetween(from: IsoDate, to: IsoDate): number {
	return Math.round((toUtcMs(to) - toUtcMs(from)) / MS_PER_DAY);
}

/**
 * Orders two dates: negative when `a` is earlier, 0 when they are the same day, positive when `a` is later. The
 * same sign as `daysBetween(b, a)`, without the day math: a valid `YYYY-MM-DD` (years 1000–9999) sorts as text.
 */
export function compareDates(a: IsoDate, b: IsoDate): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/** The day of the week of `date`, Sunday = 0. */
export function weekday(date: IsoDate): Weekday {
	const day = new Date(toUtcMs(date)).getUTCDay();
	switch (day) {
		case 0:
		case 1:
		case 2:
		case 3:
		case 4:
		case 5:
		case 6:
			return day;
		default:
			throw new RangeError(`Unexpected weekday ${String(day)}`);
	}
}

// Building an Intl.DateTimeFormat costs far more than using one, and a page can format thousands of moments in one
// zone: keep one of each kind per zone. An unknown zone throws while building, so it is never kept.
const dayFormatters = new Map<string, Intl.DateTimeFormat>();
const momentFormatters = new Map<string, Intl.DateTimeFormat>();

function dayFormatter(timeZone: string): Intl.DateTimeFormat {
	let formatter = dayFormatters.get(timeZone);
	if (formatter === undefined) {
		formatter = new Intl.DateTimeFormat("en-CA", {
			timeZone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		});
		dayFormatters.set(timeZone, formatter);
	}
	return formatter;
}

function momentFormatter(timeZone: string): Intl.DateTimeFormat {
	let formatter = momentFormatters.get(timeZone);
	if (formatter === undefined) {
		formatter = new Intl.DateTimeFormat("en-CA", {
			timeZone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
		});
		momentFormatters.set(timeZone, formatter);
	}
	return formatter;
}

/**
 * The calendar date at `instant` in `timeZone` (an IANA name from settings, e.g. `'Europe/London'`). This is
 * the only place a moment in time becomes a date. Throws on an unknown time zone.
 */
export function dateInZone(instant: Date, timeZone: string): IsoDate {
	if (Number.isNaN(instant.getTime())) throw new RangeError("Invalid instant");
	const parts = dayFormatter(timeZone).formatToParts(instant);
	const part = (type: "year" | "month" | "day"): string => parts.find((p) => p.type === type)?.value ?? "";
	return parseIsoDate(`${part("year")}-${part("month")}-${part("day")}`);
}

/** A moment seen on a clock in a time zone: the calendar date and the time of day (24-hour). */
export interface ZonedMoment {
	readonly date: IsoDate;
	readonly hour: number;
	readonly minute: number;
}

/**
 * The date and the time of day at `instant` in `timeZone`, for showing when something happened. Use
 * {@link dateInZone} when only the date is needed. Throws on an unknown time zone.
 */
export function momentInZone(instant: Date, timeZone: string): ZonedMoment {
	if (Number.isNaN(instant.getTime())) throw new RangeError("Invalid instant");
	const parts = momentFormatter(timeZone).formatToParts(instant);
	const part = (type: "year" | "month" | "day" | "hour" | "minute"): string =>
		parts.find((p) => p.type === type)?.value ?? "";
	return {
		date: parseIsoDate(`${part("year")}-${part("month")}-${part("day")}`),
		hour: Number(part("hour")),
		minute: Number(part("minute")),
	};
}

/** How far the clock in `timeZone` is ahead of UTC at `utcMs`, in milliseconds (to the minute). */
function offsetAt(utcMs: number, timeZone: string): number {
	const shown = momentInZone(new Date(utcMs), timeZone);
	return Date.parse(`${shown.date}T${two(shown.hour)}:${two(shown.minute)}:00Z`) - utcMs;
}

const two = (n: number): string => String(n).padStart(2, "0");

/** Longer than any clock change can be from the moment asked for, and shorter than the gap between two changes. */
const AROUND_MS = 26 * 60 * 60 * 1000;

/**
 * The instant at which a clock in `timeZone` shows `date` at `hour:minute`: the other way round from
 * {@link momentInZone}, for turning a wall-clock time someone typed into a stored moment. A time that happens twice
 * (the clocks go back) gives the earlier one; a time that never happens (they go forward) gives the moment after
 * the change: the time moved on by the length of the gap (02:30 on a night the clocks skip 02:00 to 03:00 is 03:30; 00:00
 * where they skip 00:00 to 01:00 is 01:00). Throws on an unknown time zone.
 *
 * The wall time read as if it were UTC is within a day of the answer, so the zone's offsets a day either side of it are the
 * only two that can apply (before and after any change near it): each gives one candidate, and the earliest one that really
 * shows the wall time is the answer. If neither does, the time is in a gap, and the offset from before the change puts it
 * the gap's length later, after the change.
 */
export function instantInZone(date: IsoDate, hour: number, minute: number, timeZone: string): Date {
	const wall = Date.parse(`${date}T${two(hour)}:${two(minute)}:00Z`);
	const before = offsetAt(wall - AROUND_MS, timeZone);
	const after = offsetAt(wall + AROUND_MS, timeZone);
	const shows = (instant: number): boolean => offsetAt(instant, timeZone) === wall - instant;
	const candidates = [wall - before, wall - after].filter(shows);
	if (candidates.length > 0) return new Date(Math.min(...candidates));
	return new Date(wall - before);
}
