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

/** Said when the typed amount can't be read. */
export const BAD_AMOUNT = "Enter an amount in dollars and cents, like 12.50.";
/** Said when the typed amount is zero. */
export const ZERO_AMOUNT = "Enter an amount greater than zero, like 12.50.";
/** Said when the typed amount is over the app's ceiling. */
export const TOO_BIG_AMOUNT = `That's more than ${money(MAX_REQUEST_CENTS)}. Check the amount.`;

/**
 * Whether the commas in an amount sit only between groups of three digits: "1,000", "$1,000.50", "12,345,678.9" (the first group
 * has one to three digits and no leading zero, every later one exactly three, and none in the cents). No commas at all is fine here.
 */
function commasBetweenThousands(text: string): boolean {
	if (!text.includes(",")) return true;
	const [whole = "", ...cents] = text.replace(/^\$/, "").split(".");
	const [first = "", ...later] = whole.split(",");
	return (
		!cents.some((part) => part.includes(",")) &&
		/^[1-9]\d{0,2}$/.test(first) &&
		later.every((group) => /^\d{3}$/.test(group))
	);
}

/** The typed amount in cents, or why it can't be used. */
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
	// A dollar sign may only start it: the reader below would drop one from the middle ("10$0" is not a hundred).
	if (text.lastIndexOf("$") > 0) return { problem: BAD_AMOUNT };
	// The reader below drops every comma, so "12,50" would be twelve hundred and fifty. A comma may only sit between 3-digit groups.
	if (!commasBetweenThousands(text)) return { problem: BAD_AMOUNT };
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

/**
 * Words made safe to put in a reply: every character Discord reads as formatting, a link, a mention or a heading gets a backslash
 * in front (and so does the backslash itself). Used for anything typed or named by a person, so it shows as written and can't turn
 * into bold text, a link or a ping.
 */
export const plain = (text: string): string => text.replace(/[\\*_`~|>[\]()<@#]/g, "\\$&");

/** The most typed characters a reply repeats back. */
export const ECHO_MAX = 60;

/** What a person typed, repeated in a reply: on one line, cut to `ECHO_MAX` characters (then "…"), and made safe with `plain`. */
export function echo(typed: string): string {
	const characters = Array.from(
		new Intl.Segmenter().segment(typed.replace(/\s+/g, " ").trim()),
		(part) => part.segment,
	);
	const kept = characters.slice(0, ECHO_MAX).join("");
	return plain(kept) + (characters.length > ECHO_MAX ? "…" : "");
}

/** The private line for an envelope that isn't there: what was typed, and the names that can be picked (cut to fit one message). */
export function couldntFind(typed: string, names: readonly string[]): string {
	const head = [`I couldn't find an envelope called "${echo(typed)}".`];
	if (names.length === 0) return head.join("\n");
	return listReply(
		[...head, "You can pick:"],
		names.map((name) => `• ${plain(name)}`),
	);
}
