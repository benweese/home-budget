/**
 * The connected bank accounts on the Bank page: a tile for each (balance, when it is from, how it is doing) and, apart,
 * the ones in trouble with what to do about them. Pure: the accounts as the snapshot gives them (already sorted) and the
 * current moment go in, plain words come out. Nothing is worked out about money; a balance is passed through in cents.
 */

import { dateInZone } from "./dates.ts";
import { formatDay, formatMoment } from "./format.ts";
import { updatedAtOf } from "./freshness.ts";

/** One connected account as the server knows it. Accounts that were never connected are never in the list. */
export interface BankAccountFacts {
	readonly id: string;
	readonly name: string;
	readonly institution: string | null;
	readonly last4: string | null;
	/** Signed cents as the bank reports it (a card usually owes, so it is negative); none before the bank sends one. */
	readonly balanceCents: number | null;
	/** ISO moment the balance is from. */
	readonly balanceAt: string | null;
	readonly state: "ok" | "stuck" | "needs-login";
	/** ISO moment the trouble began; none while the account is fine. */
	readonly stuckSince: string | null;
}

export type BankTone = "good" | "caution" | "bad";

export interface BankTile {
	readonly id: string;
	readonly title: string;
	readonly last4Text: string | null;
	readonly balanceCents: number | null;
	readonly updatedText: string;
	readonly tone: BankTone;
	readonly icon: "check" | "alert";
	readonly statusText: string;
}

/** An account that needs something: what happened and what to do. */
export interface BankTrouble {
	readonly id: string;
	readonly title: string;
	readonly tone: BankTone;
	readonly statusText: string;
	readonly text: string;
	readonly steps: readonly string[];
	readonly note: string | null;
}

export interface BankAccountsView {
	readonly summaryTone: BankTone;
	readonly summaryIcon: "check" | "alert";
	readonly summaryText: string;
	readonly tiles: readonly BankTile[];
	readonly trouble: readonly BankTrouble[];
	/** Set only when there are no accounts. */
	readonly emptyText?: string;
}

export interface BankAccountsContext {
	readonly now: Date;
	readonly timeZone: string;
	/** The newest bank run failed, so nothing was checked. */
	readonly pullFailed: boolean;
}

/** Where a bank is signed in again. */
export const SIMPLEFIN_BRIDGE_URL = "https://beta-bridge.simplefin.org/";

export const NO_BANK_ACCOUNTS = "No connected accounts yet. They show here after a bank pull.";

const NEEDS_LOGIN = "Needs a new login";
const STOPPED = "Stopped updating";

const last4Of = (account: BankAccountFacts): string | null =>
	account.last4 === null ? null : `··${account.last4}`;

function statusOf(account: BankAccountFacts, pullFailed: boolean): { tone: BankTone; statusText: string } {
	switch (account.state) {
		case "needs-login":
			return { tone: "bad", statusText: NEEDS_LOGIN };
		case "stuck":
			return { tone: "caution", statusText: STOPPED };
		case "ok":
			return pullFailed
				? { tone: "caution", statusText: "Not checked" }
				: { tone: "good", statusText: "Up to date" };
	}
}

function troubleOf(account: BankAccountFacts, context: BankAccountsContext): readonly BankTrouble[] {
	const dayOf = (iso: string): string => formatDay(dateInZone(new Date(iso), context.timeZone));
	const last4 = last4Of(account);
	const title = last4 === null ? account.name : `${account.name} ${last4}`;
	const base = { id: account.id, title };
	switch (account.state) {
		case "ok":
			return [];
		case "needs-login": {
			const bank = account.institution ?? "the bank";
			const shown =
				account.balanceAt === null ? "" : ` The balance shown is from ${dayOf(account.balanceAt)}.`;
			return [
				{
					...base,
					tone: "bad",
					statusText: NEEDS_LOGIN,
					text: `${account.institution ?? "The bank"} signed SimpleFIN out.${shown}`,
					steps: ["Open SimpleFIN Bridge.", `Sign in to ${bank} again.`, "Come back and press Pull now."],
					note: null,
				},
			];
		}
		case "stuck": {
			const since = account.stuckSince ?? account.balanceAt;
			const what = since === null ? "No new balance has arrived." : `No new balance since ${dayOf(since)}.`;
			return [
				{
					...base,
					tone: "caution",
					statusText: STOPPED,
					text: `${what} The last good one is shown.`,
					steps: [],
					note: "Check it in SimpleFIN Bridge. If it says connected there, the bank is slow and there is nothing to do.",
				},
			];
		}
	}
}

function summaryOf(
	accounts: readonly BankAccountFacts[],
	pullFailed: boolean,
): { summaryTone: BankTone; summaryText: string } {
	const total = String(accounts.length);
	const logins = accounts.filter((a) => a.state === "needs-login").length;
	const stopped = accounts.filter((a) => a.state === "stuck").length;
	const count = logins + stopped;
	if (count > 0) {
		const part = `${String(count)} of ${total}`;
		if (logins === 0) return { summaryTone: "caution", summaryText: `${part} stopped updating.` };
		if (stopped > 0) return { summaryTone: "bad", summaryText: `${part} need attention.` };
		return { summaryTone: "bad", summaryText: `${part} ${count === 1 ? "needs" : "need"} a new login.` };
	}
	if (pullFailed) return { summaryTone: "caution", summaryText: "None checked this time." };
	return {
		summaryTone: "good",
		summaryText: accounts.length === 1 ? "Your account is up to date." : `All ${total} are up to date.`,
	};
}

export function bankAccountsView(
	accounts: readonly BankAccountFacts[],
	context: BankAccountsContext,
): BankAccountsView {
	const today = dateInZone(context.now, context.timeZone);
	const summary = summaryOf(accounts, context.pullFailed);
	return {
		...summary,
		summaryIcon: summary.summaryTone === "good" ? "check" : "alert",
		tiles: accounts.map((account) => {
			const status = statusOf(account, context.pullFailed);
			return {
				id: account.id,
				title: account.name,
				last4Text: last4Of(account),
				balanceCents: account.balanceCents,
				updatedText:
					account.balanceAt === null
						? "No balance date"
						: `As of ${formatMoment(updatedAtOf(Date.parse(account.balanceAt), today, context.timeZone))}`,
				...status,
				icon: status.tone === "good" ? "check" : "alert",
			};
		}),
		trouble: accounts.flatMap((account) => troubleOf(account, context)),
		...(accounts.length === 0 ? { emptyText: NO_BANK_ACCOUNTS } : {}),
	};
}
