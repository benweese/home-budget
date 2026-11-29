import { addDays, daysBetween, parseIsoDate, weekday, type IsoDate } from "./dates.ts";

/** The first Tuesday-to-Monday envelope week. Weeks before it run Monday to Sunday. */
export const TUESDAY_WEEKS_FROM: IsoDate = parseIsoDate("2026-11-24");

/** The last Monday-to-Sunday week starts here and runs one extra day, through the Monday before Tuesday weeks. */
const BRIDGE_WEEK_START: IsoDate = addDays(TUESDAY_WEEKS_FROM, -8);

/** An envelope week: `start` and `end` are both inside it. */
export interface EnvelopeWeek {
	readonly start: IsoDate;
	readonly end: IsoDate;
}

/**
 * The envelope week holding `date`. From {@link TUESDAY_WEEKS_FROM} weeks run Tuesday to Monday; before it they
 * run Monday to Sunday, and the last of those runs eight days, through the Monday just before.
 */
export function envelopeWeek(date: IsoDate): EnvelopeWeek {
	if (daysBetween(TUESDAY_WEEKS_FROM, date) >= 0) {
		const start = addDays(date, -((weekday(date) + 5) % 7));
		return { start, end: addDays(start, 6) };
	}
	if (daysBetween(BRIDGE_WEEK_START, date) >= 0) {
		return { start: BRIDGE_WEEK_START, end: addDays(TUESDAY_WEEKS_FROM, -1) };
	}
	const start = addDays(date, -((weekday(date) + 6) % 7));
	return { start, end: addDays(start, 6) };
}
