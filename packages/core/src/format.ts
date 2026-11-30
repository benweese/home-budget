/**
 * Plain-English text for money and days, the same in every browser and the Worker (no locale, no `Intl`), so a
 * view model's sentences are testable. Money comes in as whole cents.
 */

import { isIsoDate, weekday, type IsoDate } from "./dates.ts";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** 123456 → "$1,234.56"; -1200 → "-$12.00". Throws on a non-integer. */
export function formatMoney(cents: number): string {
	if (!Number.isSafeInteger(cents)) throw new RangeError(`cents must be a whole number: ${String(cents)}`);
	const abs = Math.abs(cents);
	const digits = String(Math.floor(abs / 100));
	const groups: string[] = [];
	for (let end = digits.length; end > 0; end -= 3) groups.unshift(digits.slice(Math.max(0, end - 3), end));
	const dollars = groups.join(",");
	return `${cents < 0 ? "-" : ""}$${dollars}.${String(abs % 100).padStart(2, "0")}`;
}

/** '2026-12-15' → "Tue, Dec 15". */
export function formatDay(date: IsoDate): string {
	const month = MONTHS.at(Number(date.slice(5, 7)) - 1) ?? "";
	return `${WEEKDAYS.at(weekday(date)) ?? ""}, ${month} ${String(Number(date.slice(8, 10)))}`;
}

/** 9:02 → "9:02 AM"; 0:05 → "12:05 AM"; 13:30 → "1:30 PM". */
export function formatTime(hour: number, minute: number): string {
	return `${String(hour % 12 || 12)}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

/**
 * When something happened, relative to today: "today, 9:02 AM", "yesterday, 6:30 PM", "Mon, Nov 30, 7:00 AM". The
 * day and time are already on the household's clock (see `updatedAtOf`), so nothing here converts a zone.
 */
export function formatMoment(at: {
	readonly date: IsoDate;
	readonly hour: number;
	readonly minute: number;
	readonly daysAgo: number;
}): string {
	const day = at.daysAgo === 0 ? "today" : at.daysAgo === 1 ? "yesterday" : formatDay(at.date);
	return `${day}, ${formatTime(at.hour, at.minute)}`;
}

export type AmountText = { readonly cents: number } | { readonly problem: string };

/**
 * What someone typed for an amount, in whole cents: "12", "12.5", "$1,200.00". Dollars and cents only, nothing
 * negative, no more than two decimals. Never goes through a float.
 */
export function parseAmountText(text: string): AmountText {
	const parts = text.replace(/[$,\s]/g, "").split(".");
	const [whole = "", fraction = ""] = parts;
	const digitsOnly = (value: string): boolean => /^\d*$/.test(value);
	if (
		parts.length > 2 ||
		!digitsOnly(whole) ||
		!digitsOnly(fraction) ||
		fraction.length > 2 ||
		(whole === "" && fraction === "") ||
		(parts.length === 2 && fraction === "")
	) {
		return { problem: "Enter an amount in dollars and cents, like 12.50." };
	}
	const cents = Number(whole === "" ? "0" : whole) * 100 + Number(fraction.padEnd(2, "0"));
	if (!Number.isSafeInteger(cents)) return { problem: "That amount is too big." };
	return { cents };
}

/** A day typed or picked as text, as a date; undefined when it isn't a real `YYYY-MM-DD`. */
export function dayFromText(text: string): IsoDate | undefined {
	return isIsoDate(text) ? text : undefined;
}
