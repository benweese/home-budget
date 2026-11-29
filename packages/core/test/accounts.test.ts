import { describe, expect, it } from "vitest";
import {
	accountRowProblems,
	mortgageNoteKind,
	parseIsoDate,
	readTransferLine,
	savingsTransferCheck,
	transferPotKind,
	type AccountRow,
	type BankLineWords,
	type MovementRow,
} from "../src/index.ts";

const d = parseIsoDate;
const words: BankLineWords = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ"],
	transferWords: ["transfer"],
};
const accounts: AccountRow[] = [
	{ role: "checking", last4: "4401", bankAccountId: "acct-checking" },
	{ role: "savings", last4: "7702", bankAccountId: "acct-savings", words: ["savings"] },
	{ role: "trust", last4: "9903", bankAccountId: "acct-trust", words: ["trust"] },
];
const mortgageWords = ["mortgage", "mortage"];
const read = (line: string, cents: number) => readTransferLine(line, cents, accounts, words, mortgageWords);

describe("accountRowProblems", () => {
	it("passes a clean list", () => {
		expect(accountRowProblems(accounts).size).toBe(0);
	});

	it("needs 4 digits and a bank account", () => {
		const rows: AccountRow[] = [{ role: "savings", last4: "77O2", bankAccountId: " " }];
		expect(accountRowProblems(rows).get(0)).toEqual([
			"account must be the last 4 digits",
			"needs the bank account it maps to",
		]);
	});

	it("flags a repeated last 4, bank account or role", () => {
		const rows: AccountRow[] = [
			{ role: "savings", last4: "7702", bankAccountId: "acct-savings" },
			{ role: "savings", last4: "7702", bankAccountId: "acct-savings" },
		];
		expect(accountRowProblems(rows).get(1)).toEqual([
			"same last 4 as row 1",
			"same bank account as row 1",
			"another savings account: row 1",
		]);
		expect(accountRowProblems(rows).has(0)).toBe(false);
	});

	it("flags an empty word", () => {
		const rows: AccountRow[] = [{ role: "trust", last4: "9903", bankAccountId: "acct-trust", words: [" "] }];
		expect(accountRowProblems(rows).get(0)).toEqual(["a word can't be blank"]);
	});

	it("flags a word another row already uses", () => {
		const rows: AccountRow[] = [
			{ role: "savings", last4: "7702", bankAccountId: "acct-savings", words: ["savings"] },
			{ role: "trust", last4: "9903", bankAccountId: "acct-trust", words: ["trust", "Savings"] },
		];
		expect(accountRowProblems(rows).get(1)).toEqual(["same word as row 1"]);
	});
});

describe("readTransferLine", () => {
	it("reads only transfer lines with an amount", () => {
		expect(read("Purchase authorized on 12/01 Vault Savings 9903", -1_000)).toBeUndefined();
		expect(read("Online transfer to Vault Savings xxxxxx9903", 0)).toBeUndefined();
		expect(read("Online transfer to Hemlock", -1_000)).toBeUndefined();
	});

	it("tells trust from savings by the last 4 when the bank names both the same", () => {
		expect(read("Online transfer to Vault Savings xxxxxx9903", -5_000)).toMatchObject({
			account: { role: "trust" },
			kind: "movement",
			movement: "hobby transfer",
		});
		expect(read("Online transfer to Vault Savings xxxxxx7702", -5_000)).toMatchObject({
			account: { role: "savings" },
			movement: "savings out",
		});
		expect(read("Online transfer from Vault Savings xxxxxx7702", 5_000)).toMatchObject({
			movement: "savings in",
		});
	});

	it("needs the digits whole, not inside a longer number", () => {
		expect(read("Online transfer ref 199031 to Vault", -5_000)).toBeUndefined();
	});

	it("falls back to the account's words when the digits are missing", () => {
		expect(read("Online transfer from trust", 2_000)).toMatchObject({
			account: { role: "trust" },
			movement: "trust return",
		});
		expect(read("Online transfer to savings", -2_000)).toMatchObject({ movement: "savings out" });
	});

	it("counts the words even next to digits that aren't an account's", () => {
		expect(read("Online transfer to Vault Savings xxxxxx5555", -2_000)).toMatchObject({
			account: { role: "savings" },
			movement: "savings out",
		});
	});

	it("puts the trust first: its words win, its digits lose to the savings digits", () => {
		expect(read("Online transfer to savings for trust", -2_000)).toMatchObject({
			account: { role: "trust" },
		});
		expect(read("Online transfer 9903 to 7702", -2_000)).toMatchObject({ account: { role: "savings" } });
	});

	it("lets the memo decide mortgage money on trust lines", () => {
		expect(read("Online transfer to Vault Savings xxxxxx9903 Mortgage", -72_500)).toMatchObject({
			kind: "set-aside",
			account: { role: "trust" },
		});
		expect(read("Online transfer from Vault Savings xxxxxx9903 mortage", 15_000)).toMatchObject({
			kind: "movement",
			movement: "mortgage borrow",
		});
		expect(read("Online transfer to savings mortgage", -2_000)).toMatchObject({ movement: "savings out" });
	});

	it("never reads a transfer to the checking account itself", () => {
		expect(read("Online transfer to xxxxxx4401", -2_000)).toBeUndefined();
	});
});

describe("transferPotKind", () => {
	it("gives the pot kind of a transfer reading", () => {
		expect(transferPotKind(read("Online transfer to trust mortgage", -72_500))).toBe("set-aside");
		expect(transferPotKind(read("Online transfer from trust mortgage", 15_000))).toBe("borrow");
		expect(transferPotKind(read("Online transfer from trust", 15_000))).toBeUndefined();
		expect(transferPotKind(undefined)).toBeUndefined();
	});
});

describe("mortgageNoteKind", () => {
	const movements: MovementRow[] = [
		{ match: "borrow mortgage", moneyIn: "mortgage borrow" },
		{ match: "to mortgage", moneyOut: "mortgage payback" },
		{ match: "to trust", moneyOut: "hobby transfer" },
	];
	const kind = (note: string, cents: number) => mortgageNoteKind(note, cents, movements, mortgageWords);

	it("reads borrows and paybacks from the Money movements table", () => {
		expect(kind("Borrow mortgage", 15_000)).toBe("borrow");
		expect(kind("to Mortgage", -15_000)).toBe("payback");
	});

	it("reads any other mortgage note as a set-aside, typos included", () => {
		expect(kind("Mortgage", -72_500)).toBe("set-aside");
		expect(kind("Mortage #household", -72_500)).toBe("set-aside");
	});

	it("leaves other movements and other notes alone", () => {
		expect(kind("Mortgage to trust", -5_000)).toBeUndefined();
		expect(kind("Graveside Grocer", -5_000)).toBeUndefined();
	});

	it("needs money out for a set-aside", () => {
		expect(kind("Mortgage", 72_500)).toBeUndefined();
		expect(kind("Mortgage", 0)).toBeUndefined();
		expect(kind("Mortgagee fee", -5_000)).toBeUndefined();
	});
});

describe("savingsTransferCheck", () => {
	it("confirms each transfer with an opposite savings line within 3 days, each line once", () => {
		const transfers = [
			{ date: d("2026-12-02"), amountCents: -10_000 },
			{ date: d("2026-12-02"), amountCents: -10_000 },
			{ date: d("2026-12-09"), amountCents: 20_000 },
			{ date: d("2026-12-14"), amountCents: 3_000 },
		];
		const savings = [
			{ date: d("2026-12-02"), amountCents: -10_000 },
			{ date: d("2026-12-03"), amountCents: 10_000 },
			{ date: d("2026-12-09"), amountCents: -20_000 },
			{ date: d("2026-12-10"), amountCents: -3_000 },
		];
		const result = savingsTransferCheck(transfers, savings);
		expect(result.confirmed).toBe(2);
		expect(result.unconfirmed).toEqual([transfers.at(1), transfers.at(3)]);
	});

	it("pairs by nearest date in date order, whatever the input order", () => {
		const early = { date: d("2026-12-01"), amountCents: -1_000 };
		const late = { date: d("2026-12-05"), amountCents: -1_000 };
		const savings = [
			{ date: d("2026-12-04"), amountCents: 1_000 },
			{ date: d("2026-12-02"), amountCents: 1_000 },
		];
		expect(savingsTransferCheck([late, early], savings)).toEqual({ confirmed: 2, unconfirmed: [] });
		expect(savingsTransferCheck([early, late], savings)).toEqual({ confirmed: 2, unconfirmed: [] });
	});

	it("lets a pending savings line confirm", () => {
		const savings = [{ date: d("2026-12-03"), amountCents: 1_000, pending: true }];
		expect(savingsTransferCheck([{ date: d("2026-12-02"), amountCents: -1_000 }], savings).confirmed).toBe(1);
	});

	it("allows 3 days either side, not 4, and skips pending lines", () => {
		const savings = [{ date: d("2026-12-10"), amountCents: 1_000 }];
		expect(savingsTransferCheck([{ date: d("2026-12-07"), amountCents: -1_000 }], savings).confirmed).toBe(1);
		expect(savingsTransferCheck([{ date: d("2026-12-13"), amountCents: -1_000 }], savings).confirmed).toBe(1);
		expect(savingsTransferCheck([{ date: d("2026-12-14"), amountCents: -1_000 }], savings).confirmed).toBe(0);
		expect(
			savingsTransferCheck([{ date: d("2026-12-20"), amountCents: -1_000, pending: true }], savings),
		).toEqual({ confirmed: 0, unconfirmed: [] });
	});
});
