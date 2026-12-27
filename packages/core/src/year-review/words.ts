/**
 * The words the year in review says, in one place. Money in sentences is plain money (`formatMoney`, MR-160: a size is not a
 * coloured figure); a length of work is in tenths of an hour; a share is a whole percent.
 */

import { formatMoney } from "../format.ts";
import { wholePercent } from "../insights/words.ts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** '2026-03-14' as "Mar 14, 2026". */
export function longDay(date: string): string {
	return `${MONTHS.at(Number(date.slice(5, 7)) - 1) ?? ""} ${String(Number(date.slice(8, 10)))}, ${date.slice(0, 4)}`;
}

/** '2026-03-14' as "Mar 14". */
export const monthDay = (date: string): string =>
	`${MONTHS.at(Number(date.slice(5, 7)) - 1) ?? ""} ${String(Number(date.slice(8, 10)))}`;

/** A count with the singular or plural noun. */
export const plural = (n: number, one: string, many: string): string =>
	`${String(n)} ${n === 1 ? one : many}`;

/** Tenths of an hour as words: 310 is "31 hours", 314 is "31.4 hours", 10 is "1 hour", 5 is "0.5 hours". */
export function hoursText(tenths: number): string {
	const whole = Math.floor(tenths / 10);
	const part = tenths % 10;
	const number = part === 0 ? String(whole) : `${String(whole)}.${String(part)}`;
	return `${number} ${tenths === 10 ? "hour" : "hours"}`;
}

/** Tenths of a week as words: 124 is "12.4 weeks", 10 is "1 week". */
export function weeksText(tenths: number): string {
	const whole = Math.floor(tenths / 10);
	const part = tenths % 10;
	const number = part === 0 ? String(whole) : `${String(whole)}.${String(part)}`;
	return `${number} ${tenths === 10 ? "week" : "weeks"}`;
}

/** A whole percent of `part` in `whole`, rounded half away from zero; 0 when `whole` is 0 or less. */
export function signedPercent(part: number, whole: number): number {
	const size = wholePercent(Math.abs(part), whole);
	return part < 0 ? -size : size;
}

/** `a` and `b` and ... in a sentence: "A", "A and B", "A, B and C". */
export function listWords(items: readonly string[]): string {
	if (items.length <= 1) return items.join("");
	return `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;
}

/** Plain money for a sentence. */
export const money = formatMoney;
