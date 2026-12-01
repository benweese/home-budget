/**
 * The reconcile compare: run the app's bank reconcile once, as a dry run, over the imported entries and a set of
 * bank lines, and say what it would do with every one of them in plain words: matched, added, amount differs, not at
 * bank, didn't post. Where the download kept the Sheet's own marks on the cells (dark fill = cleared, underline =
 * added by reconcile, yellow = amount changed to the bank's), each outcome is set beside the mark the Sheet gave the
 * cell and every difference is listed. Where it did not, the outcomes come in the order of the month tabs, to be
 * compared by eye. Nothing is written anywhere: this only reads and reports.
 */

import { daysBetween, type IsoDate } from "../dates.ts";
import { formatDay, formatMoney } from "../format.ts";
import { canonicalizeAll, withCanonical } from "../merchants.ts";
import { reconcileMatch, type BankItem, type MatchContext, type ReconcileWindow } from "../reconcile.ts";
import { rollPlan } from "../roll.ts";
import { reconcilePlan, type ReconcileEntry } from "../writes.ts";
import { bankWordsOf, type HouseholdFacts, type ImportPlan, type PlanEntry } from "./plan.ts";

export type OutcomeKind = "matched" | "added" | "amount differs" | "not at bank" | "didn't post";

export interface CompareLine {
	readonly kind: OutcomeKind;
	readonly date: IsoDate;
	readonly entry?: PlanEntry;
	readonly bank?: BankItem;
	/** The outcome in plain words. */
	readonly words: string;
	/** The Sheet's own mark on the cell, in words, when the file keeps marks. */
	readonly sheetMark?: string;
	/** Set when the Sheet's mark and the app's outcome disagree: why, in words. */
	readonly difference?: string;
}

export interface CompareResult {
	readonly window: ReconcileWindow;
	/** True when the file kept the Sheet's marks, so outcomes were compared to them line by line. */
	readonly hasMarks: boolean;
	readonly lines: readonly CompareLine[];
	readonly counts: Readonly<Record<OutcomeKind, number>>;
	readonly differences: readonly CompareLine[];
	/** Entries before the window or after it, not part of the run. */
	readonly outsideWindow: number;
	/** The bank lines in the file, and how many of them an outcome above covers. */
	readonly bankLines: { readonly inFile: number; readonly accounted: number };
	/** False when the bank lines in the file and those the outcomes cover don't add up (nothing may go missing). */
	readonly reconciled: boolean;
	readonly problems: readonly string[];
}

const markWords = (e: PlanEntry): string => {
	const parts: string[] = [];
	if (e.marks.fill === "dark") parts.push("cleared (dark fill)");
	if (e.marks.fill === "yellow") parts.push("amount changed to the bank's (yellow)");
	if (e.marks.underline) parts.push("added by reconcile (underlined)");
	return parts.length === 0 ? "no mark" : parts.join(" and ");
};

const hasAnyMark = (e: PlanEntry): boolean =>
	e.marks.fill === "dark" || e.marks.fill === "yellow" || e.marks.underline;

const entryWords = (e: PlanEntry): string =>
	`${formatMoney(e.cents)} "${e.note}" on ${formatDay(e.date)} (${e.tab} ${e.address})`;
const bankWords = (b: BankItem): string =>
	`"${b.description}" for ${formatMoney(b.amountCents)}${b.posted ? ` posted ${formatDay(b.posted)}` : " (pending)"}`;

/** The mark the Sheet would show for an outcome, and what disagrees with it (undefined = agrees). */
function markDifference(kind: OutcomeKind, entry: PlanEntry, bank: BankItem | undefined): string | undefined {
	const cleared = entry.marks.fill === "dark" || entry.marks.fill === "yellow";
	const sheet = markWords(entry);
	switch (kind) {
		case "matched":
			if (bank?.pending)
				return cleared
					? `the app matches it to a bank line that is still pending, but the Sheet marks it ${sheet}`
					: undefined;
			return cleared ? undefined : `the app matches it to a posted bank line, but the Sheet shows ${sheet}`;
		case "amount differs":
			return entry.marks.fill === "yellow"
				? undefined
				: `the app sees a different amount at the bank, but the Sheet shows ${sheet}`;
		case "not at bank":
		case "didn't post":
			return hasAnyMark(entry)
				? `the app finds no bank line for it, but the Sheet marks it ${sheet}`
				: undefined;
		default:
			return undefined;
	}
}

export interface CompareInput {
	readonly plan: ImportPlan;
	readonly household: HouseholdFacts;
	readonly bankLines: readonly BankItem[];
	/** First day of the run (default: the earliest bank line). */
	readonly from?: IsoDate;
}

/** Runs the dry-run reconcile over the plan's entries and the bank lines. */
export function reconcileCompare(input: CompareInput): CompareResult {
	const { plan, household, bankLines } = input;
	const problems: string[] = [];
	const today = plan.asOf;
	const posted = bankLines.flatMap((b) => (b.posted ? [b.posted] : [])).sort();
	const from = input.from ?? posted[0] ?? today;
	const to = [today, ...posted].sort().at(-1) ?? today;
	const window: ReconcileWindow = { from, to, today };
	const inWindow = (d: IsoDate): boolean => daysBetween(from, d) >= 0 && daysBetween(d, to) >= 0;

	const words = bankWordsOf(household);
	const ctx: MatchContext = {
		aliases: plan.aliasRows,
		movements: plan.movements,
		words,
		accounts: plan.accounts.map((a) => ({
			role: a.role,
			last4: a.last4,
			bankAccountId: `import-${a.role}`,
			...(a.words.length > 0 ? { words: a.words } : {}),
		})),
		mortgageWords: household.mortgageWords ?? [],
	};
	if (bankLines.length === 0) problems.push("There are no bank lines to compare with.");
	if (household.bankLineWords === undefined)
		problems.push(
			"The household file has no bank-line words, so card lines can't be read the way the bank writes them.",
		);

	const records: (ReconcileEntry & { readonly plan: PlanEntry })[] = plan.entries.map((e) => ({
		plan: e,
		id: String(e.seq),
		date: e.date,
		amountCents: e.cents,
		note: e.note,
		status: e.status,
		source: e.source,
		confirmed: e.confirmed,
	}));
	const named = canonicalizeAll(
		bankLines.map((b) => ({ id: b.id, amountCents: b.amountCents, description: b.description })),
		records.map((r) => ({ id: r.id, amountCents: r.amountCents, note: r.note })),
		plan.aliasRows,
		plan.movements,
		{ words, accounts: ctx.accounts, mortgageWords: ctx.mortgageWords },
	);
	const items = withCanonical(bankLines, named.bank);
	const recs = withCanonical(records, named.entries);
	const match = reconcileMatch(items, recs, window, ctx);
	const writes = reconcilePlan(items, match, window, ctx, household.paycheckWords ?? []);
	const rollCap = Number(plan.settings.find((s) => s.key === "roll_cap_days")?.value ?? "3");
	const cap = Number.isInteger(rollCap) && rollCap >= 0 ? rollCap : 3;
	const roll = {
		...rollPlan(items, match, today, new Map(), {
			rollCapDays: cap,
			paycheckWords: household.paycheckWords ?? [],
		}),
		cap,
	};

	const lines: CompareLine[] = [];
	const push = (
		line: Omit<CompareLine, "sheetMark" | "difference">,
		hasEntry: PlanEntry | undefined,
		hasMarks: boolean,
	): void => {
		const diff = hasMarks && hasEntry ? markDifference(line.kind, hasEntry, line.bank) : undefined;
		lines.push({
			...line,
			...(hasMarks && hasEntry ? { sheetMark: markWords(hasEntry) } : {}),
			...(diff === undefined ? {} : { difference: diff }),
		});
	};
	const hasMarks = plan.entries.some(hasAnyMark);

	const skippedWhy = new Map(writes.skipped.map((s) => [s.entry.id, s.reason]));
	const seen = new Set<string>();
	for (const p of match.matched) {
		if (seen.has(`${p.entry.id}|${p.bank.id}`)) continue;
		seen.add(`${p.entry.id}|${p.bank.id}`);
		const e = p.entry.plan;
		const how =
			p.how === "exact"
				? "same amount and merchant"
				: p.how === "amount"
					? "same amount"
					: `one of ${String(p.parts ?? 2)} bank lines that add up to it`;
		push(
			{
				kind: "matched",
				date: e.date,
				entry: e,
				bank: p.bank,
				words: `Matched: ${entryWords(e)} with the bank's ${bankWords(p.bank)} (${how}${p.bank.pending ? "; still pending at the bank" : ""}).`,
			},
			e,
			hasMarks,
		);
	}
	for (const p of match.amountDiffers) {
		const e = p.entry.plan;
		const why = skippedWhy.get(p.entry.id);
		const higher = p.diffCents > 0 ? "higher" : "lower";
		push(
			{
				kind: "amount differs",
				date: e.date,
				entry: e,
				bank: p.bank,
				words: `Amount differs: ${entryWords(e)} is ${formatMoney(e.cents)} but the bank has ${formatMoney(p.bank.amountCents)} (the bank's amount is ${formatMoney(Math.abs(p.diffCents))} ${higher})${why ? `; the app would not change it: ${why}` : "; the app would set it to the bank's amount"}.`,
			},
			e,
			hasMarks,
		);
	}
	for (const a of writes.adds) {
		push(
			{
				kind: "added",
				date: a.entry.date,
				bank: a.bank,
				words: `Added: the bank has ${bankWords(a.bank)} and the record has no entry for it; the app would add "${a.note}" on ${formatDay(a.entry.date)}${a.bank.pending ? " as pending" : ""}.`,
			},
			undefined,
			hasMarks,
		);
	}
	const didnt = new Map(roll.didntPost.map((d) => [d.entryId, d]));
	const rolled = new Map(roll.moves.map((m) => [m.entryId, m]));
	for (const x of match.extra) {
		const e = x.plan;
		const d = didnt.get(x.id);
		if (d) {
			push(
				{
					kind: "didn't post",
					date: e.date,
					entry: e,
					words: `Didn't post: ${entryWords(e)} has no bank line and is past the limit for rolling it forward (${String(d.paycheck ? 1 : roll.cap)} business day${(d.paycheck ? 1 : roll.cap) === 1 ? "" : "s"}${d.paycheck ? ", a paycheck" : ""}); the app would ask what to do.`,
				},
				e,
				hasMarks,
			);
			continue;
		}
		const m = rolled.get(x.id);
		push(
			{
				kind: "not at bank",
				date: e.date,
				entry: e,
				words: `Not at bank: ${entryWords(e)} has no bank line yet${m ? `; the app would move it to ${formatDay(m.to)}` : ""}.`,
			},
			e,
			hasMarks,
		);
	}

	// Month-tab order: by day, then by the cell's row (entries) or the bank line's place (added lines come last on their day).
	lines.sort((a, b) =>
		a.date < b.date
			? -1
			: a.date > b.date
				? 1
				: (a.entry?.seq ?? Number.MAX_SAFE_INTEGER) - (b.entry?.seq ?? Number.MAX_SAFE_INTEGER),
	);

	const counts: Record<OutcomeKind, number> = {
		matched: 0,
		added: 0,
		"amount differs": 0,
		"not at bank": 0,
		"didn't post": 0,
	};
	for (const l of lines) counts[l.kind]++;
	const differences = [
		...lines.filter((l) => l.difference !== undefined),
		...(hasMarks
			? lines
					.filter((l) => l.kind === "added")
					.map((l): CompareLine => ({ ...l, difference: "the bank has a line the Sheet has no entry for" }))
			: []),
	];
	const covered = new Set(lines.flatMap((l) => (l.bank === undefined ? [] : [l.bank.id])));
	const accounted = covered.size;
	if (accounted !== bankLines.length)
		problems.push(
			`${String(bankLines.length)} bank lines are in the file but the outcomes cover ${String(accounted)}: two lines may share an id.`,
		);
	return {
		window,
		hasMarks,
		lines,
		counts,
		differences,
		outsideWindow: plan.entries.filter((e) => !inWindow(e.date)).length,
		bankLines: { inFile: bankLines.length, accounted },
		reconciled: accounted === bankLines.length,
		problems,
	};
}
