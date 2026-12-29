/**
 * A debt's tag (MR-484 to MR-487): a word a debt owns, typed after `#` in a Ledger note. A line tagged with it moves the debt's live
 * balance (MR-485), and one payment can be split across several debts by tag, the way a charge is split across envelopes (MR-486).
 * Pure: the Worker lists the entries and the words; core decides what each line does. The balance maths reuses the family loan's
 * ({@link familyLoanOwed}): a typed balance as of a day, plus the moves after that day up to today.
 */

import { addDays, type IsoDate } from "./dates.ts";
import type { Debt } from "./debts.ts";
import { takenWordProblem, tidyTagName, tagNameProblem, type TagWord } from "./defined-tags.ts";
import type { EntryStatus } from "./entries.ts";
import { familyLoanMove, familyLoanOwed, type FamilyLoanEntry, type FamilyLoanMove } from "./family-loan.ts";
import type { MovementRow } from "./matching.ts";
import { readNoteTags, tagKey, type TagVocabulary } from "./tags.ts";

/** What one Ledger line does to one debt: below 0 lowers the balance (a payment), above 0 raises it (a debt outside the plan only). */
export interface DebtTagMove {
	readonly debtId: string;
	readonly date: IsoDate;
	readonly cents: number;
}

/** The facts of an entry this rule reads: its own note only (a person's note on the line never moves money, MR-270). */
export interface DebtTagEntry {
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly status: EntryStatus;
	readonly note: string;
}

/**
 * What a line does to each debt its note names (MR-485, MR-486). A Planned line hasn't happened and a zero line moves nothing. Money
 * out is a payment and lowers the debt by that debt's part; money in raises it (but {@link debtLiveCents} ignores it for a debt in the plan). The note is read with the household's whole
 * vocabulary (envelopes and people too), because a bare tag takes what the other parts leave: `#groceries:30 #examplecard` on $100.00
 * puts $70.00 on the card. A note whose split doesn't work out moves nothing.
 */
export function debtTagMoves(entry: DebtTagEntry, vocabulary: TagVocabulary): DebtTagMove[] {
	if (entry.status === "planned" || entry.amountCents === 0) return [];
	if ((vocabulary.debts ?? []).length === 0) return [];
	// `readNoteTags` reads the size of the amount, so the sign is only for the direction below.
	const tags = readNoteTags(entry.note, entry.amountCents, vocabulary);
	const sign = entry.amountCents < 0 ? -1 : 1;
	return (tags.debtParts ?? []).map((part) => ({
		debtId: part.debtId,
		date: entry.date,
		cents: sign * part.cents,
	}));
}

/**
 * What a line does to the family loan (MR-137), which may also have a tag like any debt. A line that carries the loan's tag is read the
 * way any debt's tagged line is (MR-485): its own part, counted from the typed day on. Any other line is read by the Money movements
 * words. A line both would read counts once, for its tag's part, but keeps the words' date rule (after the typed day): the number typed
 * already holds it, so adding a tag can't take it off twice. `loan` is the family loan's id and the note vocabulary; leave it out when the
 * loan has no tag.
 */
export function familyLoanEntryMove(
	entry: FamilyLoanEntry,
	movements: readonly MovementRow[],
	loan?: { readonly debtId: string; readonly vocabulary: TagVocabulary },
): FamilyLoanMove | undefined {
	const tagged =
		loan === undefined
			? undefined
			: debtTagMoves(entry, loan.vocabulary).find((move) => move.debtId === loan.debtId);
	const worded = familyLoanMove(entry, movements);
	if (tagged === undefined) return worded;
	return { date: tagged.date, cents: tagged.cents, onTypedDay: worded === undefined };
}

/**
 * What a tagged debt owes on `today`: its typed balance as of its day, plus its moves dated on that day or later and up to today (the
 * number typed is what was owed before that day's lines; a line from the day before is already in it), held at $0.00 (a debt is never below zero). None for a debt that has
 * no tag or is paid off: its balance is what was typed. A balance read from the bank (MR-551) already holds every payment, so
 * tagged lines don't move it either.
 *
 * A debt enrolled in the debt management plan (`planId`) is a closed account (MR-485): only money out lowers it, and money in is ignored
 * (it neither raises nor lowers it). A refund-style credit is not modelled. A debt outside the plan: money in raises it.
 */
export function debtLiveCents(
	debt: Pick<Debt, "id" | "status" | "tag" | "balanceCents" | "balanceAsOf" | "planId" | "balanceFromBank">,
	moves: readonly DebtTagMove[],
	today: IsoDate,
): number | undefined {
	if (debt.status !== "active" || debt.tag === undefined || debt.balanceFromBank === true) return undefined;
	const closed = debt.planId !== undefined;
	const own = moves.filter((m) => m.debtId === debt.id && !(closed && m.cents > 0));
	// The shared helper counts moves strictly after `from`, so starting it a day early counts the day shown too: a payment dated that day and
	// logged after the save counts, and a line from the day before (already in the typed number) does not.
	const owed = familyLoanOwed(
		[{ from: addDays(debt.balanceAsOf, -1), cents: debt.balanceCents }],
		own,
		today,
	);
	return owed === undefined ? undefined : Math.max(0, owed);
}

/** What the tag check knows about the household. */
export interface DebtTagContext {
	/** Every word that already means something in a note (an envelope, a fund, a person, a debt, a private envelope). */
	readonly words: readonly TagWord[];
	/** The other debts' tags, paid-off ones too: a tag is never handed on, so an old note keeps its meaning. */
	readonly otherDebtTags: readonly string[];
	/** The Christmas buyers' tags (MR-531): a payment to a debt isn't gift spending. */
	readonly christmasTags?: readonly string[];
}

/**
 * Why a debt can't have this tag, in words, or undefined when it is free. `tag` is as typed ("" = no tag, always fine). The shape is the
 * defined tag list's (lowercase letters and single hyphens); the word must not already move money or name someone: not an envelope's, a
 * fund's, a person's, `#none` or `#private`, and not another debt's (a paid-off debt keeps its tag, like a closed envelope). A word that
 * is only on the tag list is free: a list tag is a label, and once a debt takes the word, notes read it as the debt.
 */
export function debtTagProblem(tag: string, context: DebtTagContext): string | undefined {
	const name = tidyTagName(tag);
	if (name === "") return undefined;
	const shape = tagNameProblem(name);
	if (shape !== undefined) return shape;
	const taken = takenWordProblem(name, context.words);
	if (taken !== undefined) return taken;
	const key = tagKey(name);
	if (context.otherDebtTags.some((t) => tagKey(t) === key)) {
		return `Another debt already uses #${name}. Pick another word.`;
	}
	if (context.christmasTags?.some((t) => tagKey(t) === key)) {
		return `#${name} is a Christmas buyer's tag. Pick another word.`;
	}
	return undefined;
}

/** The debts' tags as a note reader takes them: active and paid off alike (an old note keeps its meaning). */
export function debtTagWords(
	debts: readonly Pick<Debt, "id" | "tag">[],
): { readonly tag: string; readonly debtId: string }[] {
	return debts.flatMap((d) => (d.tag === undefined ? [] : [{ tag: d.tag, debtId: d.id }]));
}
