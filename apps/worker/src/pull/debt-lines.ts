/**
 * The lines of each debt's own bank account (MR-620 to MR-622), kept after a live pull for the payment check, the interest and fee
 * totals and the closed-card charges. No extra call to the bank: the pull already brought every account's lines. These are never
 * Ledger lines and never change checking. Runs as its own step after the balances are linked (`linked.ts`), which is what says
 * which bank account a debt is (`bank_account_id`); a debt marked paid off keeps its link, so a charge on a dead card still shows.
 */

import { addDays, cardLineKind, PAYMENT_EARLY_DAYS, type IsoDate } from "@home-budget/core";
import { and, eq, inArray, ne } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { debtTerms } from "../api/debt-bank-data.ts";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { BankAccount } from "../simplefin/client.ts";

/** D1 binds at most 100 values to a statement: a line takes five. */
const ROWS_PER_INSERT = 18;

/** Saves what a live pull read for every debt that has a bank account. `from` is the first day the pull asked for. */
export async function saveDebtBankLines(
	db: Db,
	input: {
		readonly accounts: readonly BankAccount[];
		/** Bank accounts the bank reported a problem with. */
		readonly errored: ReadonlySet<string>;
		readonly from: IsoDate;
		readonly today: IsoDate;
	},
): Promise<void> {
	const { accounts, errored, from, today } = input;
	const debts = await db
		.select({
			id: t.debts.id,
			bankAccountId: t.debts.bankAccountId,
			planId: t.debts.planId,
			agencyDay: t.debts.agencyDay,
			minimumCents: t.debts.minimumCents,
		})
		.from(t.debts)
		.where(ne(t.debts.bankAccountId, ""));
	if (debts.length === 0) return;
	const watches = new Map((await db.select().from(t.debtBankWatch)).map((watch) => [watch.debtId, watch]));
	for (const debt of debts) {
		const account = accounts.find((a) => a.id === debt.bankAccountId);
		if (account === undefined || errored.has(account.id)) continue;
		const statements: BatchItem<"sqlite">[] = [];
		const through =
			account.balanceDate !== undefined && account.balanceDate < today ? account.balanceDate : today;
		const watch = watches.get(debt.id);
		const planId = debt.planId ?? "";
		const terms = debtTerms(debt);
		if (watch === undefined || watch.bankAccountId !== debt.bankAccountId) {
			// A new link starts over: the old account's lines say nothing about this one.
			statements.push(db.delete(t.debtBankLines).where(eq(t.debtBankLines.debtId, debt.id)));
			const fresh = {
				bankAccountId: debt.bankAccountId,
				since: today,
				paySince: today,
				planId,
				terms,
				through,
				alertedDue: null,
			};
			statements.push(db.delete(t.debtBankWatch).where(eq(t.debtBankWatch.debtId, debt.id)));
			statements.push(db.insert(t.debtBankWatch).values({ debtId: debt.id, ...fresh }));
		} else {
			// Days between what was last seen and what this pull asked for were never read: don't judge a pay day in the hole.
			const resumed = addDays(from, PAYMENT_EARLY_DAYS);
			const caughtUp = watch.through < from && watch.paySince < resumed ? resumed : watch.paySince;
			const changed = watch.planId !== planId || watch.terms !== terms;
			statements.push(
				db
					.update(t.debtBankWatch)
					.set({
						// Joining a plan is when a card closes: what was bought before is not a new charge.
						since: watch.planId === planId ? watch.since : today,
						paySince: changed ? today : caughtUp,
						planId,
						terms,
						through: watch.through > through ? watch.through : through,
					})
					.where(eq(t.debtBankWatch.debtId, debt.id)),
			);
		}
		// By the bank's id, so a line sent twice in one answer is kept once.
		const posted = new Map(account.transactions.map((tx) => [tx.id, tx]));
		const rows = [...posted.values()].flatMap((tx) => {
			if (tx.pending || tx.posted === undefined) return [];
			const line = { id: tx.id, day: tx.posted, amountCents: tx.amountCents, description: tx.description };
			// Purchases are only watched on a closed card: what is bought on an open one is not this app's to keep.
			if (debt.planId === null && cardLineKind(line) === "charge") return [];
			return [
				{
					debtId: debt.id,
					bankLineId: line.id,
					day: line.day,
					amountCents: line.amountCents,
					description: line.description,
				},
			];
		});
		for (let at = 0; at < rows.length; at += ROWS_PER_INSERT) {
			const chunk = rows.slice(at, at + ROWS_PER_INSERT);
			// A line read before is written again as the bank has it now. Working data, so it is taken out and put back.
			const again = and(
				eq(t.debtBankLines.debtId, debt.id),
				inArray(
					t.debtBankLines.bankLineId,
					chunk.map((row) => row.bankLineId),
				),
			);
			statements.push(db.delete(t.debtBankLines).where(again));
			statements.push(db.insert(t.debtBankLines).values(chunk));
		}
		const [first, ...rest] = statements;
		if (first !== undefined) await db.batch([first, ...rest]);
	}
}
