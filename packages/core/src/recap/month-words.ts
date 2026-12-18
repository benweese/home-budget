/**
 * Reading a month from words (Discord's `/recap month:` and Bob's questions): "2026-11", "november", "nov 2025", "last month".
 * Pure: the household's current month comes in. Anything it can't read is `undefined`, never a guess.
 */

import { addMonths, type MonthKey } from "../insights/months.ts";

const NAMES = [
	["january", "jan"],
	["february", "feb"],
	["march", "mar"],
	["april", "apr"],
	["may"],
	["june", "jun"],
	["july", "jul"],
	["august", "aug"],
	["september", "sep", "sept"],
	["october", "oct"],
	["november", "nov"],
	["december", "dec"],
] as const;

const indexOfName = (word: string): number =>
	NAMES.findIndex((names) => (names as readonly string[]).includes(word));

/**
 * The month `text` means, or `undefined` when it is not one. A year-month (`2026-11`), a month's name with or without a year
 * ("november", "Nov 2025"), "last month" or "this month". A name alone is the most recent such month that has started (so
 * "december" in a December is this month, and in a November is last year's). A month that has not started is not read.
 */
export function recapMonthFromWords(text: string, current: MonthKey): MonthKey | undefined {
	const words = text.trim().toLowerCase().replace(/\s+/g, " ");
	if (words === "this month") return current;
	if (words === "last month") return addMonths(current, -1);
	const numeric = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(words);
	if (numeric !== null) return words <= current ? words : undefined;
	const [name = "", asked, ...rest] = words.split(" ");
	const index = indexOfName(name);
	if (index < 0 || rest.length > 0 || (asked !== undefined && !/^\d{4}$/.test(asked))) return undefined;
	const currentYear = Number(current.slice(0, 4));
	const currentIndex = Number(current.slice(5, 7)) - 1;
	const year = asked === undefined ? (index <= currentIndex ? currentYear : currentYear - 1) : Number(asked);
	const key = `${String(year).padStart(4, "0")}-${String(index + 1).padStart(2, "0")}`;
	return key <= current ? key : undefined;
}
