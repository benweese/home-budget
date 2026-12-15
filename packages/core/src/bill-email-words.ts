/**
 * What the household is told about a forwarded bill (MR-340): one plain line each, posted to Discord by the Worker. Pure.
 * Amounts are shown as sizes ("$84.12"); the sign of money out is not part of these sentences.
 */

import type { BillCheckWhy } from "./bill-email.ts";
import { formatMoney } from "./format.ts";

const MONTH_WORDS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
] as const;

/** "2026-12" as "December 2026". */
export function billMonthWords(month: string): string {
	const name = MONTH_WORDS[Number(month.slice(5, 7)) - 1];
	return `${name ?? month} ${month.slice(0, 4)}`;
}

const size = (cents: number): string => formatMoney(Math.abs(cents));

function whyWords(why: BillCheckWhy): string {
	if (why === "no-date") return "I couldn't read one due date in it";
	if (why === "date-far") return "its due date is far from this bill's usual day";
	return "that is much more or less than usual";
}

/** The line posted after a bill was written: says what was set and how to undo it. */
export function billSetLine(name: string, month: string, cents: number): string {
	return `Set ${name} for ${billMonthWords(month)} to ${size(cents)} (from your email). To undo, put that month's line back to its usual amount on the Lynx Ledger.`;
}

/** The line posted for a bill a person should confirm; nothing was changed. */
export function billCheckLine(
	name: string,
	month: string | undefined,
	cents: number,
	expectedCents: number,
	why: BillCheckWhy,
): string {
	const when = month === undefined || month === "" ? "" : ` for ${billMonthWords(month)}`;
	return `Check this bill: ${name}${when} looks like ${size(cents)} (usually about ${size(expectedCents)}), but ${whyWords(why)}. Nothing was changed. If it is right, set it on the Lynx Ledger.`;
}

/** The line posted when a bill was found but one month can't be set from email yet. */
export function billProposedLine(name: string, month: string, cents: number): string {
	return `Found ${name} for ${billMonthWords(month)} at ${size(cents)} in your email. Setting one month from an email isn't switched on yet, so nothing was changed.`;
}

export const BILL_UNREAD_LINE =
	"I couldn't read a bill amount from that email, so nothing was changed. Set it on the Lynx Ledger.";
export const BILL_UNMATCHED_LINE =
	"I read a bill in that email but couldn't tell which of your recurring bills it is, so nothing was changed.";
