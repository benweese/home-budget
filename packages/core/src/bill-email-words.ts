/**
 * What the household is told about a forwarded bill (MR-340): one plain line each, posted to Discord by the Worker. Pure.
 * Amounts are shown as sizes ("$84.12"); the sign of money out is not part of these sentences.
 */

import { BILL_MIN_NAME_LENGTH, type BillCheckWhy } from "./bill-email.ts";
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

/** Why a matched bill was not written: the date is not open (passed, has a transaction, skipped), more than one falls in the month, it is already that amount, or the check refused. */
export type BillProposedWhy = "none" | "many" | "same" | "refused";

/** The line posted when a bill was found but its month could not be set: says why, and that nothing was changed. */
export function billProposedLine(
	name: string,
	month: string,
	cents: number,
	why: BillProposedWhy = "refused",
): string {
	const found = `Found ${name} for ${billMonthWords(month)} at ${size(cents)} in your email`;
	if (why === "none") {
		return `${found}, but that month's date isn't open on the Lynx Ledger (it has passed, has a transaction or was skipped), so nothing was changed. Set it by hand if it is right.`;
	}
	if (why === "many") {
		return `${found}, but more than one of its dates falls in that month, so nothing was changed. Set the right one on the Lynx Ledger.`;
	}
	if (why === "same") {
		return `${found}. The Lynx Ledger already has that amount for the month, so nothing was changed.`;
	}
	return `${found}, but I couldn't set that month just now, so nothing was changed. Set it on the Lynx Ledger.`;
}

/** Posted when a forwarded bill email gives no readable amount (MR-340). */
export const BILL_UNREAD_LINE =
	"I couldn't read a bill amount from that email, so nothing was changed. Set it on the Lynx Ledger.";

/** Why a bill email was read but no one recurring item was picked: no name was found, or more than one fit. */
export type BillUnmatchedWhy = "none" | "ambiguous";

/**
 * The line posted when a bill was read but not matched. It says what Bob looked for (never any of the email's own words: nothing
 * from the email is posted) and how many bills it compared with, so the person can tell a missing name from a wrong one.
 */
export function billUnmatchedLine(cents: number, why: BillUnmatchedWhy, billCount: number): string {
	if (why === "ambiguous") {
		return `This bill (${size(cents)}) fits more than one of your recurring bills, so nothing was changed. Make the names more specific, or set it on the Lynx Ledger.`;
	}
	const compared =
		billCount > 0
			? `I compared it with ${String(billCount)} monthly or yearly bill${billCount === 1 ? "" : "s"} on your Recurring list.`
			: "I found no monthly or yearly bills that take money out on your Recurring list to compare it with.";
	return `Couldn't match this bill (${size(cents)}) to a recurring bill, so nothing was changed. ${compared} I look for the vendor's name (at least ${String(BILL_MIN_NAME_LENGTH)} letters) from that list in the email's subject and body. Rename the item, or add the vendor's wording as an alias.`;
}
