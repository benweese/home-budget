/**
 * Words and numbers for Discord replies, pure and tested: money as text, the dollars a person types turned into whole cents, and
 * a list cut to fit one message. No money rule lives here (the figures all come from core); this only reads what was typed and
 * lays lines out.
 */

import { MAX_REQUEST_CENTS } from "@home-budget/core/wire";
import { parseAmountText, signedMoney } from "@home-budget/core";
import { MAX_REPLY_CHARS, fitToDiscord } from "./ask-bob.ts";

/** Money as plain text, one rule for the whole app (MR-160): out is "−$12.34", in is "$12.34", zero is "$0.00". */
export const money = (cents: number): string => signedMoney(cents).text;

export const BAD_AMOUNT = "Enter an amount in dollars and cents, like 12.50.";
export const ZERO_AMOUNT = "Enter an amount greater than zero, like 12.50.";
export const TOO_BIG_AMOUNT = `That's more than ${money(MAX_REQUEST_CENTS)}. Check the amount.`;

export type DollarsResult = { readonly cents: number } | { readonly problem: string };

/**
 * What was typed as an amount in dollars, as whole cents: a number Discord sent (12.5) or text ("12.50", "$1,200"). Only dollars
 * and at most two decimals; nothing negative, zero, not a number ("1e3", "NaN", "Infinity") or past the Worker's request ceiling.
 * Never does arithmetic on a float: the digits are read as text (core's `parseAmountText`).
 */
export function parseDollars(value: unknown): DollarsResult {
	let text: string;
	if (typeof value === "number") {
		// NaN and Infinity read as "NaN" and "Infinity", which are not amounts.
		text = String(value);
	} else if (typeof value === "string") {
		text = value.trim();
	} else {
		return { problem: BAD_AMOUNT };
	}
	// Spaces inside would be quietly dropped by the reader below ("1 2" is not twelve).
	if (/\s/.test(text)) return { problem: BAD_AMOUNT };
	const parsed = parseAmountText(text);
	// Too many digits to hold exactly is "too big", not "not an amount".
	if ("problem" in parsed)
		return { problem: parsed.problem.includes("too big") ? TOO_BIG_AMOUNT : BAD_AMOUNT };
	if (parsed.cents <= 0) return { problem: ZERO_AMOUNT };
	if (parsed.cents > MAX_REQUEST_CENTS) return { problem: TOO_BIG_AMOUNT };
	return { cents: parsed.cents };
}

/**
 * A reply made of a heading, a list and a footer, kept under Discord's limit: when the list is too long its last lines are
 * replaced by "…and N more". The heading and footer always stay (unless they alone are too long, then the whole is cut).
 */
export function listReply(
	head: readonly string[],
	rows: readonly string[],
	foot: readonly string[] = [],
	max: number = MAX_REPLY_CHARS,
): string {
	const lines = (shown: number): string =>
		[
			...head,
			...rows.slice(0, shown),
			...(shown < rows.length ? [`…and ${String(rows.length - shown)} more`] : []),
			...foot,
		].join("\n");
	for (let shown = rows.length; shown >= 0; shown--) {
		const text = lines(shown);
		if (text.length <= max) return text;
	}
	return fitToDiscord(lines(0));
}
