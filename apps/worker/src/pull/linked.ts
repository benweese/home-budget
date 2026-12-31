/**
 * The bank's balances for retirement accounts (MR-549, ADR 0051), debts (MR-551) and 529 savings (MR-567). Runs after a live pull
 * has been saved, as its own step: it reads nothing the reconcile writes and writes only those rows, so it can't change what the
 * pull did. Core picks which bank account is which (`bankLinkBalances`, all three kinds in one pass). Like the household accounts'
 * balances it writes no audit line: nobody changed anything. A figure a person typed for a day is not written over that
 * day, except when the account is being linked right then.
 */

import {
	bankBalanceWins,
	bankLinkBalances,
	COLLEGE_MAX_BALANCE_CENTS,
	DEBT_MAX_CENTS,
	parseIsoDate,
	RETIREMENT_MAX_BALANCE_CENTS,
	type BankLinkBalance,
	type BankLinkRow,
	type IsoDate,
} from "@home-budget/core";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { BankAccount } from "../simplefin/client.ts";
import type { DepositHolder } from "./deposits.ts";

/** A retirement, debt or college row as the match reads it, with what is needed to save its balance. */
type Linked = BankLinkRow &
	(
		| { readonly kind: "retirement" }
		| { readonly kind: "debt"; readonly saved: typeof t.debts.$inferSelect }
		| { readonly kind: "college"; readonly saved: typeof t.collegeKids.$inferSelect }
	);

const linkOf = (row: { readonly last4: string | null; readonly bankAccountId: string }) => ({
	bankAccountId: row.bankAccountId,
	...(row.last4 === null ? {} : { last4: row.last4 }),
});

/** Every savings row the pull has linked to a bank account (retirement accounts and kids' 529s): the ones whose lines are read for deposits (MR-590, MR-594). */
export async function depositHolders(db: Db): Promise<DepositHolder[]> {
	const [retirement, kids] = await db.batch([
		db
			.select({ holderId: t.retirementAccounts.id, bankAccountId: t.retirementAccounts.bankAccountId })
			.from(t.retirementAccounts)
			.where(isNull(t.retirementAccounts.archivedAt)),
		db
			.select({ holderId: t.collegeKids.id, bankAccountId: t.collegeKids.bankAccountId })
			.from(t.collegeKids)
			.where(isNull(t.collegeKids.archivedAt)),
	]);
	return [...retirement, ...kids].filter((row) => row.bankAccountId !== "");
}

/** A retirement balance is one row a day: the bank's replaces an earlier bank figure for that day, never a typed one. */
async function saveRetirement(db: Db, found: BankLinkBalance<Linked>, at: string): Promise<void> {
	const { bankAccountId, cents, asOf, rebind } = found;
	const { id } = found.row;
	const sameDay = await db
		.select({ cents: t.retirementBalances.cents, source: t.retirementBalances.source })
		.from(t.retirementBalances)
		.where(and(eq(t.retirementBalances.accountId, id), eq(t.retirementBalances.asOf, asOf)))
		.get();
	const keep = sameDay !== undefined && (sameDay.source === "manual" || sameDay.cents === cents);
	const statements: BatchItem<"sqlite">[] = [];
	if (sameDay === undefined) {
		statements.push(
			db.insert(t.retirementBalances).values({
				id: `ret-bal-bank-${id}-${asOf}`,
				accountId: id,
				asOf,
				cents,
				source: "bank",
				createdAt: at,
				updatedAt: at,
			}),
		);
	} else if (!keep) {
		statements.push(
			db
				.update(t.retirementBalances)
				.set({ cents, source: "bank", updatedAt: at })
				.where(and(eq(t.retirementBalances.accountId, id), eq(t.retirementBalances.asOf, asOf))),
		);
	}
	if (rebind) {
		statements.push(
			db
				.update(t.retirementAccounts)
				.set({ bankAccountId })
				.where(and(eq(t.retirementAccounts.id, id), sql`${t.retirementAccounts.archivedAt} IS NULL`)),
		);
	}
	const [first, ...rest] = statements;
	if (first === undefined) return;
	await db.batch([first, ...rest]);
}

/**
 * A debt holds one balance and its day. `updated_at` (the page's basis) moves only when the figure or where it came from does, so an
 * open form goes stale then and not at every pull. A change a person made since the read wins: the next pull tries again.
 */
async function saveDebt(
	db: Db,
	saved: typeof t.debts.$inferSelect,
	found: BankLinkBalance<Linked>,
	at: string,
): Promise<void> {
	const { bankAccountId, cents, asOf, rebind } = found;
	const wins = bankBalanceWins(
		{ asOf: parseIsoDate(saved.balanceAsOf), fromBank: saved.balanceFromBank },
		{ asOf, rebind },
	);
	const figure = wins && (saved.balanceCents !== cents || !saved.balanceFromBank);
	const day = wins && saved.balanceAsOf !== asOf;
	if (!rebind && !figure && !day) return;
	await db
		.update(t.debts)
		.set({
			...(rebind ? { bankAccountId } : {}),
			...(wins ? { balanceCents: cents, balanceAsOf: asOf, balanceFromBank: true } : {}),
			...(figure ? { updatedAt: at } : {}),
		})
		.where(
			and(eq(t.debts.id, saved.id), eq(t.debts.updatedAt, saved.updatedAt), eq(t.debts.status, "active")),
		);
}

/** A kid's 529 holds one balance and its day, and the day is a box on the form, so a new day moves the basis too. */
async function saveCollege(
	db: Db,
	saved: typeof t.collegeKids.$inferSelect,
	found: BankLinkBalance<Linked>,
	at: string,
): Promise<void> {
	const { bankAccountId, cents, asOf, rebind } = found;
	const wins = bankBalanceWins(
		{ asOf: parseIsoDate(saved.balanceAsOf), fromBank: saved.balanceFromBank },
		{ asOf, rebind },
	);
	const changed =
		wins && (saved.balanceCents !== cents || saved.balanceAsOf !== asOf || !saved.balanceFromBank);
	if (!rebind && !changed) return;
	await db
		.update(t.collegeKids)
		.set({
			...(rebind ? { bankAccountId } : {}),
			...(changed ? { balanceCents: cents, balanceAsOf: asOf, balanceFromBank: true, updatedAt: at } : {}),
		})
		.where(
			and(
				eq(t.collegeKids.id, saved.id),
				eq(t.collegeKids.updatedAt, saved.updatedAt),
				isNull(t.collegeKids.archivedAt),
			),
		);
}

/** Saves the bank's balances for retirement accounts, debts and 529 savings after a live pull. */
export async function pullLinkedBalances(
	db: Db,
	input: {
		readonly accounts: readonly BankAccount[];
		/** Bank accounts the household's own Accounts rows matched. */
		readonly claimed: ReadonlySet<string>;
		/** Bank accounts the bank reported a problem with. */
		readonly errored: ReadonlySet<string>;
		readonly today: IsoDate;
		readonly at: string;
	},
): Promise<void> {
	const { at } = input;
	// Archived accounts and cards count too: an old one can still be in the bank's answer.
	const [household, cards, retirement, debts, kids] = await Promise.all([
		db.select({ last4: t.accounts.last4, bankAccountId: t.accounts.bankAccountId }).from(t.accounts),
		db.select({ last4: t.cards.last4 }).from(t.cards),
		db
			.select({
				id: t.retirementAccounts.id,
				last4: t.retirementAccounts.last4,
				bankAccountId: t.retirementAccounts.bankAccountId,
			})
			.from(t.retirementAccounts)
			.where(isNull(t.retirementAccounts.archivedAt)),
		db
			.select()
			.from(t.debts)
			.where(and(eq(t.debts.status, "active"), ne(t.debts.kind, "informal"))),
		db.select().from(t.collegeKids).where(isNull(t.collegeKids.archivedAt)),
	]);
	const accountLast4 = new Set(household.map((a) => a.last4));
	// Savings are never found by a card's last 4. A debt may be: a credit card the household pays with is often the debt itself.
	const savingsBlocked = new Set([...accountLast4, ...cards.map((c) => c.last4)]);
	const rows: Linked[] = [
		...retirement.map((row): Linked => ({
			kind: "retirement",
			id: row.id,
			...linkOf(row),
			blockedLast4: savingsBlocked,
			maxCents: RETIREMENT_MAX_BALANCE_CENTS,
		})),
		...debts.map((row): Linked => ({
			kind: "debt",
			saved: row,
			id: row.id,
			...linkOf(row),
			blockedLast4: accountLast4,
			owed: true,
			maxCents: DEBT_MAX_CENTS,
		})),
		...kids.map((row): Linked => ({
			kind: "college",
			saved: row,
			id: row.id,
			...linkOf(row),
			blockedLast4: savingsBlocked,
			maxCents: COLLEGE_MAX_BALANCE_CENTS,
		})),
	];
	const found = bankLinkBalances({
		...input,
		rows,
		claimed: new Set([...input.claimed, ...household.map((a) => a.bankAccountId)]),
	});
	for (const match of found) {
		const { row } = match;
		if (row.kind === "retirement") await saveRetirement(db, match, at);
		else if (row.kind === "debt") await saveDebt(db, row.saved, match, at);
		else await saveCollege(db, row.saved, match, at);
	}
}
