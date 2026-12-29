/**
 * The bank lines of the accounts that read deposits (MR-590, MR-591). Runs after a live pull has been saved, from the same answer:
 * SimpleFIN already lists every account's posted lines, so nothing more is asked of it. It keeps each line as first seen and how long
 * each account has been watched; which lines are deposits is worked out when they are read (core's `accountDeposits`), so better words
 * later read old lines too. It writes only the two deposit tables, and no audit line: nobody changed anything.
 */

import { depositCoverage, parseIsoDate, type IsoDate } from "@home-budget/core";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { BankAccount } from "../simplefin/client.ts";

/** One of our rows and the bank account that fills it. */
export interface DepositHolder {
	readonly holderId: string;
	readonly bankAccountId: string;
}

/**
 * Every savings row the pull has linked to a bank account: retirement accounts and kids' 529s. Removed rows are left out.
 */
export async function depositHolders(db: Db): Promise<DepositHolder[]> {
	const [retirement, kids] = await db.batch([
		db
			.select({ holderId: t.retirementAccounts.id, bankAccountId: t.retirementAccounts.bankAccountId })
			.from(t.retirementAccounts)
			.where(and(isNull(t.retirementAccounts.archivedAt), ne(t.retirementAccounts.bankAccountId, ""))),
		db
			.select({ holderId: t.collegeKids.id, bankAccountId: t.collegeKids.bankAccountId })
			.from(t.collegeKids)
			.where(and(isNull(t.collegeKids.archivedAt), ne(t.collegeKids.bankAccountId, ""))),
	]);
	return [...retirement, ...kids];
}

/** Saves the posted lines of each holder's bank account from a live pull's answer. One that fails doesn't stop the others. */
export async function saveDepositLines(
	db: Db,
	input: {
		readonly holders: readonly DepositHolder[];
		readonly accounts: readonly BankAccount[];
		/** Bank accounts the household's own Accounts rows matched: never a savings account's. */
		readonly claimed: ReadonlySet<string>;
		/** Bank accounts the bank reported a problem with: their lines may be partial, so the watch isn't moved on. */
		readonly errored: ReadonlySet<string>;
		/** The days the pull asked for. */
		readonly from: IsoDate;
		readonly to: IsoDate;
		readonly at: string;
	},
): Promise<void> {
	let failure: unknown;
	for (const holder of input.holders) {
		const account = input.accounts.find((a) => a.id === holder.bankAccountId);
		if (account === undefined || input.claimed.has(account.id) || input.errored.has(account.id)) continue;
		try {
			await saveAccountLines(db, holder, account, input);
		} catch (error) {
			failure = error;
		}
	}
	if (failure !== undefined) throw new Error("some deposit lines weren't saved", { cause: failure });
}

async function saveAccountLines(
	db: Db,
	{ holderId, bankAccountId }: DepositHolder,
	account: BankAccount,
	{ from, to, at }: { readonly from: IsoDate; readonly to: IsoDate; readonly at: string },
): Promise<void> {
	const feed = and(eq(t.depositFeeds.holderId, holderId), eq(t.depositFeeds.bankAccountId, bankAccountId));
	const held = await db.select().from(t.depositFeeds).where(feed).get();
	const coverage = depositCoverage(
		held === undefined
			? undefined
			: { since: parseIsoDate(held.sinceDay), through: parseIsoDate(held.throughDay) },
		{ from, to },
	);
	const statements: BatchItem<"sqlite">[] = account.transactions.flatMap((line) =>
		line.pending || line.posted === undefined || line.id.trim() === ""
			? []
			: [
					db.insert(t.depositLines).select(
						sql`SELECT ${holderId}, ${line.id}, ${bankAccountId}, ${line.posted}, ${line.amountCents}, ${line.description}, ${at}
							WHERE NOT EXISTS (SELECT 1 FROM deposit_lines WHERE holder_id = ${holderId} AND bank_line_id = ${line.id})`,
					),
				],
	);
	statements.push(
		held === undefined
			? db.insert(t.depositFeeds).values({
					holderId,
					bankAccountId,
					sinceDay: coverage.since,
					throughDay: coverage.through,
					createdAt: at,
					updatedAt: at,
				})
			: db
					.update(t.depositFeeds)
					.set({ sinceDay: coverage.since, throughDay: coverage.through, updatedAt: at })
					.where(feed),
	);
	const [first, ...rest] = statements;
	if (first !== undefined) await db.batch([first, ...rest]);
}
