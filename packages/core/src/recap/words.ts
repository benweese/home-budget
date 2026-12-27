/**
 * The words the recap says, in one place so the page, the Worker, Discord and Bob use the same ones. Every sentence is built
 * from facts that ride beside it; a size is plain money (MR-160), never a coloured figure.
 */

import { formatMoney } from "../format.ts";
import { changePercentOf } from "../insights/words.ts";
import { insightMonthLabel, type MonthKey } from "../insights/months.ts";
import type { RecapSentence } from "./types.ts";

/** Whole cents `sum` over `n` months, rounded half up; 0 for no months. Integers only. */
export const averageOf = (sum: number, n: number): number =>
	n <= 0 ? 0 : Math.floor((sum * 2 + n) / (2 * n));

/** "6-month average". */
export const averageLabelOf = (months: number): string => `${String(months)}-month average`;

/** "Up $12.40 (12%) on the 6-month average", "Down ...", "Same as the 6-month average", "New: nothing in the 6-month average". */
export function recapChangeText(spentCents: number, averageCents: number, label: string): string {
	const change = spentCents - averageCents;
	if (averageCents === 0) return spentCents === 0 ? `Same as the ${label}` : `New: nothing in the ${label}`;
	if (change === 0) return `Same as the ${label}`;
	const percent = changePercentOf(change, averageCents);
	const size = percent === null || percent === 0 ? "" : ` (${String(Math.abs(percent))}%)`;
	return change > 0
		? `Up ${formatMoney(change)}${size} on the ${label}`
		: `Down ${formatMoney(-change)}${size} on the ${label}`;
}

/** Said in place of a comparison when history is too short. */
export const RECAP_NOT_ENOUGH_TEXT =
	"There are not enough earlier months to set this one against an average yet. The recap needs at least two months of history before it.";

/** The empty state for a month with no history. */
export const RECAP_EMPTY_WORDS = {
	title: "Nothing to recap yet",
	message:
		"There is no history for this month. Once purchases come in from the bank, or you add some in the Lynx Ledger, the recap fills in.",
} as const;

/** The empty state for a month with no purchases. */
export const RECAP_NOTHING_SPENT_WORDS = {
	title: "Nothing was spent",
	message: "No purchases were spent in this month.",
} as const;

/** "Dec 1 to 10" or "Dec 1" for a month still going. */
export const spanText = (month: MonthKey, days: number): string => {
	const name = insightMonthLabel(month).split(" ").at(0)?.slice(0, 3) ?? "";
	return days <= 1 ? `${name} 1` : `${name} 1 to ${String(days)}`;
};

/** Puts a recap sentence together with its facts. */
export const sentence = (
	kind: RecapSentence["kind"],
	text: string,
	facts: RecapSentence["facts"],
	namesPerson = false,
): RecapSentence => ({ kind, text, namesPerson, facts });

/** `text` ending in one full stop, whether or not a name inside it already ends with one ("Hemlock & Co."). */
export const endSentence = (text: string): string => (text.endsWith(".") ? text : `${text}.`);
