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

/** The minus sign money out wears (U+2212, not a hyphen): VoiceOver and NVDA read it as "minus". */
export const MINUS = "\u2212";

/** Which way money goes: out (below zero), in (above zero), or neither (exactly zero, and -0). */
export type MoneyDirection = "out" | "in" | "zero";

/** The one rule's answer for a number of cents (MR-160). */
export interface SignedMoney {
	/** "−$12.50" for money out, "$12.50" for money in and "$0.00" for zero: out carries the sign, in carries none. */
	readonly text: string;
	readonly direction: MoneyDirection;
	/** For a screen reader beside a flow: "Money out", "Money in", and nothing for zero. */
	readonly words: string;
}

/** Below zero is out, above zero is in, zero (and -0) is neither. Throws on a non-integer. */
export function moneyDirection(cents: number): MoneyDirection {
	if (!Number.isSafeInteger(cents)) throw new RangeError(`cents must be a whole number: ${String(cents)}`);
	return cents < 0 ? "out" : cents > 0 ? "in" : "zero";
}

/**
 * The money-display rule (MR-160), once: money OUT is "−$12.50" (red in the app), money IN is "$12.50" (green, no sign),
 * zero is "$0.00" (neutral, no sign). Colour never carries it alone: the minus does. Whole cents only.
 */
export function signedMoney(cents: number): SignedMoney {
	const direction = moneyDirection(cents);
	const plain = formatMoney(Math.abs(cents));
	return {
		text: direction === "out" ? `${MINUS}${plain}` : plain,
		direction,
		words: direction === "out" ? "Money out" : direction === "in" ? "Money in" : "",
	};
}

/**
 * A line that holds figures: words as they are, and `{ cents }` for an amount the page draws with the one money rule
 * (green or red, MR-160; `plain` keeps it uncoloured: a target or a size, such as the "of $X" a pot is measured against, is
 * not money moving). A view model sends the parts beside the sentence made from them ({@link partsText}), so a
 * page can colour the figures and a test can still read the whole line.
 */
export type MoneyPart = string | { readonly cents: number; readonly plain?: boolean };

/** The parts as one line of plain text: each amount as {@link signedMoney} writes it. */
export function partsText(parts: readonly MoneyPart[]): string {
	return parts.map((part) => (typeof part === "string" ? part : signedMoney(part.cents).text)).join("");
}

/** '2026-12-15' → "Tue, Dec 15". */
export function formatDay(date: IsoDate): string {
	const month = MONTHS.at(Number(date.slice(5, 7)) - 1) ?? "";
	return `${WEEKDAYS.at(weekday(date)) ?? ""}, ${month} ${String(Number(date.slice(8, 10)))}`;
}

/** '2026-12-15' → "Dec 15". */
export function formatMonthDay(date: IsoDate): string {
	const month = MONTHS.at(Number(date.slice(5, 7)) - 1) ?? "";
	return `${month} ${String(Number(date.slice(8, 10)))}`;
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

/** A typed amount read into cents, or the words for why it can't be. */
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

/** Whole cents as typed dollars for an input: 12050 -> "120.50". */
export function centsInputText(cents: number): string {
	const whole = Math.trunc(cents / 100);
	return `${String(whole)}.${String(cents - whole * 100).padStart(2, "0")}`;
}

/** A typed yearly rate read into basis points (none when blank), or the words for why it can't be. */
export type RateText = { readonly basisPoints: number | undefined } | { readonly problem: string };

/** A yearly rate as typed ("24.99", "5%", "0"): whole basis points, or a problem. Blank is no rate. Never a float. */
export function parseRateText(text: string): RateText {
	const clean = text.replace(/[%\s]/g, "");
	if (clean === "") return { basisPoints: undefined };
	// eslint-disable-next-line security/detect-unsafe-regex -- digit runs of at most three and two, anchored at both ends
	const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(clean);
	if (match === null) return { problem: "Enter a yearly rate like 24.99 (0 if there is none)." };
	return { basisPoints: Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0")) };
}

/** A day typed or picked as text, as a date; undefined when it isn't a real `YYYY-MM-DD`. */
export function dayFromText(text: string): IsoDate | undefined {
	return isIsoDate(text) ? text : undefined;
}
