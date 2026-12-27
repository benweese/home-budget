/**
 * Which of the bank's accounts is which of the household's Accounts rows. A row names its bank account (`bankAccountId`);
 * a row whose account isn't in the bank's answer (an Accounts list typed before the first pull, or a re-made connection)
 * is found by its name: the checking account is the one named "Checking", a savings or trust account is the
 * one whose name holds its last 4 digits. Only a single, unclaimed candidate counts: two candidates are no match, never
 * a guess. Pure.
 */

import type { AccountRole } from "@home-budget/core";
import type { BankAccount } from "../simplefin/client.ts";

/** What matching needs to know about one Accounts row. */
export interface AccountRowFacts {
	readonly id: string;
	readonly role: AccountRole;
	readonly last4: string;
	readonly bankAccountId: string;
}

/** One Accounts row and the bank account found for it. */
export interface AccountMatch {
	readonly row: AccountRowFacts;
	/** The bank's account for this row; none when the bank didn't return one. */
	readonly bank?: BankAccount;
	/** The row's `bankAccountId` should change to this (the account was found by name or last 4). */
	readonly rebind?: string;
}

const claims = (row: AccountRowFacts, account: BankAccount): boolean =>
	row.role === "checking" ? /\bchecking\b/i.test(account.name) : account.name.includes(row.last4);

/** Pairs the household's accounts with the bank's: by stored id, else by name or last 4 when only one fits. */
export function matchAccounts(
	rows: readonly AccountRowFacts[],
	accounts: readonly BankAccount[],
): AccountMatch[] {
	const taken = new Set<string>();
	const exact = new Map<string, BankAccount>();
	for (const row of rows) {
		const hit = accounts.find((a) => a.id === row.bankAccountId);
		if (hit !== undefined) {
			exact.set(row.id, hit);
			taken.add(hit.id);
		}
	}
	return rows.map((row): AccountMatch => {
		const hit = exact.get(row.id);
		if (hit !== undefined) return { row, bank: hit };
		const candidates = accounts.filter((a) => !taken.has(a.id) && claims(row, a));
		const only = candidates.length === 1 ? candidates[0] : undefined;
		if (only === undefined) return { row };
		taken.add(only.id);
		return { row, bank: only, rebind: only.id };
	});
}
