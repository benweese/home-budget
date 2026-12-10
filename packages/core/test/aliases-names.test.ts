import { describe, expect, it } from "vitest";
import {
	aliasNameClash,
	aliasNameClashWords,
	aliasNameKey,
	aliasRenameOffer,
	aliasSuggestions,
	SUGGESTION_LIMIT,
	type AliasName,
	type AliasRecord,
	type AliasesSnapshot,
	type BankLineWords,
} from "../src/index.ts";

const names = (...list: string[]): AliasName[] => list.map((name) => ({ name }));

describe("aliasNameKey", () => {
	it("ignores case, spacing, punctuation and says & as and", () => {
		expect(aliasNameKey("Hemlock & Co.")).toBe(aliasNameKey("hemlock  and co"));
		expect(aliasNameKey("The Raven's Roost")).toBe(aliasNameKey("the ravens roost"));
		expect(aliasNameKey("Moon-Mart")).toBe(aliasNameKey("Moon Mart"));
		expect(aliasNameKey("Moon Mart")).not.toBe(aliasNameKey("Moon Marts"));
	});
});

describe("aliasSuggestions", () => {
	const list: AliasName[] = [
		{ name: "Graveside Grocer", match: "Graveside | Graveside Grocer #12" },
		{ name: "Graveside Fuel", match: "Graveside Fuel" },
		{ name: "The Raven's Roost", match: "Ravens Roost" },
		{ name: "Cobweb Subscription Box", match: "Cobweb" },
		{ name: "Crypt Hardware", match: "Crypt Hdwe" },
		{ name: "Corner Grocer", match: "Corner Mkt" },
	];

	it("suggests nothing for nothing typed, or once a #tag has begun", () => {
		expect(aliasSuggestions(list, "")).toEqual([]);
		expect(aliasSuggestions(list, "   ")).toEqual([]);
		expect(aliasSuggestions(list, "---")).toEqual([]);
		expect(aliasSuggestions(list, "Graveside #gifts")).toEqual([]);
		expect(aliasSuggestions(list, "#gifts")).toEqual([]);
	});

	it("offers nothing once a #tag has begun, even when the words before it would match", () => {
		expect(aliasSuggestions(list, "grave #fuel")).toEqual([]);
		expect(aliasSuggestions(list, "grave #")).toEqual([]);
	});

	it("keeps a name that starts with the words ahead of one that only holds them, whatever the letters order", () => {
		expect(aliasSuggestions(names("Abc Grave", "Graveside"), "grave")).toEqual(["Graveside", "Abc Grave"]);
		expect(aliasSuggestions(names("Abc Grave", "Zed Grave", "Graveside"), "grave")).toEqual([
			"Graveside",
			"Abc Grave",
			"Zed Grave",
		]);
	});

	it("names one place once, by plain order of the letters, whichever row came first", () => {
		expect(aliasSuggestions(names("hemlock and co", "Hemlock & Co."), "hem")).toEqual(["Hemlock & Co."]);
		expect(aliasSuggestions(names("Hemlock & Co.", "hemlock and co"), "hem")).toEqual(["Hemlock & Co."]);
	});

	it("puts names that start with the typed words first, then names holding the words, then the Match's words", () => {
		const out = aliasSuggestions(list, "gro");
		// Prefix: none start with "gro"; word-contains: "Graveside Grocer" and "Corner Grocer" hold a word starting "gro".
		expect(out).toEqual(["Corner Grocer", "Graveside Grocer"]);
		expect(aliasSuggestions(list, "grave")).toEqual(["Graveside Fuel", "Graveside Grocer"]);
		expect(aliasSuggestions(list, "mkt")).toEqual(["Corner Grocer"]);
		expect(aliasSuggestions(list, "hdwe")).toEqual(["Crypt Hardware"]);
		const tiers = aliasSuggestions(
			[
				{ name: "Zed Cobweb", match: "Zed" },
				{ name: "Box", match: "Cobweb" },
				{ name: "Cobweb Cafe", match: "Cafe" },
			],
			"cobweb",
		);
		expect(tiers).toEqual(["Cobweb Cafe", "Zed Cobweb", "Box"]);
	});

	it("ignores case, punctuation and the apostrophe in what is typed", () => {
		expect(aliasSuggestions(list, "THE RAVENS")).toEqual(["The Raven's Roost"]);
		expect(aliasSuggestions(list, "raven's r")).toEqual(["The Raven's Roost"]);
		expect(aliasSuggestions(list, "the  raven")).toEqual(["The Raven's Roost"]);
	});

	it("needs every typed word to be in the name (or in its Match)", () => {
		expect(aliasSuggestions(list, "corner fuel")).toEqual([]);
		expect(aliasSuggestions(list, "fuel grave")).toEqual(["Graveside Fuel"]);
	});

	it("leaves out the name typed exactly, but offers one that differs in case", () => {
		expect(aliasSuggestions(list, "Graveside Fuel")).toEqual([]);
		expect(aliasSuggestions(list, "graveside fuel")).toEqual(["Graveside Fuel"]);
	});

	it("never offers an archived alias or one tied to an envelope the viewer can't see", () => {
		const mixed: AliasName[] = [
			{ name: "Gold Pot", archived: true },
			{ name: "Gold Mine", envelopeId: "secret" },
			{ name: "Gold Shop", envelopeId: "groceries" },
			{ name: "Gold Bar" },
		];
		expect(aliasSuggestions(mixed, "gold", SUGGESTION_LIMIT, ["secret"])).toEqual(["Gold Bar", "Gold Shop"]);
		expect(aliasSuggestions(mixed, "gold")).toEqual(["Gold Bar", "Gold Mine", "Gold Shop"]);
	});

	it("offers each place once, however many rows name it", () => {
		expect(aliasSuggestions(names("Hemlock & Co.", "hemlock and co", "Hemlock Hardware"), "hem")).toEqual([
			"Hemlock & Co.",
			"Hemlock Hardware",
		]);
	});

	it("is in a stable order whatever order the rows came in, and stops at the limit (8 unless told)", () => {
		const many = names(...Array.from({ length: 12 }, (_, i) => `Shop ${String.fromCharCode(97 + i)}`));
		const forward = aliasSuggestions(many, "shop");
		expect(forward).toHaveLength(8);
		expect(SUGGESTION_LIMIT).toBe(8);
		expect(forward).toEqual(aliasSuggestions([...many].reverse(), "shop"));
		expect(forward.at(0)).toBe("Shop a");
		expect(aliasSuggestions(many, "shop", 3)).toEqual(["Shop a", "Shop b", "Shop c"]);
		expect(aliasSuggestions(many, "shop", 0)).toEqual([]);
	});

	it("is quick enough for a household's table", () => {
		const big = names(...Array.from({ length: 2000 }, (_, i) => `Place ${String(i)} Store`));
		const t0 = performance.now();
		aliasSuggestions(big, "stor");
		expect(performance.now() - t0).toBeLessThan(250);
	});
});

describe("aliasNameClash", () => {
	const rows: AliasRecord[] = [
		{ id: "a1", match: "Hemlock", merchant: "Hemlock & Co.", notes: "" },
		{ id: "a2", match: "Cobweb", merchant: "Cobweb Box", notes: "" },
	];

	it("finds the live alias that already has this place's name, however it is spelled", () => {
		expect(aliasNameClash(rows, "hemlock and co")?.id).toBe("a1");
		expect(aliasNameClash(rows, "  COBWEB  box ")?.id).toBe("a2");
		expect(aliasNameClash(rows, "Cobweb Boxes")).toBeUndefined();
	});

	it("does not clash with the row being edited, and ignores a blank name", () => {
		expect(aliasNameClash(rows, "Hemlock & Co.", "a1")).toBeUndefined();
		expect(aliasNameClash(rows, "!!!")).toBeUndefined();
		expect(aliasNameClash(rows, "")).toBeUndefined();
	});

	it("says it in words, naming the one that is there", () => {
		const row = rows.at(0);
		if (row === undefined) throw new Error("fixture");
		expect(aliasNameClashWords(row)).toBe(
			'There\'s already an alias called "Hemlock & Co.": use it, or merge them.',
		);
	});
});

const bankWords: BankLineWords = {
	virtualCard: { start: "VCX", marker: "VCARDCO" },
	debitLeads: ["Purchase authorized on"],
	cardWord: "Card",
	placeCodes: ["NJ"],
	transferWords: ["transfer"],
};

const table = (over: Partial<AliasesSnapshot> = {}): AliasesSnapshot => ({
	aliases: [
		{ id: "a1", match: "Graveside", merchant: "Graveside Grocer", envelopeId: "groceries", notes: "" },
		{ id: "a2", match: "Ravens Roost", merchant: "The Raven's Roost", owner: "household", notes: "Fridays" },
	],
	envelopes: [{ value: "groceries", label: "Groceries" }],
	people: [{ value: "gomez", label: "Gomez" }],
	movements: [],
	words: bankWords,
	lines: [],
	...over,
});

describe("aliasRenameOffer", () => {
	it("offers nothing when the name did not really change, or nothing is typed", () => {
		expect(aliasRenameOffer(table(), { from: "Cobweb Box", to: "cobweb  box" })).toEqual({ kind: "none" });
		expect(aliasRenameOffer(table(), { from: "Cobweb Box", to: "" })).toEqual({ kind: "none" });
		expect(aliasRenameOffer(table(), { from: "Cobweb Box #gifts", to: "Cobweb Box #xmas" })).toEqual({
			kind: "none",
		});
	});

	it("offers another match on the alias that already has the new name, never a new alias", () => {
		const offer = aliasRenameOffer(table(), { from: "GRVSD GRCR 12", to: "graveside  grocer" });
		expect(offer.kind).toBe("add-spelling");
		if (offer.kind !== "add-spelling") return;
		expect(offer.aliasId).toBe("a1");
		expect(offer.merchant).toBe("Graveside Grocer");
		expect(offer.spelling).toBe("GRVSD GRCR 12");
		expect(offer.label).toBe("Also add the bank's name as another match for Graveside Grocer");
		// Everything else on the alias stays; only the Match grows.
		expect(offer.request).toEqual({
			id: "a1",
			match: "Graveside | GRVSD GRCR 12",
			merchant: "Graveside Grocer",
			envelopeId: "groceries",
			cardPayment: false,
			notes: "",
		});
	});

	it("offers nothing when the bank's old name is too long to be one spelling of a Match", () => {
		const long = Array.from({ length: 17 }, () => "Word").join(" ");
		expect(long.length).toBeGreaterThan(80);
		expect(aliasRenameOffer(table(), { from: long, to: "Cobweb Box" })).toEqual({ kind: "none" });
		expect(aliasRenameOffer(table(), { from: long.slice(0, 79).trim(), to: "Cobweb Box" }).kind).toBe(
			"new-alias",
		);
	});

	it("offers a store number as the bank's name: digits are fine in a Match", () => {
		expect(aliasRenameOffer(table(), { from: "4242", to: "Cobweb Box" })).toMatchObject({
			kind: "new-alias",
			request: { match: "4242", merchant: "Cobweb Box" },
		});
	});

	it("keeps the usual owner, card flag and notes of the alias it adds to", () => {
		const offer = aliasRenameOffer(table(), { from: "RAVEN ROOST NJ", to: "The Ravens Roost" });
		expect(offer.kind === "add-spelling" && offer.request).toEqual({
			id: "a2",
			match: "Ravens Roost | RAVEN ROOST NJ",
			merchant: "The Raven's Roost",
			owner: "household",
			cardPayment: false,
			notes: "Fridays",
		});
	});

	it("adding a spelling keeps every other field", () => {
		// A field this code has never heard of (one a later change adds to the row) must come back as it was.
		const row = {
			id: "a1",
			match: "Graveside",
			merchant: "Graveside Grocer",
			envelopeId: "groceries",
			owner: "household",
			cardPayment: true,
			notes: "Fridays",
			varies: true,
			colour: "green",
		};
		const offer = aliasRenameOffer(table({ aliases: [row] }), {
			from: "GRVSD GRCR 12",
			to: "Graveside Grocer",
		});
		expect(offer.kind === "add-spelling" && offer.request).toEqual({
			...row,
			match: "Graveside | GRVSD GRCR 12",
		});
	});

	it("never repeats a spelling when the bank's name is one the alias has", () => {
		const t = table({
			aliases: [{ id: "a1", match: "Graveside | GRVSD", merchant: "Graveside Grocer", notes: "" }],
		});
		const offer = aliasRenameOffer(t, { from: "grvsd.", to: "Graveside Grocer" });
		// The alias already catches it: nothing to add.
		expect(offer).toEqual({ kind: "none" });
	});

	it("says nothing when that alias already catches the bank's name", () => {
		expect(aliasRenameOffer(table(), { from: "Graveside Mart 4", to: "Graveside Grocer" })).toEqual({
			kind: "none",
		});
	});

	it("offers one new alias when no alias has the new name, with the bank's name as its Match", () => {
		const offer = aliasRenameOffer(table(), { from: "CRYPT HDWE 0044", to: "Crypt Hardware #gifts" });
		expect(offer.kind).toBe("new-alias");
		if (offer.kind !== "new-alias") return;
		expect(offer.label).toBe('Make "Crypt Hardware" an alias');
		expect(offer.request).toEqual({
			match: "CRYPT HDWE 0044",
			merchant: "Crypt Hardware",
			cardPayment: false,
			notes: "",
		});
	});

	it("takes the tags off both names", () => {
		const offer = aliasRenameOffer(table(), { from: "CRYPT HDWE #gifts", to: "Crypt Hardware" });
		expect(offer.kind === "new-alias" && offer.spelling).toBe("CRYPT HDWE");
	});

	it("never makes a second alias for a place that has one, whatever the case or the ampersand", () => {
		const t = table({
			aliases: [{ id: "h1", match: "Hemlock", merchant: "Hemlock & Co.", notes: "" }],
		});
		const offer = aliasRenameOffer(t, { from: "HLMK CO 12", to: "hemlock and co" });
		expect(offer.kind).toBe("add-spelling");
	});

	it("is blocked, in words, when another alias already has the bank's name as a match", () => {
		const offer = aliasRenameOffer(table(), { from: "Ravens Roost", to: "Graveside Grocer" });
		expect(offer.kind).toBe("blocked");
		expect(offer.kind === "blocked" && offer.message).toContain("The Raven's Roost");
	});

	it("is blocked when a new alias would repeat another alias's match", () => {
		const offer = aliasRenameOffer(table(), { from: "Graveside", to: "Graveside Pumpkins" });
		expect(offer.kind).toBe("blocked");
	});

	describe("when the old name is already read by an alias or a money movement", () => {
		// The line's note is then the alias's merchant name ("The Raven's Roost"), not the bank's text.
		const roost = table({
			aliases: [
				{ id: "a1", match: "Graveside", merchant: "Graveside Grocer", notes: "" },
				{ id: "a2", match: "roost", merchant: "The Raven's Roost", notes: "" },
			],
		});

		it("does not add that alias's name as a spelling of another alias, so it never steals the lines", () => {
			const offer = aliasRenameOffer(roost, { from: "The Raven's Roost", to: "Graveside Grocer" });
			expect(offer).toEqual({
				kind: "blocked",
				message:
					"\"The Raven's Roost\" is already caught by the alias The Raven's Roost. Adding it to another alias would take that alias's lines, so change that one instead.",
			});
		});

		it("does not make a new alias out of it either", () => {
			const offer = aliasRenameOffer(roost, { from: "The Raven's Roost", to: "Cobweb Box" });
			expect(offer.kind).toBe("blocked");
			expect(offer.kind === "blocked" && offer.message).toContain("The Raven's Roost");
		});

		it("still says nothing when that alias is the one that has the new name", () => {
			expect(aliasRenameOffer(roost, { from: "The Raven's Roost", to: "the ravens roost" })).toEqual({
				kind: "none",
			});
		});

		it("names every alias when two tie for the old name", () => {
			const tied = table({
				aliases: [
					{ id: "a1", match: "raven", merchant: "The Raven's Roost", notes: "" },
					{ id: "a2", match: "roost", merchant: "Roost Hardware", notes: "" },
					{ id: "a3", match: "Graveside", merchant: "Graveside Grocer", notes: "" },
				],
			});
			const offer = aliasRenameOffer(tied, { from: "Raven Roost", to: "Graveside Grocer" });
			expect(offer.kind === "blocked" && offer.message).toContain(
				"the aliases The Raven's Roost and Roost Hardware",
			);
		});

		it("is blocked, not silent, when two aliases tie for the old name and one of them has the new name", () => {
			const tied = table({
				aliases: [
					{ id: "a1", match: "raven", merchant: "The Raven's Roost", notes: "" },
					{ id: "a2", match: "roost", merchant: "Roost Hardware", notes: "" },
				],
			});
			const offer = aliasRenameOffer(tied, { from: "Raven Roost", to: "The Raven's Roost" });
			expect(offer.kind).toBe("blocked");
		});

		it("is blocked when a money movement already reads the old name, in either direction", () => {
			const moved = table({ movements: [{ match: "owed to cousin", moneyOut: "family loan payback" }] });
			const offer = aliasRenameOffer(moved, { from: "Owed to Cousin", to: "Graveside Grocer" });
			expect(offer.kind === "blocked" && offer.message).toContain('"owed to cousin"');
			const inbound = table({ movements: [{ match: "owed to cousin", moneyIn: "family loan in" }] });
			expect(aliasRenameOffer(inbound, { from: "Owed to Cousin", to: "Cobweb Box" }).kind).toBe("blocked");
		});
	});

	it("offers nothing when the bank's name is no use as a match, or the new name is no use as a name", () => {
		expect(aliasRenameOffer(table(), { from: "Card", to: "Crypt Hardware" })).toEqual({ kind: "none" });
		expect(aliasRenameOffer(table(), { from: "CRYPT HDWE", to: "Card" })).toEqual({ kind: "none" });
		expect(aliasRenameOffer(table(), { from: "", to: "Crypt Hardware" })).toEqual({ kind: "none" });
	});

	it("offers nothing when adding would push the Match past its limit", () => {
		const long = Array.from({ length: 45 }, (_, i) => `Spot ${String(i)}`).join(" | ");
		expect(long.length).toBeGreaterThan(380);
		const t = table({ aliases: [{ id: "a1", match: long, merchant: "Graveside Grocer", notes: "" }] });
		const offer = aliasRenameOffer(t, { from: "GRVSD GRCR 12", to: "Graveside Grocer" });
		expect(offer.kind === "blocked" && offer.message).toContain("400");
	});
});
