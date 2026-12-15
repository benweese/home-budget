/** The period a review covers, and how much of it the household's history reaches (MR-291). */

import { compareDates, daysBetween, parseIsoDate, type IsoDate } from "../dates.ts";
import { YEAR_REVIEW_FIRST_YEAR, type YearHistory, type YearPeriod } from "./types.ts";
import { longDay, monthDay } from "./words.ts";

/**
 * The calendar year asked for: the year of `today` up to today, or a past whole year. A year that is not a whole number, is before
 * {@link YEAR_REVIEW_FIRST_YEAR} or has not started is not a year to look back on, so it reads as this one.
 */
export function yearPeriod(today: IsoDate, asked: number | undefined): YearPeriod {
	const thisYear = Number(today.slice(0, 4));
	const year =
		asked !== undefined && Number.isInteger(asked) && asked >= YEAR_REVIEW_FIRST_YEAR && asked <= thisYear
			? asked
			: thisYear;
	const toDate = year === thisYear;
	return {
		year,
		start: parseIsoDate(`${String(year)}-01-01`),
		end: toDate ? today : parseIsoDate(`${String(year)}-12-31`),
		toDate,
		label: toDate ? `${String(year)} so far` : String(year),
	};
}

/**
 * How much of the period the history covers. `firstDay` is the household's first day on record. The figures cover from the later
 * of that and the period's start, so a history that began in March says "since Mar 14, 2026" and never passes for a whole year.
 * `hasData` is false when nothing at all is on record inside the period.
 */
export function yearHistory(
	period: YearPeriod,
	firstDay: IsoDate | undefined,
	hasData: boolean,
): YearHistory {
	if (firstDay === undefined || compareDates(firstDay, period.end) > 0 || !hasData) {
		return {
			state: "empty",
			...(firstDay === undefined ? {} : { firstDay }),
			daysCovered: 0,
			sinceText: "",
			coverText: period.toDate ? `so far in ${String(period.year)}` : `in ${String(period.year)}`,
		};
	}
	const partial = compareDates(firstDay, period.start) > 0;
	const coverStart = partial ? firstDay : period.start;
	const since = partial ? `since ${longDay(firstDay)}` : "";
	return {
		state: partial ? "partial" : "full",
		firstDay,
		coverStart,
		daysCovered: daysBetween(coverStart, period.end) + 1,
		sinceText: since,
		coverText: partial
			? period.toDate
				? since
				: `in ${String(period.year)}, from ${monthDay(firstDay)}`
			: period.toDate
				? `so far in ${String(period.year)}`
				: `in ${String(period.year)}`,
	};
}

/**
 * The years a person may look back on, newest first: this one, and each earlier one back to the year the household's history
 * began. A household with no history yet has only this year. A year with no entries in it before the first day is not offered.
 */
export function yearReviewYears(today: IsoDate, firstDay: IsoDate | undefined): number[] {
	const thisYear = Number(today.slice(0, 4));
	const first = firstDay === undefined ? thisYear : Number(firstDay.slice(0, 4));
	const from = Math.max(YEAR_REVIEW_FIRST_YEAR, Math.min(first, thisYear));
	return Array.from({ length: thisYear - from + 1 }, (_, i) => thisYear - i);
}
