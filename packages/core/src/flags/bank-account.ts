/**
 * MR-601, fix this account: a connected account needs a new login, or has stopped updating (MR-600 says which). One flag per bank
 * for a login, since one sign-in renews all of its accounts, and one per account that is stuck. It is worked out from how the
 * accounts stand now, so it goes by itself once they update. Admin only. It is about no charge and carries no amount.
 */

import { BANK_UNNAMED_LOGIN } from "../bank-status.ts";
import type { IsoDate } from "../dates.ts";
import { formatDay } from "../format.ts";
import type { BankAccountFacts } from "../reconcile-page.ts";
import { flagId, rawFlag } from "./shared.ts";
import type { FlagBankTrouble, FlagsInput, RawFlag } from "./types.ts";

/** Stuck under an error while new balances still arrive: a balance newer than the trouble means it still updates. */
export const bankStillSends = (a: BankAccountFacts): boolean =>
	a.state === "stuck" &&
	a.balanceAt !== null &&
	a.stuckSince !== null &&
	Date.parse(a.balanceAt) > Date.parse(a.stuckSince);

/** The accounts in trouble, out of every connected account; `dayOf` turns a moment into the household's day. */
export function bankTroublesOf(
	accounts: readonly BankAccountFacts[],
	dayOf: (moment: string) => IsoDate,
): FlagBankTrouble[] {
	return accounts.flatMap((a): FlagBankTrouble[] =>
		a.state === "ok" || a.stuckSince === null
			? []
			: [
					{
						accountId: a.id,
						// The held place of a bank that sent no accounts is no account's name.
						...(a.name === BANK_UNNAMED_LOGIN ? {} : { name: a.name }),
						institution: a.institution,
						// Still updating, so it is the error that wants a look.
						state: bankStillSends(a) ? "error" : a.state,
						since: dayOf(a.stuckSince),
					},
				],
	);
}

const listed = (names: readonly string[]): string => {
	// Three names at most, so the sentence stays short.
	const shown = names.slice(0, 3);
	if (names.length > 3) shown.push(`${String(names.length - 3)} more`);
	return shown.length === 1
		? shown.join("")
		: `${shown.slice(0, -1).join(", ")} and ${shown.slice(-1).join("")}`;
};

/** "Crypt Card needs a new login in SimpleFIN Bridge (Rewards Card)." */
export function bankLoginReason(who: string | undefined, accounts: readonly string[]): string {
	const names = accounts.filter((name) => name !== who);
	const which = names.length === 0 ? "" : ` (${listed(names)})`;
	return `${who ?? "A bank connection"} needs a new login in SimpleFIN Bridge${which}.`;
}

/** "Retirement Plan at Nevermore Investments hasn't updated since Wed, Dec 2." */
export function bankStuckReason(who: string | undefined, since: IsoDate): string {
	return `${who ?? "A connected account"} hasn't updated since ${formatDay(since)}.`;
}

function loginFlag(group: readonly FlagBankTrouble[], first: FlagBankTrouble): RawFlag {
	const since = group.reduce((earliest, t) => (t.since < earliest ? t.since : earliest), first.since);
	// The newest spell is in the id, so another of the bank's logins asking later raises the flag again.
	const newest = group.reduce((latest, t) => (t.since > latest ? t.since : latest), first.since);
	const names = group.flatMap((t) => (t.name === undefined ? [] : [t.name]));
	const who = first.institution ?? names.at(0);
	return rawFlag({
		rule: "bank-account",
		severity: "high",
		id: flagId("bank-account", "login", first.institution ?? first.accountId, newest),
		date: since,
		amountCents: 0,
		subject: { entryIds: [] },
		facts: { rule: "bank-account", state: "needs-login", since, accounts: group.length },
		name: who ?? "A bank connection",
		privateOwners: [],
		reasonFor: () => bankLoginReason(who, names),
	});
}

/** "Retirement Plan has had a problem at the bank since Wed, Dec 2." */
export function bankErrorReason(who: string | undefined, since: IsoDate): string {
	return `${who ?? "A connected account"} has had a problem at the bank since ${formatDay(since)}.`;
}

function stuckFlag(t: FlagBankTrouble & { readonly state: "stuck" | "error" }): RawFlag {
	const reason = t.state === "error" ? bankErrorReason : bankStuckReason;
	const bank = t.institution;
	const who =
		t.name === undefined || bank === null || t.name.includes(bank) ? t.name : `${t.name} at ${bank}`;
	return rawFlag({
		rule: "bank-account",
		severity: "medium",
		id: flagId("bank-account", "stuck", t.accountId, t.since),
		date: t.since,
		amountCents: 0,
		subject: { entryIds: [] },
		facts: { rule: "bank-account", state: t.state, since: t.since, accounts: 1 },
		name: who ?? "A connected account",
		privateOwners: [],
		reasonFor: () => reason(who, t.since),
	});
}

/** One flag per bank that needs a login, and one per account that has stopped updating. */
export function bankAccountFlags(input: FlagsInput): RawFlag[] {
	const troubles = input.bankTroubles ?? [];
	const logins = new Map<string, FlagBankTrouble[]>();
	for (const t of troubles) {
		if (t.state !== "needs-login") continue;
		const key = JSON.stringify(t.institution === null ? ["account", t.accountId] : ["bank", t.institution]);
		logins.set(key, [...(logins.get(key) ?? []), t]);
	}
	return [
		...[...logins.values()].flatMap((group) => {
			const [first] = group;
			return first === undefined ? [] : [loginFlag(group, first)];
		}),
		...troubles.flatMap((t) => (t.state === "needs-login" ? [] : [stuckFlag({ ...t, state: t.state })])),
	];
}
