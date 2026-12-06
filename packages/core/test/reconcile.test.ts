import { describe, expect, it } from "vitest";
import {
	balanceCheck,
	entriesInReach,
	parseIsoDate,
	postedThrough,
	reconcileCounts,
	reconcileMatch,
	reconcileWindowStart,
	stripNoteTags,
	type AccountRow,
	type AliasRow,
	type BankItem,
	type BankLineWords,
	type MatchContext,
	type MovementRow,
	type RecordEntry,
} from "../src/index.ts";

const d = parseIsoDate;
const words: BankLineWords = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ"],
	transferWords: ["transfer"],
};
const aliases: AliasRow[] = [{ match: "Graveside", merchant: "Graveside Grocer", envelopeId: "groceries" }];
const movements: MovementRow[] = [
	{ match: "borrow mortgage", moneyIn: "mortgage borrow" },
	{ match: "to trust", moneyOut: "hobby transfer" },
];
const accounts: AccountRow[] = [
	{ role: "trust", last4: "9903", bankAccountId: "acct-trust", words: ["trust"] },
];
const ctx: MatchContext = { aliases, movements, words, accounts, mortgageWords: ["mortgage"] };
const window = { from: d("2026-12-01"), to: d("2026-12-10"), today: d("2026-12-10") };

const bank = (
	id: string,
	cents: number,
	description: string,
	posted?: string,
	pending = false,
): BankItem => ({
	id,
	amountCents: cents,
	description,
	pending,
	...(posted === undefined ? {} : { posted: d(posted) }),
});
const entry = (id: string, date: string, cents: number, note: string): RecordEntry => ({
	id,
	date: d(date),
	amountCents: cents,
	note,
});
const match = (b: BankItem[], e: RecordEntry[]) => reconcileMatch(b, e, window, ctx);
const ids = (pairs: readonly { bank: BankItem; entry: RecordEntry }[]) =>
	pairs.map((p) => [p.bank.id, p.entry.id]);

describe("stripNoteTags", () => {
	it("drops every #tag and tidies the spaces", () => {
		expect(stripNoteTags("Hemlock & Co. #groceries:30 #shopping")).toBe("Hemlock & Co.");
		expect(stripNoteTags("#household Graveside  #none")).toBe("Graveside");
		expect(stripNoteTags("Lot#4 stays")).toBe("Lot#4 stays");
		expect(stripNoteTags("Hemlock #shopping  Co")).toBe("Hemlock Co");
		expect(stripNoteTags("Graveside,#x")).toBe("Graveside,");
	});
});

describe("reconcileMatch", () => {
	it("pass 1: same amount and same merchant, by canonical name or the note's words in the bank line", () => {
		const r = match(
			[
				bank("b1", -8_740, "Purchase authorized on 12/01 Graveside 0012 Gloomsville NJ", "2026-12-02"),
				bank("b2", -4_200, "Purchase authorized on 12/02 Hemlock & Co Gloomsville NJ", "2026-12-03"),
			],
			[
				entry("e1", "2026-12-01", -8_740, "Graveside Grocer"),
				entry("e2", "2026-12-02", -4_200, "Hemlock #shopping"),
			],
		);
		expect(ids(r.matched)).toEqual([
			["b1", "e1"],
			["b2", "e2"],
		]);
		expect(r.matched.map((p) => p.how)).toEqual(["exact", "exact"]);
	});

	it("pass 1 wins over pass 2 even when the amount-only pair is closer", () => {
		const r = match(
			[bank("b1", -1_000, "Purchase authorized on 12/03 Graveside Gloomsville NJ", "2026-12-03")],
			[
				entry("e-other", "2026-12-03", -1_000, "Ravens Roost"),
				entry("e-grocer", "2026-12-05", -1_000, "Graveside"),
			],
		);
		expect(ids(r.matched)).toEqual([["b1", "e-grocer"]]);
		expect(r.extra.map((e) => e.id)).toEqual(["e-other"]);
	});

	it("pass 2: same amount, another note, closest date first", () => {
		const r = match(
			[bank("b1", -2_500, "ATM withdrawal", "2026-12-05")],
			[entry("e-far", "2026-12-02", -2_500, "cash"), entry("e-near", "2026-12-04", -2_500, "spending money")],
		);
		expect(r.matched).toMatchObject([{ how: "amount", entry: { id: "e-near" }, gapDays: 1 }]);
	});

	it("each item matches once; ties go to the earlier bank item, then the earlier entry", () => {
		const r = match(
			[bank("b1", -500, "Coffee", "2026-12-03"), bank("b2", -500, "Coffee", "2026-12-03")],
			[entry("e2", "2026-12-03", -500, "tea"), entry("e1", "2026-12-03", -500, "tea")],
		);
		expect(ids(r.matched)).toEqual([
			["b1", "e2"],
			["b2", "e1"],
		]);
	});

	it("only matches within 3 days of the posted date", () => {
		expect(
			match([bank("b1", -900, "Coffee", "2026-12-08")], [entry("e1", "2026-12-05", -900, "x")]).matched,
		).toHaveLength(1);
		expect(
			match([bank("b2", -900, "Coffee", "2026-12-08")], [entry("e1", "2026-12-04", -900, "x")]).matched,
		).toHaveLength(0);
	});

	it("a pending item with no dates counts as today", () => {
		const r = match(
			[bank("b1", -300, "Coffee", undefined, true)],
			[entry("e1", "2026-12-09", -300, "Coffee")],
		);
		expect(r.matched).toMatchObject([{ gapDays: 1, bank: { pending: true } }]);
	});

	it("pass 3: 2–3 bank items from one source add up to an entry to the cent", () => {
		const r = match(
			[
				bank("b1", 200_000, "NIGHTSHADE DIVIDEND 120426 REF A1", "2026-12-04"),
				bank("b2", 50_000, "OTHER PAYER", "2026-12-04"),
				bank("b3", 110_000, "NIGHTSHADE DIVIDEND 120426 REF B2", "2026-12-04"),
			],
			[entry("e1", "2026-12-04", 310_000, "dividends")],
		);
		expect(r.matched).toMatchObject([
			{ how: "split", parts: 2, bank: { id: "b1" }, entry: { id: "e1" } },
			{ how: "split", parts: 2, bank: { id: "b3" }, entry: { id: "e1" } },
		]);
		expect(r.missing.map((b) => b.id)).toEqual(["b2"]);
	});

	it("pass 3 needs one source and the same sign", () => {
		const r = match(
			[
				bank("b1", 200_000, "NIGHTSHADE DIVIDEND", "2026-12-04"),
				bank("b2", 110_000, "GALLERY SALE", "2026-12-04"),
			],
			[entry("e1", "2026-12-04", 310_000, "dividends")],
		);
		expect(r.matched).toEqual([]);
	});

	it("pass 3 runs before pass 4, which pairs the same merchant at another amount", () => {
		const r = match(
			[
				bank("b1", -3_180, "Purchase authorized on 12/02 Ravens Roost Gloomsville NJ", "2026-12-03"),
				bank("b2", -100, "Purchase authorized on 12/02 Ravens Roost Gloomsville NJ", "2026-12-03"),
				bank("b3", -2_550, "Purchase authorized on 12/02 Ravens Roost Gloomsville NJ", "2026-12-03"),
			],
			[entry("e1", "2026-12-02", -2_650, "Ravens Roost"), entry("e2", "2026-12-02", -3_000, "Ravens Roost")],
		);
		expect(r.matched).toMatchObject([
			{ how: "split", entry: { id: "e1" } },
			{ how: "split", entry: { id: "e1" } },
		]);
		expect(r.amountDiffers).toMatchObject([{ bank: { id: "b1" }, entry: { id: "e2" }, diffCents: -180 }]);
	});

	it("pass 4 needs the same sign", () => {
		const r = match(
			[bank("b1", 1_000, "Purchase authorized on 12/02 Ravens Roost Gloomsville NJ", "2026-12-03")],
			[entry("e1", "2026-12-02", -2_650, "Ravens Roost")],
		);
		expect(r.amountDiffers).toEqual([]);
	});

	it("reads trust transfers as their movement on both sides", () => {
		const r = match(
			[bank("b1", 15_000, "Online transfer from Vault Savings xxxxxx9903 borrow mortgage", "2026-12-04")],
			[entry("e1", "2026-12-04", 12_000, "borrow mortgage")],
		);
		expect(r.amountDiffers).toMatchObject([{ bank: { id: "b1" }, entry: { id: "e1" }, diffCents: 3_000 }]);
		const setAside = match(
			[bank("b2", -72_000, "Online transfer to trust xxxxxx9903 Mortgage", "2026-12-04")],
			[entry("e2", "2026-12-04", -72_500, "Mortgage #household")],
		);
		expect(setAside.amountDiffers).toMatchObject([{ bank: { id: "b2" }, entry: { id: "e2" } }]);
		const borrow = match(
			[bank("b3", 15_000, "Online transfer from trust xxxxxx9903 Mortgage", "2026-12-04")],
			[entry("e3", "2026-12-04", 12_000, "borrow mortgage")],
		);
		expect(borrow.amountDiffers).toMatchObject([
			{ bank: { id: "b3" }, entry: { id: "e3" }, diffCents: 3_000 },
		]);
	});

	it("a reposted pending item under a new id matches the entry and isn't missing", () => {
		const reposted = bank(
			"b-new",
			-8_740,
			"Purchase authorized on 12/01 Graveside Gloomsville NJ",
			"2026-12-02",
		);
		const r = match([reposted], [entry("e1", "2026-12-01", -8_740, "Graveside Grocer")]);
		expect(ids(r.matched)).toEqual([["b-new", "e1"]]);
		expect(r.missing).toEqual([]);
	});

	it("reports missing and extra only inside the window; edge pairs still match but aren't listed", () => {
		const r = match(
			[bank("b-in", -100, "Coffee", "2026-12-05"), bank("b-out", -200, "Coffee", "2026-11-25")],
			[
				entry("e-in", "2026-12-08", -999, "tea"),
				entry("e-out", "2026-11-20", -999, "tea"),
				entry("e-edge", "2026-11-29", -300, "x"),
			],
		);
		expect(r.missing.map((b) => b.id)).toEqual(["b-in"]);
		expect(r.extra.map((e) => e.id)).toEqual(["e-in"]);
		const edge = match([bank("b1", -300, "y", "2026-11-28")], [entry("e1", "2026-11-29", -300, "x")]);
		expect(edge.matched).toEqual([]);
		expect(edge.missing).toEqual([]);
	});
});

describe("reconcileMatch: what decides the same merchant and a split", () => {
	it("ignores one-letter note words", () => {
		const r = match(
			[bank("b1", -4_200, "Purchase authorized on 12/02 Hemlock & Co Gloomsville NJ", "2026-12-03")],
			[entry("e1", "2026-12-02", -4_200, "Hemlock & Co x")],
		);
		expect(r.matched).toMatchObject([{ how: "exact" }]);
	});

	it("reads a trust transfer with no account words by its digits", () => {
		const r = match(
			[bank("b1", -5_000, "Online transfer to Vault Savings xxxxxx9903", "2026-12-04")],
			[entry("e1", "2026-12-04", -4_000, "to trust")],
		);
		expect(r.amountDiffers).toMatchObject([{ bank: { id: "b1" }, entry: { id: "e1" }, diffCents: -1_000 }]);
	});

	it("a split never mixes money in and out", () => {
		const r = match(
			[
				bank("b1", 50_000, "NIGHTSHADE DIVIDEND", "2026-12-04"),
				bank("b2", -20_000, "NIGHTSHADE DIVIDEND", "2026-12-04"),
			],
			[entry("e1", "2026-12-04", 30_000, "dividends")],
		);
		expect(r.matched).toEqual([]);
	});
});

describe("reconcileMatch: split sizes and the window edges", () => {
	it("a split can be 3 parts", () => {
		const parts = ["A1", "B2", "C3"].map((ref, i) =>
			bank(`b${String(i)}`, 100_000, `NIGHTSHADE DIVIDEND REF ${ref}`, "2026-12-04"),
		);
		const r = match(parts, [entry("e1", "2026-12-04", 300_000, "dividends")]);
		expect(r.matched).toMatchObject([
			{ how: "split", parts: 3, bank: { id: "b0" } },
			{ how: "split", parts: 3, bank: { id: "b1" } },
			{ how: "split", parts: 3, bank: { id: "b2" } },
		]);
		expect(r.missing).toEqual([]);
	});

	it("a split never uses one bank item twice", () => {
		const r = match(
			[
				bank("b1", 150_000, "NIGHTSHADE DIVIDEND", "2026-12-04"),
				bank("b2", 1, "NIGHTSHADE DIVIDEND", "2026-12-04"),
			],
			[entry("e1", "2026-12-04", 300_000, "dividends"), entry("e2", "2026-12-04", 450_000, "dividends")],
		);
		expect(r.matched).toEqual([]);
	});

	it("a split tries sources in the bank's order", () => {
		const r = match(
			[
				bank("a1", 200_000, "ALPHA PAYER INC", "2026-12-04"),
				bank("x1", 150_000, "BETA PAYER INC", "2026-12-04"),
				bank("a2", 100_000, "ALPHA PAYER INC", "2026-12-04"),
				bank("x2", 150_000, "BETA PAYER INC", "2026-12-04"),
			],
			[entry("e1", "2026-12-04", 300_000, "payout")],
		);
		expect(r.matched.map((p) => p.bank.id)).toEqual(["a1", "a2"]);
	});

	it("the merchant check keeps the bank's two-letter words", () => {
		const r = match(
			[
				bank(
					"b1",
					-4_200,
					"Purchase authorized on 12/02 Mama J Kitchen Co Gloomsville NJ Card 1031",
					"2026-12-03",
				),
			],
			[entry("e1", "2026-12-02", -4_200, "Mama Kitchen Co")],
		);
		expect(r.matched).toMatchObject([{ how: "exact" }]);
	});

	it("a split is found in a later source when the first doesn't add up", () => {
		const r = match(
			[
				bank("b1", 70_000, "OTHER PAYER", "2026-12-04"),
				bank("b2", 80_000, "OTHER PAYER", "2026-12-04"),
				bank("b3", 200_000, "NIGHTSHADE DIVIDEND", "2026-12-04"),
				bank("b4", 100_000, "NIGHTSHADE DIVIDEND", "2026-12-04"),
			],
			[entry("e1", "2026-12-04", 300_000, "dividends")],
		);
		expect(ids(r.matched)).toEqual([
			["b3", "e1"],
			["b4", "e1"],
		]);
	});

	it("a split's parts must each be within 3 days of the entry", () => {
		const r = match(
			[
				bank("b1", 200_000, "NIGHTSHADE DIVIDEND", "2026-12-04"),
				bank("b2", 100_000, "NIGHTSHADE DIVIDEND", "2026-12-08"),
			],
			[entry("e1", "2026-12-04", 300_000, "dividends")],
		);
		expect(r.matched).toEqual([]);
	});

	it("a pair with one side inside the window is reported", () => {
		const r = match([bank("b1", -777, "Coffee", "2026-11-30")], [entry("e1", "2026-12-01", -777, "x")]);
		expect(ids(r.matched)).toEqual([["b1", "e1"]]);
	});

	it("entries after the window's end aren't extra", () => {
		expect(match([], [entry("e1", "2026-12-12", -500, "later")]).extra).toEqual([]);
	});

	it("a bank item counts on its posted day for missing", () => {
		expect(match([bank("b1", -500, "Coffee", "2026-11-30")], []).missing).toEqual([]);
	});

	it("the bank may cut the note's last word short, but only where its line ends (one-character words aside)", () => {
		const r = match(
			[bank("b1", -4_200, "Purchase authorized on 12/02 Hemlock & Comp", "2026-12-03")],
			[entry("e1", "2026-12-02", -4_200, "Hemlock & Company")],
		);
		expect(r.matched).toMatchObject([{ how: "exact" }]);
		const midLine = match(
			[
				bank(
					"b1",
					-4_200,
					"Purchase authorized on 12/02 Hemlock & Comp Gloomsville NJ Card 1031",
					"2026-12-03",
				),
			],
			[entry("e1", "2026-12-02", -4_200, "Hemlock & Company")],
		);
		expect(midLine.matched).toMatchObject([{ how: "amount" }]);
	});

	it("a one-letter word mid-note is skipped on both sides", () => {
		const r = match(
			[
				bank(
					"b1",
					-3_000,
					"Purchase authorized on 12/02 Mama J Kitchen Gloomsville NJ Card 1031",
					"2026-12-03",
				),
			],
			[entry("e1", "2026-12-02", -2_500, "Mama J Kitchen")],
		);
		expect(r.amountDiffers).toMatchObject([{ bank: { id: "b1" }, diffCents: -500 }]);
		const cut = match(
			[bank("b2", -3_000, "Purchase authorized on 12/02 Mama J Kitch", "2026-12-03")],
			[entry("e2", "2026-12-02", -2_500, "Mama Kitchen")],
		);
		expect(cut.amountDiffers).toMatchObject([{ bank: { id: "b2" }, diffCents: -500 }]);
	});

	it("a note's word may be the bank's one-letter words run together", () => {
		const r = match(
			[
				bank(
					"b1",
					-3_000,
					"Purchase authorized on 12/02 A J Hardware Gloomsville NJ Card 1031",
					"2026-12-03",
				),
			],
			[entry("e1", "2026-12-02", -2_500, "AJ Hardware")],
		);
		expect(r.amountDiffers).toMatchObject([{ bank: { id: "b1" }, diffCents: -500 }]);
	});
});

describe("reconcileMatch: keys, gaps and sources", () => {
	it("a set-aside note pairs with a set-aside transfer by key alone", () => {
		const r = match(
			[bank("b1", -72_000, "Online transfer to trust xxxxxx9903 Mortgage", "2026-12-04")],
			[entry("e1", "2026-12-04", -72_500, "Dec set-aside for the mortgage")],
		);
		expect(r.amountDiffers).toMatchObject([{ bank: { id: "b1" }, entry: { id: "e1" } }]);
	});

	it("the gap is to the nearer of the posted and purchase days", () => {
		const line = "Purchase authorized on 12/04 Hemlock & Co Gloomsville NJ Card 1313";
		expect(
			match([bank("b1", -900, line, "2026-12-08")], [entry("e1", "2026-12-07", -900, "x")]).matched,
		).toMatchObject([{ gapDays: 1 }]);
	});

	it("the window's last day is in it: an undated pending item counts as today", () => {
		expect(match([bank("b1", -300, "Coffee", undefined, true)], []).missing.map((b) => b.id)).toEqual(["b1"]);
	});

	it("a split's source is the alias's merchant: two lines of one alias make one split, however worded", () => {
		const r = match(
			[
				bank("b1", -3_000, "Purchase authorized on 12/02 Graveside Gloomsville NJ", "2026-12-03"),
				bank(
					"b2",
					-2_000,
					"Purchase authorized on 12/02 Graveside Market Annex Gloomsville NJ",
					"2026-12-03",
				),
			],
			[entry("e1", "2026-12-03", -5_000, "weekly shop")],
		);
		expect(r.matched).toMatchObject([{ how: "split" }, { how: "split" }]);
	});

	it("an item with both dates is never measured from today", () => {
		expect(
			match([bank("b1", -900, "Coffee", "2026-12-02")], [entry("e1", "2026-12-10", -900, "x")]).matched,
		).toEqual([]);
	});

	it("a split's source is the first three words without digits", () => {
		const r = match(
			[
				bank("b1", 200_000, "A1 NIGHTSHADE DIVIDEND PAYOUT QX", "2026-12-04"),
				bank("b2", 110_000, "B2 NIGHTSHADE DIVIDEND PAYOUT QY", "2026-12-04"),
			],
			[entry("e1", "2026-12-04", 310_000, "dividends")],
		);
		expect(r.matched).toMatchObject([{ how: "split" }, { how: "split" }]);
	});

	it("a pair with only the bank side in the window is reported; one fully outside isn't", () => {
		const inside = match([bank("b1", -777, "Coffee", "2026-12-01")], [entry("e1", "2026-11-29", -777, "x")]);
		expect(ids(inside.matched)).toEqual([["b1", "e1"]]);
		const outside = match(
			[bank("b2", -3_180, "Purchase authorized on 11/25 Ravens Roost Gloomsville NJ", "2026-11-25")],
			[entry("e2", "2026-11-26", -2_650, "Ravens Roost")],
		);
		expect(outside.amountDiffers).toEqual([]);
	});
});

describe("reconcileMatch: sources and pass order", () => {
	const withSavings: MatchContext = {
		...ctx,
		accounts: [
			...accounts,
			{ role: "savings", last4: "4401", bankAccountId: "acct-sav", words: ["savings"] },
		],
	};

	it("two shops without aliases never make one split, even when their names have digits", () => {
		const r = match(
			[
				bank("b1", -3_000, "Purchase authorized on 12/02 Hemlock & Co Gloomsville NJ", "2026-12-03"),
				bank("b2", -2_000, "Purchase authorized on 12/02 Ravens Roost Gloomsville NJ", "2026-12-03"),
			],
			[entry("e1", "2026-12-03", -5_000, "weekly shop")],
		);
		expect(r.matched).toEqual([]);
		const digits = match(
			[
				bank("b1", -3_000, "Purchase authorized on 12/02 Cafe 9 Gloomsville NJ Card 1313", "2026-12-03"),
				bank("b2", -2_000, "Purchase authorized on 12/02 Cafe 12 Gloomsville NJ Card 1313", "2026-12-03"),
			],
			[entry("e1", "2026-12-03", -5_000, "coffee run")],
		);
		expect(digits.matched).toEqual([]);
	});

	it("two aliased merchants never make one split", () => {
		const twoAliases: MatchContext = {
			...ctx,
			aliases: [...aliases, { match: "Hemlock", merchant: "Hemlock & Co", envelopeId: "shopping" }],
		};
		const r = reconcileMatch(
			[
				bank("b1", -3_000, "Purchase authorized on 12/02 Graveside Gloomsville NJ", "2026-12-03"),
				bank("b2", -2_000, "Purchase authorized on 12/02 Hemlock Gloomsville NJ", "2026-12-03"),
			],
			[entry("e1", "2026-12-03", -5_000, "weekly shop")],
			window,
			twoAliases,
		);
		expect(r.matched).toEqual([]);
	});

	it("trust transfers with and without a mortgage word never make one split", () => {
		const r = match(
			[
				bank("b1", 20_000, "Online transfer from trust xxxxxx9903 Mortgage", "2026-12-04"),
				bank("b2", 10_000, "Online transfer from trust xxxxxx9903", "2026-12-04"),
			],
			[entry("e1", "2026-12-04", 30_000, "moved in")],
		);
		expect(r.matched).toEqual([]);
	});

	it("transfers from two accounts never make one split; two from one account do, however worded", () => {
		const twoAccounts = reconcileMatch(
			[
				bank("b1", 20_000, "Online transfer from savings xxxxxx4401", "2026-12-04"),
				bank("b2", 10_000, "Online transfer from trust xxxxxx9903", "2026-12-04"),
			],
			[entry("e1", "2026-12-04", 30_000, "moved in")],
			window,
			withSavings,
		);
		expect(twoAccounts.matched).toEqual([]);
		const oneAccount = reconcileMatch(
			[
				bank("b1", 20_000, "Online transfer from savings xxxxxx4401", "2026-12-04"),
				bank("b2", 10_000, "Transfer from savings xxxxxx4401 on hold", "2026-12-04"),
			],
			[entry("e1", "2026-12-04", 30_000, "moved in")],
			window,
			withSavings,
		);
		expect(oneAccount.matched).toMatchObject([{ how: "split" }, { how: "split" }]);
	});

	it("two lines of one money movement make one split, however worded", () => {
		const r = match(
			[
				bank("b1", 20_000, "XA borrow mortgage", "2026-12-04"),
				bank("b2", 10_000, "XB borrow mortgage", "2026-12-04"),
			],
			[entry("e1", "2026-12-04", 30_000, "loan in")],
		);
		expect(r.matched).toMatchObject([{ how: "split" }, { how: "split" }]);
	});

	it("a third word that differs means another source", () => {
		const r = match(
			[
				bank("b1", 200_000, "NIGHTSHADE DIVIDEND ALPHA", "2026-12-04"),
				bank("b2", 110_000, "NIGHTSHADE DIVIDEND BETA", "2026-12-04"),
			],
			[entry("e1", "2026-12-04", 310_000, "dividends")],
		);
		expect(r.matched).toEqual([]);
	});

	it("a split part may sit exactly 3 days off, and keeps its own gap", () => {
		const r = match(
			[
				bank("b1", 200_000, "NIGHTSHADE DIVIDEND", "2026-12-04"),
				bank("b2", 100_000, "NIGHTSHADE DIVIDEND", "2026-12-07"),
			],
			[entry("e1", "2026-12-04", 300_000, "dividends")],
		);
		expect(r.matched).toMatchObject([
			{ how: "split", bank: { id: "b1" }, gapDays: 0 },
			{ how: "split", bank: { id: "b2" }, gapDays: 3 },
		]);
	});

	it("pass 2 runs before pass 3: a same-amount item wins over a split", () => {
		const r = match(
			[
				bank("b1", 200_000, "NIGHTSHADE DIVIDEND", "2026-12-04"),
				bank("b2", 100_000, "NIGHTSHADE DIVIDEND", "2026-12-04"),
				bank("b3", 300_000, "GALLERY SALE", "2026-12-04"),
			],
			[entry("e1", "2026-12-04", 300_000, "dividends")],
		);
		expect(r.matched).toMatchObject([{ how: "amount", bank: { id: "b3" } }]);
		expect(r.missing.map((b) => b.id)).toEqual(["b1", "b2"]);
	});

	it("pass 3 takes entries in record order, not closest first", () => {
		const r = match(
			[
				bank("b1", 200_000, "NIGHTSHADE DIVIDEND", "2026-12-04"),
				bank("b2", 100_000, "NIGHTSHADE DIVIDEND", "2026-12-04"),
			],
			[
				entry("e-far", "2026-12-01", 300_000, "dividends"),
				entry("e-near", "2026-12-04", 300_000, "dividends"),
			],
		);
		expect(r.matched).toMatchObject([{ entry: { id: "e-far" } }, { entry: { id: "e-far" } }]);
		expect(r.extra.map((e) => e.id)).toEqual(["e-near"]);
	});

	it("a note with an alias keys as that merchant, even with a mortgage word", () => {
		const lender: MatchContext = {
			...ctx,
			aliases: [
				...aliases,
				{ match: "Crypt Lending", merchant: "Crypt Lending Mortgage", envelopeId: "house" },
			],
		};
		const r = reconcileMatch(
			[bank("b1", -72_000, "Online transfer to trust xxxxxx9903 Mortgage", "2026-12-04")],
			[entry("e1", "2026-12-04", -150_000, "Crypt Lending mortgage payment")],
			window,
			lender,
		);
		expect(r.amountDiffers).toEqual([]);
	});

	it("an empty note, or one of only one-letter words, is never the same merchant", () => {
		const r = match(
			[bank("b1", -500, "***", "2026-12-03"), bank("b2", -600, "Coffee x", "2026-12-03")],
			[entry("e1", "2026-12-03", -500, "#tea"), entry("e2", "2026-12-03", -600, "x")],
		);
		expect(r.matched).toMatchObject([{ how: "amount" }, { how: "amount" }]);
		const wordless = match([bank("b1", -500, "***", "2026-12-03")], [entry("e1", "2026-12-03", -400, "🎃")]);
		expect(wordless.amountDiffers).toEqual([]);
	});

	it("two-letter note words count", () => {
		const r = match(
			[bank("b1", -4_200, "Purchase authorized on 12/02 Hemlock Gloomsville NJ", "2026-12-03")],
			[entry("e1", "2026-12-02", -4_200, "Hemlock Co")],
		);
		expect(r.matched).toMatchObject([{ how: "amount" }]);
	});
});

describe("reconcileMatch: a card line's purchase date", () => {
	it("counts the gap from the purchase date too, however late the bank posts", () => {
		const r = match(
			[
				bank(
					"b1",
					-4_200,
					"Purchase authorized on 12/02 Hemlock & Co Gloomsville NJ Card 1313",
					"2026-12-08",
				),
			],
			[entry("e1", "2026-12-02", -4_200, "Hemlock & Co")],
		);
		expect(r.matched).toMatchObject([{ how: "exact", gapDays: 0 }]);
	});

	it("a pending card line with no dates counts from its purchase date as well as today", () => {
		const r = match(
			[
				bank(
					"b1",
					-4_200,
					"Purchase authorized on 12/04 Hemlock & Co Gloomsville NJ Card 1313",
					undefined,
					true,
				),
			],
			[entry("e1", "2026-12-04", -4_200, "Hemlock & Co")],
		);
		expect(r.matched).toMatchObject([{ how: "exact", gapDays: 0 }]);
	});
});

describe("reconcileCounts", () => {
	it("counts each list and the pending bank items among them", () => {
		const r = match(
			[bank("b1", -300, "Coffee", undefined, true), bank("b2", -400, "Tea", "2026-12-05", true)],
			[entry("e1", "2026-12-09", -300, "Coffee"), entry("e2", "2026-12-09", -999, "Cake")],
		);
		expect(reconcileCounts(r)).toEqual({ matched: 1, amountDiffers: 0, missing: 1, extra: 1, pending: 2 });
		const differs = match(
			[bank("b1", -300, "Coffee", undefined, true)],
			[entry("e1", "2026-12-09", -250, "Coffee")],
		);
		expect(reconcileCounts(differs)).toEqual({
			matched: 0,
			amountDiffers: 1,
			missing: 0,
			extra: 0,
			pending: 1,
		});
		const posted = match(
			[bank("b1", -300, "Coffee", "2026-12-09")],
			[entry("e1", "2026-12-09", -300, "Coffee")],
		);
		expect(reconcileCounts(posted)).toMatchObject({ matched: 1, pending: 0 });
	});
});

describe("postedThrough", () => {
	it("is the latest posted date of a non-pending item", () => {
		expect(
			postedThrough([
				bank("b1", -1, "x", "2026-12-03"),
				bank("b2", -1, "x", "2026-12-07", true),
				bank("b3", -1, "x", "2026-12-05"),
				bank("b4", -1, "x"),
			]),
		).toBe("2026-12-05");
		expect(postedThrough([bank("b1", -1, "x", undefined, true)])).toBeUndefined();
	});
});

describe("balanceCheck", () => {
	it("compares the record's end of day with the bank's posted balance", () => {
		expect(balanceCheck(98_632, 98_632)).toEqual({ diffCents: 0, ok: true });
		expect(balanceCheck(24_906, 24_791)).toEqual({ diffCents: -115, ok: false });
	});
});

describe("reconcileWindowStart", () => {
	it("first run: the 1st of the month or 14 days back, whichever is earlier", () => {
		expect(reconcileWindowStart(d("2026-12-10"))).toBe("2026-11-27");
		expect(reconcileWindowStart(d("2026-12-05"))).toBe("2026-11-22");
		expect(reconcileWindowStart(d("2026-12-20"))).toBe("2026-12-01");
	});

	it("later runs: back to the last good run, or 14 days, whichever is earlier", () => {
		expect(reconcileWindowStart(d("2026-12-20"), d("2026-12-19"))).toBe("2026-12-07");
		expect(reconcileWindowStart(d("2026-12-20"), d("2026-12-01"))).toBe("2026-12-01");
	});
});

describe("entriesInReach", () => {
	const w = { from: d("2026-12-05"), to: d("2026-12-10"), today: d("2026-12-10") };
	const at = (day: string) => entry(`e-${day}`, day, -100, "x");
	const ids = (list: RecordEntry[]) => list.map((e) => e.id);

	it("keeps entries up to the tolerance past the window's edges and drops the rest, in order", () => {
		const all = ["2026-12-01", "2026-12-02", "2026-12-08", "2026-12-13", "2026-12-14"].map(at);
		expect(ids(entriesInReach([], all, w, words))).toEqual(["e-2026-12-02", "e-2026-12-08", "e-2026-12-13"]);
	});

	it("reaches back to a card line's purchase day and to the bank's days outside the window", () => {
		const all = ["2026-11-20", "2026-11-26", "2026-11-27"].map(at);
		const line = bank("b1", -100, "Purchase authorized on 11/30 Hemlock & Co Gloomsville NJ", "2026-12-02");
		expect(ids(entriesInReach([line], all, w, words))).toEqual(["e-2026-11-27"]);
		const early = bank("b2", -100, "Moon Mart", "2026-11-25");
		expect(ids(entriesInReach([early], all, w, words))).toEqual(["e-2026-11-26", "e-2026-11-27"].slice(0, 2));
	});

	it("counts a pending line on today", () => {
		const pending = bank("b1", -100, "Moon Mart", undefined, true);
		expect(ids(entriesInReach([pending], [at("2026-12-13"), at("2026-12-14")], w, words))).toEqual([
			"e-2026-12-13",
		]);
	});
});
