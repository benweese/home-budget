/**
 * Reconcile reads the Money movements table: every word that means a movement is a table row, code holds only the
 * fixed kinds. The table below is the whole built-in rule set as rows (fictional words), so each kind is proven from
 * rows alone. See MR-134.
 */
import { describe, expect, it } from "vitest";
import {
	MOVEMENT_KINDS,
	canonicalizeAll,
	canonicalOf,
	entryMovement,
	matchLine,
	mortgageNoteKind,
	movementFor,
	movementName,
	movementRowProblems,
	pullReconcile,
	reconcileNote,
	resolveMerchant,
	parseIsoDate,
	type AliasRow,
	type BankItem,
	type BankLineWords,
	type MovementKind,
	type MovementRow,
	type ReconcileEntry,
	type RecordEntry,
} from "../src/index.ts";

const words: BankLineWords = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ"],
	transferWords: ["transfer"],
};

/** Every built-in movement rule as table rows. A Match may be typed as a tag (`#cousin`) or as a plain word. */
const table: readonly MovementRow[] = [
	{ match: "borrow mortgage", moneyIn: "mortgage borrow" },
	{ match: "borrowed from mortgage", moneyIn: "mortgage borrow" },
	{ match: "to mortgage", moneyOut: "mortgage payback" },
	{ match: "trust", moneyIn: "trust return", moneyOut: "hobby transfer" },
	{ match: "to trust", moneyOut: "hobby transfer" },
	{ match: "from trust", moneyIn: "trust return" },
	{ match: "overdraft", moneyIn: "savings in" },
	{ match: "overdraft protection", moneyIn: "savings in", moneyOut: "savings out" },
	{ match: "savings top up", moneyIn: "savings in", moneyOut: "savings out" },
	{ match: "Fester loan", moneyIn: "family loan in", moneyOut: "family loan payback" },
	{ match: "#cousin", moneyOut: "family loan payback" },
	{ match: "Coffin Cash", moneyOut: "allowance", personId: "pugsley" },
];

const aliases: AliasRow[] = [
	{ match: "Venmo", merchant: "Venmo" },
	{ match: "to mortgage", merchant: "Mortgage escrow" },
	{ match: "Coffin Cash", merchant: "Coffin Cash shop" },
];

const read = (text: string, cents: number, rows: readonly MovementRow[] = table) =>
	matchLine(text, cents, aliases, rows, words);
const kindOf = (
	text: string,
	cents: number,
	rows: readonly MovementRow[] = table,
): MovementKind | undefined => {
	const r = read(text, cents, rows);
	return r.kind === "movement" ? r.movement : undefined;
};

describe("each built-in movement kind, from table rows alone", () => {
	const cases: readonly [MovementKind, string, number][] = [
		["mortgage borrow", "Transfer borrow mortgage", 15_000],
		["mortgage borrow", "Borrowed from mortgage", 15_000],
		["mortgage payback", "Transfer to mortgage", -15_000],
		["hobby transfer", "Partner to trust for trains", -4_000],
		["hobby transfer", "Trust", -4_000],
		["trust return", "From trust", 4_000],
		["trust return", "Trust", 4_000],
		["savings in", "Overdraft", 2_000],
		["savings in", "Overdraft protection", 2_000],
		["savings out", "Overdraft protection", -2_000],
		["savings in", "Savings top up", 2_000],
		["savings out", "Savings top up", -2_000],
		["family loan in", "Fester loan", 20_000],
		["family loan payback", "Fester loan", -20_000],
		["family loan payback", "Venmo - birthday #cousin", -2_000],
		["allowance", "Coffin Cash sent", -1_000],
	];
	it.each(cases)("%s: %s (%d cents)", (kind, text, cents) => {
		expect(kindOf(text, cents)).toBe(kind);
	});

	it("covers every kind the app has, so a new kind can't ship without a rule", () => {
		const have = new Set(cases.map(([kind]) => kind));
		expect(MOVEMENT_KINDS.filter((kind) => !have.has(kind))).toEqual([]);
	});

	it("is a clean table: no row has a problem", () => {
		expect([...movementRowProblems(table, ["pugsley"]).entries()]).toEqual([]);
	});
});

describe("the sign picks the kind", () => {
	it("a row with no kind for the direction is not a movement (a plain overdraft going out is a bank fee)", () => {
		expect(kindOf("Overdraft fee", -3_500)).toBeUndefined();
		expect(read("Overdraft fee", -3_500)).toMatchObject({ kind: "merchant" });
		expect(kindOf("Overdraft fee", 3_500)).toBe("savings in");
	});

	it("the same words go either way when the row has both", () => {
		expect(kindOf("Fester loan", 100)).toBe("family loan in");
		expect(kindOf("Fester loan", -100)).toBe("family loan payback");
	});

	it("a zero amount is nothing", () => {
		expect(movementFor("Fester loan", 0, table)).toBeUndefined();
	});

	it("the longest Match that has a kind for the direction wins", () => {
		// "trust" is the longest only where nothing longer has a kind for the direction.
		expect(kindOf("To trust", -100)).toBe("hobby transfer");
		expect(kindOf("To trust", 100)).toBe("trust return");
		expect(kindOf("Overdraft protection", -100)).toBe("savings out");
	});
});

describe("a money movement beats an alias", () => {
	it("a line that fits both is the movement, and the alias gets nothing", () => {
		const r = read("Online transfer to mortgage escrow", -72_500);
		expect(r).toMatchObject({ kind: "movement", movement: "mortgage payback" });
		const resolved = resolveMerchant("Online transfer to mortgage escrow", aliases, table, {
			amountCents: -72_500,
			words,
		});
		expect(resolved).toMatchObject({ resolved: true, source: "movement", canonical: "mortgage payback" });
	});

	it("the alias answers again when the movement has no kind for that direction", () => {
		const r = read("Online transfer to mortgage escrow", 72_500);
		expect(r).toMatchObject({ kind: "merchant", merchant: "Mortgage escrow" });
	});

	it("an alias still wins a line no movement row fits", () => {
		expect(read("Venmo payment", -500)).toMatchObject({ kind: "merchant", merchant: "Venmo" });
	});
});

describe("an allowance names its person", () => {
	it("money out only, and the row says who it is for", () => {
		const out = read("Coffin Cash sent", -1_000);
		expect(out).toMatchObject({ kind: "movement", movement: "allowance" });
		expect(out.kind === "movement" && out.row.personId).toBe("pugsley");
		expect(read("Coffin Cash refund", 1_000)).toMatchObject({
			kind: "merchant",
			merchant: "Coffin Cash shop",
		});
	});

	it("the row is a problem without a person, or for another kind with one", () => {
		const bad: MovementRow[] = [
			{ match: "Coffin Cash", moneyOut: "allowance" },
			{ match: "Fester loan", moneyOut: "family loan payback", personId: "pugsley" },
			{ match: "Gone kid", moneyOut: "allowance", personId: "nobody" },
		];
		const problems = movementRowProblems(bad, ["pugsley"]);
		expect(problems.get(0)).toEqual(["an allowance needs the person it's for"]);
		expect(problems.get(1)).toEqual(["only an allowance names a person"]);
		expect(problems.get(2)).toEqual(["an allowance needs the person it's for"]);
	});
});

describe("a #tag in a note is a word the table can match", () => {
	it("a Match typed as a tag matches the note's #tag as a whole word", () => {
		expect(kindOf("Venmo - birthday #cousin", -2_000)).toBe("family loan payback");
		expect(kindOf("Venmo - #Cousin", -2_000)).toBe("family loan payback");
		expect(kindOf("Venmo #cousin:20.00", -2_000)).toBe("family loan payback");
	});

	it("only a whole word: a longer tag or word is not it", () => {
		expect(kindOf("Venmo - #cousins", -2_000)).toBeUndefined();
		expect(kindOf("Venmo - cousin's gift", -2_000)).toBeUndefined();
	});

	it("is money out only here: the same tag on money in is not a payback", () => {
		expect(kindOf("Venmo - #cousin", 2_000)).toBeUndefined();
	});

	it("a plain-word Match reads the tag the same way, so the # is only for the person typing", () => {
		const plain: MovementRow[] = [{ match: "cousin", moneyOut: "family loan payback" }];
		expect(kindOf("Venmo - birthday #cousin", -2_000, plain)).toBe("family loan payback");
		expect(
			kindOf("Venmo - birthday #cousin", -2_000, [{ match: "#cousin", moneyOut: "family loan payback" }]),
		).toBe("family loan payback");
	});

	it("resolveMerchant reads the movement from the whole note while the merchant comes from the note without tags", () => {
		const stripped = "Venmo - birthday";
		const tagged = "Venmo - birthday #cousin";
		const without = resolveMerchant(stripped, aliases, table, { amountCents: -2_000, words });
		expect(without).toMatchObject({ resolved: true, source: "alias", canonical: "Venmo" });
		const withTags = resolveMerchant(stripped, aliases, table, { amountCents: -2_000, words, note: tagged });
		expect(withTags).toMatchObject({
			resolved: true,
			source: "movement",
			canonical: "family loan payback",
			movement: "family loan payback",
		});
		// Money in: the tag means nothing, so the merchant stands.
		const money = resolveMerchant(stripped, aliases, table, { amountCents: 2_000, words, note: tagged });
		expect(money).toMatchObject({ resolved: true, source: "alias", canonical: "Venmo" });
	});

	it("a note's name is the kind's words: a family loan payback reads as the kind (Family loan payback)", () => {
		expect(movementName("family loan payback")).toBe("Family loan payback");
		expect(movementName("savings in")).toBe("Savings in");
		const written = reconcileNote(
			{ id: "b", amountCents: -2_000, description: "Fester loan", pending: false },
			{ aliases, movements: table, words, accounts: [], mortgageWords: ["mortgage"] },
		);
		expect(written).toBe("Fester loan");
		// A Match typed as a tag would read back as an empty note, so the kind's name is written.
		const tagged = reconcileNote(
			{ id: "b2", amountCents: -2_000, description: "Memo #cousin", pending: false },
			{ aliases, movements: table, words, accounts: [], mortgageWords: ["mortgage"] },
		);
		expect(tagged).toBe("Family loan payback");
	});

	it("reconcile pairs notes without their tags, so a tag can't unpair a Venmo charge from its bank line", () => {
		const bank = [{ id: "b1", amountCents: -2_000, description: "Venmo payment" }];
		const notes = [{ id: "e1", amountCents: -2_000, note: "Venmo - birthday #cousin" }];
		const named = canonicalizeAll(bank, notes, aliases, table, { words });
		expect(named.bank.map((r) => canonicalOf(r.resolution))).toEqual(["Venmo"]);
		expect(named.entries.map((r) => canonicalOf(r.resolution))).toEqual(["Venmo"]);
	});
});

describe("an entry's movement", () => {
	const entry = (note: string, amountCents: number, movementKind?: MovementKind) => ({
		note,
		amountCents,
		...(movementKind === undefined ? {} : { movementKind }),
	});

	it("is the saved kind first, even when the words no longer say it", () => {
		expect(entryMovement(entry("Venmo - gift", -2_000, "savings out"), table)).toBe("savings out");
		expect(entryMovement(entry("Venmo - birthday #cousin", -2_000, "allowance"), table)).toBe("allowance");
	});

	it("else what the note says, tags included", () => {
		expect(entryMovement(entry("Venmo - birthday #cousin", -2_000), table)).toBe("family loan payback");
		expect(entryMovement(entry("Fester loan", 5_000), table)).toBe("family loan in");
	});

	it("else nothing: no table row fits, or the money goes the other way", () => {
		expect(entryMovement(entry("Venmo - birthday", -2_000), table)).toBeUndefined();
		expect(entryMovement(entry("Venmo - birthday #cousin", 2_000), table)).toBeUndefined();
	});
});

describe("with no rows nothing is a movement", () => {
	it("every line is read as a merchant, and the mortgage pot sees only set-asides", () => {
		for (const [text, cents] of [
			["Transfer borrow mortgage", 15_000],
			["Transfer to mortgage", -15_000],
			["Fester loan", -2_000],
			["Venmo #cousin", -2_000],
			["Coffin Cash", -1_000],
		] as const) {
			expect(movementFor(text, cents, [])).toBeUndefined();
			expect(matchLine(text, cents, [], [], words).kind).toBe("merchant");
		}
		expect(entryMovement(entry0("Fester loan", -2_000), [])).toBeUndefined();
		expect(mortgageNoteKind("to mortgage", -15_000, [], ["mortgage"])).toBe("set-aside");
		expect(mortgageNoteKind("borrow mortgage", 15_000, [], ["mortgage"])).toBeUndefined();
	});
});

function entry0(note: string, amountCents: number): { note: string; amountCents: number } {
	return { note, amountCents };
}

describe("editing the table changes what reconcile does with the same bank line", () => {
	const d = parseIsoDate;
	const today = d("2026-12-03");
	const bankItems: BankItem[] = [
		{
			id: "b-coffin",
			amountCents: -1_000,
			description: "Coffin Cash sent",
			pending: false,
			posted: d("2026-12-02"),
		},
		{
			id: "b-venmo",
			amountCents: -2_500,
			description: "Fester loan",
			pending: false,
			posted: d("2026-12-02"),
		},
	];
	const run = (movements: readonly MovementRow[]) =>
		pullReconcile({
			bankItems,
			entries: [],
			aliases,
			movements,
			words,
			accounts: [],
			cards: [],
			mortgageWords: ["mortgage"],
			paycheckWords: ["payroll"],
			virtualCardOwner: "gomez",
			today,
			windowFrom: d("2026-11-26"),
			rollState: new Map(),
			rollCapDays: 7,
		});
	const kinds = (movements: readonly MovementRow[]) =>
		run(movements).adds.map((a) => [a.bank.id, a.movementKind, a.merchant]);

	it("a row added, changed and removed moves the result with it", () => {
		expect(kinds([])).toEqual([
			["b-coffin", undefined, "Coffin Cash shop"],
			["b-venmo", undefined, undefined],
		]);
		expect(kinds(table)).toEqual([
			["b-coffin", "allowance", "allowance"],
			["b-venmo", "family loan payback", "family loan payback"],
		]);
		const edited = table.map((row) =>
			row.match === "Fester loan" ? { ...row, moneyOut: "savings out" as const } : row,
		);
		expect(kinds(edited)[1]).toEqual(["b-venmo", "savings out", "savings out"]);
		const archived = table.filter((row) => row.match !== "Coffin Cash");
		expect(kinds(archived)[0]).toEqual(["b-coffin", undefined, "Coffin Cash shop"]);
	});
});

describe("a second pull does not add what the first pull wrote (a Match with a tag)", () => {
	const d = parseIsoDate;
	const today = d("2026-12-03");
	const pull = (
		bankItems: readonly BankItem[],
		entries: readonly ReconcileEntry[],
		movements: readonly MovementRow[],
	) =>
		pullReconcile({
			bankItems,
			entries,
			aliases,
			movements,
			words,
			accounts: [],
			cards: [],
			mortgageWords: ["mortgage"],
			paycheckWords: ["payroll"],
			virtualCardOwner: "gomez",
			today,
			windowFrom: d("2026-11-26"),
			rollState: new Map(),
			rollCapDays: 7,
		});
	const line = (id: string, description: string): BankItem => ({
		id,
		amountCents: -2_000,
		description,
		pending: false,
		posted: d("2026-12-02"),
	});

	it.each([
		["only a tag", "#cousin", "Memo #cousin", "Family loan payback"],
		["words and a tag", "Cobweb #cousin", "Cobweb #cousin", "Cobweb #cousin"],
	])(
		"%s: the note written pairs with its bank line on the next run, so nothing is added twice",
		(_name, match, bankText, note) => {
			const rows: readonly MovementRow[] = [{ match, moneyOut: "family loan payback" }];
			const bank = [line("b1", bankText)];
			const first = pull(bank, [], rows);
			expect(first.adds).toHaveLength(1);
			const added = first.adds[0];
			if (added === undefined) throw new Error("no add");
			expect(added.note).toBe(note);
			expect(added.movementKind).toBe("family loan payback");
			const stored: ReconcileEntry = { id: "e1", note: added.note, ...added.entry };
			// The second pull: the same line, the entry now in the record. Nothing new, the entry is its pair.
			const second = pull(bank, [stored], rows);
			expect(second.adds).toEqual([]);
			expect(second.counts).toMatchObject({ missing: 0 });
			// Another line with the same words is a different charge: it is added, not swallowed.
			const third = pull([...bank, line("b2", bankText)], [stored], rows);
			expect(third.adds.map((a) => a.bank.id)).toEqual(["b2"]);
		},
	);

	it("a note of only tags is the kind's name, and a Match with words as well keeps its own words", () => {
		const context = { aliases, movements: table, words, accounts: [], mortgageWords: ["mortgage"] };
		expect(reconcileNote(line("t1", "Memo #cousin"), context)).toBe("Family loan payback");
		const mixed: readonly MovementRow[] = [{ match: "Cobweb #cousin", moneyOut: "family loan payback" }];
		expect(reconcileNote(line("t2", "Cobweb #cousin"), { ...context, movements: mixed })).toBe(
			"Cobweb #cousin",
		);
	});
});

describe("the record entries a table row makes", () => {
	it("a typed entry with a tag still pairs by its merchant, never by the tag", () => {
		const e: RecordEntry = {
			id: "e1",
			date: parseIsoDate("2026-12-02"),
			amountCents: -2_000,
			note: "Venmo - birthday #cousin",
		};
		const named = canonicalizeAll(
			[],
			[{ id: e.id, amountCents: e.amountCents, note: e.note }],
			aliases,
			table,
			{
				words,
			},
		);
		expect(named.entries.map((r) => canonicalOf(r.resolution))).toEqual(["Venmo"]);
	});
});
