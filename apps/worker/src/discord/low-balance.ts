/**
 * The low-balance alert's words: ONE short Discord message from core's `lowBalanceWarning` (MR-350). Nothing here does a money rule:
 * the day, the balance and the bills behind the dip are core's; this only words them. Real amounts are allowed (the household asked for
 * the alert and the server is private), a private bill shows its amount and never its name (core leaves the name off), and the text
 * never holds an id, a note, a tag or the webhook.
 */

import { formatDay, type LowBalanceCause, type LowBalanceDip } from "@home-budget/core";
import { echo, money } from "./format.ts";

/** How many bills the message names before "and N more". */
export const LOW_BALANCE_MAX_CAUSES = 3;

/** The words after the day: "today", "tomorrow" or "in 3 days". */
export const whenWords = (daysAway: number): string =>
	daysAway === 0 ? "today" : daysAway === 1 ? "tomorrow" : `in ${String(daysAway)} days`;

const causeWords = (cause: LowBalanceCause): string =>
	`${cause.name === undefined ? "a private bill" : echo(cause.name)} ${money(cause.amountCents)}`;

/** "A", "A and B", "A, B and C", then "and N more" when the list is cut. */
function joined(items: readonly string[], more: number): string {
	const tail = more > 0 ? [`${String(more)} more`] : [];
	const all = [...items, ...tail];
	if (all.length <= 1) return all.join("");
	return `${all.slice(0, -1).join(", ")} and ${all.at(-1) ?? ""}`;
}

/** The alert for a dip under `cushionCents`, in three short lines (the second only when there is a bill to blame). */
export function lowBalanceText(dip: LowBalanceDip, cushionCents: number): string {
	const lines = [
		`⚠️ Balance dips to ${money(dip.balanceCents)} on ${formatDay(dip.date)} (${whenWords(dip.daysAway)}), under your ${money(cushionCents)} cushion.`,
	];
	if (dip.alreadyBelow) {
		lines.push("It is already under the cushion going into that day.");
	} else if (dip.causes.length > 0) {
		const shown = dip.causes.slice(0, LOW_BALANCE_MAX_CAUSES).map(causeWords);
		lines.push(`Behind it: ${joined(shown, dip.causes.length - shown.length)}.`);
	}
	lines.push("Move money or push a bill.");
	return lines.join("\n");
}
