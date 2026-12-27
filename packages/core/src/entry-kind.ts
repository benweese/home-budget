/**
 * The kind of a transaction (MR-195): Bill, Subscription, Income, Transfer or Other, in words, so a line says what it is at a glance.
 * Nothing is stored. A line made from a recurring item has that item's kind (the kinds the Recurring page already keeps); a line with
 * no such link is Transfer when it is a money movement and Money in when money comes in, and otherwise has no kind: the app never
 * guesses "Bill".
 */

import type { RecurringItemKind } from "./recurring-page.ts";

/** The stable id of a transaction's kind (MR-195). */
export type EntryKindId = "bill" | "subscription" | "income" | "money-in" | "transfer" | "other";

/** A transaction's kind with the words shown for it. */
export interface EntryKind {
	readonly id: EntryKindId;
	/** What the chip says. */
	readonly label: string;
}

/** Every kind a Ledger line can show (MR-195). */
export const ENTRY_KINDS = {
	bill: { id: "bill", label: "Bill" },
	subscription: { id: "subscription", label: "Subscription" },
	income: { id: "income", label: "Income" },
	// Money that came in with no recurring item behind it (a refund, a gift, a deposit typed by hand): it is not "income" in the Recurring page's sense.
	moneyIn: { id: "money-in", label: "Money in" },
	transfer: { id: "transfer", label: "Transfer" },
	other: { id: "other", label: "Other" },
} as const satisfies Record<string, EntryKind>;

type EntryKindKey = keyof typeof ENTRY_KINDS;

/** Which kind each of the Recurring page's kinds shows as: both bills read Bill, and flex spending (a budget, not a bill) reads Other. */
const OF_RECURRING: Readonly<Record<RecurringItemKind, EntryKindKey>> = {
	fixed: "bill",
	"variable bill": "bill",
	flex: "other",
	subscription: "subscription",
	transfer: "transfer",
	income: "income",
	other: "other",
};

/** What the kind of a line is made from. */
export interface EntryKindInput {
	/** The kind of the recurring item the line came from, when it has such a link (and the item's kind is known). */
	readonly recurringKind?: RecurringItemKind | undefined;
	/** The line is a money movement (savings, trust, a loan, an allowance). */
	readonly movement: boolean;
	/** The signed amount: money in is above zero. */
	readonly amountCents: number;
}

/** The kind a line shows, or none when nothing says what it is. The recurring item's kind comes first, then a money movement, then money in. */
export function entryKindOf(input: EntryKindInput): EntryKind | undefined {
	if (input.recurringKind !== undefined) return ENTRY_KINDS[OF_RECURRING[input.recurringKind]];
	if (input.movement) return ENTRY_KINDS.transfer;
	if (input.amountCents > 0) return ENTRY_KINDS.moneyIn;
	return undefined;
}
