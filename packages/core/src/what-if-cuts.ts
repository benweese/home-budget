/**
 * "What can we cut?" (MR-304, MR-305): the cuts worth trying on top of the scenario that is active, ranked, and the smallest set of them
 * that keeps the balance from going below zero. Pure: the what-if input and the scenarios go in, a list comes out; every figure is core's
 * ({@link whatIf} run with the cut added), so Bob and the page can word it but never change a number. Nothing is written.
 *
 * What can be cut (a candidate), and how much:
 * - a **subscription**: all of it;
 * - a **variable bill** or **flex spending** item: a quarter of it ({@link CUT_TRIM_BASIS_POINTS});
 * - a **fixed bill** of {@link BIG_BILL_CENTS} or more each time: all of it ("a big recurring item"; a smaller fixed bill is not worth
 *   the ask);
 * - a **weekly budget envelope** that is not private: a quarter of what it holds back.
 * What can NEVER be cut: a paycheck, a transfer, the mortgage and its Escrow or set-aside, a loan (the family loan included), rent,
 * savings and fund money, debt and its payoff, a lease, investing and retirement (a fund, a savings plan, or any item whose name has a
 * word starting or containing mortgage, escrow, trust, loan, rent, fund, saving, aside, lease, invest, retire, debt or payoff / pay off;
 * accents and camelCase are read, and a few harmless items are missed on purpose), and an item with no kind. A custom (dated) envelope is a purchase already planned, so it is not offered either.
 *
 * The gap is the scenario's lowest balance when it is below zero; with none, nothing has to be cut ("no shortfall"). Each candidate is
 * tried alone on the active scenario for its **savings** (over the 90 days, and about a month's worth) and the **runway** with it.
 * The chosen set is greedy: candidates are taken largest savings first (ties by name), a candidate is kept only when it raises the
 * lowest balance, and the walk stops once the lowest balance is zero or more; then any kept cut the rest would manage without is put
 * back (smallest first). The search looks at the {@link WHAT_IF_CUTS_CANDIDATES_MAX} candidates that save the most, over the whole of
 * them (not only the {@link WHAT_IF_CUTS_MAX} shown; a chosen cut outside those is shown too), and goes round again while a pass still
 * adds a cut. So the set is small and every cut in it is needed, though greedy is not a proof that no smaller set exists.
 * When even every helpful cut leaves the balance below zero, it says so plainly and by how much.
 */

import {
	whatIf,
	WHAT_IF_MAX_SCENARIOS,
	type Runway,
	type WhatIfInput,
	type WhatIfLine,
	type WhatIfScenario,
	type WhatIfSide,
	type WhatIfView,
} from "./what-if.ts";
import { formatDay, partsText, type MoneyPart } from "./format.ts";

/** A quarter, in hundredths of a percent: how much of a variable bill, flex item or envelope a cut takes. */
export const CUT_TRIM_BASIS_POINTS = 2_500;
/** A fixed bill is a "big recurring item" at $100.00 or more each time. */
export const BIG_BILL_CENTS = 10_000;
/** How many cuts are ranked and shown (a chosen cut outside them is shown too). */
export const WHAT_IF_CUTS_MAX = 12;
/** How many candidates the set search looks at: the ones that save the most. */
export const WHAT_IF_CUTS_CANDIDATES_MAX = 40;
/** A month, in days, for "about a month's worth". */
const MONTH_DAYS = 30;

/** Stems that make an item untouchable when a word of its name starts with one (short stems, so "parent" and "current" are not hit). */
const PROTECTED_PREFIXES: readonly string[] = ["rent", "fund", "lease"];
/** Stems that make an item untouchable when a word of its name contains one. */
const PROTECTED_STEMS: readonly string[] = [
	"mortg",
	"mortag",
	"escrow",
	"trust",
	"loan",
	"saving",
	"aside",
	"invest",
	"retire",
	"debt",
	"payoff",
];

/**
 * The lower-case words of a name: accents stripped (NFKD), a new word at a capital after a lower-case letter ("MortgageEscrow"), and at
 * anything that is not a letter ("mortgage2"). A linear scan, so no regex backtracking on long runs.
 */
function wordsOf(name: string): string[] {
	const words: string[] = [];
	let current = "";
	let prevLower = false;
	for (const ch of name.normalize("NFKD")) {
		const code = ch.codePointAt(0) ?? 0;
		if (code >= 0x300 && code <= 0x36f) continue;
		const upper = ch >= "A" && ch <= "Z";
		const lower = ch >= "a" && ch <= "z";
		if (!upper && !lower) {
			if (current !== "") words.push(current);
			current = "";
			prevLower = false;
			continue;
		}
		if (upper && prevLower && current !== "") {
			words.push(current);
			current = "";
		}
		current += ch.toLowerCase();
		prevLower = lower;
	}
	if (current !== "") words.push(current);
	return words;
}

/**
 * Whether a name says the money is the mortgage, the Escrow, a loan, a debt or its payoff, rent, a lease, savings, an investment,
 * retirement or a fund. Matched by stem, so a few harmless items are left out too: better a missed cut than offering the mortgage.
 */
export function isProtectedName(name: string): boolean {
	const words = wordsOf(name);
	if (
		words.some(
			(w) => PROTECTED_PREFIXES.some((p) => w.startsWith(p)) || PROTECTED_STEMS.some((s) => w.includes(s)),
		)
	) {
		return true;
	}
	return words.some((w, i) => w === "pay" && words[i + 1] === "off");
}

/** Why something counts as cuttable (MR-304). */
export type CutGroup = "subscription" | "variable bill" | "flex spending" | "big bill" | "envelope";

/** One cut worth trying, with what it saves. */
export interface WhatIfCut {
	/** `item:<id>` or `envelope:<id>`: stable across runs. */
	readonly id: string;
	readonly name: string;
	readonly group: CutGroup;
	/** What the cut does, in words: "Cancel it", "Trim a quarter". */
	readonly how: string;
	/** The share cut, in hundredths of a percent. */
	readonly basisPoints: number;
	/** What it saves over the 90 days, in cents: always more than zero. */
	readonly savingsCents: number;
	/** About a month's worth of it, in cents, rounded to the nearest. */
	readonly monthlyCents: number;
	/** The runway with this cut added to the active scenario. */
	readonly runway: Runway;
	/** The scenario that tries it (the page adds it with its own id). */
	readonly scenario: WhatIfScenario;
}

/** Whether the cuts are needed and whether they close the gap (MR-305). */
export type WhatIfCutsState =
	/** Nothing in the household can be cut. */
	| "nothing"
	/** The active scenario never goes below zero: nothing has to be cut. */
	| "no-shortfall"
	/** The chosen cuts keep the balance at zero or more. */
	| "closed"
	/** Even every helpful cut leaves the balance below zero. */
	| "not-closable";

/** The ranked cuts and the smallest set found that keeps the balance from going below zero. */
export interface WhatIfCuts {
	readonly state: WhatIfCutsState;
	/** The active scenario, as the page shows it. */
	readonly base: WhatIfView;
	/** How far below zero the active scenario's lowest balance is: 0 with no shortfall. */
	readonly shortfallCents: number;
	/** The candidates that save something, biggest first: the top {@link WHAT_IF_CUTS_MAX}, and any chosen cut outside them. */
	readonly cuts: readonly WhatIfCut[];
	/** The smallest set found, in the order they were taken. Empty with no shortfall or nothing to cut. */
	readonly chosen: readonly WhatIfCut[];
	/** The active scenario with the chosen cuts added: undefined when none were chosen. */
	readonly after?: WhatIfSide;
	/** What the chosen cuts save together over the 90 days. */
	readonly chosenSavingsCents: number;
	/** How far below zero the lowest balance still is with the chosen cuts: 0 when closed or no shortfall. */
	readonly leftCents: number;
	/** The gap and the chosen set in sentences, figures as parts (Bob says them, the page shows them). */
	readonly summary: readonly WhatIfLine[];
	/** One sentence for each ranked cut, numbered. */
	readonly ranked: readonly WhatIfLine[];
	/** The summary then the ranked cuts. */
	readonly lines: readonly WhatIfLine[];
}

interface Candidate {
	readonly id: string;
	readonly name: string;
	readonly group: CutGroup;
	readonly how: string;
	readonly basisPoints: number;
	readonly target: { readonly kind: "item" | "envelope"; readonly id: string };
}

/** The group a recurring item's kind belongs to, or none for a kind that is never cut (income, a transfer, other). */
function groupOf(kind: string): CutGroup | undefined {
	switch (kind) {
		case "subscription":
			return "subscription";
		case "variable bill":
			return "variable bill";
		case "flex":
			return "flex spending";
		case "fixed":
			return "big bill";
		default:
			return undefined;
	}
}

const line = (...parts: MoneyPart[]): WhatIfLine => ({ text: partsText(parts), parts });

/** The things that could be cut, before any is tried. */
function candidatesOf(input: WhatIfInput): Candidate[] {
	const out: Candidate[] = [];
	for (const item of input.forecast.recurring) {
		if (item.amountCents >= 0 || item.paycheck !== undefined || item.setAside === true) continue;
		if (item.kind === undefined || isProtectedName(item.name)) continue;
		const group = groupOf(item.kind);
		if (group === undefined) continue;
		if (group === "big bill" && -item.amountCents < BIG_BILL_CENTS) continue;
		const all = group === "subscription" || group === "big bill";
		out.push({
			id: `item:${item.id}`,
			name: item.name,
			group,
			how: all ? "Cancel it" : "Trim a quarter",
			basisPoints: all ? 10_000 : CUT_TRIM_BASIS_POINTS,
			target: { kind: "item", id: item.id },
		});
	}
	for (const envelope of input.forecast.envelopes) {
		if (envelope.kind !== "budget" || envelope.cadence.kind !== "weekly") continue;
		if (envelope.private || envelope.plan === true || envelope.closedOn !== undefined) continue;
		if (isProtectedName(envelope.name)) continue;
		out.push({
			id: `envelope:${envelope.id}`,
			name: envelope.name,
			group: "envelope",
			how: "Trim a quarter",
			basisPoints: CUT_TRIM_BASIS_POINTS,
			target: { kind: "envelope", id: envelope.id },
		});
	}
	return out;
}

/** A whole number of cents for about a month: `cents * 30 / days`, to the nearest. */
function monthly(cents: number, days: number): number {
	return Math.floor((cents * MONTH_DAYS * 2 + days) / (days * 2));
}

const cutScenario = (candidate: Candidate, n: number): WhatIfScenario => ({
	id: `cut-${String(n)}`,
	kind: "cut",
	target: candidate.target,
	basisPoints: candidate.basisPoints,
});

/** The words for a share: "all of it", "a quarter of it". */
export const cutWords = (cut: Pick<WhatIfCut, "basisPoints">): string =>
	cut.basisPoints >= 10_000 ? "all of it" : "a quarter of it";

const weeks = (n: number): string => `${String(n)} ${n === 1 ? "week" : "weeks"}`;

/** "about 6 weeks", "less than 1 week", "no end". */
export function runwayPhrase(runway: Runway): string {
	if (runway.kind === "no-end") return "no end";
	return runway.weeks === 0 ? "less than 1 week" : `about ${weeks(runway.weeks)}`;
}

/** "the money would not run out", "the money would last about 6 weeks", "the money would last less than 1 week". */
export function runwayClause(runway: Runway): string {
	return runway.kind === "no-end"
		? "the money would not run out"
		: `the money would last ${runwayPhrase(runway)}`;
}

/** The answer in sentences (see {@link WhatIfCuts.lines}). */
function wordsFor(result: Omit<WhatIfCuts, "lines" | "summary" | "ranked">): {
	summary: WhatIfLine[];
	ranked: WhatIfLine[];
} {
	const { state, base, shortfallCents, cuts, chosen, after, chosenSavingsCents, leftCents } = result;
	if (state === "nothing") {
		return {
			summary: [
				line(
					"I can't find anything to cut: no subscriptions, flexible bills or weekly envelopes that are not the mortgage, Escrow, a loan or savings.",
				),
			],
			ranked: [],
		};
	}
	const lines: WhatIfLine[] = [];
	const ranked: WhatIfLine[] = [];
	const low = base.scenario.lowest;
	if (state === "no-shortfall") {
		lines.push(
			line(
				"Nothing has to be cut: you stay above zero for all 90 days, with your lowest balance ",
				{ cents: low.cents },
				` on ${formatDay(low.date)}.`,
			),
		);
		lines.push(line("These are the biggest cuts if you want more room:"));
	} else {
		lines.push(
			line(
				"You would be short by ",
				{ cents: shortfallCents, plain: true },
				` at the lowest point, on ${formatDay(low.date)}.`,
			),
		);
	}
	const names = chosen.map((c) => c.name);
	const joined =
		names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
	if (state === "closed" && after !== undefined) {
		lines.push(
			line(
				`The smallest set I found is ${joined}: together they save `,
				{ cents: chosenSavingsCents, plain: true },
				` over the 90 days, and your lowest balance becomes `,
				{ cents: after.lowest.cents },
				` on ${formatDay(after.lowest.date)}, and ${runwayClause(after.runway)}.`,
			),
		);
	}
	if (state === "not-closable" && chosen.length === 0) {
		lines.push(
			line(
				"None of these cuts lifts your lowest balance: the money runs short before they would save anything.",
			),
		);
	} else if (state === "not-closable") {
		lines.push(
			line(
				`Even with every cut that helps (${joined}), which saves `,
				{ cents: chosenSavingsCents, plain: true },
				` over the 90 days, you would still be short by `,
				{ cents: leftCents, plain: true },
				" at the lowest point.",
			),
		);
	}
	if (state === "closed" || state === "not-closable") lines.push(line("Biggest cuts first:"));
	for (const [i, cut] of cuts.entries()) {
		ranked.push(
			line(
				`${String(i + 1)}. ${cut.name} (${cut.group}): ${cut.how.toLowerCase()}, saving `,
				{ cents: cut.savingsCents, plain: true },
				` over the 90 days (about `,
				{ cents: cut.monthlyCents, plain: true },
				` a month). Runway: ${runwayPhrase(cut.runway)}.`,
			),
		);
	}
	return { summary: lines, ranked };
}

/**
 * The cuts for the active `scenarios` (see the file's header). At most {@link WHAT_IF_MAX_SCENARIOS} of the scenarios count. Never
 * throws for a household with nothing to cut; a forecast that can't be built throws as {@link whatIf} does.
 */
export function whatIfCuts(input: WhatIfInput, scenarios: readonly WhatIfScenario[]): WhatIfCuts {
	const active = scenarios.slice(0, WHAT_IF_MAX_SCENARIOS);
	const limit = WHAT_IF_MAX_SCENARIOS + WHAT_IF_CUTS_CANDIDATES_MAX;
	const base = whatIf(input, active);
	const days = base.points.length;
	const found: WhatIfCut[] = [];
	for (const [n, candidate] of candidatesOf(input).entries()) {
		const scenario = cutScenario(candidate, n + 1);
		const tried = whatIf(input, [...active, scenario], limit);
		const savingsCents = tried.scenario.endCents - base.scenario.endCents;
		if (savingsCents <= 0) continue;
		found.push({
			id: candidate.id,
			name: candidate.name,
			group: candidate.group,
			how: candidate.how,
			basisPoints: candidate.basisPoints,
			savingsCents,
			monthlyCents: monthly(savingsCents, days),
			runway: tried.scenario.runway,
			scenario,
		});
	}
	found.sort(
		(a, b) =>
			b.savingsCents - a.savingsCents || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1),
	);
	const pool = found.slice(0, WHAT_IF_CUTS_CANDIDATES_MAX);
	const shortfallCents = base.scenario.lowest.cents < 0 ? -base.scenario.lowest.cents : 0;
	const withCuts = (set: readonly WhatIfCut[]): WhatIfView =>
		whatIf(input, [...active, ...set.map((cut) => cut.scenario)], limit);

	let chosen: WhatIfCut[] = [];
	let after: WhatIfView | undefined;
	if (pool.length > 0 && shortfallCents > 0) {
		let lowest = base.scenario.lowest.cents;
		// Largest saving first; a cut skipped now is tried again while any pass still adds one (it may help once another moves the lowest day).
		let changed = true;
		while (changed && lowest < 0) {
			changed = false;
			for (const cut of pool) {
				if (chosen.includes(cut)) continue;
				const trial = withCuts([...chosen, cut]);
				if (trial.scenario.lowest.cents <= lowest) continue;
				chosen = [...chosen, cut];
				after = trial;
				lowest = trial.scenario.lowest.cents;
				changed = true;
				if (lowest >= 0) break;
			}
		}
		if (lowest >= 0) {
			// Put back any cut the others manage without, the smallest saving first.
			const smallestFirst = [...chosen].sort((a, b) => a.savingsCents - b.savingsCents);
			for (const cut of smallestFirst) {
				const rest = chosen.filter((c) => c.id !== cut.id);
				const trial = withCuts(rest);
				if (trial.scenario.lowest.cents >= 0) {
					chosen = rest;
					after = rest.length === 0 ? undefined : trial;
				}
			}
		}
	}
	const chosenIds = new Set(chosen.map((c) => c.id));
	const cuts = pool.filter((c, i) => i < WHAT_IF_CUTS_MAX || chosenIds.has(c.id));
	const state: WhatIfCutsState =
		pool.length === 0
			? "nothing"
			: shortfallCents === 0
				? "no-shortfall"
				: (after?.scenario.lowest.cents ?? base.scenario.lowest.cents) >= 0
					? "closed"
					: "not-closable";
	const afterLowest = after?.scenario.lowest.cents ?? base.scenario.lowest.cents;
	const result: Omit<WhatIfCuts, "lines" | "summary" | "ranked"> = {
		state,
		base,
		shortfallCents,
		cuts,
		chosen,
		...(after === undefined ? {} : { after: after.scenario }),
		chosenSavingsCents: chosen.reduce((n, cut) => n + cut.savingsCents, 0),
		leftCents: state === "not-closable" ? -afterLowest : 0,
	};
	const words = wordsFor(result);
	return { ...result, ...words, lines: [...words.summary, ...words.ranked] };
}
