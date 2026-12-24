/**
 * The bank's balances for retirement accounts (MR-549, ADR 0051). Runs after a live pull has been saved, as its own step with its own
 * batch: it reads nothing the reconcile writes and writes only retirement rows, so it can't change what the pull did. Core picks which
 * bank account is which (`retirementBankBalances`); this saves one balance a day and remembers the bank account. The audit line holds the
 * day only, never a balance or a name.
 */

import { retirementBankBalances, type IsoDate } from "@home-budget/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { BankAccount } from "../simplefin/client.ts";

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
		const unchanged = sameDay?.source === "bank" && sameDay.cents === cents;
		if (unchanged && !rebind) continue;
		const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
			db.insert(t.auditLog).values({
				at,
				actorKind: "reconcile",
				action: "update",
				tableName: "retirement_balances",
				recordId: id,
				after: JSON.stringify({ asOf }),
			}),
		];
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
		} else if (!unchanged) {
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
		await db.batch(statements);
	}
}
