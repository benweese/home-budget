/**
 * The bank's balances for retirement accounts (MR-549, ADR 0051). Runs after a live pull has been saved, as its own step with its own
 * batch: it reads nothing the reconcile writes and writes only retirement rows, so it can't change what the pull did. Core picks which
 * bank account is which (`retirementBankBalances`); this saves one balance a day and remembers the bank account. Like the household
 * accounts' balances it writes no audit line: nobody changed anything. A figure a person typed for a day is never written over.
 */

import { retirementBankBalances, type IsoDate } from "@home-budget/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { BankAccount } from "../simplefin/client.ts";
import type { DepositHolder } from "./deposits.ts";

/** The retirement accounts the pull has linked to a bank account: the ones whose lines are read for deposits (MR-590). */
export async function retirementDepositHolders(db: Db): Promise<DepositHolder[]> {
	const rows = await db
		.select({ holderId: t.retirementAccounts.id, bankAccountId: t.retirementAccounts.bankAccountId })
		.from(t.retirementAccounts)
		.where(isNull(t.retirementAccounts.archivedAt));
	return rows.filter((row) => row.bankAccountId !== "");
}

/** Saves the bank's balances for retirement accounts after a live pull (MR-549). */
export async function pullRetirementBalances(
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
	const [household, cards] = await Promise.all([
		db.select({ last4: t.accounts.last4, bankAccountId: t.accounts.bankAccountId }).from(t.accounts),
		db.select({ last4: t.cards.last4 }).from(t.cards),
	]);
	const rows = await db
		.select({
			id: t.retirementAccounts.id,
			last4: t.retirementAccounts.last4,
			bankAccountId: t.retirementAccounts.bankAccountId,
		})
		.from(t.retirementAccounts)
		.where(isNull(t.retirementAccounts.archivedAt));
	const found = retirementBankBalances({
		...input,
		claimed: new Set([...input.claimed, ...household.map((a) => a.bankAccountId)]),
		householdLast4: new Set([...household, ...cards].map((a) => a.last4)),
		rows: rows.map((row) => ({
			id: row.id,
			bankAccountId: row.bankAccountId,
			...(row.last4 === null ? {} : { last4: row.last4 }),
		})),
	});
	for (const { id, bankAccountId, cents, asOf, rebind } of found) {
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
		if (first === undefined) continue;
		await db.batch([first, ...rest]);
	}
}
