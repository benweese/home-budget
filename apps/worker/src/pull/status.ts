/**
 * Keeps how every account SimpleFIN returns is doing (MR-600), from one answer, live or dry run. Core decides the rows (which to
 * add, change and forget); this reads the answer into core's plain facts, with names made safe to keep, and writes what core said.
 * Status only: no money the app counts is read from these rows, so it can't change what the pull did. No audit line: nobody
 * changed anything.
 */

import { nextBankAccounts, type BankAccountRow, type BankAnswerSeen } from "@home-budget/core";
import { eq } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../db/index.ts";
import * as t from "../db/schema.ts";
import {
	connectionName,
	errorTouches,
	isLoginError,
	type BankAccount,
	type BankFetch,
} from "../simplefin/client.ts";
import type { AccountMatch } from "./accounts.ts";

/** An account whose bank name has nothing that can be shown. */
const UNNAMED_ACCOUNT = "Account";

/** A year a fund's name ends with ("Target 2045") is not an account's number, unless it is marked as one. */
const endDigits = (name: string): string | undefined => {
	const found = /(\d{4})[)\]\s]*$/.exec(name);
	const digits = found?.[1];
	if (found === null || digits === undefined) return undefined;
	const marked = /[([xX*#.\u2022\u2026-]\s?$/.test(name.slice(0, found.index));
	return marked || !/^(19|20)/.test(digits) ? digits : undefined;
};

/** One answer as core reads it. */
function seenIn(bank: Extract<BankFetch, { ok: true }>, matches: readonly AccountMatch[]): BankAnswerSeen {
	// The household's own rows know their last four digits better than a bank's name does.
	const typed = new Map<BankAccount, string>(
		matches.flatMap((m) => (m.bank === undefined ? [] : [[m.bank, m.row.last4]])),
	);
	// An error that names no account and no connection says nothing about any one of them: the pull's own outcome carries it.
	const named = bank.errors.filter((e) => e.accountId !== undefined || e.connectionId !== undefined);
	// A list that is empty, or comes with an error about nothing in particular, can't say a login is gone: forgetting on it
	// would lose every balance to one bad answer.
	const whole = named.length === bank.errors.length && (bank.connections?.length ?? 0) > 0;
	return {
		accounts: bank.accounts.map((a) => ({
			bankAccountId: a.id,
			connectionId: a.connectionId ?? "",
			name: connectionName(a.name) ?? UNNAMED_ACCOUNT,
			last4: typed.get(a) ?? endDigits(a.name) ?? null,
			balanceCents: a.balanceCents,
			balanceAt: a.balanceAt ?? null,
		})),
		connections: whole ? new Map(bank.connections?.map((c) => [c.id, c.name ?? null])) : undefined,
		logins: named.flatMap((e) =>
			isLoginError(e) && e.connectionId !== undefined
				? [{ connectionId: e.connectionId, institution: e.connectionName ?? null }]
				: [],
		),
		troubleFor: ({ bankAccountId, connectionId }) => {
			const account = { id: bankAccountId, ...(connectionId === "" ? {} : { connectionId }) };
			const mine = named.filter((e) => errorTouches(e, account));
			if (mine.some(isLoginError)) return "login";
			return mine.length > 0 ? "error" : undefined;
		},
	};
}

/** Saves the status of every account in one answer. */
export async function saveBankAccountStatus(
	db: Db,
	bank: Extract<BankFetch, { ok: true }>,
	matches: readonly AccountMatch[],
	at: string,
): Promise<void> {
	const rows: BankAccountRow[] = await db.select().from(t.bankAccounts);
	const plan = nextBankAccounts(rows, seenIn(bank, matches), at, () => crypto.randomUUID());
	const statements: BatchItem<"sqlite">[] = [
		// Forgotten ones first: a held place makes way for its bank's accounts.
		...plan.remove.map((id) => db.delete(t.bankAccounts).where(eq(t.bankAccounts.id, id))),
		...plan.change.map((row) => db.update(t.bankAccounts).set(row).where(eq(t.bankAccounts.id, row.id))),
		...plan.add.map((row) => db.insert(t.bankAccounts).values(row)),
	];
	const [first, ...rest] = statements;
	if (first !== undefined) await db.batch([first, ...rest]);
}
