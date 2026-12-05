/**
 * The bank file's part of the import: the reconcile run the compare and the history both use, and the entries the bank
 * file adds to the plan. The download is read only from the start month on; the bank lines fill what the Sheet doesn't
 * have: every line before the start month (the older history) and any line since that no Sheet entry stands for (the
 * same adds the app's reconcile would make). A line the Sheet already has an entry for adds nothing.
 *
 * These entries sit on a tab of their own ({@link BANK_FILE_TAB}), so the one-time check's balances (which belong to
 * the Sheet's month tabs) and the compare (which sets the Sheet's marks beside the bank) never count them.
 */

import { daysBetween, type IsoDate } from "../dates.ts";
import { canonicalizeAll, resolveMerchant, withCanonical, type Resolution } from "../merchants.ts";
import { matchLine, type AliasRow, type BankLineWords, type MovementRow } from "../matching.ts";
import { resolveOwner, type CardRow } from "../owners.ts";
import type { NoteTags } from "../tags.ts";
import {
	reconcileMatch,
	type BankItem,
	type MatchContext,
	type ReconcileMatch,
	type ReconcileWindow,
} from "../reconcile.ts";
import { reconcilePlan, type ReconcileEntry, type ReconcilePlan } from "../writes.ts";
import type { HouseholdFacts, PlanAccount, PlanEntry } from "./plan.ts";

/** The tab name the plan gives entries that came from the bank file. */
export const BANK_FILE_TAB = "Bank file";

export const isBankFileEntry = (e: { readonly tab: string }): boolean => e.tab === BANK_FILE_TAB;

export interface ReconcileRunInput {
	/** The Sheet's entries (never the bank file's own). */
	readonly entries: readonly PlanEntry[];
	readonly aliasRows: readonly AliasRow[];
	readonly movements: readonly MovementRow[];
	readonly accounts: readonly PlanAccount[];
	readonly household: HouseholdFacts;
	readonly words: BankLineWords;
	readonly bankLines: readonly BankItem[];
	readonly today: IsoDate;
	/** First day of the run (default: the earliest bank line). */
	readonly from?: IsoDate;
}

export type ReconcileRecord = ReconcileEntry & { readonly plan: PlanEntry };

export interface ReconcileRun {
	readonly window: ReconcileWindow;
	readonly ctx: MatchContext;
	readonly items: readonly BankItem[];
	readonly records: readonly ReconcileRecord[];
	readonly match: ReconcileMatch<ReconcileRecord>;
	readonly writes: ReconcilePlan<ReconcileRecord>;
}

/** The app's own reconcile, once, as a dry run over the Sheet's entries and the bank lines. */
export function reconcileRun(input: ReconcileRunInput): ReconcileRun {
	const { household, bankLines, today, words } = input;
	const posted = bankLines.flatMap((b) => (b.posted ? [b.posted] : [])).sort();
	const from = input.from ?? posted[0] ?? today;
	const to = [today, ...posted].sort().at(-1) ?? today;
	const window: ReconcileWindow = { from, to, today };
	const ctx: MatchContext = {
		aliases: input.aliasRows,
		movements: input.movements,
		words,
		accounts: input.accounts.map((a) => ({
			role: a.role,
			last4: a.last4,
			bankAccountId: `import-${a.role}`,
			...(a.words.length > 0 ? { words: a.words } : {}),
		})),
		mortgageWords: household.mortgageWords ?? [],
	};
	const records: ReconcileRecord[] = input.entries.map((e) => ({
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
		input.aliasRows,
		input.movements,
		{ words, accounts: ctx.accounts, mortgageWords: ctx.mortgageWords },
	);
	const items = withCanonical(bankLines, named.bank);
	const recs = withCanonical(records, named.entries);
	const match = reconcileMatch(items, recs, window, ctx);
	const writes = reconcilePlan(items, match, window, ctx, household.paycheckWords ?? []);
	return { window, ctx, items, records: recs, match, writes };
}

/** What the bank file did, for the report. */
export interface BankFileSummary {
	readonly lines: number;
	/** Lines a Sheet entry already stands for (nothing added). */
	readonly alreadyInSheet: number;
	/** Entries added for lines before the start month: the older history. */
	readonly addedBefore: number;
	/** Entries added for lines on or after the start month that the Sheet has no entry for. */
	readonly addedSince: number;
	readonly firstDay?: IsoDate;
	readonly lastDay?: IsoDate;
}

export interface BankFileInput extends ReconcileRunInput {
	readonly cards: readonly CardRow[];
	readonly virtualCardOwner: string;
	/** First day of the start month (lines before it are history); undefined = no start month. */
	readonly startDay?: IsoDate;
	/** The seq the first added entry gets. */
	readonly firstSeq: number;
}

const noTags = (): NoteTags => ({ splitProblems: [], ownerProblems: [], lookAlikes: [] });

/** The entries the bank file adds, and what it did, in words a report can use. */
export function bankFileEntries(input: BankFileInput): {
	readonly entries: PlanEntry[];
	readonly summary: BankFileSummary;
} {
	const { bankLines, words } = input;
	const run = reconcileRun(input);
	const entries: PlanEntry[] = [];
	let addedBefore = 0;
	let addedSince = 0;
	for (const add of run.writes.adds) {
		const cents = add.entry.amountCents;
		const note = add.note;
		const resolution: Resolution = resolveMerchant(note, input.aliasRows, input.movements, {
			amountCents: cents,
			words,
			...(input.household.mortgageWords ? { mortgageWords: input.household.mortgageWords } : {}),
		});
		const alias = resolution.resolved ? resolution.alias : undefined;
		const read = matchLine(add.bank.description, cents, input.aliasRows, input.movements, words);
		const facts =
			read.kind === "merchant"
				? {
						virtualCard: read.virtualCard,
						cardPayment: read.alias?.cardPayment === true,
						...(read.last4 === undefined ? {} : { last4: read.last4 }),
					}
				: undefined;
		const owner = resolveOwner(
			{
				...(alias?.owner === undefined ? {} : { alias: { name: alias.merchant, owner: alias.owner } }),
				...(facts === undefined ? {} : { bankLine: facts }),
			},
			add.entry.date,
			input.cards,
			{ virtualCardOwner: input.virtualCardOwner },
		).owner;
		const movementKind = resolution.resolved ? resolution.movement : undefined;
		const parts =
			cents < 0 && movementKind === undefined && alias?.envelopeId !== undefined
				? [{ envelopeId: alias.envelopeId, cents: -cents }]
				: [];
		const before = input.startDay !== undefined && daysBetween(input.startDay, add.entry.date) < 0;
		if (before) addedBefore++;
		else addedSince++;
		entries.push({
			seq: input.firstSeq + entries.length,
			tab: BANK_FILE_TAB,
			address: add.bank.id,
			row: 0,
			date: add.entry.date,
			cents,
			note,
			status: add.entry.status,
			source: "bank",
			confirmed: add.entry.confirmed,
			owner,
			...(resolution.resolved ? { merchant: resolution.canonical } : {}),
			...(movementKind === undefined ? {} : { movementKind }),
			parts,
			marks: { fill: "none", underline: false, italic: false },
			tags: noTags(),
			resolution,
		});
	}
	const days = bankLines.flatMap((b) => (b.posted ? [b.posted] : [])).sort();
	const first = days[0];
	const last = days.at(-1);
	const matched = new Set([...run.match.matched, ...run.match.amountDiffers].map((p) => p.bank.id));
	const summary: BankFileSummary = {
		lines: bankLines.length,
		alreadyInSheet: matched.size,
		addedBefore,
		addedSince,
		...(first === undefined ? {} : { firstDay: first }),
		...(last === undefined ? {} : { lastDay: last }),
	};
	return { entries, summary };
}
