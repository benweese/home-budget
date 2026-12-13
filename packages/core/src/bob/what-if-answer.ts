/**
 * Bob's words for a what-if (MR-251, MR-252): the what-if view's own sentences, one per line, with no model. Nothing is saved by a what-if
 * and the answer says so; every figure in it comes from the view.
 */

import { formatMoney } from "../format.ts";
import type { WhatIfView } from "../what-if.ts";
import type { ParsedWhatIf } from "./what-if-question.ts";

const weeks = (n: number): string => `${String(n)} ${n === 1 ? "week" : "weeks"}`;

/** The answer to "how long would we last": the baseline's runway and what it counts. */
function runwayText(view: WhatIfView): string {
	const { runway } = view.baseline;
	if (view.openingCents <= 0) {
		return "The account is at or below zero today, so if income stopped you would last 0 weeks.";
	}
	const how =
		runway.kind === "no-end"
			? "there would be no end: nothing is going out"
			: runway.weeks === 0
				? "you would last less than 1 week"
				: `you would last about ${weeks(runway.weeks)}`;
	return `If income stopped today, ${how}.`;
}

/** What Bob says for a parsed what-if and its view (the baseline view for the runway). */
export function whatIfAnswerText(parsed: ParsedWhatIf, view: WhatIfView): string {
	if (parsed.kind === "runway") {
		const count = `That counts today's bank balance of ${formatMoney(view.openingCents)} against everything the forecast takes out in the next 90 days (bills, planned charges and envelope money), with no income at all.`;
		return `${runwayText(view)}\n${count}`;
	}
	const tried = view.items.map((item) => item.label).join("; ");
	const lines = [`Trying this without saving anything: ${tried}.`];
	for (const item of view.items) if (!item.applied) lines.push(item.effect);
	if (view.items.some((item) => item.applied)) lines.push(...view.lines.map((line) => line.text));
	return lines.join("\n");
}
