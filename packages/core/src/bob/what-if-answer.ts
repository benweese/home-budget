/**
 * Bob's words for a what-if or a "what can we cut?" (MR-302 to MR-306): the what-if view's own sentences, one per line, with no model.
 * Nothing is saved by a what-if and the answer says so; every figure in it comes from core's view (`whatIf`, `whatIfCuts`). The answer
 * also carries a link that opens the What if page with the same changes loaded (`what-if-query.ts`).
 */

import type { IsoDate } from "../dates.ts";
import { formatMoney } from "../format.ts";
import { whatIfCuts, type WhatIfCuts } from "../what-if-cuts.ts";
import { whatIfPath } from "../what-if-query.ts";
import { whatIf, type WhatIfInput, type WhatIfScenario, type WhatIfView } from "../what-if.ts";
import type { BobLink } from "./types.ts";
import { whatIfScenariosOf, type ParsedWhatIf } from "./what-if-question.ts";

/** What the link says. */
export const BOB_WHAT_IF_LINK_LABEL = "Open in What if";
/** How many ranked cuts Bob says in words; the What if page lists them all. */
export const BOB_CUTS_SHOWN = 6;

const weeks = (n: number): string => `${String(n)} ${n === 1 ? "week" : "weeks"}`;

/** "the money would last about 6 weeks", "...would not run out", "...less than 1 week". */
function lastWords(view: WhatIfView, which: "baseline" | "scenario"): string {
	const { runway } = which === "baseline" ? view.baseline : view.scenario;
	return runway.kind === "no-end"
		? "the money would not run out: what comes in covers what goes out"
		: runway.weeks === 0
			? "the money would last less than 1 week"
			: `the money would last about ${weeks(runway.weeks)}`;
}

/**
 * The answer to "how long would we last": the runway as it stands (the income that still arrives counts), and with all income stopped.
 * `baseline` is the view with no change; `stopped` is the view with all income stopped (a plain question shows both).
 */
function runwayText(
	parsed: Extract<ParsedWhatIf, { kind: "runway" }>,
	baseline: WhatIfView,
	stopped?: WhatIfView,
): string {
	if (baseline.openingCents <= 0) {
		return "The account is at or below zero today, so the money would last 0 weeks.";
	}
	const lines: string[] = [];
	if (parsed.withoutIncome) {
		lines.push(`If all income stopped today, ${lastWords(baseline, "scenario")}.`);
		lines.push(
			`That counts today's bank balance of ${formatMoney(baseline.openingCents)} against everything the forecast takes out in the next 90 days (bills, planned charges and envelope money), with no income at all.`,
		);
		return lines.join("\n");
	}
	lines.push(`As things stand, ${lastWords(baseline, "baseline")}.`);
	if (stopped !== undefined) lines.push(`If all income stopped today, ${lastWords(stopped, "scenario")}.`);
	lines.push(
		`That counts today's bank balance of ${formatMoney(baseline.openingCents)} against everything the forecast takes out in the next 90 days (bills, planned charges and envelope money) and the income it expects.`,
	);
	return lines.join("\n");
}

/**
 * What Bob says for a parsed what-if and its view. For a runway question `view` is the view the question asks for (the scenario with
 * all income stopped, or the baseline) and `stopped` the extra view a plain runway question shows. A cuts question has its own text
 * ({@link whatIfCutsAnswerText}).
 */
export function whatIfAnswerText(parsed: ParsedWhatIf, view: WhatIfView, stopped?: WhatIfView): string {
	if (parsed.kind === "runway") return runwayText(parsed, view, stopped);
	const tried = view.items.map((item) => item.label).join("; ");
	const lines = [`Trying this without saving anything: ${tried}.`];
	for (const item of view.items) if (!item.applied) lines.push(item.effect);
	if (view.items.some((item) => item.applied)) lines.push(...view.lines.map((line) => line.text));
	return lines.join("\n");
}

/** What Bob says about the cuts: what was tried (when a change was named), then the cuts core ranked and chose. */
export function whatIfCutsAnswerText(cuts: WhatIfCuts, firstName?: string): string {
	const lines: string[] = [];
	if (cuts.base.items.length === 0) {
		lines.push("Looking at the next 90 days as they are, without saving anything.");
	} else {
		lines.push(
			`Trying this without saving anything: ${cuts.base.items.map((item) => item.label).join("; ")}.`,
		);
		for (const item of cuts.base.items) if (!item.applied) lines.push(item.effect);
	}
	lines.push(...cuts.summary.map((l) => l.text), ...cuts.ranked.slice(0, BOB_CUTS_SHOWN).map((l) => l.text));
	if (cuts.ranked.length > BOB_CUTS_SHOWN) lines.push("The What if page lists the rest.");
	if (cuts.state !== "nothing" && cuts.base.items.length === 0 && firstName !== undefined) {
		lines.push(
			`To see this with a change, ask something like "what can we cut if ${firstName} loses their job".`,
		);
	}
	return lines.join("\n");
}

/** The link to the What if page for these scenarios, or none when there is nothing to carry. */
export function whatIfLinkFor(scenarios: readonly WhatIfScenario[], today: IsoDate): BobLink | undefined {
	const path = whatIfPath(scenarios, today);
	return path === "/what-if" ? undefined : { label: BOB_WHAT_IF_LINK_LABEL, path };
}

/** A what-if answered: its words and the link that opens it on the page. */
export interface WhatIfAnswer {
	readonly text: string;
	readonly link?: BobLink;
}

/**
 * Answers a parsed what-if from the household's input: runs core's views, words them, and builds the link. Nothing is saved.
 * `firstName` is a person of the household, for the hint at the end of a cuts answer that named no change.
 */
export function whatIfAnswer(
	parsed: ParsedWhatIf,
	input: WhatIfInput,
	today: IsoDate,
	firstName?: string,
): WhatIfAnswer {
	const scenarios = whatIfScenariosOf(parsed, today);
	if (parsed.kind === "cut") {
		const cuts = whatIfCuts(input, scenarios);
		const carried = [...scenarios, ...cuts.chosen.map((cut) => cut.scenario)];
		const link = whatIfLinkFor(carried, today);
		return { text: whatIfCutsAnswerText(cuts, firstName), ...(link === undefined ? {} : { link }) };
	}
	const view = whatIf(input, scenarios);
	if (parsed.kind === "runway") {
		const stopped = parsed.withoutIncome
			? undefined
			: whatIf(input, [{ id: "bob-1", kind: "income-stops", from: today }]);
		const link = whatIfLinkFor(parsed.withoutIncome ? scenarios : [], today);
		return { text: whatIfAnswerText(parsed, view, stopped), ...(link === undefined ? {} : { link }) };
	}
	const link = whatIfLinkFor(scenarios, today);
	return { text: whatIfAnswerText(parsed, view), ...(link === undefined ? {} : { link }) };
}
