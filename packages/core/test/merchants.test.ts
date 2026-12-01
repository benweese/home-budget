import { describe, expect, it } from "vitest";
import {
	canonicalizeAll,
	canonicalKey,
	canonicalOf,
	fallbackNoteWords,
	matchLine,
	nameProblem,
	parseIsoDate,
	reconcileMatch,
	reconcilePlan,
	resolveMerchant,
	sameCanonical,
	withCanonical,
	type AccountRow,
	type AliasRow,
	type BankItem,
	type BankLineWords,
	type MatchContext,
	type MovementRow,
	type ReconcileEntry,
	type Resolution,
} from "../src/index.ts";

const d = parseIsoDate;
const words: BankLineWords = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ"],
	transferWords: ["transfer"],
};
const aliases: AliasRow[] = [
	{ match: "Graveside", merchant: "Graveside Grocer", envelopeId: "groceries" },
	{ match: "Graveside Fuel", merchant: "Graveside Fuel" },
	{ match: "Hemlock & Co", merchant: "Hemlock & Co." },
];
const movements: MovementRow[] = [
	{ match: "borrow mortgage", moneyIn: "mortgage borrow" },
	{ match: "to trust", moneyOut: "hobby transfer" },
];
const accounts: AccountRow[] = [
	{ role: "savings", last4: "7702", bankAccountId: "acct-sav", words: ["savings"] },
	{ role: "trust", last4: "9903", bankAccountId: "acct-trust", words: ["trust"] },
];
const base = { words, accounts, mortgageWords: ["mortgage"] };
const resolve = (
	text: string,
	cents = -1_000,
	rows: readonly AliasRow[] = aliases,
	moves: readonly MovementRow[] = movements,
): Resolution => resolveMerchant(text, rows, moves, { ...base, amountCents: cents });
// A card's last four digits, built from parts so no digit run sits in the file.
const last4 = ["10", "31"].join("");
const line = (merchant: string): string => `Purchase authorized on 12/02 ${merchant} NJ Card ${last4}`;

describe("nameProblem", () => {
	it("flags empty, digit-only, joining-word, boilerplate and one-letter names", () => {
		expect(nameProblem("", words)).toBe("empty");
		expect(nameProblem(" . - ", words)).toBe("empty");
		expect(nameProblem(last4, words)).toBe("digits only");
		expect(nameProblem("&", words)).toBe("joining words only");
		expect(nameProblem("And", words)).toBe("joining words only");
		expect(nameProblem("the of and &", words)).toBe("joining words only");
		expect(nameProblem("x", words)).toBe("one letter");
		expect(nameProblem("Card x", words)).toBe("one letter");
	});

	it("reads boilerplate from the household's bank-line words", () => {
		expect(nameProblem("Card", words)).toBe("boilerplate only");
		expect(nameProblem(`card ${last4}`, words)).toBe("boilerplate only");
		expect(nameProblem("Transfer", words)).toBe("boilerplate only");
		expect(nameProblem("Purchase authorized on", words)).toBe("boilerplate only");
		expect(nameProblem("vcx", words)).toBe("boilerplate only");
		expect(nameProblem("vcardco", words)).toBe("boilerplate only");
		expect(nameProblem("Card", { ...words, cardWord: "Plastic" })).toBeUndefined();
	});

	it('keeps "A&W" and "A&P" as names: a letter beside a lone letter is a name', () => {
		expect(nameProblem("A&W", words)).toBeUndefined();
		expect(nameProblem("A&P", words)).toBeUndefined();
		expect(nameProblem("a", words)).toBe("one letter");
	});

	it("lets real names through, including ones with a joining word or short parts", () => {
		expect(nameProblem("Graveside", words)).toBeUndefined();
		expect(nameProblem("H&M", words)).toBeUndefined();
		expect(nameProblem("Hemlock & Co.", words)).toBeUndefined();
		expect(nameProblem("7-Eleven", words)).toBeUndefined();
		expect(nameProblem("Card Crypt", words)).toBeUndefined();
		expect(nameProblem("ab", words)).toBeUndefined();
	});
});

describe("fallbackNoteWords", () => {
	it("keeps the words of 2+ characters when they hold a real word", () => {
		expect(fallbackNoteWords("Hemlock & Co x", words)).toEqual(["hemlock", "and", "co"]);
	});

	it("uses every word when the 2+ character words are only joining or boilerplate words", () => {
		expect(fallbackNoteWords("H&M", words)).toEqual(["h", "and", "m"]);
		expect(fallbackNoteWords("Card H&M", words)).toEqual(["card", "h", "and", "m"]);
	});

	it('reads "A&W" by all its words', () => {
		expect(fallbackNoteWords("A&W", words)).toEqual(["a", "and", "w"]);
	});

	it("is undefined for a name that can't name a merchant", () => {
		expect(fallbackNoteWords("&", words)).toBeUndefined();
		expect(fallbackNoteWords("Card", words)).toBeUndefined();
		expect(fallbackNoteWords("", words)).toBeUndefined();
		expect(fallbackNoteWords("x", words)).toBeUndefined();
	});
});

describe("canonicalKey and sameCanonical", () => {
	it("ignore case, punctuation and spaces", () => {
		expect(canonicalKey("Hemlock & Co.")).toBe("hemlockandco");
		expect(sameCanonical("Hemlock & Co.", "HEMLOCK and co")).toBe(true);
		expect(sameCanonical("Hemlock & Co.", "Hemlock Grocer")).toBe(false);
	});

	it("is undefined when either side is missing or blank", () => {
		expect(sameCanonical(undefined, "x y")).toBeUndefined();
		expect(sameCanonical("x y", undefined)).toBeUndefined();
		expect(sameCanonical("", "x y")).toBeUndefined();
		expect(sameCanonical("x y", "...")).toBeUndefined();
	});
});

describe("resolveMerchant", () => {
	it("resolves a note by its alias, ignoring case and punctuation", () => {
		expect(resolve("graveside")).toMatchObject({
			resolved: true,
			canonical: "Graveside Grocer",
			source: "alias",
		});
		expect(resolve("HEMLOCK & CO.")).toMatchObject({ resolved: true, canonical: "Hemlock & Co." });
		expect(resolve("hemlock and co")).toMatchObject({ resolved: true, canonical: "Hemlock & Co." });
	});

	it("resolves a debit-card line by its merchant part, the longest alias first", () => {
		expect(resolve(line("Graveside Fuel 0012"))).toMatchObject({
			resolved: true,
			canonical: "Graveside Fuel",
			name: "Graveside Fuel 0012",
		});
		expect(resolve(line("Graveside 0012"))).toMatchObject({ resolved: true, canonical: "Graveside Grocer" });
	});

	it("resolves a virtual-card line, the bank cutting its last word short", () => {
		expect(resolve("VCX Gravesi VCARDCO 5551")).toMatchObject({
			resolved: true,
			canonical: "Graveside Grocer",
		});
	});

	it("resolves a money movement row by direction, and a movement's own name", () => {
		expect(resolve("to trust for a hobby", -2_000)).toMatchObject({
			resolved: true,
			source: "movement",
			canonical: "hobby transfer",
			movement: "hobby transfer",
		});
		expect(resolve("to trust for a hobby", 2_000)).toMatchObject({ resolved: false });
		expect(resolve("Mortgage Borrow", 500)).toMatchObject({ resolved: true, canonical: "mortgage borrow" });
		expect(resolve("savings in", 500)).toMatchObject({
			resolved: true,
			canonical: "savings in",
			source: "movement",
		});
		expect(resolve("borrowed from the mortgage", 500)).toMatchObject({ resolved: false });
	});

	it("resolves transfer lines by their account when accounts are given", () => {
		const savings = resolve("Online transfer to Vault Savings xxxxxx7702", -1_000);
		expect(savings).toMatchObject({ resolved: true, canonical: "savings out", source: "movement" });
		expect(resolve("Online transfer from Vault xxxxxx9903 Mortgage", 1_000)).toMatchObject({
			resolved: true,
			canonical: "mortgage borrow",
		});
		expect(resolve("Online transfer to trust Mortgage", -1_000)).toMatchObject({
			resolved: true,
			canonical: "set-aside",
			source: "movement",
		});
		const bare = resolveMerchant("Online transfer to Vault Savings xxxxxx7702", aliases, movements, {
			words,
			amountCents: -1_000,
		});
		expect(bare.resolved).toBe(false);
	});

	it("resolves a mortgage set-aside note", () => {
		expect(resolve("mortgage set aside", -5_000)).toMatchObject({ resolved: true, canonical: "set-aside" });
		expect(resolve("mortgage set aside", 5_000)).toMatchObject({ resolved: false });
		const noWords = resolveMerchant("mortgage set aside", aliases, movements, { words, amountCents: -5_000 });
		expect(noWords.resolved).toBe(false);
	});

	it("doesn't guess between aliases for different merchants that tie", () => {
		const tie: AliasRow[] = [
			{ match: "Hemlock", merchant: "Hemlock Hardware" },
			{ match: "Company", merchant: "The Company Store" },
		];
		expect(resolve("Hemlock Company", -100, tie)).toEqual({
			resolved: false,
			reason: "ambiguous-alias",
			name: "Hemlock Company",
			candidates: ["Hemlock Hardware", "The Company Store"],
		});
	});

	it("is fine with a tie between aliases for the same merchant", () => {
		const same: AliasRow[] = [
			{ match: "Hemlock", merchant: "Hemlock & Co." },
			{ match: "Company", merchant: "hemlock and co" },
		];
		expect(resolve("Hemlock Company", -100, same)).toMatchObject({
			resolved: true,
			canonical: "Hemlock & Co.",
		});
	});

	it("doesn't resolve to a canonical merchant that is itself suspect", () => {
		const bad: AliasRow[] = [
			{ match: "Gloomsville Deli", merchant: "and" },
			{ match: "Crypt Card", merchant: "Card" },
			{ match: "Stray", merchant: "" },
			{ match: "Tiny", merchant: "x" },
		];
		expect(resolve("Gloomsville Deli", -100, bad)).toEqual({
			resolved: false,
			reason: "suspect-name",
			name: "Gloomsville Deli",
			problem: "joining words only",
			resolvedTo: "and",
		});
		expect(resolve("Crypt Card", -100, bad)).toMatchObject({ reason: "boilerplate", resolvedTo: "Card" });
		expect(resolve("Stray", -100, bad)).toMatchObject({ reason: "suspect-name", problem: "empty" });
		expect(resolve("Tiny", -100, bad)).toMatchObject({ reason: "suspect-name", problem: "one letter" });
	});

	it("gives each unresolved name its reason", () => {
		expect(resolve("Ravens Roost")).toEqual({ resolved: false, reason: "no-match", name: "Ravens Roost" });
		expect(resolve("H&M")).toEqual({ resolved: false, reason: "no-match", name: "H&M" });
		expect(resolve("&")).toEqual({
			resolved: false,
			reason: "suspect-name",
			name: "&",
			problem: "joining words only",
		});
		expect(resolve("Card")).toEqual({
			resolved: false,
			reason: "boilerplate",
			name: "Card",
			problem: "boilerplate only",
		});
		expect(resolve("   ")).toMatchObject({ reason: "suspect-name", problem: "empty" });
		expect(resolve("q")).toMatchObject({ reason: "suspect-name", problem: "one letter" });
		expect(resolve(last4)).toMatchObject({ reason: "suspect-name", problem: "digits only" });
	});

	it("names an unresolved card line by its merchant part", () => {
		expect(resolve(line("Ravens Roost Gloomsville"))).toMatchObject({
			resolved: false,
			reason: "no-match",
			name: "Ravens Roost Gloomsville",
		});
	});

	it("reads an amount of 0 as no movement", () => {
		expect(resolve("to trust", 0)).toMatchObject({ resolved: false });
	});
});

describe("resolveMerchant: names with a lone letter", () => {
	const rows: AliasRow[] = [{ match: "A&W", merchant: "A&W" }];
	it("resolves an alias for A&W to itself, from a note and from a card line", () => {
		expect(resolve("A&W", -100, rows)).toMatchObject({ resolved: true, canonical: "A&W", source: "alias" });
		expect(resolve(line("A&W Gloomsville"), -100, rows)).toMatchObject({ resolved: true, canonical: "A&W" });
	});
	it("lists an A&P note as no-match until mapped", () => {
		expect(resolve("A&P", -100, rows)).toEqual({ resolved: false, reason: "no-match", name: "A&P" });
	});
});

describe("canonicalOf", () => {
	it("is the canonical name of a resolution, or undefined", () => {
		expect(canonicalOf(resolve("Graveside"))).toBe("Graveside Grocer");
		expect(canonicalOf(resolve("Ravens Roost"))).toBeUndefined();
	});
});

describe("matchLine: tied aliases with spellings of one merchant", () => {
	const rows: AliasRow[] = [
		{ match: "Moon Mart", merchant: "Moon Mart" },
		{ match: "Mart Moon", merchant: "Moonmart" },
	];
	it('is not tied when the merchants differ only in spaces ("Moon Mart" = "Moonmart")', () => {
		const text = "Moon Mart Mart Moon";
		expect(matchLine("Moon Mart", -100, rows.slice(0, 1), [], words)).not.toHaveProperty("tied");
		expect(matchLine(text, -100, rows, [], words)).not.toHaveProperty("tied");
		expect(resolve(text, -100, rows)).toMatchObject({ resolved: true, canonical: "Moon Mart" });
	});
});

describe("matchLine: tied aliases", () => {
	const tie: AliasRow[] = [
		{ match: "Hemlock", merchant: "Hemlock Hardware" },
		{ match: "Company", merchant: "The Company Store" },
	];
	it("reports every row tied for the longest Match when they are for different merchants", () => {
		const r = matchLine("Hemlock Company", -100, tie, [], words);
		expect(r).toMatchObject({ kind: "merchant", merchant: "Hemlock Hardware", tied: tie });
	});
	it("reports nothing for a plain longest match", () => {
		const r = matchLine("Graveside Fuel", -100, aliases, [], words);
		expect(r).not.toHaveProperty("tied");
	});
});

describe("canonicalizeAll", () => {
	const bankLines = [
		{ id: "b1", amountCents: -800, description: line("Graveside 0012") },
		{ id: "b2", amountCents: -900, description: line("Ravens Roost Gloomsville") },
		{ id: "b3", amountCents: -950, description: line("Ravens Roost Gloomsville") },
		{
			id: "b4",
			amountCents: -100,
			description: `Online ${["77", "12"].join("")} withdrawal Gloomsville Branch`,
		},
		{
			id: "b5",
			amountCents: -200,
			description: `Online ${["88", "90"].join("")} withdrawal Gloomsville Branch`,
		},
	];
	const entries = [
		{ id: "e1", amountCents: -800, note: "Graveside #groceries" },
		{ id: "e2", amountCents: -900, note: "ravens roost gloomsville #shopping" },
		{ id: "e3", amountCents: -300, note: "&" },
		{ id: "e4", amountCents: -400, note: "Card" },
		{ id: "e5", amountCents: -500, note: "#shopping" },
		{ id: "e6", amountCents: -600, note: "Hemlock & Co" },
	];
	const result = canonicalizeAll(bankLines, entries, aliases, movements, base);

	it("resolves each item and keeps its id", () => {
		expect(result.bank.map((b) => [b.id, canonicalOf(b.resolution)])).toEqual([
			["b1", "Graveside Grocer"],
			["b2", undefined],
			["b3", undefined],
			["b4", undefined],
			["b5", undefined],
		]);
		expect(result.entries.map((e) => [e.id, canonicalOf(e.resolution)])).toEqual([
			["e1", "Graveside Grocer"],
			["e2", undefined],
			["e3", undefined],
			["e4", undefined],
			["e5", undefined],
			["e6", "Hemlock & Co."],
		]);
	});

	it("lists each distinct name once, a note and a bank line with the same name together, most used first", () => {
		expect(result.cleanupList).toEqual([
			{
				key: "ravens roost gloomsville",
				name: "Ravens Roost Gloomsville",
				reason: "no-match",
				bankLineIds: ["b2", "b3"],
				entryIds: ["e2"],
				count: 3,
			},
			{
				key: "online withdrawal gloomsville",
				name: `Online ${["77", "12"].join("")} withdrawal Gloomsville Branch`,
				reason: "no-match",
				bankLineIds: ["b4", "b5"],
				entryIds: [],
				count: 2,
			},
			{
				key: "and",
				name: "&",
				reason: "suspect-name",
				problem: "joining words only",
				bankLineIds: [],
				entryIds: ["e3"],
				count: 1,
			},
			{
				key: "card",
				name: "Card",
				reason: "boilerplate",
				problem: "boilerplate only",
				bankLineIds: [],
				entryIds: ["e4"],
				count: 1,
			},
		]);
	});

	it("carries a suspect canonical merchant and tied candidates onto the list", () => {
		const rows: AliasRow[] = [
			{ match: "Gloomsville Deli", merchant: "and" },
			{ match: "Hemlock", merchant: "Hemlock Hardware" },
			{ match: "Company", merchant: "The Company Store" },
		];
		const r = canonicalizeAll(
			[],
			[
				{ id: "e1", amountCents: -100, note: "Gloomsville Deli" },
				{ id: "e2", amountCents: -100, note: "Hemlock Company" },
			],
			rows,
			[],
			base,
		);
		expect(r.cleanupList).toMatchObject([
			{ reason: "suspect-name", resolvedTo: "and", entryIds: ["e1"] },
			{ reason: "ambiguous-alias", candidates: ["Hemlock Hardware", "The Company Store"], entryIds: ["e2"] },
		]);
	});

	it("is empty when everything resolves", () => {
		const r = canonicalizeAll(
			[{ id: "b1", amountCents: -800, description: line("Graveside") }],
			[{ id: "e1", amountCents: -800, note: "Graveside" }],
			aliases,
			movements,
			base,
		);
		expect(r.cleanupList).toEqual([]);
	});

	it("reads a note's amount for its direction", () => {
		const r = canonicalizeAll(
			[],
			[{ id: "e1", amountCents: 500, note: "to trust" }],
			aliases,
			movements,
			base,
		);
		expect(r.cleanupList).toMatchObject([{ entryIds: ["e1"] }]);
	});

	it("withCanonical drops a canonical name an item had when it no longer resolves", () => {
		const stale = [
			{ id: "b2", amountCents: -900, description: "x", canonical: "Old Name" },
			{ id: "b1", amountCents: -800, description: "y", canonical: "Old Name" },
			{ id: "b9", amountCents: -800, description: "z", canonical: "Kept" },
			{ id: "b8", amountCents: -800, description: "w" },
		];
		const items = withCanonical(stale, result.bank);
		expect(items).toEqual([
			{ id: "b2", amountCents: -900, description: "x" },
			{ id: "b1", amountCents: -800, description: "y", canonical: "Graveside Grocer" },
			{ id: "b9", amountCents: -800, description: "z" },
			{ id: "b8", amountCents: -800, description: "w" },
		]);
		expect(items.at(0)).not.toHaveProperty("canonical");
	});

	it("withCanonical sets the canonical name on resolved items only", () => {
		const items = withCanonical(bankLines, result.bank);
		expect(items.map((i) => i.canonical)).toEqual([
			"Graveside Grocer",
			undefined,
			undefined,
			undefined,
			undefined,
		]);
		expect(items.at(1)).toBe(bankLines.at(1));
		expect(items.at(0)).toEqual({ ...bankLines.at(0), canonical: "Graveside Grocer" });
		expect(withCanonical(entries, result.entries).at(5)).toMatchObject({
			id: "e6",
			canonical: "Hemlock & Co.",
		});
	});
});

describe("canonicalizeAll: grouping", () => {
	const run = (
		bankLines: { id: string; amountCents: number; description: string }[],
		notes: [string, string][],
		rows: AliasRow[] = aliases,
	) =>
		canonicalizeAll(
			bankLines,
			notes.map(([id, note]) => ({ id, amountCents: -100, note })),
			rows,
			movements,
			base,
		).cleanupList;

	it("keys a card line by its first three name words, a note by its whole name", () => {
		const list = run(
			[
				{ id: "b1", amountCents: -100, description: line("Ravens Roost Gloomsville Annex") },
				{ id: "b2", amountCents: -100, description: line("Ravens Roost Gloomsville Cellar") },
				{ id: "b3", amountCents: -100, description: line("Ravens Roost Dunwich") },
			],
			[
				["e1", "Ravens Roost Gloomsville Annex"],
				["e2", "Ravens Roost Gloomsville Crypt"],
			],
		);
		expect(list.map((g) => [g.key, g.bankLineIds, g.entryIds])).toEqual([
			["ravens roost gloomsville", ["b1", "b2"], []],
			["ravens roost dunwich", ["b3"], []],
			["ravens roost gloomsville annex", [], ["e1"]],
			["ravens roost gloomsville crypt", [], ["e2"]],
		]);
	});

	it("leaves a blank line and a note that was only tags off the list", () => {
		const list = run(
			[{ id: "b1", amountCents: -100, description: "  " }],
			[
				["e1", "#shopping"],
				["e2", ""],
			],
		);
		expect(list).toEqual([]);
	});

	it("keeps the digits in a note's name", () => {
		const list = run(
			[],
			[
				["e1", "Ravens 2 Roost"],
				["e2", "Ravens 3 Roost"],
			],
		);
		expect(list.map((g) => g.key)).toEqual(["ravens 2 roost", "ravens 3 roost"]);
	});

	it("groups a line that isn't a card line by its first three words without digits", () => {
		const list = run(
			[
				{
					id: "b1",
					amountCents: -100,
					description: `Online ${["77", "12"].join("")} withdrawal Gloomsville Branch`,
				},
				{
					id: "b2",
					amountCents: -100,
					description: `Online withdrawal ${["88", "90"].join("")} Gloomsville Annex`,
				},
			],
			[],
		);
		expect(list.map((g) => [g.key, g.bankLineIds])).toEqual([
			["online withdrawal gloomsville", ["b1", "b2"]],
		]);
	});

	it("keeps the same name apart when it is on the list for different reasons", () => {
		const rows: AliasRow[] = [...aliases, { match: "Roost Cellar", merchant: "and" }];
		const list = run(
			[{ id: "b1", amountCents: -100, description: "Ravens Roost Annex 55 Roost Cellar" }],
			[["e1", "Ravens Roost Annex"]],
			rows,
		);
		expect(list.map((g) => [g.reason, g.bankLineIds, g.entryIds])).toEqual([
			["suspect-name", ["b1"], []],
			["no-match", [], ["e1"]],
		]);
	});

	it("lists tied merchants once each", () => {
		const rows: AliasRow[] = [
			{ match: "Hemlock", merchant: "Hemlock Hardware" },
			{ match: "Company", merchant: "The Company Store" },
			{ match: "Cobwebs", merchant: "the company store" },
		];
		const list = run([], [["e1", "Hemlock Company Cobwebs"]], rows);
		expect(list.map((g) => g.candidates)).toEqual([["Hemlock Hardware", "The Company Store"]]);
	});

	it("lets a debit line's merchant part be cut short at its end, as matchLine reads it", () => {
		expect(resolve(line("Gravesi"))).toMatchObject({ resolved: true, canonical: "Graveside Grocer" });
		expect(resolve("Gravesi")).toMatchObject({ resolved: false });
	});
});

describe("golden: the three known gaps", () => {
	const none: AliasRow[] = [];
	const ctx: MatchContext = { aliases: [], movements, words, accounts, mortgageWords: ["mortgage"] };
	const window = { from: d("2026-12-01"), to: d("2026-12-10"), today: d("2026-12-10") };
	const bank = (id: string, cents: number, description: string, posted: string): BankItem => ({
		id,
		amountCents: cents,
		description,
		pending: false,
		posted: d(posted),
	});
	const entry = (id: string, date: string, cents: number, note: string): ReconcileEntry => ({
		id,
		date: d(date),
		amountCents: cents,
		note,
		status: "charged",
		source: "typed",
		confirmed: false,
	});
	/** What a run does: resolve names, carry them on the items, match. */
	const run = (
		rows: readonly AliasRow[],
		bankItems: readonly BankItem[],
		entries: readonly ReconcileEntry[],
	) => {
		const c = { ...ctx, aliases: rows };
		const named = canonicalizeAll(bankItems, entries, rows, movements, base);
		const items = withCanonical(bankItems, named.bank);
		const record = withCanonical(entries, named.entries);
		const match = reconcileMatch(items, record, window, c);
		return { named, match, plan: reconcilePlan(items, match, window, c, ["payroll"]) };
	};
	const ids = (pairs: readonly { bank: BankItem; entry: ReconcileEntry }[]) =>
		pairs.map((p) => [p.bank.id, p.entry.id]);

	describe("1. a name cut short mid-line", () => {
		const cutLine = line("Hemlock & Comp Gloomsville");
		// The admin's cleanup: one alias per spelling, both for the same merchant.
		const cleaned: AliasRow[] = [
			{ match: "Hemlock & Comp", merchant: "Hemlock & Co." },
			{ match: "Hemlock & Company", merchant: "Hemlock & Co." },
		];

		it("is on the cleanup list, once, before anyone maps it", () => {
			const { named } = run(
				[],
				[bank("b1", -4_200, cutLine, "2026-12-03")],
				[entry("e1", "2026-12-02", -4_200, "Hemlock & Company")],
			);
			expect(named.cleanupList.map((g) => [g.reason, g.name])).toEqual([
				["no-match", "Hemlock & Comp Gloomsville"],
				["no-match", "Hemlock & Company"],
			]);
		});

		it("pairs by name at the same amount: exact, not amount-only", () => {
			const { named, match, plan } = run(
				cleaned,
				[bank("b1", -4_200, cutLine, "2026-12-03")],
				[entry("e1", "2026-12-02", -4_200, "Hemlock & Company")],
			);
			expect(named.cleanupList).toEqual([]);
			expect(match.matched).toMatchObject([{ how: "exact", bank: { id: "b1" }, entry: { id: "e1" } }]);
			expect(plan.adds).toEqual([]);
		});

		it("pairs by name at another amount: amount differs, not missing + extra, so nothing is added twice", () => {
			const { match, plan } = run(
				cleaned,
				[bank("b1", -4_450, cutLine, "2026-12-03")],
				[entry("e1", "2026-12-02", -4_200, "Hemlock & Company")],
			);
			expect(ids(match.amountDiffers)).toEqual([["b1", "e1"]]);
			expect(match.missing).toEqual([]);
			expect(match.extra).toEqual([]);
			expect(plan.adds).toEqual([]);
		});

		it("without the cleanup, another amount stays missing + extra (and would be added): the gap the list is for", () => {
			const { match, plan } = run(
				[],
				[bank("b1", -4_450, cutLine, "2026-12-03")],
				[entry("e1", "2026-12-02", -4_200, "Hemlock & Company")],
			);
			expect(match.amountDiffers).toEqual([]);
			expect(match.missing.map((b) => b.id)).toEqual(["b1"]);
			expect(plan.adds).toHaveLength(1);
		});
	});

	describe('2. an "&" note', () => {
		const andLine = line("Tom & Jerry Gloomsville");
		const hmLine = line("H&M Gloomsville");

		it('never pairs an "H&M" note with another "&" line, resolved or not', () => {
			for (const rows of [none, [{ match: "Tom & Jerry", merchant: "Tomb & Jar" }]]) {
				const { match } = run(
					rows,
					[bank("b1", -2_500, andLine, "2026-12-03")],
					[entry("e1", "2026-12-03", -2_000, "H&M #shopping")],
				);
				expect(match.amountDiffers).toEqual([]);
				expect(match.missing.map((b) => b.id)).toEqual(["b1"]);
				expect(match.extra.map((e) => e.id)).toEqual(["e1"]);
			}
		});

		it('never pairs a lone "&" or "and" note with an "&" line', () => {
			for (const note of ["&", "and", "And &"]) {
				const { match } = run(
					[],
					[bank("b1", -2_500, andLine, "2026-12-03")],
					[entry("e1", "2026-12-03", -2_000, note)],
				);
				expect(match.amountDiffers).toEqual([]);
			}
		});

		it("still pairs it with its own line, mapped or not", () => {
			for (const rows of [none, [{ match: "H&M", merchant: "Haunt & Mirth" }]]) {
				const { match } = run(
					rows,
					[bank("b1", -2_500, hmLine, "2026-12-03")],
					[entry("e1", "2026-12-03", -2_000, "H&M #shopping")],
				);
				expect(ids(match.amountDiffers)).toEqual([["b1", "e1"]]);
			}
		});

		it('keeps two different "&" merchants apart once both are mapped', () => {
			const rows: AliasRow[] = [
				{ match: "H&M", merchant: "Haunt & Mirth" },
				{ match: "Tom & Jerry", merchant: "Tomb & Jar" },
			];
			const { match } = run(
				rows,
				[bank("b1", -2_500, andLine, "2026-12-03"), bank("b2", -2_500, hmLine, "2026-12-03")],
				[entry("e1", "2026-12-03", -2_000, "H&M")],
			);
			expect(ids(match.amountDiffers)).toEqual([["b2", "e1"]]);
			expect(match.missing.map((b) => b.id)).toEqual(["b1"]);
		});
	});

	describe('3. a note of just "Card"', () => {
		it("never pairs with a same-sign card line at another amount", () => {
			for (const rows of [none, [{ match: "Graveside", merchant: "Graveside Grocer" }]]) {
				const { match, named } = run(
					rows,
					[bank("b1", -3_100, line("Graveside Gloomsville"), "2026-12-03")],
					[entry("e1", "2026-12-03", -3_000, "Card")],
				);
				expect(match.amountDiffers).toEqual([]);
				expect(match.missing.map((b) => b.id)).toEqual(["b1"]);
				expect(match.extra.map((e) => e.id)).toEqual(["e1"]);
				expect(named.cleanupList.map((g) => [g.reason, g.entryIds])).toContainEqual(["boilerplate", ["e1"]]);
			}
		});

		it("is not exact either, at the same amount (amount only, as for any note)", () => {
			const { match } = run(
				[],
				[bank("b1", -3_000, line("Graveside Gloomsville"), "2026-12-03")],
				[entry("e1", "2026-12-03", -3_000, "Card")],
			);
			expect(match.matched).toMatchObject([{ how: "amount" }]);
		});
	});

	it("an alias that makes a suspect note real lets it pair by name", () => {
		const rows: AliasRow[] = [{ match: "Card", merchant: "Crypt Card Services" }];
		const { match } = run(
			[{ match: "Crypt Card", merchant: "Crypt Card Services" }, ...rows],
			[bank("b1", -3_100, line("Crypt Card Gloomsville"), "2026-12-03")],
			[entry("e1", "2026-12-03", -3_000, "Card")],
		);
		expect(ids(match.amountDiffers)).toEqual([["b1", "e1"]]);
	});
});

describe("reconcileMatch with canonical names", () => {
	const ctx: MatchContext = { aliases, movements, words, accounts, mortgageWords: ["mortgage"] };
	const window = { from: d("2026-12-01"), to: d("2026-12-10"), today: d("2026-12-10") };
	const item = (id: string, cents: number, description: string, canonical?: string): BankItem => ({
		id,
		amountCents: cents,
		description,
		pending: false,
		posted: d("2026-12-03"),
		...(canonical === undefined ? {} : { canonical }),
	});
	const note = (id: string, cents: number, text: string, canonical?: string): ReconcileEntry => ({
		id,
		date: d("2026-12-03"),
		amountCents: cents,
		note: text,
		status: "charged",
		source: "typed",
		confirmed: false,
		...(canonical === undefined ? {} : { canonical }),
	});

	it("both canonical and equal: the same merchant, whatever the words", () => {
		const r = reconcileMatch(
			[item("b1", -1_000, "Zzz Qqq", "Hemlock & Co.")],
			[note("e1", -900, "Other Words", "hemlock and co")],
			window,
			ctx,
		);
		expect(r.amountDiffers).toHaveLength(1);
	});

	it("both canonical and different: not the same merchant, even when the words match", () => {
		const r = reconcileMatch(
			[item("b1", -1_000, line("Graveside Gloomsville"), "Graveside Grocer")],
			[note("e1", -900, "Graveside", "Graveside Fuel")],
			window,
			ctx,
		);
		expect(r.amountDiffers).toEqual([]);
		expect(r.missing).toHaveLength(1);
		expect(r.extra).toHaveLength(1);
	});

	it("one side canonical: the old way, by words", () => {
		const r = reconcileMatch(
			[item("b1", -1_000, line("Graveside Gloomsville"), "Graveside Grocer")],
			[note("e1", -900, "Graveside")],
			window,
			ctx,
		);
		expect(r.amountDiffers).toHaveLength(1);
		const none = reconcileMatch(
			[item("b1", -1_000, line("Graveside Gloomsville"))],
			[note("e1", -900, "Ravens", "Ravens Roost")],
			window,
			ctx,
		);
		expect(none.amountDiffers).toEqual([]);
	});

	it("a blank canonical name counts as missing", () => {
		const r = reconcileMatch(
			[item("b1", -1_000, line("Graveside Gloomsville"), "")],
			[note("e1", -900, "Graveside", "Ravens Roost")],
			window,
			ctx,
		);
		expect(r.amountDiffers).toHaveLength(1);
	});

	it('pairs an "A&W" note with its own line by words, and not with another "&" line', () => {
		const own = reconcileMatch(
			[item("b1", -1_000, line("A&W Restaurant Gloomsville"))],
			[note("e1", -900, "A&W")],
			window,
			ctx,
		);
		expect(own.amountDiffers).toHaveLength(1);
		const other = reconcileMatch(
			[item("b1", -1_000, line("Tom & Jerry Gloomsville"))],
			[note("e1", -900, "A&W")],
			window,
			ctx,
		);
		expect(other.amountDiffers).toEqual([]);
	});

	it("a note the tables name still pairs by its name, whatever the bank's own words in it", () => {
		const table = {
			...ctx,
			movements: [...movements, { match: "transfer", moneyOut: "savings out" } as const],
		};
		const l = [item("b1", -3_000, "Online transfer to somewhere")];
		const r = reconcileMatch(l, [note("e1", -2_500, "Transfer")], window, table);
		expect(r.amountDiffers).toHaveLength(1);
		const plain = reconcileMatch(l, [note("e1", -2_500, "Transfer")], window, ctx);
		expect(plain.amountDiffers).toEqual([]);
		const other = reconcileMatch(
			[item("b1", -3_000, "Coffee beans")],
			[note("e1", -2_500, "Transfer")],
			window,
			table,
		);
		expect(other.amountDiffers).toEqual([]);
	});

	it("a useless note name never pairs with a line of the same name either", () => {
		const r = reconcileMatch([item("b1", -3_000, "Card")], [note("e1", -2_500, "Card")], window, ctx);
		expect(r.amountDiffers).toEqual([]);
	});
});
