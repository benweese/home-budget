/**
 * Which bank account fills which typed balance: retirement accounts (MR-549), debts (MR-551) and 529 savings (MR-567). A row is found by
 * the bank account it used before. One never filled is found by its last 4, which must end the account's number in the bank's name
 * for it; only a single candidate counts, and an account another row or the household's own Accounts use is never taken. All three
 * kinds are matched in one pass, so one bank account never fills two of them. Pure.
 */

import { daysBetween, type IsoDate } from "./dates.ts";

/** What the bank match reads of a row that can be filled. */
export interface BankLinkRow {
	readonly id: string;
	readonly last4?: string;
	/** The bank account it was filled from before, or "". */
	readonly bankAccountId: string;
	/** Last 4s that belong to something else: a new link never takes a bank account showing one. */
	readonly blockedLast4: ReadonlySet<string>;
	/** A debt: what is owed, whichever sign the bank gives it. Otherwise a balance below zero is skipped. */
	readonly owed?: boolean;
	/** The most the row may hold, in cents. */
	readonly maxCents: number;
}

/** What the bank match reads of an account in a pull. */
export interface BankBalanceFacts {
	readonly id: string;
	readonly name: string;
	readonly balanceCents: number | null;
	readonly balanceDate?: IsoDate;
}

/** A balance to save on a row, taken from the bank. */
export interface BankLinkBalance<Row extends BankLinkRow> {
	readonly row: Row;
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

/** Picks the balances a live pull fills in; ambiguous or unusable matches are left out. */
export function bankLinkBalances<Row extends BankLinkRow>(input: {
	readonly rows: readonly Row[];
	readonly accounts: readonly BankBalanceFacts[];
	/** Bank accounts the household's own Accounts rows are using. */
	readonly claimed: ReadonlySet<string>;
	/** Bank accounts the bank reported a problem with. */
	readonly errored: ReadonlySet<string>;
	readonly today: IsoDate;
}): BankLinkBalance<Row>[] {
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
		if (row.blockedLast4.has(last4)) return [];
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
		const raw = account.balanceCents;
		if (raw === null || !Number.isSafeInteger(raw) || errored.has(account.id)) return [];
		const cents = row.owed === true ? Math.abs(raw) : raw;
		if (cents < 0 || cents > row.maxCents) return [];
		const day = account.balanceDate;
		const asOf = day === undefined || daysBetween(day, today) < 0 ? today : day;
		return [{ row, bankAccountId: account.id, cents, asOf, rebind }];
	});
}

/**
 * Whether the bank's figure replaces the balance a row holds (MR-551, MR-567): a later day does, and so does the same day when the
 * row already came from the bank or is being linked right now. A figure a person typed is not written over for its own day.
 */
export function bankBalanceWins(
	saved: { readonly asOf: IsoDate; readonly fromBank: boolean },
	found: { readonly asOf: IsoDate; readonly rebind: boolean },
): boolean {
	const days = daysBetween(saved.asOf, found.asOf);
	return days > 0 || (days === 0 && (saved.fromBank || found.rebind));
}
