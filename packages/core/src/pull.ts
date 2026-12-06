/**
 * The bank pull's whole reconcile, in one pure function: the bank's checking lines and the record's entries in, every
 * change out (what to add, what the bank changes, what rolls forward, what goes back to Charged). It only composes the
 * parts that each have their own rules and tests: names ({@link canonicalizeAll}), matching ({@link reconcileMatch}),
 * the write plan ({@link reconcilePlan}, with placement on the posted day) and the roll forward ({@link rollPlan}).
 * Nothing is written here and nothing reads the clock: the Worker loads the rows, calls this, and saves the answer.
 */

import { type AccountRow } from "./accounts.ts";
import { daysBetween, type IsoDate } from "./dates.ts";
import { changeStatus, type Entry } from "./entries.ts";
import type { EnvelopePart } from "./envelopes.ts";
import {
	matchLine,
	type AliasRow,
	type BankLineWords,
	type MovementKind,
	type MovementRow,
} from "./matching.ts";
import { canonicalizeAll, resolveMerchant, withCanonical } from "./merchants.ts";
import { resolveOwner, type CardRow } from "./owners.ts";
import {
	entriesInReach,
	postedThrough,
	reconcileCounts,
	reconcileMatch,
	type BankItem,
	type MatchContext,
	type ReconcileCounts,
	type ReconcileWindow,
} from "./reconcile.ts";
import { rollPlan, type RollState } from "./roll.ts";
import { reconcilePlan, type ReconcileEntry } from "./writes.ts";

export interface PullInput {
	/** The checking account's lines from the bank, in the bank's order. */
	readonly bankItems: readonly BankItem[];
	/** The record's entries that are not archived. */
	readonly entries: readonly ReconcileEntry[];
	readonly aliases: readonly AliasRow[];
	readonly movements: readonly MovementRow[];
	readonly words: BankLineWords;
	readonly accounts: readonly AccountRow[];
	readonly cards: readonly CardRow[];
	readonly mortgageWords: readonly string[];
	readonly paycheckWords: readonly string[];
	/** The owner of a virtual-card charge (a Setting). */
	readonly virtualCardOwner: string;
	readonly today: IsoDate;
	/** The first day the run reports on. */
	readonly windowFrom: IsoDate;
	/** Each rolling entry's state from the last live run, by entry id. */
	readonly rollState: ReadonlyMap<string, RollState>;
	readonly rollCapDays: number;
}

/** A bank line the record has no entry for, ready to become one. */
export interface PullAdd {
	readonly bank: BankItem;
	/** Status, day, amount, source and postedOn (from the write plan). */
	readonly entry: Entry;
	readonly note: string;
	/** A person id or `household`. */
	readonly owner: string;
	/** The alias's canonical merchant, when the line resolved to one. */
	readonly merchant?: string;
	/** What money movement the line is (savings in, trust out, ...), when it is one. */
	readonly movementKind?: MovementKind;
	/** The alias's usual envelope, for money out that isn't a movement. */
	readonly parts: readonly EnvelopePart[];
	/**
	 * The line matched no alias and no money movement, so its note is only the bank's own words: it keeps its note open to
	 * edit after it locks (the Lynx Ledger's "needed a note"). True or absent.
	 */
	readonly neededNote?: boolean;
}

/** A change to an entry that already exists. */
export interface PullUpdate {
	readonly before: ReconcileEntry;
	readonly after: Entry;
	/** `bank`: matched to a bank line (status, amount, day, confirmation); `vanished`: its Pending bank line is gone. */
	readonly why: "bank" | "vanished";
}

/** An entry that moves to another day with the roll forward. */
export interface PullMove {
	readonly entryId: string;
	readonly to: IsoDate;
	readonly reason: "pending" | "not posted" | "vanished";
}

/** A change the entry rules refused: nothing is written, the run reports it. */
export interface PullSkip {
	readonly entry: ReconcileEntry;
	readonly reason: string;
}

export interface PullResult {
	readonly window: ReconcileWindow;
	readonly counts: ReconcileCounts;
	/** The last day the bank has posted lines for. */
	readonly postedThrough?: IsoDate;
	readonly adds: readonly PullAdd[];
	readonly updates: readonly PullUpdate[];
	/** Changes the entry rules refused (a locked entry the bank shows pending, ...). Reported, never written. */
	readonly skipped: readonly PullSkip[];
	/** Entries to move, after the updates are applied. */
	readonly moves: readonly PullMove[];
	/** The roll state to keep for the next run: replaces the stored one. */
	readonly nextRollState: ReadonlyMap<string, RollState>;
}

/** The run's day range: from the window start through today, or the latest posted day when later. */
function windowOf(input: PullInput): ReconcileWindow {
	const latest = postedThrough(input.bankItems);
	const to = latest !== undefined && daysBetween(input.today, latest) > 0 ? latest : input.today;
	return { from: input.windowFrom, to, today: input.today };
}

export function pullReconcile(input: PullInput): PullResult {
	const window = windowOf(input);
	const ctx: MatchContext = {
		aliases: input.aliases,
		movements: input.movements,
		words: input.words,
		accounts: input.accounts,
		mortgageWords: input.mortgageWords,
	};
	// The whole record is passed in, but a run only looks at a few weeks of it: nothing further away can pair, roll or
	// vanish (those only touch entries inside the window).
	const entries = entriesInReach(input.bankItems, input.entries, window, input.words);
	const named = canonicalizeAll(
		input.bankItems.map((b) => ({ id: b.id, amountCents: b.amountCents, description: b.description })),
		entries.map((e) => ({ id: e.id, amountCents: e.amountCents, note: e.note })),
		input.aliases,
		input.movements,
		{ words: input.words, accounts: input.accounts, mortgageWords: input.mortgageWords },
	);
	const items = withCanonical(input.bankItems, named.bank);
	const records = withCanonical(entries, named.entries);
	const match = reconcileMatch(items, records, window, ctx);
	const plan = reconcilePlan(items, match, window, ctx, input.paycheckWords);
	const roll = rollPlan(items, match, input.today, input.rollState, {
		rollCapDays: input.rollCapDays,
		paycheckWords: input.paycheckWords,
	});

	const adds = plan.adds.map((add): PullAdd => {
		const cents = add.entry.amountCents;
		const resolution = resolveMerchant(add.note, input.aliases, input.movements, {
			amountCents: cents,
			words: input.words,
			accounts: input.accounts,
			mortgageWords: input.mortgageWords,
		});
		const alias = resolution.resolved ? resolution.alias : undefined;
		const read = matchLine(add.bank.description, cents, input.aliases, input.movements, input.words);
		const owner = resolveOwner(
			{
				...(alias?.owner === undefined ? {} : { alias: { name: alias.merchant, owner: alias.owner } }),
				...(read.kind === "merchant"
					? {
							bankLine: {
								virtualCard: read.virtualCard,
								cardPayment: read.alias?.cardPayment === true,
								...(read.last4 === undefined ? {} : { last4: read.last4 }),
							},
						}
					: {}),
			},
			add.entry.date,
			input.cards,
			{ virtualCardOwner: input.virtualCardOwner },
		).owner;
		const movementKind = resolution.resolved ? resolution.movement : undefined;
		return {
			bank: add.bank,
			entry: add.entry,
			note: add.note,
			owner,
			...(resolution.resolved ? { merchant: resolution.canonical } : {}),
			...(movementKind === undefined ? {} : { movementKind }),
			...(resolution.resolved ? {} : { neededNote: true }),
			parts:
				cents < 0 && movementKind === undefined && alias?.envelopeId !== undefined
					? [{ envelopeId: alias.envelopeId, cents: -cents }]
					: [],
		};
	});

	const updates: PullUpdate[] = plan.updates.map((u) => ({ before: u.before, after: u.after, why: "bank" }));
	const skipped: PullSkip[] = plan.skipped.map((s) => ({ entry: s.entry, reason: s.reason }));
	// A Pending entry whose bank line is gone goes back to Charged (unless an update already moved it).
	const byId = new Map(input.entries.map((e) => [e.id, e]));
	const updatedIds = new Set(updates.map((u) => u.before.id));
	for (const id of roll.vanished) {
		const before = byId.get(id);
		if (before === undefined || updatedIds.has(id)) continue;
		const change = changeStatus(before, "charged", "bank");
		if (change.ok) updates.push({ before, after: change.entry, why: "vanished" });
		else skipped.push({ entry: before, reason: change.reason });
	}

	const through = postedThrough(items);
	return {
		window,
		counts: reconcileCounts(match),
		...(through === undefined ? {} : { postedThrough: through }),
		adds,
		updates,
		skipped,
		moves: roll.moves.map((m) => ({ entryId: m.entryId, to: m.to, reason: m.reason })),
		nextRollState: roll.nextState,
	};
}
