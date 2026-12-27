/**
 * The days the API answers for. A day outside this range is a 400 instead of arithmetic that runs off the end of the
 * calendar (core's date math only covers years 1000 to 9999).
 */

import { isIsoDate } from "@home-budget/core";

/** The earliest day the API answers for (inclusive). */
export const FIRST_DAY = "2000-01-01";
/** The latest day the API answers for (inclusive). */
export const LAST_DAY = "2100-12-31";

/** True for a real `YYYY-MM-DD` day from {@link FIRST_DAY} through {@link LAST_DAY}. */
export const isDayInRange = (value: string): boolean =>
	isIsoDate(value) && value >= FIRST_DAY && value <= LAST_DAY;
