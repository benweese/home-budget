import { describe, expect, it } from "vitest";
import {
	aliasCatches,
	aliasFormCheck,
	aliasesPage,
	CATCH_LIST_LIMIT,
	tryLine,
	type AliasFormInput,
	type AliasRecord,
	type AliasesSnapshot,
	type BankLineWords,
} from "../src/index.ts";

const words: BankLineWords = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ", "NY"],
	transferWords: ["transfer"],
};

const alias = (
	id: string,
	match: string,
	merchant: string,
	over: Partial<AliasRecord> = {},
): AliasRecord => ({
	id,
	match,
	merchant,
	notes: "",
	...over,
});

// The bank's reference is S and eight digits, built from parts so no long digit run sits in the source.
const REF = ["S", "0000", "1234"].join("");
const debit = (rest: string): string => `Purchase authorized on 12/01 ${rest} NJ ${REF} Card 1031`;

const snapshot = (over: Partial<AliasesSnapshot> = {}): AliasesSnapshot => ({
	aliases: [
		alias("a1", "Graveside", "Graveside Grocer", { envelopeId: "groceries" }),
		alias("a2", "Graveside Fuel", "Graveside Fuel"),
		alias("a3", "Ravens Roost", "The Raven's Roost", { envelopeId: "eatingout", owner: "household" }),
	],
	envelopes: [
		{ value: "groceries", label: "Groceries" },
		{ value: "eatingout", label: "Eating out" },
	],
	people: [
		{ value: "gomez", label: "Gomez" },
		{ value: "morticia", label: "Morticia" },
	],
	movements: [{ match: "to mortgage", moneyOut: "mortgage payback" }],
	words,
	lines: [
		{ text: debit("GRAVESIDE GROCER #12"), amountCents: -8_412 },
		{ text: debit("GRAVESIDE FUEL 0044"), amountCents: -3_875 },
		{ text: debit("RAVENS ROOST"), amountCents: -4_206 },
		{ text: debit("COBWEB BOX"), amountCents: -1_800 },
		{ text: "Online transfer to mortgage escrow", amountCents: -72_500 },
	],
	...over,
});

const form = (over: Partial<AliasFormInput> = {}): AliasFormInput => ({
	match: "Cobweb",
	merchant: "Cobweb Subscription Box",
	envelopeId: "",
	owner: "",
	cardPayment: false,
	notes: "",
	...over,
});

describe("aliasesPage", () => {
	it("lists every alias in Match order with its envelope and owner in words", () => {
		const page = aliasesPage(snapshot());
		expect(page.rows.map((r) => r.match)).toEqual(["Graveside", "Graveside Fuel", "Ravens Roost"]);
		expect(page.rows.map((r) => [r.envelopeLabel, r.ownerLabel])).toEqual([
			["Groceries", "Not set"],
			["No envelope", "Not set"],
			["Eating out", "Household"],
		]);
		expect(page.countText).toBe("3 aliases.");
		expect(page.problemText).toBe("");
		expect(page.empty).toBe(false);
	});

	it("says how many recent lines each alias wins: the longest Match takes a line", () => {
		const rows = aliasesPage(snapshot()).rows;
		// "Graveside" fits both Graveside lines, but "Graveside Fuel" is longer and keeps the fuel line.
		expect(rows.map((r) => r.catchesText)).toEqual([
			"Wins 1 of 5 recent lines.",
			"Wins 1 of 5 recent lines.",
			"Wins 1 of 5 recent lines.",
		]);
	});

	it("says so when an alias catches nothing, and when there are no lines to compare", () => {
		const none = aliasesPage(snapshot({ aliases: [alias("a9", "Zzyzx", "Zzyzx Springs")] })).rows;
		expect(none.at(0)?.catchesText).toBe("Catches none of the recent lines.");
		const noLines = aliasesPage(snapshot({ lines: [] })).rows;
		expect(noLines.at(0)?.catchesText).toBe("No recent lines to compare.");
	});

	it("uses the singular for one alias and the empty state for none", () => {
		expect(aliasesPage(snapshot({ aliases: [alias("a1", "Graveside", "Graveside Grocer")] })).countText).toBe(
			"1 alias.",
		);
		const empty = aliasesPage(snapshot({ aliases: [] }));
		expect(empty).toMatchObject({ countText: "No aliases yet.", empty: true, noneShown: false, rows: [] });
	});

	it("filters by the words typed in the Match, merchant or notes, ignoring case and punctuation", () => {
		const s = snapshot({
			aliases: [
				...snapshot().aliases,
				alias("a4", "Hemlock & Co", "Hemlock & Co.", { notes: "Garden things" }),
			],
		});
		expect(aliasesPage(s, "RAVEN").rows.map((r) => r.id)).toEqual(["a3"]);
		expect(aliasesPage(s, "hemlock and").rows.map((r) => r.id)).toEqual(["a4"]);
		expect(aliasesPage(s, "garden").rows.map((r) => r.id)).toEqual(["a4"]);
		// Every typed word has to be there.
		expect(aliasesPage(s, "garden fuel").rows).toEqual([]);
		const filtered = aliasesPage(s, "ravens");
		expect(filtered.countText).toBe("Showing 1 of 4.");
		expect(aliasesPage(s, "nothing like it")).toMatchObject({ noneShown: true, empty: false });
		// Blank or punctuation-only is no filter.
		expect(aliasesPage(s, " ?! ").rows).toHaveLength(4);
	});

	it("flags a duplicate Match, a missing envelope or owner, and words a money movement also uses", () => {
		const s = snapshot({
			aliases: [
				...snapshot().aliases,
				alias("a4", "ravens roost", "Raven Roost Diner"),
				alias("a5", "Cobweb", "Cobweb Box", { envelopeId: "trains", owner: "wednesday" }),
				alias("a6", "to mortgage", "Mortgage"),
			],
		});
		const page = aliasesPage(s);
		const byId = new Map(page.rows.map((r) => [r.id, r]));
		expect(byId.get("a4")?.problems).toEqual(['same words as "Ravens Roost"']);
		expect(byId.get("a5")?.problems).toEqual(["no such envelope", "no such owner"]);
		expect(byId.get("a5")?.envelopeLabel).toBe("An envelope that isn't offered here");
		expect(byId.get("a5")?.ownerLabel).toBe("Someone who isn't listed");
		expect(byId.get("a6")?.problems).toEqual([
			"A money movement uses the same words, so it wins for every line that fits both",
		]);
		expect(page.problemText).toBe("3 need fixing.");
		// A filter never hides the count of what needs fixing.
		expect(aliasesPage(s, "graveside").problemText).toBe("3 need fixing.");
		expect(aliasesPage(snapshot({ aliases: [alias("a1", "x y", "")] })).problemText).toBe("1 needs fixing.");
	});

	it("orders rows with the same words by id, and shows a card payment", () => {
		const s = snapshot({
			aliases: [
				alias("b2", "Crypt Card", "Crypt Card Two"),
				alias("b1", "crypt card", "Crypt Card", { cardPayment: true }),
			],
		});
		const rows = aliasesPage(s).rows;
		expect(rows.map((r) => [r.id, r.cardPayment])).toEqual([
			["b1", true],
			["b2", false],
		]);
	});

	it("leaves problem rows out of the counts of won lines", () => {
		// The duplicate would otherwise split "Ravens Roost" lines between two rows.
		const s = snapshot({
			aliases: [...snapshot().aliases, alias("a4", "ravens roost", "Raven Roost Diner")],
		});
		const rows = new Map(aliasesPage(s).rows.map((r) => [r.id, r.catchesText]));
		expect(rows.get("a3")).toBe("Wins 1 of 5 recent lines.");
		expect(rows.get("a4")).toBe("Catches none of the recent lines.");
	});

	it("offers none / not set first in each dropdown, the household and the people after", () => {
		const page = aliasesPage(snapshot());
		expect(page.envelopeChoices.map((c) => c.label)).toEqual(["No envelope", "Groceries", "Eating out"]);
		expect(page.ownerChoices.map((c) => c.label)).toEqual(["Not set", "Household", "Gomez", "Morticia"]);
		expect(page.envelopeChoices.at(0)?.value).toBe("");
	});
});

describe("aliasFormCheck", () => {
	it("passes a good form as the request, trimmed, with nothing for none / not set", () => {
		const check = aliasFormCheck(
			snapshot(),
			form({ match: "  Cobweb ", merchant: " Cobweb Box ", notes: " n " }),
		);
		expect(check).toEqual({
			ok: true,
			request: { match: "Cobweb", merchant: "Cobweb Box", cardPayment: false, notes: "n" },
			warnings: [],
		});
	});

	it("carries the envelope, owner, card payment and the row's id", () => {
		const check = aliasFormCheck(
			snapshot(),
			form({
				id: "a3",
				match: "Ravens Roost",
				envelopeId: "eatingout",
				owner: "household",
				cardPayment: true,
			}),
		);
		expect(check).toMatchObject({
			ok: true,
			request: { id: "a3", envelopeId: "eatingout", owner: "household", cardPayment: true },
		});
		const person = aliasFormCheck(snapshot(), form({ owner: "gomez" }));
		expect(person).toMatchObject({ ok: true, request: { owner: "gomez" } });
	});

	it("needs a Match and a merchant, each on its own field, and says which to fix first", () => {
		const check = aliasFormCheck(snapshot(), form({ match: " ", merchant: "" }));
		expect(check).toEqual({
			ok: false,
			errors: {
				match: "Enter the words the bank shows for this merchant.",
				merchant: "Enter the name to use for this merchant.",
			},
			first: "match",
		});
		const merchantOnly = aliasFormCheck(snapshot(), form({ merchant: "" }));
		expect(merchantOnly).toMatchObject({ ok: false, first: "merchant" });
	});

	it("refuses a Match that every line has or that is one letter", () => {
		expect(aliasFormCheck(snapshot(), form({ match: "Card" }))).toMatchObject({
			ok: false,
			errors: {
				match: "Those are the bank's own words, and every line has them. Add the merchant's name.",
			},
		});
		expect(aliasFormCheck(snapshot(), form({ match: "the & of" }))).toMatchObject({
			ok: false,
			errors: { match: "Those words are in too many lines. Add the merchant's name." },
		});
		expect(aliasFormCheck(snapshot(), form({ match: "x" }))).toMatchObject({
			ok: false,
			errors: { match: "One letter would catch almost every line. Enter more of the name." },
		});
	});

	it("takes a store number as a Match", () => {
		expect(aliasFormCheck(snapshot(), form({ match: "7712" })).ok).toBe(true);
	});

	it("refuses a useless merchant name in the words of what is wrong", () => {
		const merchantError = (merchant: string): string | undefined => {
			const check = aliasFormCheck(snapshot(), form({ merchant }));
			return check.ok ? undefined : check.errors.merchant;
		};
		expect(merchantError("1234")).toBe("A merchant name needs some letters.");
		expect(merchantError("and the")).toBe('A merchant name needs more than "and" or "the".');
		expect(merchantError("Card")).toBe("That is only the bank's own words. Enter the merchant's name.");
		expect(merchantError("Q")).toBe("A merchant name needs at least two letters.");
		expect(merchantError("H&M")).toBeUndefined();
	});

	it("refuses the same words as another row, but not as the row being edited", () => {
		const clash = aliasFormCheck(snapshot(), form({ match: "ravens   ROOST!" }));
		expect(clash).toEqual({
			ok: false,
			errors: {
				match: `"Ravens Roost" already has these words, and it gives The Raven's Roost. Change that one instead.`,
			},
			first: "match",
		});
		expect(aliasFormCheck(snapshot(), form({ id: "a3", match: "ravens roost" })).ok).toBe(true);
	});

	it("refuses an envelope or owner that isn't offered", () => {
		const check = aliasFormCheck(snapshot(), form({ envelopeId: "trains", owner: "wednesday" }));
		expect(check).toEqual({
			ok: false,
			errors: {
				envelope: "Pick one of the envelopes in the list.",
				owner: "Pick one of the people in the list.",
			},
			first: "envelope",
		});
		expect(aliasFormCheck(snapshot(), form({ owner: "wednesday" }))).toMatchObject({ first: "owner" });
		expect(aliasFormCheck(snapshot(), form({ owner: "household" })).ok).toBe(true);
	});

	it("holds the lengths at their limits", () => {
		const long = (n: number): string => "a".repeat(n);
		expect(aliasFormCheck(snapshot(), form({ match: long(80) })).ok).toBe(true);
		expect(aliasFormCheck(snapshot(), form({ match: long(81) }))).toMatchObject({
			errors: { match: "Keep the Match to 80 characters or fewer." },
		});
		expect(aliasFormCheck(snapshot(), form({ merchant: long(80) })).ok).toBe(true);
		expect(aliasFormCheck(snapshot(), form({ merchant: long(81) }))).toMatchObject({
			errors: { merchant: "Keep the name to 80 characters or fewer." },
		});
		expect(aliasFormCheck(snapshot(), form({ notes: long(200) })).ok).toBe(true);
		expect(aliasFormCheck(snapshot(), form({ notes: long(201) }))).toMatchObject({
			first: "notes",
			errors: { notes: "Keep the notes to 200 characters or fewer." },
		});
	});

	it("warns, without blocking, when a money movement uses the same words", () => {
		const check = aliasFormCheck(snapshot(), form({ match: "To Mortgage", merchant: "Mortgage" }));
		expect(check).toMatchObject({
			ok: true,
			warnings: ["A money movement uses these same words, so it wins for every line that fits both."],
		});
	});
});

describe("aliasCatches", () => {
	it("asks for words before it looks", () => {
		const report = aliasCatches(snapshot(), form({ match: "  " }));
		expect(report).toEqual({
			lines: [],
			caught: 0,
			wins: 0,
			changed: 0,
			summary: "Type the words to see which recent lines they catch.",
		});
	});

	it("lists the lines the words fit and says what each becomes, and what it is read as today", () => {
		const report = aliasCatches(snapshot(), form({ match: "Cobweb" }));
		expect(report.caught).toBe(1);
		expect(report.wins).toBe(1);
		expect(report.changed).toBe(1);
		expect(report.lines).toEqual([
			{
				text: debit("COBWEB BOX"),
				amountText: "−$18.00",
				amountCents: -1_800,
				outcome: "wins",
				outcomeText: "Becomes Cobweb Subscription Box.",
				changes: true,
				todayText: "COBWEB BOX",
			},
		]);
		expect(report.summary).toBe(
			"These words fit 1 of 5 recent lines; 1 would become Cobweb Subscription Box (1 read differently today).",
		);
	});

	it("says when a longer alias keeps the line", () => {
		const report = aliasCatches(
			snapshot(),
			form({ id: "a1", match: "Graveside", merchant: "Graveside Shop" }),
		);
		const byText = new Map(report.lines.map((l) => [l.text, l]));
		const fuel = byText.get(debit("GRAVESIDE FUEL 0044"));
		expect(fuel).toMatchObject({
			outcome: "other",
			outcomeText: "Another alias wins: Graveside Fuel.",
			changes: false,
		});
		expect(byText.get(debit("GRAVESIDE GROCER #12"))).toMatchObject({ outcome: "wins", changes: true });
		expect(report.wins).toBe(1);
		expect(report.caught).toBe(2);
	});

	it("reads an edit against the row it replaces, so renaming shows the lines that change", () => {
		const report = aliasCatches(
			snapshot(),
			form({ id: "a3", match: "Ravens Roost", merchant: "Raven Roost Diner" }),
		);
		expect(report.lines).toHaveLength(1);
		expect(report.lines.at(0)).toMatchObject({
			outcome: "wins",
			changes: true,
			todayText: "The Raven's Roost",
		});
		// An edit that changes nothing says so.
		const same = aliasCatches(
			snapshot(),
			form({ id: "a3", match: "Ravens Roost", merchant: "The Raven's Roost" }),
		);
		expect(same.changed).toBe(0);
		expect(same.summary).toBe("These words fit 1 of 5 recent lines; 1 would become The Raven's Roost.");
	});

	it("says when a money movement wins", () => {
		const report = aliasCatches(snapshot(), form({ match: "mortgage", merchant: "Mortgage Co" }));
		expect(report.lines.at(0)).toMatchObject({
			outcome: "movement",
			outcomeText: "A money movement wins: mortgage payback.",
			changes: false,
		});
		expect(report.wins).toBe(0);
	});

	it("says when two aliases for different merchants tie", () => {
		const report = aliasCatches(snapshot(), form({ match: "Graveside Fuel", merchant: "Graveside Gas" }));
		const fuel = report.lines.find((l) => l.text.includes("FUEL"));
		expect(fuel).toMatchObject({
			outcome: "tie",
			outcomeText: "Tied with another alias for a different merchant, so nothing is guessed.",
			todayText: "Graveside Fuel",
			changes: true,
		});
	});

	it("is happy with the same merchant under two rows, and counts it as the draft's", () => {
		const report = aliasCatches(snapshot(), form({ match: "Roost", merchant: "The Raven's Roost" }));
		expect(report.lines.at(0)).toMatchObject({ changes: false });
	});

	it("reads a pending or card line by its merchant part, as reconcile does", () => {
		const virtual = snapshot({ lines: [{ text: "VCX Cobweb Box VCARDCO 12345", amountCents: -999 }] });
		const report = aliasCatches(virtual, form({ match: "Cobweb Boxes" }));
		// The bank cut the last word short; three letters of it still count.
		expect(report.caught).toBe(1);
	});

	it("says when nothing fits, and when there are no lines at all", () => {
		expect(aliasCatches(snapshot(), form({ match: "Zzyzx" })).summary).toBe(
			"These words catch none of the 5 recent lines.",
		);
		expect(aliasCatches(snapshot({ lines: [] }), form()).summary).toBe(
			"There are no recent lines to compare.",
		);
		expect(
			aliasCatches(snapshot({ lines: [{ text: "x", amountCents: -1 }] }), form({ match: "q" })).summary,
		).toBe("These words catch none of the 1 recent line.");
	});

	it("leaves a problem row of the table out when it reads today's lines", () => {
		// A row with an unknown envelope is not used by reconcile, so it isn't "today's" answer either.
		const s = snapshot({
			aliases: [...snapshot().aliases, alias("a4", "Cobweb", "Wrong Name", { envelopeId: "gone" })],
		});
		const report = aliasCatches(s, form({ match: "Cobweb" }));
		expect(report.lines.at(0)?.todayText).toBe("COBWEB BOX");
	});

	it("shows the first CATCH_LIST_LIMIT lines and counts them all", () => {
		const lines = Array.from({ length: CATCH_LIST_LIMIT + 5 }, (_, i) => ({
			text: debit(`COBWEB ${String(i)}`),
			amountCents: -100,
		}));
		const report = aliasCatches(snapshot({ lines }), form({ match: "Cobweb" }));
		expect(CATCH_LIST_LIMIT).toBe(25);
		expect(report.lines).toHaveLength(25);
		expect(report.caught).toBe(CATCH_LIST_LIMIT + 5);
		expect(report.wins).toBe(CATCH_LIST_LIMIT + 5);
	});
});

describe("tryLine", () => {
	const text = (r: ReturnType<typeof tryLine>): string => r.text;

	it("asks for a line first", () => {
		expect(tryLine(snapshot(), { text: "  ", moneyIn: false })).toEqual({
			kind: "empty",
			text: "Paste a bank line to see what the aliases make of it.",
		});
	});

	it("names the alias that decides, with its envelope and owner", () => {
		const result = tryLine(snapshot(), { text: debit("RAVENS ROOST"), moneyIn: false });
		expect(result).toEqual({
			kind: "alias",
			text: `The Raven's Roost, from the alias "Ravens Roost".`,
			merchant: "The Raven's Roost",
			envelopeLabel: "Eating out",
			ownerLabel: "Household",
			cardPayment: false,
			aliasId: "a3",
		});
	});

	it("says what reconcile would call a line no alias fits", () => {
		expect(text(tryLine(snapshot(), { text: debit("COBWEB BOX"), moneyIn: false }))).toBe(
			'No alias fits. Reconcile would name it "COBWEB BOX".',
		);
	});

	it("reads a money movement by the direction of the money", () => {
		const out = tryLine(snapshot(), { text: "transfer to mortgage", moneyIn: false });
		expect(out).toMatchObject({ kind: "movement", movement: "mortgage payback" });
		expect(out.text).toBe("A money movement: mortgage payback.");
		// The same words coming in are no movement here (the row has only money out).
		expect(tryLine(snapshot(), { text: "transfer to mortgage", moneyIn: true }).kind).toBe("none");
	});

	it("says when two aliases tie and what to do", () => {
		// "Moon Mart" is the longest Match, so it wins outright; equal lengths for different merchants tie.
		const longest = snapshot({
			aliases: [
				alias("t1", "Moon Mart", "Moon Mart"),
				alias("t2", "Moon", "Moon Shop"),
				alias("t3", "Mart", "Mart Stop"),
			],
		});
		expect(tryLine(longest, { text: "Moon Mart", moneyIn: false })).toMatchObject({
			kind: "alias",
			merchant: "Moon Mart",
		});
		const equal = snapshot({ aliases: [alias("t4", "Moon", "Moon One"), alias("t5", "Mart", "Mart Two")] });
		expect(tryLine(equal, { text: "Moon Mart", moneyIn: false })).toEqual({
			kind: "tie",
			text: "Two aliases tie for different merchants (Moon One, Mart Two), so nothing is guessed. Make one Match longer.",
			candidates: ["Moon One", "Mart Two"],
		});
	});

	it("reports a card payment alias", () => {
		const s = snapshot({
			aliases: [alias("c1", "Crypt Card", "Crypt Card", { owner: "household", cardPayment: true })],
		});
		expect(tryLine(s, { text: "Crypt Card payment", moneyIn: false })).toMatchObject({
			kind: "alias",
			cardPayment: true,
			ownerLabel: "Household",
			envelopeLabel: "No envelope",
		});
	});
});

describe("one alias per place (MR-200)", () => {
	it("takes a Match of exactly 400 characters over several spellings, and refuses 401", () => {
		const spelling = (letter: string, n: number): string => letter.repeat(n);
		const spellings = [
			spelling("a", 80),
			spelling("b", 80),
			spelling("c", 80),
			spelling("d", 80),
			spelling("e", 68),
		];
		const match = spellings.join(" | ");
		expect(match.length).toBe(400);
		expect(aliasFormCheck(snapshot(), form({ match, merchant: "Many Spellings" })).ok).toBe(true);
		const over = aliasFormCheck(
			snapshot(),
			form({ match: `${match}x`.replace("eeee", "eeeex"), merchant: "Many Spellings" }),
		);
		expect(over.ok).toBe(false);
		if (!over.ok) expect(over.errors.match).toBe("Keep the Match to 400 characters in all.");
	});

	it("does not call two rows with no name one place", () => {
		const s = snapshot({
			aliases: [...snapshot().aliases, alias("b1", "Blank One", ""), alias("b2", "Blank Two", "")],
		});
		const rows = aliasesPage(s).rows.filter((r) => r.match.startsWith("Blank"));
		expect(rows).toHaveLength(2);
		for (const row of rows) expect(row.sameNameIds).toEqual([]);
	});

	it("refuses a new alias for a place that has one, whatever its case, spacing, punctuation or &", () => {
		const s = snapshot({
			aliases: [...snapshot().aliases, alias("a4", "Hemlock", "Hemlock & Co.")],
		});
		for (const name of ["Hemlock & Co.", "hemlock and co", "  HEMLOCK  &  CO ", "Hemlock, and Co"]) {
			const check = aliasFormCheck(s, form({ match: "Hemlock Hardware", merchant: name }));
			expect(check.ok).toBe(false);
			if (!check.ok) {
				expect(check.errors.merchant).toBe(
					'There\'s already an alias called "Hemlock & Co.": use it, or merge them.',
				);
				expect(check.first).toBe("merchant");
			}
		}
		expect(aliasFormCheck(s, form({ match: "Hemlock Hardware", merchant: "Hemlock Hardware" })).ok).toBe(
			true,
		);
	});

	it("refuses renaming a row into another row's name, but lets a row keep its own", () => {
		const renamed = aliasFormCheck(
			snapshot(),
			form({ id: "a2", match: "Graveside Fuel", merchant: "graveside grocer" }),
		);
		expect(renamed.ok).toBe(false);
		if (!renamed.ok) expect(renamed.errors.merchant).toContain('"Graveside Grocer"');
		const same = aliasFormCheck(
			snapshot(),
			form({ id: "a1", match: "Graveside", merchant: "GRAVESIDE GROCER" }),
		);
		expect(same.ok).toBe(true);
	});

	it("lets an old duplicate be edited under the name it has, so it can be fixed", () => {
		const dupes = snapshot({
			aliases: [alias("d1", "Cobweb", "Cobweb Box"), alias("d2", "Cobweb Subscription", "cobweb box")],
		});
		expect(
			aliasFormCheck(
				dupes,
				form({ id: "d2", match: "Cobweb Subscription", merchant: "cobweb box", notes: "x" }),
			).ok,
		).toBe(true);
		expect(aliasFormCheck(dupes, form({ match: "Cobweb Pets", merchant: "Cobweb Box" })).ok).toBe(false);
	});

	it("marks every alias that shares a name as needing a fix, names how many others, and lists the group to merge", () => {
		const s = snapshot({
			aliases: [
				...snapshot().aliases,
				alias("a4", "Gravesid", "graveside  grocer"),
				alias("a5", "Graveside Gro", "Graveside Grocer!"),
			],
		});
		const page = aliasesPage(s);
		const byId = new Map(page.rows.map((r) => [r.id, r]));
		expect(byId.get("a1")?.sameNameIds).toEqual(["a1", "a4", "a5"]);
		expect(byId.get("a4")?.sameNameIds).toEqual(["a1", "a4", "a5"]);
		expect(byId.get("a2")?.sameNameIds).toEqual([]);
		expect(byId.get("a1")?.problems).toEqual([
			'2 other aliases are also called "Graveside Grocer": merge them into one',
		]);
		expect(byId.get("a5")?.problems).toEqual([
			'2 other aliases are also called "Graveside Grocer!": merge them into one',
		]);
		expect(page.problemText).toBe("3 need fixing.");
		const pair = aliasesPage(
			snapshot({ aliases: [alias("p1", "Cobweb", "Cobweb Box"), alias("p2", "Cobwebs", "COBWEB BOX")] }),
		);
		expect(pair.rows.at(0)?.problems).toEqual([
			'1 other alias is also called "Cobweb Box": merge them into one',
		]);
	});

	it("still reads lines with the duplicates (a duplicate is a warning, never switched off)", () => {
		const dupes = snapshot({
			aliases: [alias("d1", "Cobweb", "Cobweb Box"), alias("d2", "Cobweb Subscription", "Cobweb Box")],
		});
		const result = tryLine(dupes, { text: "Cobweb Subscription 12", moneyIn: false });
		expect(result).toMatchObject({ kind: "alias", aliasId: "d2" });
	});
});

describe("a Match with several spellings (MR-200)", () => {
	it("accepts spellings split by a bar and saves them tidied", () => {
		const check = aliasFormCheck(
			snapshot(),
			form({ match: " Cobweb|  Cobweb Box 12 | ", merchant: "Cobweb Box" }),
		);
		expect(check).toMatchObject({ ok: true, request: { match: "Cobweb | Cobweb Box 12" } });
	});

	it("keeps one of each spelling: the same words again (case, spacing, punctuation) are dropped", () => {
		const check = aliasFormCheck(
			snapshot(),
			form({ match: "Cobweb | Cobweb Box 12 | COBWEB  | cobweb  BOX 12", merchant: "Cobweb Box" }),
		);
		expect(check).toMatchObject({ ok: true, request: { match: "Cobweb | Cobweb Box 12" } });
		expect(
			aliasFormCheck(snapshot(), form({ match: "Cobweb | Cobweb", merchant: "Cobweb Box" })),
		).toMatchObject({ ok: true, request: { match: "Cobweb" } });
	});

	it("does not drop a spelling that has no words: it is still refused", () => {
		const check = aliasFormCheck(snapshot(), form({ match: "Cobweb | !!!", merchant: "Cobweb Box" }));
		expect(check.ok).toBe(false);
	});

	it("checks each spelling as a real Match", () => {
		const check = aliasFormCheck(snapshot(), form({ match: "Cobweb | Card", merchant: "Cobweb Box" }));
		expect(check.ok).toBe(false);
		if (!check.ok)
			expect(check.errors.match).toBe(
				"Those are the bank's own words, and every line has them. Add the merchant's name.",
			);
		const empty = aliasFormCheck(snapshot(), form({ match: " | ", merchant: "Cobweb Box" }));
		if (!empty.ok) expect(empty.errors.match).toBe("Enter the words the bank shows for this merchant.");
	});

	it("limits one spelling to 80 characters and the whole Match to 400", () => {
		const one = aliasFormCheck(
			snapshot(),
			form({ match: `Cobweb ${"x".repeat(80)}`, merchant: "Cobweb Box" }),
		);
		if (!one.ok) expect(one.errors.match).toBe("Keep the Match to 80 characters or fewer.");
		else throw new Error("expected a refusal");
		const several = aliasFormCheck(
			snapshot(),
			form({ match: `Cobweb | Cobweb ${"x".repeat(80)}`, merchant: "Cobweb Box" }),
		);
		if (!several.ok)
			expect(several.errors.match).toBe("Keep each spelling in the Match to 80 characters or fewer.");
		else throw new Error("expected a refusal");
		const spots = Array.from({ length: 50 }, (_, i) => `Spot ${String(i)}`).join(" | ");
		const all = aliasFormCheck(snapshot(), form({ match: spots, merchant: "Cobweb Box" }));
		if (!all.ok) expect(all.errors.match).toBe("Keep the Match to 400 characters in all.");
		else throw new Error("expected a refusal");
	});

	it("refuses a spelling another alias already has, naming that alias", () => {
		const check = aliasFormCheck(snapshot(), form({ match: "Cobweb | graveside!", merchant: "Cobweb Box" }));
		expect(check.ok).toBe(false);
		if (!check.ok)
			expect(check.errors.match).toBe(
				'"Graveside" already has these words, and it gives Graveside Grocer. Change that one instead.',
			);
	});

	it("catches a line by any spelling and shows what each would become", () => {
		const report = aliasCatches(snapshot(), form({ match: "Cobweb | Cob Subs", merchant: "Cobweb Box" }));
		expect(report.caught).toBe(1);
		const line = { text: debit("COB SUBS 12"), amountCents: -100 };
		const more = aliasCatches(
			snapshot({ lines: [line] }),
			form({ match: "Cobweb | Cob Subs", merchant: "Cobweb Box" }),
		);
		expect(more.wins).toBe(1);
	});

	it("warns when a money movement uses any one spelling", () => {
		const check = aliasFormCheck(snapshot(), form({ match: "Cobweb | To Mortgage", merchant: "Cobweb Box" }));
		expect(check).toMatchObject({ ok: true });
		if (check.ok) expect(check.warnings).toHaveLength(1);
	});
});

describe("the amount is different every time (MR-210)", () => {
	const marked = snapshot({
		aliases: [
			alias("a1", "Graveside", "Graveside Grocer", { envelopeId: "groceries", varies: true }),
			alias("a2", "Graveside Fuel", "Graveside Fuel"),
		],
	});

	it("is a plain false on a row until it is ticked", () => {
		const rows = aliasesPage(marked).rows;
		expect(rows.map((r) => [r.id, r.varies])).toEqual([
			["a1", true],
			["a2", false],
		]);
	});

	it("goes into the request only when ticked, and a ticked draft is read the same way", () => {
		const on = aliasFormCheck(marked, form({ varies: true }));
		expect(on.ok && on.request.varies).toBe(true);
		const off = aliasFormCheck(marked, form({ varies: false }));
		expect(off.ok && "varies" in off.request).toBe(false);
		const absent = aliasFormCheck(marked, form());
		expect(absent.ok && "varies" in absent.request).toBe(false);
	});

	it("carries the marked row's numbers in words, and none for a row that is not marked", () => {
		const withNumbers = {
			...marked,
			varying: [
				{
					aliasId: "a1",
					merchant: "Graveside Grocer",
					count: 0,
					recent: [],
					typicalCents: null,
					lowestCents: null,
					highestCents: null,
					lastVsTypicalCents: null,
					months: [],
				},
				// A row that is not marked is never given numbers, whatever the server sent.
				{
					aliasId: "a2",
					merchant: "Graveside Fuel",
					count: 0,
					recent: [],
					typicalCents: null,
					lowestCents: null,
					highestCents: null,
					lastVsTypicalCents: null,
					months: [],
				},
			],
		};
		const rows = aliasesPage(withNumbers).rows;
		expect(rows.find((r) => r.id === "a1")?.varying?.heading).toBe(
			"How the amount varies at Graveside Grocer",
		);
		expect(rows.find((r) => r.id === "a2")?.varying).toBeUndefined();
		// A marked row the server sent nothing for has none either.
		expect(aliasesPage(marked).rows.find((r) => r.id === "a1")?.varying).toBeUndefined();
	});

	it("does not change what the alias catches", () => {
		const plain = snapshot({
			aliases: [alias("a1", "Graveside", "Graveside Grocer", { envelopeId: "groceries" })],
		});
		const withFlag = snapshot({
			aliases: [alias("a1", "Graveside", "Graveside Grocer", { envelopeId: "groceries", varies: true })],
		});
		expect(aliasesPage(withFlag).rows[0]?.catchesText).toBe(aliasesPage(plain).rows[0]?.catchesText);
	});
});
