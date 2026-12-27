/**
 * Which bank account fills which retirement account's balance (MR-549). A retirement account is found by the bank account it used
 * before. One never filled is found by its last 4, which must end the account's number in the bank's name for it; only a single
 * candidate counts, and an account or last 4 that belongs to the household's own Accounts or to a card is never taken. Pure.
 */

import { daysBetween, type IsoDate } from "../dates.ts";
import { RETIREMENT_MAX_BALANCE_CENTS } from "./types.ts";

/** What the bank match reads of a retirement account. */
export interface RetirementLinkRow {
	readonly id: string;
	readonly last4?: string;
	/** The bank account it was filled from before, or "". */
	readonly bankAccountId: string;
}

/** What the bank match reads of an account in a pull. */
export interface BankBalanceFacts {
	readonly id: string;
	readonly name: string;
	readonly balanceCents: number | null;
	readonly balanceDate?: IsoDate;
}

/** A balance to save on a retirement account, taken from the bank. */
export interface RetirementBankBalance {
	readonly id: string;
	readonly bankAccountId: string;
	readonly cents: number;
	readonly asOf: IsoDate;
	/** The row should remember this bank account from now on. */
	readonly rebind: boolean;
}

/** The name's last run of 4 or more digits is where a bank puts the account's number: a year in a fund's name isn't it. */
const endsWithLast4 = (name: string, last4: string): boolean =>
	name
		.match(/\d{4,}/g)
		?.at(-1)
		?.endsWith(last4) === true;

/** Picks the balances a live pull fills in (MR-549); ambiguous or unusable matches are left out. */
export function retirementBankBalances(input: {
	readonly rows: readonly RetirementLinkRow[];
	readonly accounts: readonly BankBalanceFacts[];
	/** Bank accounts the household's own Accounts rows are using. */
	readonly claimed: ReadonlySet<string>;
	/** The last 4 of every household account and card: a new link never takes a bank account showing one. */
	readonly householdLast4: ReadonlySet<string>;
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
		// A linked row whose account is missing from this answer waits for it: never move it to a look-alike.
		if (row.bankAccountId !== "" || last4 === undefined || last4 === "") return [];
		if (input.householdLast4.has(last4)) return [];
		const candidates = free.filter((account) => !taken.has(account.id) && endsWithLast4(account.name, last4));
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
