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
import { HOUSEHOLD, resolveOwner, type BankLineFacts, type CardRow } from "./owners.ts";
import { noteTags } from "./tags.ts";
import {
	entriesInReach,
	postedThrough,
	reconcileCounts,
	reconcileMatch,
	type BankItem,
	type BankLink,
	type MatchContext,
	type ReconcileCounts,
	type ReconcileWindow,
} from "./reconcile.ts";
import { withoutSkippedAdds } from "./reconcile-undo.ts";
import { rollPlan, type RollState } from "./roll.ts";
import { reconcilePlan, type ReconcileEntry } from "./writes.ts";

/** The bank's lines and the record that one reconcile run reads. */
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
	/**
	 * Who each stored entry belongs to and whether a person made it, by entry id (MR-186). Only entries listed here can be given
	 * an owner when the bank pairs them; leave it out and a pairing never touches an owner.
	 */
	readonly entryOwners?: ReadonlyMap<string, EntryOwnerFacts>;
	/**
	 * Bank lines this pull may not add again: the ones whose added entry the admin took back with "Undo the last reconcile" (MR-371),
	 * by the bank's own id. They are still read and matched (a planned entry can still confirm against one); only the new entry for
	 * one is left out, and it is not counted as missing.
	 */
	readonly skippedBankLines?: ReadonlySet<string>;
	/**
	 * The bank lines the record already knows by their id (MR-499): each goes back to its own entry, and one whose entry a
	 * person removed is not added again while it is still pending. Leave it out and every line is matched afresh.
	 */
	readonly bankLinks?: readonly BankLink[];
	readonly today: IsoDate;
	/** The first day the run reports on. */
	readonly windowFrom: IsoDate;
	/** Each rolling entry's state from the last live run, by entry id. */
	readonly rollState: ReadonlyMap<string, RollState>;
	readonly rollCapDays: number;
}

/** What a pull needs to know about a stored entry's owner. */
export interface EntryOwnerFacts {
	/** A person id or `household`. */
	readonly owner: string;
	/**
	 * A person typed it in (its owner started as them, MR-042) or has changed it since. A bank line with no card on it leaves
	 * the owner alone; a card on the line still wins (MR-186).
	 */
	readonly madeByPerson: boolean;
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
	/**
	 * The person the entry now belongs to, when the bank line it paired with says so (the card used, else the alias's usual
	 * owner for an entry nobody owned: MR-186). Absent = the owner stays.
	 */
	readonly owner?: string;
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

/** Every change a run asks for; the caller does the writing. */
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
	/**
	 * Pending lines paired with an entry they weren't known as: to be remembered (MR-499). A line that becomes a new entry
	 * is not listed; whoever saves the add knows its id.
	 */
	readonly links: readonly { readonly bankLineId: string; readonly entryId: string }[];
}

/** The run's day range: from the window start through today, or the latest posted day when later. */
function windowOf(input: PullInput): ReconcileWindow {
	const latest = postedThrough(input.bankItems);
	const to = latest !== undefined && daysBetween(input.today, latest) > 0 ? latest : input.today;
	return { from: input.windowFrom, to, today: input.today };
}

type MerchantLine = Extract<ReturnType<typeof matchLine>, { kind: "merchant" }>;

const ownerLine = (read: MerchantLine): BankLineFacts => ({
	virtualCard: read.virtualCard,
	cardPayment: read.alias?.cardPayment === true,
	...(read.last4 === undefined ? {} : { last4: read.last4 }),
});

/** Whose card paid for the line: a registered card on the day, or a virtual card. A card payment is nobody's. */
function cardUsed(read: ReturnType<typeof matchLine>, day: IsoDate, input: PullInput): string | undefined {
	if (read.kind !== "merchant") return undefined;
	const { owner, reason } = resolveOwner({ bankLine: ownerLine(read) }, day, input.cards, {
		virtualCardOwner: input.virtualCardOwner,
	});
	return reason.rule === "card" || reason.rule === "virtual-card" ? owner : undefined;
}

/**
 * The owner the bank line gives the entry it pairs with (MR-186), or none. The card used wins for any entry, whoever it was
 * typed for. With no card on the line, only an entry nobody owns is filled in: it belongs to the household, no person has
 * changed it and it has no `#tag` (MR-040).
 */
function pairedOwner(
	before: ReconcileEntry,
	day: IsoDate,
	bank: BankItem,
	input: PullInput,
): string | undefined {
	const facts = input.entryOwners?.get(before.id);
	if (facts === undefined) return undefined;
	const read = matchLine(bank.description, bank.amountCents, input.aliases, input.movements, input.words);
	// `day` is where the entry sits once the bank has placed it (a roll moves it after the update), as for a line added new.
	const card = cardUsed(read, day, input);
	if (card !== undefined) return card === facts.owner ? undefined : card;
	if (facts.madeByPerson || facts.owner !== HOUSEHOLD || noteTags(before.note).length > 0) return undefined;
	if (read.kind !== "merchant") return undefined;
	const alias = read.tied === undefined ? read.alias : undefined;
	const { owner } = resolveOwner(
		{
			...(alias?.owner === undefined ? {} : { alias: { name: alias.merchant, owner: alias.owner } }),
			bankLine: ownerLine(read),
		},
		day,
		input.cards,
		{ virtualCardOwner: input.virtualCardOwner },
	);
	return owner === HOUSEHOLD ? undefined : owner;
}

/** Runs the whole reconcile: names, matching, the write plan, roll forward and new entries' owners. */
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
	const links = input.bankLinks ?? [];
	const known = new Map(links.filter((l) => !l.removed).map((l) => [l.bankLineId, l.entryId]));
	const entries = entriesInReach(input.bankItems, input.entries, window, input.words, known);
	const named = canonicalizeAll(
		input.bankItems.map((b) => ({ id: b.id, amountCents: b.amountCents, description: b.description })),
		entries.map((e) => ({ id: e.id, amountCents: e.amountCents, note: e.note })),
		input.aliases,
		input.movements,
		{ words: input.words, accounts: input.accounts, mortgageWords: input.mortgageWords },
	);
	const items = withCanonical(input.bankItems, named.bank);
	const records = withCanonical(entries, named.entries);
	const match = reconcileMatch(items, records, window, ctx, known);
	const plan = reconcilePlan(items, match, window, ctx, input.paycheckWords);
	const roll = rollPlan(items, match, input.today, input.rollState, {
		rollCapDays: input.rollCapDays,
		paycheckWords: input.paycheckWords,
	});

	// A pending line whose entry a person removed stays out; once the bank posts it, it comes in like any other line.
	const removed = new Set(links.filter((l) => l.removed).map((l) => l.bankLineId));
	const kept = withoutSkippedAdds(plan.adds, input.skippedBankLines).filter(
		(a) => !(a.bank.pending && removed.has(a.bank.id)),
	);
	const adds = kept.map((add): PullAdd => {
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
				...(read.kind === "merchant" ? { bankLine: ownerLine(read) } : {}),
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

	const movedTo = new Map(roll.moves.map((m) => [m.entryId, m.to]));
	const updates: PullUpdate[] = plan.updates.map((u): PullUpdate => {
		const owner = pairedOwner(u.before, movedTo.get(u.before.id) ?? u.after.date, u.bank, input);
		return { before: u.before, after: u.after, why: "bank", ...(owner === undefined ? {} : { owner }) };
	});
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
	// A skipped line that found no entry was never going to be added, so it is not one "to add" (nor a pending one) in the counts.
	const counted = reconcileCounts(match);
	const left = plan.adds.filter((a) => !kept.includes(a));
	return {
		window,
		counts: {
			...counted,
			missing: counted.missing - left.length,
			pending: counted.pending - left.filter((a) => a.bank.pending).length,
		},
		...(through === undefined ? {} : { postedThrough: through }),
		adds,
		updates,
		skipped,
		moves: roll.moves.map((m) => ({ entryId: m.entryId, to: m.to, reason: m.reason })),
		nextRollState: roll.nextState,
		links: [...match.matched, ...match.amountDiffers]
			.filter(
				(p) =>
					p.bank.id.trim() !== "" &&
					known.get(p.bank.id) !== p.entry.id &&
					// A posted line is only remembered when it takes over from a removed pending one.
					((p.bank.pending && p.entry.status !== "posted") || removed.has(p.bank.id)),
			)
			.map((p) => ({ bankLineId: p.bank.id, entryId: p.entry.id })),
	};
}
