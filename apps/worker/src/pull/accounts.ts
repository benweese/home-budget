/**
 * Which of the bank's accounts is which of the household's Accounts rows. A row names its bank account (`bankAccountId`);
 * a row whose account isn't in the bank's answer (an Accounts list typed before the first pull, or a re-made connection)
 * is found by its name: the checking account is the one named "Checking", a savings or trust account is the
 * one whose name holds its last 4 digits. Only a single, unclaimed candidate counts: two candidates are no match, never
 * a guess (several "Checking" accounts, from a second bank, are told apart by the last 4). While the bank reports any
 * error a name alone isn't enough, since the real account may be missing behind a login that needs renewing: only checking
 * is found again, and only by a name that also holds its last 4. Pure.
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

const numbered = (row: AccountRowFacts, account: BankAccount): boolean =>
	row.last4 !== "" && account.name.includes(row.last4);

/** The one account among these that the row's name rule fits, or none. */
function onlyFit(row: AccountRowFacts, accounts: readonly BankAccount[]): BankAccount | undefined {
	const fits = accounts.filter((a) => claims(row, a));
	const narrowed = fits.length > 1 ? fits.filter((a) => numbered(row, a)) : fits;
	return narrowed.length === 1 ? narrowed.at(0) : undefined;
}

/** Pairs the household's accounts with the bank's: by stored id, else by name or last 4 when only one fits. */
export function matchAccounts(
	rows: readonly AccountRowFacts[],
	accounts: readonly BankAccount[],
	{ answerHasErrors = false }: { readonly answerHasErrors?: boolean } = {},
): AccountMatch[] {
	const taken = new Set<string>();
	const exact = new Map<string, BankAccount>();
	for (const row of rows) {
		// Two connections may use one id: then the name has to say which one, and only one.
		const same = accounts.filter((a) => a.id === row.bankAccountId);
		const hit = same.length > 1 ? onlyFit(row, same) : same.at(0);
		if (hit !== undefined) {
			exact.set(row.id, hit);
			taken.add(hit.id);
		}
	}
	return rows.map((row): AccountMatch => {
		const hit = exact.get(row.id);
		if (hit !== undefined) return { row, bank: hit };
		const free = accounts.filter((a) => !taken.has(a.id));
		if (answerHasErrors && row.role !== "checking") return { row };
		const only = onlyFit(row, answerHasErrors ? free.filter((a) => numbered(row, a)) : free);
		if (only === undefined) return { row };
		taken.add(only.id);
		return { row, bank: only, rebind: only.id };
	});
}
