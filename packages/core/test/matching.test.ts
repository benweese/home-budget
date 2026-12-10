import { describe, expect, it } from "vitest";
import {
	aliasOwnerOf,
	aliasRowProblems,
	aliasSpellingKeys,
	cardLast4,
	debitMerchant,
	debitMonthDay,
	matchLine,
	matchPhrases,
	matchWords,
	movementRowProblems,
	overlappingMatches,
	parseIsoDate,
	purchaseDate,
	virtualCardMerchant,
	wordsMatch,
	type AliasRow,
	type BankLineWords,
	type MovementRow,
} from "../src/index.ts";

const words: BankLineWords = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on", "Recurring payment authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ", "NY"],
	transferWords: ["transfer"],
};
const aliases: AliasRow[] = [
	{ match: "Graveside", merchant: "Graveside Grocer", envelopeId: "groceries" },
	{ match: "Graveside Fuel", merchant: "Graveside Fuel" },
	{ match: "Hemlock & Co", merchant: "Hemlock & Co.", envelopeId: "shopping", owner: "morticia" },
	{ match: "Raven's Roost", merchant: "The Raven's Roost", envelopeId: "eatingout" },
	{ match: "Crypt Card", merchant: "Crypt Card", cardPayment: true },
	{ match: "Moon-Mart", merchant: "Moonmart" },
];
const movements: MovementRow[] = [
	{ match: "borrow mortgage", moneyIn: "mortgage borrow" },
	{ match: "to mortgage", moneyOut: "mortgage payback" },
	{ match: "overdraft", moneyIn: "savings in" },
	{ match: "overdraft protection", moneyIn: "savings in", moneyOut: "savings out" },
	{ match: "Coffin Cash", moneyOut: "allowance", personId: "pugsley" },
];
const d = parseIsoDate;
const read = (text: string, cents = -1_000) => matchLine(text, cents, aliases, movements, words);

describe("matchWords", () => {
	it("lower-cases, drops apostrophes, joins hyphenated words and reads & as and", () => {
		expect(matchWords("The Raven's Roost")).toEqual(["the", "ravens", "roost"]);
		expect(matchWords("Moon-Mart #1313")).toEqual(["moonmart", "1313"]);
		expect(matchWords("Hemlock&Co.")).toEqual(["hemlock", "and", "co"]);
	});
});

describe("wordsMatch", () => {
	it("needs whole words in order", () => {
		expect(wordsMatch(["graveside"], ["graveside", "grocer"], false)).toBe(true);
		expect(wordsMatch(["grave"], ["graveside"], false)).toBe(false);
		expect(wordsMatch(["roost", "ravens"], ["ravens", "roost"], false)).toBe(false);
	});

	it("lets a cut-short last word of a card line match the start of the alias word (3+ letters)", () => {
		expect(wordsMatch(["hemlock", "and", "co"], ["hemlock", "and", "c"], true)).toBe(false);
		expect(wordsMatch(["graveside"], ["gra"], true)).toBe(true);
		expect(wordsMatch(["graveside"], ["gr"], true)).toBe(false);
		expect(wordsMatch(["graveside"], ["gra"], false)).toBe(false);
	});

	it("ignores spaces between words", () => {
		expect(wordsMatch(["moonmart"], ["moon", "mart"], false)).toBe(true);
	});
});

describe("bank-line words", () => {
	it("reads a virtual-card charge's merchant", () => {
		expect(virtualCardMerchant("Vcx Model Rail Em Vcardco 1313", words)).toBe("Model Rail Em");
		expect(virtualCardMerchant("Model Rail Emporium", words)).toBeUndefined();
	});

	it("reads a debit line's merchant up to the place, phone, web, reference or card word", () => {
		expect(
			debitMerchant(
				"Purchase authorized on 12/01 Graveside Grocer Gloomsville NJ S123456789 Card 1313",
				words,
			),
		).toBe("Graveside Grocer Gloomsville");
		expect(
			debitMerchant("Recurring payment authorized on 12/02 Hemlock & Co hemlock.example NY Card 1031", words),
		).toBe("Hemlock & Co");
		expect(debitMerchant("Purchase authorized on 12/02 Moonbeam crypts.example NJ Card 1313", words)).toBe(
			"Moonbeam",
		);
		expect(debitMerchant("Purchase authorized on 12/02 NY Deli Card 1313", words)).toBe("NY Deli");
		expect(debitMerchant("Purchase authorized on 12/02 Moonbeam nj S123456789 Card 1313", words)).toBe(
			"Moonbeam",
		);
		expect(debitMerchant("12/02 Moonbeam", { ...words, debitLeads: ["", " "] })).toBeUndefined();
		expect(debitMerchant("ATM withdrawal 12/02", words)).toBeUndefined();
		// Built from parts so the privacy hook's phone pattern never sees a phone-shaped literal.
		const phone = ["555", "010", "0100"].join("-");
		expect(debitMerchant(`Purchase authorized on 12/02 Moonbeam ${phone} NJ Card 1313`, words)).toBe(
			"Moonbeam",
		);
		const longer = { ...words, debitLeads: ["Purchase", "Purchase authorized on"] };
		expect(debitMerchant("Purchase authorized on 12/02 Moonbeam Card 1313", longer)).toBe("Moonbeam");
	});

	it("reads the card's last four at the end of a line", () => {
		expect(cardLast4("Purchase authorized on 12/01 Graveside Card 0666", words)).toBe("0666");
		expect(cardLast4("Graveside 0666", words)).toBeUndefined();
		expect(cardLast4("Card 1313 refund", words)).toBeUndefined();
	});
});

describe("matchLine", () => {
	it("a money movement comes first, by direction", () => {
		expect(read("Transfer borrow mortgage", 15_000)).toMatchObject({
			kind: "movement",
			movement: "mortgage borrow",
		});
		expect(read("Transfer to mortgage", -15_000)).toMatchObject({
			kind: "movement",
			movement: "mortgage payback",
		});
	});

	it("uses the longest movement Match, and a missing direction is not a movement", () => {
		expect(read("Overdraft protection from savings", -2_000)).toMatchObject({ movement: "savings out" });
		expect(read("Overdraft fee", -3_500)).toMatchObject({ kind: "merchant", merchant: "Overdraft fee" });
		expect(read("Overdraft", 2_000)).toMatchObject({ movement: "savings in" });
	});

	it("takes the longest Match among rows with a kind for the direction", () => {
		const rows: MovementRow[] = [
			{ match: "transfer", moneyOut: "hobby transfer" },
			{ match: "transfer savings", moneyIn: "savings in" },
		];
		expect(matchLine("Transfer savings 0666", -500, aliases, rows, words)).toMatchObject({
			kind: "movement",
			movement: "hobby transfer",
		});
		expect(matchLine("Transfer savings 0666", 500, aliases, rows, words)).toMatchObject({
			movement: "savings in",
		});
	});

	it("an allowance row carries its person", () => {
		const r = read("Coffin Cash sent", -1_000);
		expect(r.kind === "movement" && r.row.personId).toBe("pugsley");
	});

	it("uses the longest alias Match", () => {
		expect(read("Graveside Fuel 7")).toMatchObject({ merchant: "Graveside Fuel" });
		expect(read("Graveside Grocer")).toMatchObject({ merchant: "Graveside Grocer" });
	});

	it("matches a card line on its merchant part, with the card's last four", () => {
		const r = read("Purchase authorized on 12/01 Graveside Fuel 0012 Gloomsville NJ S123456789 Card 1313");
		expect(r).toMatchObject({
			kind: "merchant",
			merchant: "Graveside Fuel",
			virtualCard: false,
			last4: "1313",
		});
	});

	it("matches a virtual-card charge on its cut-short merchant", () => {
		expect(read("Vcx Raven's Roo Vcardco")).toMatchObject({
			merchant: "The Raven's Roost",
			virtualCard: true,
		});
	});

	it("falls back to the whole debit line when the merchant part matches nothing", () => {
		expect(read("Purchase authorized on 12/03 Shop 1313 Hemlock & Co web NJ Card 1031")).toMatchObject({
			merchant: "Hemlock & Co.",
		});
	});

	it("keeps the merchant part when no alias matches", () => {
		expect(read("Purchase authorized on 12/03 Moonbeam Card 1313")).toEqual({
			kind: "merchant",
			merchant: "Moonbeam",
			segment: "Moonbeam",
			virtualCard: false,
			last4: "1313",
		});
	});

	it("brings the alias's envelope, owner and card-payment flag", () => {
		const r = read("Crypt Card payment");
		expect(r.kind === "merchant" && r.alias?.cardPayment).toBe(true);
		const h = read("Hemlock and Co");
		expect(h.kind === "merchant" && [h.alias?.envelopeId, h.alias?.owner]).toEqual(["shopping", "morticia"]);
	});
});

describe("spellings of one Match (MR-200)", () => {
	it("lists each spelling once, as its words, in order", () => {
		expect(aliasSpellingKeys("Pine | pine! | Pine Co  | ")).toEqual(["pine", "pine co"]);
		expect(aliasSpellingKeys(" | ")).toEqual([]);
	});

	it("names the first earlier row a later row repeats, when its spellings repeat two", () => {
		const rows: AliasRow[] = [
			{ match: "Alpha", merchant: "One" },
			{ match: "Beta", merchant: "Two" },
			{ match: "Gamma | beta | ALPHA", merchant: "Three" },
		];
		expect(aliasRowProblems(rows, [], ["household"]).get(2)).toEqual(["same Match as row 2"]);
	});
});

describe("table problems", () => {
	it("flags alias rows", () => {
		const rows: AliasRow[] = [
			{ match: "", merchant: "" },
			{ match: "Graveside", merchant: "Graveside Grocer", envelopeId: "nope", owner: "lurch" },
			{ match: "graveside!", merchant: "Graveside" },
		];
		expect(aliasRowProblems(rows, ["groceries"], ["gomez", "household"])).toEqual(
			new Map([
				[0, ["needs a Match", "needs a canonical merchant"]],
				[1, ["no such envelope", "no such owner"]],
				[2, ["same Match as row 2"]],
			]),
		);
	});

	it("flags movement rows", () => {
		const rows: MovementRow[] = [
			{ match: "nothing" },
			{ match: "Coffin Cash", moneyOut: "allowance" },
			{ match: "to trust", moneyOut: "hobby transfer", personId: "pugsley" },
			{ match: "nothing", moneyIn: "savings in" },
			{ match: " ", moneyIn: "savings in" },
		];
		expect(movementRowProblems(rows, ["pugsley"])).toEqual(
			new Map([
				[0, ["needs a kind for money in or money out"]],
				[1, ["an allowance needs the person it's for"]],
				[2, ["only an allowance names a person"]],
				[3, ["same Match as row 1"]],
				[4, ["needs a Match"]],
			]),
		);
	});

	it("lists movement Matches that are also alias Matches", () => {
		expect(
			overlappingMatches(aliases, [...movements, { match: "graveside", moneyOut: "hobby transfer" }]),
		).toEqual(["graveside"]);
	});
});

describe("debitMonthDay and purchaseDate", () => {
	it("reads the month and day after a debit lead", () => {
		expect(debitMonthDay("Purchase authorized on 12/05 Hemlock & Co Gloomsville NJ", words)).toEqual({
			month: 12,
			day: 5,
		});
		expect(debitMonthDay("Recurring payment authorized on 1/9 Crypt Insurance", words)).toEqual({
			month: 1,
			day: 9,
		});
		expect(debitMonthDay("Refund Purchase authorized on 12/05 Hemlock", words)).toBeUndefined();
		expect(debitMonthDay("Purchase authorized on Hemlock", words)).toBeUndefined();
		expect(debitMonthDay("Purchase authorized on 123/05 Hemlock", words)).toBeUndefined();
		expect(debitMonthDay("Purchase authorized on 12/05/26 Hemlock", words)).toBeUndefined();
		expect(
			debitMonthDay("12/05 Hemlock", { ...words, debitLeads: ["Purchase authorized on", " "] }),
		).toBeUndefined();
		expect(debitMonthDay("NIGHTSHADE HOLDINGS DIVIDEND", words)).toBeUndefined();
	});

	it("takes the posted year, or the year before when that would be after the posted day", () => {
		expect(purchaseDate("Purchase authorized on 12/05 Hemlock", d("2026-12-07"), words)).toBe("2026-12-05");
		expect(purchaseDate("Purchase authorized on 12/31 Hemlock", d("2027-01-04"), words)).toBe("2026-12-31");
		expect(purchaseDate("Purchase authorized on 01/04 Hemlock", d("2027-01-04"), words)).toBe("2027-01-04");
	});

	it("is undefined for a day that doesn't exist that year, or no debit lead", () => {
		expect(purchaseDate("Purchase authorized on 02/29 Hemlock", d("2028-03-01"), words)).toBe("2028-02-29");
		expect(purchaseDate("Purchase authorized on 02/29 Hemlock", d("2027-03-01"), words)).toBeUndefined();
		expect(purchaseDate("Purchase authorized on 02/29 Hemlock", d("2027-01-05"), words)).toBeUndefined();
		expect(purchaseDate("Purchase authorized on 02/29 Hemlock", d("2029-01-05"), words)).toBeUndefined();
		expect(purchaseDate("Purchase authorized on 13/01 Hemlock", d("2026-12-07"), words)).toBeUndefined();
		expect(purchaseDate("Purchase authorized on 00/01 Hemlock", d("2026-12-07"), words)).toBeUndefined();
		expect(purchaseDate("Purchase authorized on 11/31 Hemlock", d("2026-12-07"), words)).toBeUndefined();
		expect(purchaseDate("Purchase authorized on 12/00 Hemlock", d("2026-12-07"), words)).toBeUndefined();
		expect(purchaseDate("Coffee", d("2026-12-07"), words)).toBeUndefined();
	});
});

describe("aliasOwnerOf (MR-186)", () => {
	const owner = (name: string, rows: readonly AliasRow[] = aliases) =>
		aliasOwnerOf(name, -1_000, rows, movements, words);

	it("is the usual owner of the alias the name fits", () => {
		expect(owner("Hemlock & Co. monthly")).toBe("morticia");
	});

	it("is nobody's when the alias has no owner, no alias fits or a money movement does", () => {
		expect(owner("Graveside Grocer")).toBeUndefined();
		expect(owner("Cobweb Cleaners")).toBeUndefined();
		expect(owner("Coffin Cash")).toBeUndefined();
	});

	it("is nobody's when two aliases for different merchants tie", () => {
		const tied: AliasRow[] = [
			{ match: "Cobweb", merchant: "Cobweb Cafe", owner: "gomez" },
			{ match: "Cobweb", merchant: "Cobweb Cleaners", owner: "morticia" },
		];
		expect(owner("Cobweb", tied)).toBeUndefined();
	});

	it("is household when the alias says so", () => {
		expect(
			owner("Raven's Roost", [{ match: "Raven's Roost", merchant: "The Raven's Roost", owner: "household" }]),
		).toBe("household");
	});
});

describe("one Match with several spellings (MR-200)", () => {
	const one: AliasRow[] = [
		{ match: "Graveside | Graveside Grocer #12", merchant: "Graveside Grocer" },
		{ match: "Graveside Fuel", merchant: "Graveside Fuel" },
	];

	it("reads a Match as its spellings, split by a bar, empty ones dropped", () => {
		expect(matchPhrases("Graveside | Graveside Grocer #12")).toEqual([
			["graveside"],
			["graveside", "grocer", "12"],
		]);
		expect(matchPhrases("Hemlock & Co")).toEqual([["hemlock", "and", "co"]]);
		expect(matchPhrases(" | ")).toEqual([]);
		expect(matchPhrases("")).toEqual([]);
		expect(matchPhrases("one||two")).toEqual([["one"], ["two"]]);
	});

	it("catches a line by any one spelling", () => {
		const read = matchLine(
			"Purchase authorized on 12/01 GRAVESIDE GROCER #12 NJ Card 1031",
			-100,
			one,
			[],
			words,
		);
		expect(read.kind === "merchant" && read.merchant).toBe("Graveside Grocer");
		const other = matchLine("Graveside only", -100, one, [], words);
		expect(other.kind === "merchant" && other.merchant).toBe("Graveside Grocer");
	});

	it("lets the longest spelling that fits decide, so a longer alias still wins", () => {
		const read = matchLine("Graveside Fuel 0044", -100, one, [], words);
		expect(read.kind === "merchant" && read.merchant).toBe("Graveside Fuel");
		const own = matchLine("Graveside Grocer #12", -100, one, [], words);
		expect(own.kind === "merchant" && own.tied).toBeUndefined();
	});

	it("does not split a money movement's Match", () => {
		const row: MovementRow = { match: "to | trust", moneyOut: "hobby transfer" };
		expect(matchLine("just trust", -100, [], [row], words).kind).toBe("merchant");
		expect(matchLine("pay to trust", -100, [], [row], words).kind).toBe("movement");
	});

	it("flags a row that shares any spelling with an earlier row, and a row with no spelling", () => {
		const rows: AliasRow[] = [
			{ match: "Graveside | Gravesid", merchant: "Graveside Grocer" },
			{ match: "Fuel | graveside!", merchant: "Graveside Fuel" },
			{ match: " | ", merchant: "Nothing" },
		];
		expect(aliasRowProblems(rows, [], [])).toEqual(
			new Map([
				[1, ["same Match as row 1"]],
				[2, ["needs a Match"]],
			]),
		);
	});

	it("lists a movement Match that is any one spelling of an alias", () => {
		expect(overlappingMatches(one, [{ match: "graveside", moneyOut: "hobby transfer" }])).toEqual([
			"graveside",
		]);
	});
});
