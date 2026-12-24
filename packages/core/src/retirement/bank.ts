/**
 * Which bank account fills which retirement account's balance (MR-549). A retirement account is found by the bank account it used
 * before, else by the last 4 digits in the bank's name for it; only a single candidate counts, and an account the household's own
 * Accounts use (checking, savings, trust) is never taken. Pure.
 */

import { daysBetween, type IsoDate } from "../dates.ts";
import { RETIREMENT_MAX_BALANCE_CENTS } from "./types.ts";

export interface RetirementLinkRow {
	readonly id: string;
	readonly last4?: string;
	/** The bank account it was filled from before, or "". */
	readonly bankAccountId: string;
}

export interface BankBalanceFacts {
	readonly id: string;
	readonly name: string;
	readonly balanceCents: number | null;
	readonly balanceDate?: IsoDate;
}

export interface RetirementBankBalance {
	readonly id: string;
	readonly bankAccountId: string;
	readonly cents: number;
	readonly asOf: IsoDate;
	/** The row should remember this bank account from now on. */
	readonly rebind: boolean;
}

export function retirementBankBalances(input: {
	readonly rows: readonly RetirementLinkRow[];
	readonly accounts: readonly BankBalanceFacts[];
	/** Bank accounts the household's own Accounts rows are using. */
	readonly claimed: ReadonlySet<string>;
	/** Bank accounts the bank reported a problem with. */
	readonly errored: ReadonlySet<string>;
	readonly today: IsoDate;
}): RetirementBankBalance[] {
	const { rows, claimed, errored, today } = input;
	const free = input.accounts.filter((account) => !claimed.has(account.id));
	const held = new Map<string, BankBalanceFacts>();
	for (const row of rows) {
		const hit = free.find((account) => account.id === row.bankAccountId);
		if (hit !== undefined) held.set(row.id, hit);
	}
	const taken = new Set([...held.values()].map((account) => account.id));
	const wanted = rows.flatMap((row) => {
		const { last4 } = row;
		if (held.has(row.id) || last4 === undefined || last4 === "") return [];
		const candidates = free.filter((account) => !taken.has(account.id) && account.name.includes(last4));
		const only = candidates.length === 1 ? candidates[0] : undefined;
		return only === undefined ? [] : [{ row, account: only }];
	});
	const found = [
		...rows.flatMap((row) => {
			const account = held.get(row.id);
			return account === undefined ? [] : [{ row, account, rebind: false }];
		}),
		...wanted
			.filter(({ account }) => wanted.filter((other) => other.account.id === account.id).length === 1)
			.map((match) => ({ ...match, rebind: true })),
	];
	return found.flatMap(({ row, account, rebind }) => {
		const cents = account.balanceCents;
		if (
			cents === null ||
			!Number.isSafeInteger(cents) ||
			cents < 0 ||
			cents > RETIREMENT_MAX_BALANCE_CENTS ||
			errored.has(account.id)
		)
			return [];
		const day = account.balanceDate;
		const asOf = day === undefined || daysBetween(day, today) < 0 ? today : day;
		return [{ id: row.id, bankAccountId: account.id, cents, asOf, rebind }];
	});
}
