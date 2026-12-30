/**
 * The connected bank accounts on the Bank page: a tile for each (balance, when it is from, how it is doing) and, apart,
 * the ones in trouble with what to do about them. Pure: the accounts as the snapshot gives them (already sorted) and the
 * current moment go in, plain words come out. Nothing is worked out about money; a balance is passed through in cents.
 */

import { dateInZone } from "./dates.ts";
import { bankStillSends } from "./flags/bank-account.ts";
import { formatDay, formatMoment } from "./format.ts";
import { updatedAtOf, type ReconcileMode } from "./freshness.ts";
import type { BankAccountFacts } from "./reconcile-page.ts";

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
	readonly last4Text: string | null;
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
	/** Off pulls nothing. A dry run does save each account's balance and state, so it reads like a live one. */
	readonly mode: ReconcileMode;
	/** The newest bank run failed, so nothing was checked. */
	readonly pullFailed: boolean;
}

/** Where a bank is signed in again. */
export const SIMPLEFIN_BRIDGE_URL = "https://beta-bridge.simplefin.org/";

export const NO_BANK_ACCOUNTS = "No connected accounts yet. They show here after a bank pull.";

const NEEDS_LOGIN = "Needs a new login";
const STOPPED = "Stopped updating";
const BANK_PROBLEM = "Bank problem";

const last4Of = (account: BankAccountFacts): string | null =>
	account.last4 === null ? null : `··${account.last4}`;

/** Why a fine account can't be called up to date, for the whole household; none when pulls are saving balances. */
function heldBack(context: BankAccountsContext): { statusText: string; summaryText: string } | undefined {
	if (context.mode === "off") {
		return { statusText: "Not updating", summaryText: "Bank pulls are off, so nothing is updating." };
	}
	if (context.pullFailed) return { statusText: "Not checked", summaryText: "None checked this time." };
	return undefined;
}

function statusOf(
	account: BankAccountFacts,
	context: BankAccountsContext,
): { tone: BankTone; statusText: string } {
	switch (account.state) {
		case "needs-login":
			return { tone: "bad", statusText: NEEDS_LOGIN };
		case "stuck":
			return { tone: "caution", statusText: bankStillSends(account) ? BANK_PROBLEM : STOPPED };
		case "ok": {
			const held = heldBack(context);
			if (held !== undefined) return { tone: "caution", statusText: held.statusText };
			if (account.balanceCents === null) return { tone: "caution", statusText: "No balance yet" };
			return { tone: "good", statusText: account.balanceAt === null ? "Connected" : "Up to date" };
		}
	}
}

function troubleOf(account: BankAccountFacts, context: BankAccountsContext): readonly BankTrouble[] {
	const dayOf = (iso: string): string => formatDay(dateInZone(new Date(iso), context.timeZone));
	const base = { id: account.id, title: account.name, last4Text: last4Of(account) };
	switch (account.state) {
		case "ok":
			return [];
		case "needs-login": {
			const bank = account.institution ?? "the bank";
			const shown =
				account.balanceCents === null || account.balanceAt === null
					? ""
					: ` The balance shown is from ${dayOf(account.balanceAt)}.`;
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
			// MR-600: under an error it dates from the error, and the balance shown may well be current.
			if (bankStillSends(account) && account.stuckSince !== null) {
				return [
					{
						...base,
						tone: "caution",
						statusText: BANK_PROBLEM,
						text: `The bank has reported a problem since ${dayOf(account.stuckSince)}. New balances still come.`,
						steps: [],
						note: "It clears by itself once the bank stops reporting it.",
					},
				];
			}
			const since = account.stuckSince ?? account.balanceAt;
			const none = account.balanceCents === null;
			const what = `No ${none ? "" : "new "}balance ${since === null ? "has arrived" : `since ${dayOf(since)}`}.`;
			return [
				{
					...base,
					tone: "caution",
					statusText: STOPPED,
					text: none ? what : `${what} The last good one is shown.`,
					steps: [],
					note: "Check it in SimpleFIN Bridge. If it says connected there, the bank is slow and there is nothing to do.",
				},
			];
		}
	}
}

function summaryOf(
	accounts: readonly BankAccountFacts[],
	context: BankAccountsContext,
): { summaryTone: BankTone; summaryText: string } {
	const total = String(accounts.length);
	const logins = accounts.filter((a) => a.state === "needs-login").length;
	const stopped = accounts.filter((a) => a.state === "stuck").length;
	const count = logins + stopped;
	if (count > 0) {
		const part = `${String(count)} of ${total}`;
		const attention = `${part} ${count === 1 ? "needs" : "need"} attention.`;
		if (logins === 0) {
			const problems = accounts.some(bankStillSends);
			return { summaryTone: "caution", summaryText: problems ? attention : `${part} stopped updating.` };
		}
		if (stopped > 0) return { summaryTone: "bad", summaryText: attention };
		return { summaryTone: "bad", summaryText: `${part} ${count === 1 ? "needs" : "need"} a new login.` };
	}
	const held = heldBack(context);
	if (held !== undefined) return { summaryTone: "caution", summaryText: held.summaryText };
	const waiting = accounts.filter((a) => a.balanceCents === null).length;
	if (waiting > 0) {
		const part = `${String(waiting)} of ${total}`;
		return {
			summaryTone: "caution",
			summaryText: `${part} ${waiting === 1 ? "has" : "have"} no balance yet.`,
		};
	}
	const word = accounts.some((a) => a.balanceAt === null) ? "connected" : "up to date";
	return {
		summaryTone: "good",
		summaryText: accounts.length === 1 ? `Your account is ${word}.` : `All ${total} are ${word}.`,
	};
}

export function bankAccountsView(
	accounts: readonly BankAccountFacts[],
	context: BankAccountsContext,
): BankAccountsView {
	const today = dateInZone(context.now, context.timeZone);
	const summary = summaryOf(accounts, context);
	return {
		...summary,
		summaryIcon: summary.summaryTone === "good" ? "check" : "alert",
		tiles: accounts.map((account) => {
			const status = statusOf(account, context);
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
