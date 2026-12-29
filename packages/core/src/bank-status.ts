/**
 * What is known about every account SimpleFIN returns: the rows a pull keeps, and the state each one is shown in (MR-600).
 * Status only: nothing here is money the app counts, and only the checking account is reconciled. Pure.
 */

import type { BankAccountFacts, BankAccountState } from "./reconcile-page.ts";

/** An account with another error, or one that stopped coming back, is stuck once that has lasted this long. */
export const BANK_STUCK_AFTER_HOURS = 24;
/** A balance this much older than the last answer is stuck, whatever the bank says (a holiday weekend is four days). */
export const BANK_STALE_AFTER_DAYS = 5;
/** An account that has not come back for this long, with no error about it, is forgotten. */
export const BANK_FORGET_AFTER_DAYS = 30;
/** The name of the held place for a bank that needs a login and sent no accounts. */
export const BANK_UNNAMED_LOGIN = "Accounts at this bank";

export type BankProblem = "login" | "error" | "missing";

/** One account as it is kept between pulls. */
export interface BankAccountRow {
	/** The app's own id. */
	readonly id: string;
	/** The bank's id for it; empty for the held place of a bank that sent no accounts. */
	readonly bankAccountId: string;
	/** The bank login it belongs to; empty when the bank didn't say. */
	readonly connectionId: string;
	readonly name: string;
	readonly institution: string | null;
	readonly last4: string | null;
	readonly balanceCents: number | null;
	readonly balanceAt: string | null;
	readonly problem: BankProblem | null;
	readonly problemSince: string | null;
	/** When it stopped coming back with no error about it; what forgetting it counts from. */
	readonly missingSince: string | null;
	/** The last pull that got an answer. */
	readonly checkedAt: string;
}

/** An account in the bank's answer, its names already made safe to keep. */
export interface BankSeenAccount {
	readonly bankAccountId: string;
	readonly connectionId: string;
	readonly name: string;
	readonly last4: string | null;
	readonly balanceCents: number | null;
	readonly balanceAt: string | null;
}

/** The parts of one answer that say how the accounts are doing. */
export interface BankAnswerSeen {
	readonly accounts: readonly BankSeenAccount[];
	/** Every connection the answer lists, with its name; none when it listed no connections at all. */
	readonly connections: ReadonlyMap<string, string | null> | undefined;
	/** The connections that ask to be signed in to again. */
	readonly logins: readonly { readonly connectionId: string; readonly institution: string | null }[];
	/** What an error that names the account, or its connection, says about it. */
	readonly troubleFor: (account: {
		readonly bankAccountId: string;
		readonly connectionId: string;
	}) => "login" | "error" | undefined;
}

export interface BankAccountPlan {
	readonly add: readonly BankAccountRow[];
	readonly change: readonly BankAccountRow[];
	/** Row ids to delete. */
	readonly remove: readonly string[];
}

const HOUR_MS = 3_600_000;
const olderThan = (moment: string, than: string, ms: number): boolean =>
	Date.parse(than) - Date.parse(moment) > ms;

const keyOf = (a: { readonly connectionId: string; readonly bankAccountId: string }): string =>
	JSON.stringify([a.connectionId, a.bankAccountId]);

/** The rows after one answer. */
export function nextBankAccounts(
	rows: readonly BankAccountRow[],
	answer: BankAnswerSeen,
	now: string,
	newId: () => string,
): BankAccountPlan {
	const known = new Map(rows.map((r) => [keyOf(r), r]));
	const add: BankAccountRow[] = [];
	const change: BankAccountRow[] = [];
	const remove: string[] = [];
	const came = new Set<string>();
	const nameOfBank = (connectionId: string): string | null => answer.connections?.get(connectionId) ?? null;

	for (const seen of answer.accounts) {
		const key = keyOf(seen);
		if (came.has(key)) continue;
		came.add(key);
		const old = known.get(key);
		const problem = answer.troubleFor(seen) ?? null;
		// A bank that needs a login only has an old balance to give: keep the one already saved.
		const keep = old !== undefined && (problem === "login" || seen.balanceCents === null);
		const next: BankAccountRow = {
			id: old?.id ?? newId(),
			bankAccountId: seen.bankAccountId,
			connectionId: seen.connectionId,
			name: seen.name,
			institution: nameOfBank(seen.connectionId) ?? old?.institution ?? null,
			last4: seen.last4 ?? old?.last4 ?? null,
			balanceCents: keep ? old.balanceCents : seen.balanceCents,
			balanceAt: keep ? old.balanceAt : seen.balanceAt,
			problem,
			problemSince: problem === null ? null : (old?.problemSince ?? now),
			missingSince: null,
			checkedAt: now,
		};
		(old === undefined ? add : change).push(next);
	}

	const connectionsWithAccounts = new Set(
		[...rows, ...answer.accounts].filter((a) => a.bankAccountId !== "").map((a) => a.connectionId),
	);
	const logins = new Map(answer.logins.map((l) => [l.connectionId, l.institution]));

	for (const old of rows) {
		if (came.has(keyOf(old))) continue;
		if (old.bankAccountId === "") {
			// The held place stays only while its login is wanted and nothing else stands for that bank.
			if (!logins.has(old.connectionId) || connectionsWithAccounts.has(old.connectionId)) remove.push(old.id);
			else
				change.push({
					...old,
					institution: logins.get(old.connectionId) ?? old.institution,
					checkedAt: now,
				});
			continue;
		}
		const trouble = answer.troubleFor(old);
		const problem = trouble ?? "missing";
		const problemSince = old.problemSince ?? now;
		const disconnected =
			old.connectionId !== "" &&
			answer.connections !== undefined &&
			!answer.connections.has(old.connectionId);
		// Trouble that is about it explains the absence: the count to forgetting starts when nothing does.
		const missingSince = trouble === undefined ? (old.missingSince ?? now) : null;
		const forgotten =
			missingSince !== null && olderThan(missingSince, now, BANK_FORGET_AFTER_DAYS * 24 * HOUR_MS);
		if (trouble === undefined && (disconnected || forgotten)) remove.push(old.id);
		else change.push({ ...old, problem, problemSince, missingSince, checkedAt: now });
	}

	for (const [connectionId, institution] of logins) {
		const held = { connectionId, bankAccountId: "" };
		if (connectionsWithAccounts.has(connectionId) || known.has(keyOf(held))) continue;
		add.push({
			id: newId(),
			...held,
			name: BANK_UNNAMED_LOGIN,
			institution,
			last4: null,
			balanceCents: null,
			balanceAt: null,
			problem: "login",
			problemSince: now,
			missingSince: null,
			checkedAt: now,
		});
	}
	return { add, change, remove };
}

/**
 * How one row stands, and since when. A stuck account dates from its last balance, so the day stays put however the reasons come
 * and go; one that still sends new balances under an error dates from the error.
 */
function standing(row: BankAccountRow): { state: BankAccountState; stuckSince: string | null } {
	const { problem, problemSince, balanceAt, checkedAt } = row;
	if (problem === "login") return { state: "needs-login", stuckSince: problemSince };
	const stale = balanceAt !== null && olderThan(balanceAt, checkedAt, BANK_STALE_AFTER_DAYS * 24 * HOUR_MS);
	const lasting =
		problemSince !== null &&
		Date.parse(checkedAt) - Date.parse(problemSince) >= BANK_STUCK_AFTER_HOURS * HOUR_MS;
	if (!stale && !lasting) return { state: "ok", stuckSince: null };
	const stillSending =
		!stale && problemSince !== null && balanceAt !== null && Date.parse(balanceAt) > Date.parse(problemSince);
	return { state: "stuck", stuckSince: stillSending ? problemSince : (balanceAt ?? problemSince) };
}

const STATE_ORDER: Readonly<Record<BankAccountState, number>> = { "needs-login": 0, stuck: 1, ok: 2 };

/** The rows as they are shown: ones that need a login first, then stuck ones, then by bank and name. */
export function bankAccountFacts(rows: readonly BankAccountRow[]): BankAccountFacts[] {
	return rows
		.map((row): BankAccountFacts => ({
			id: row.id,
			name: row.name,
			institution: row.institution,
			last4: row.last4,
			balanceCents: row.balanceCents,
			balanceAt: row.balanceAt,
			...standing(row),
		}))
		.toSorted(
			(a, b) =>
				STATE_ORDER[a.state] - STATE_ORDER[b.state] ||
				(a.institution ?? "").localeCompare(b.institution ?? "") ||
				a.name.localeCompare(b.name) ||
				a.id.localeCompare(b.id),
		);
}
