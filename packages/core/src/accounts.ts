/**
 * The household's bank accounts and the transfers between them. The **Accounts** settings list (admin only) says
 * which connected bank account is checking, savings or the trust, by its last 4 digits. Card digits stay in the
 * Cards registry. The bank may give savings and the trust the same product name, so on a transfer line the last 4
 * decide; the account's own words count on any transfer line, digits or not.
 */

import { daysBetween, type IsoDate } from "./dates.ts";
import {
	matchWords,
	movementFor,
	wordsMatch,
	type BankLineWords,
	type MovementKind,
	type MovementRow,
} from "./matching.ts";
import type { MortgageKind } from "./mortgage.ts";

/** What an account is to the household. Each role is used at most once. */
export type AccountRole = "checking" | "savings" | "trust";

/** One Accounts row. */
export interface AccountRow {
	readonly role: AccountRole;
	/** The account's last 4 digits, as they appear on the checking account's transfer lines. */
	readonly last4: string;
	/** The connected bank account this row is. */
	readonly bankAccountId: string;
	/** Words that name the account on any transfer line, digits or not, compared as whole words. */
	readonly words?: readonly string[];
}

/**
 * A checking-account transfer line read as savings or trust money: a movement kind, or a `set-aside` (money put
 * aside for the mortgage; not a movement kind, it feeds the mortgage pot).
 */
export type TransferResult = { readonly account: AccountRow } & (
	{ readonly kind: "movement"; readonly movement: MovementKind } | { readonly kind: "set-aside" }
);

/**
 * Problems in the Accounts list, by row index: last 4 that aren't 4 digits, no bank account, a blank word, or the
 * same last 4, bank account, role or word as an earlier row.
 */
export function accountRowProblems(rows: readonly AccountRow[]): Map<number, string[]> {
	const problems = new Map<number, string[]>();
	const add = (i: number, p: string): void => {
		problems.set(i, [...(problems.get(i) ?? []), p]);
	};
	rows.forEach((row, i) => {
		if (!/^\d{4}$/.test(row.last4)) add(i, "account must be the last 4 digits");
		if (row.bankAccountId.trim() === "") add(i, "needs the bank account it maps to");
		if (row.words?.some((w) => matchWords(w).length === 0)) add(i, "a word can't be blank");
		const key = (w: string): string => matchWords(w).join(" ");
		const dupWord = rows.findIndex(
			(o, j) =>
				j < i && row.words?.some((w) => key(w) !== "" && (o.words ?? []).some((x) => key(x) === key(w))),
		);
		if (dupWord !== -1) add(i, `same word as row ${String(dupWord + 1)}`);
		const earlier = rows.slice(0, i);
		const dupLast4 = earlier.findIndex((o) => o.last4 === row.last4);
		if (dupLast4 !== -1) add(i, `same last 4 as row ${String(dupLast4 + 1)}`);
		const dupBank = earlier.findIndex((o) => o.bankAccountId.trim() === row.bankAccountId.trim());
		if (row.bankAccountId.trim() !== "" && dupBank !== -1)
			add(i, `same bank account as row ${String(dupBank + 1)}`);
		const dupRole = earlier.findIndex((o) => o.role === row.role);
		if (dupRole !== -1) add(i, `another ${row.role} account: row ${String(dupRole + 1)}`);
	});
	return problems;
}

const hasWord = (line: readonly string[], phrases: readonly string[]): boolean =>
	phrases.some((p) => wordsMatch(matchWords(p), line, false));

/**
 * Reads a checking-account line of `amountCents` as a transfer to or from savings or the trust; undefined when
 * it isn't one. The line needs a transfer word. The trust comes first: its words anywhere, or its last 4 when the
 * savings last 4 aren't also there. Then savings: its words or its last 4. Savings → savings in / out by sign.
 * The trust → the memo decides: with a mortgage word, money out is a set-aside and money in a mortgage borrow;
 * without, a hobby transfer or a trust return. Read bank lines with this before {@link matchLine}. Rows with
 * problems should be left out by the caller ({@link accountRowProblems}); with the trust row left out, trust lines
 * that name savings read as savings, and {@link savingsTransferCheck} reports them.
 */
export function readTransferLine(
	line: string,
	amountCents: number,
	accounts: readonly AccountRow[],
	words: BankLineWords,
	mortgageWords: readonly string[],
): TransferResult | undefined {
	const lineWords = matchWords(line);
	if (amountCents === 0 || !hasWord(lineWords, words.transferWords)) return undefined;
	const digitRuns = line.split(/\D+/);
	const named = (row: AccountRow | undefined): boolean =>
		row !== undefined && hasWord(lineWords, row.words ?? []);
	const digits = (row: AccountRow | undefined): boolean => row !== undefined && digitRuns.includes(row.last4);
	const trust = accounts.find((a) => a.role === "trust");
	const savings = accounts.find((a) => a.role === "savings");
	const out = amountCents < 0;
	if (trust && (named(trust) || (digits(trust) && !digits(savings)))) {
		const mortgage = hasWord(lineWords, mortgageWords);
		if (mortgage && out) return { account: trust, kind: "set-aside" };
		const movement: MovementKind = mortgage ? "mortgage borrow" : out ? "hobby transfer" : "trust return";
		return { account: trust, kind: "movement", movement };
	}
	if (savings && (named(savings) || digits(savings))) {
		return { account: savings, kind: "movement", movement: out ? "savings out" : "savings in" };
	}
	return undefined;
}

/** What a transfer reading is to the mortgage pot: a set-aside, a borrow, or nothing. */
export function transferPotKind(result: TransferResult | undefined): MortgageKind | undefined {
	if (result?.kind === "set-aside") return "set-aside";
	if (result?.kind === "movement" && result.movement === "mortgage borrow") return "borrow";
	return undefined;
}

/**
 * What a note is to the mortgage pot: a mortgage borrow or payback by the Money movements table, else a set-aside
 * when it's money out with a mortgage word and isn't another movement; undefined otherwise.
 */
export function mortgageNoteKind(
	note: string,
	amountCents: number,
	movements: readonly MovementRow[],
	mortgageWords: readonly string[],
): MortgageKind | undefined {
	const found = movementFor(note, amountCents, movements);
	if (found?.movement === "mortgage borrow") return "borrow";
	if (found?.movement === "mortgage payback") return "payback";
	if (found) return undefined;
	return amountCents < 0 && hasWord(matchWords(note), mortgageWords) ? "set-aside" : undefined;
}

/** A line on either side of a checking ↔ savings transfer (integer cents, signed for its own account). */
export interface TransferLine {
	readonly date: IsoDate;
	readonly amountCents: number;
	readonly pending?: boolean;
}

/** How far apart (in days) the two sides of a transfer may post. */
export const TRANSFER_DATE_TOLERANCE_DAYS = 3;

/**
 * Checks checking ↔ savings transfers against the savings account: each posted checking line read as savings in
 * or out needs a savings line of the opposite amount within {@link TRANSFER_DATE_TOLERANCE_DAYS}. Each savings
 * line confirms one transfer: transfers are taken in date order, each pairing with the nearest-dated free line
 * (the earlier line on a tie), so how many are confirmed doesn't depend on input order. Pending checking lines are skipped; a
 * pending savings line still confirms (the money is on its way). Unconfirmed transfers come back in input order.
 *
 * @param transfers The checking lines read as savings in / out ({@link readTransferLine}).
 * @param savingsLines The savings account's transactions.
 */
export function savingsTransferCheck<T extends TransferLine>(
	transfers: readonly T[],
	savingsLines: readonly TransferLine[],
): { readonly confirmed: number; readonly unconfirmed: T[] } {
	const used = new Set<number>();
	const missing = new Set<T>();
	const posted = transfers.filter((t) => !t.pending).sort((a, b) => daysBetween(b.date, a.date));
	for (const t of posted) {
		let best: { index: number; gap: number; date: IsoDate } | undefined;
		savingsLines.forEach((s, index) => {
			const gap = Math.abs(daysBetween(t.date, s.date));
			if (used.has(index) || s.amountCents !== -t.amountCents || gap > TRANSFER_DATE_TOLERANCE_DAYS) return;
			if (!best || gap < best.gap || (gap === best.gap && daysBetween(s.date, best.date) > 0)) {
				best = { index, gap, date: s.date };
			}
		});
		if (best) used.add(best.index);
		else missing.add(t);
	}
	return { confirmed: posted.length - missing.size, unconfirmed: transfers.filter((t) => missing.has(t)) };
}
