import { describe, expect, it } from "vitest";
import {
	bulkRuleMerchant,
	ruleApplyWords,
	ruleDoneWords,
	ruleFromFix,
	ruleOnceWords,
	type AliasesSnapshot,
	type RuleFromFixInput,
} from "../src/index.ts";

const table = (over: Partial<AliasesSnapshot> = {}): AliasesSnapshot => ({
	aliases: [
		{
			id: "a1",
			match: "Graveside",
			merchant: "Graveside Grocer",
			envelopeId: "groceries",
			notes: "Near home",
		},
		{ id: "a2", match: "Ravens Roost", merchant: "The Raven's Roost", owner: "household", notes: "" },
		{ id: "a3", match: "Moon Fuel", merchant: "Moon Fuel", envelopeId: "gas", cardPayment: true, notes: "" },
		{ id: "a4", match: "Alpha", merchant: "Tie One", notes: "" },
		{ id: "a5", match: "Omega", merchant: "Tie Two", notes: "" },
	],
	envelopes: [
		{ value: "groceries", label: "Groceries" },
		{ value: "dining", label: "Dining" },
		{ value: "gas", label: "Gas" },
	],
	people: [{ value: "gomez", label: "Gomez" }],
	movements: [{ match: "to mortgage", moneyOut: "mortgage payback" }],
	words: {
		virtualCard: { start: "VCX", marker: "VCARDCO" },
		debitLeads: ["Purchase authorized on"],
		cardWord: "Card",
		placeCodes: ["NJ"],
		transferWords: ["transfer"],
	},
	lines: [],
	...over,
});

const input = (over: Partial<RuleFromFixInput> = {}): RuleFromFixInput => ({
	role: "admin",
	merchant: "Gloom Coffee",
	renamed: false,
	fromEnvelopeId: "groceries",
	toEnvelopeId: "dining",
	moneyOut: true,
	private: false,
	table: table(),
	...over,
});

describe("ruleFromFix: nothing, and why", () => {
	const cases: [string, Partial<RuleFromFixInput>, string][] = [
		["a Member", { role: "member" }, "member"],
		["no table", { table: undefined }, "no-table"],
		["a Private line", { private: true }, "private-line"],
		["money in", { moneyOut: false }, "not-money-out"],
		["a rename in the same save", { renamed: true }, "renamed"],
		["no name", { merchant: "  " }, "no-name"],
		["only tags", { merchant: "#gifts" }, "no-name"],
		["the same envelope", { toEnvelopeId: "groceries" }, "no-change"],
		["both none", { fromEnvelopeId: "", toEnvelopeId: "" }, "no-change"],
		["no envelope chosen", { toEnvelopeId: "" }, "no-envelope"],
		["an envelope an alias may not name", { toEnvelopeId: "secret" }, "private-envelope"],
		["a money movement", { merchant: "to mortgage" }, "movement"],
		["two aliases tied", { merchant: "Alpha Omega" }, "tied"],
		[
			"the rule that already says it",
			{ merchant: "Graveside Grocer", toEnvelopeId: "groceries", fromEnvelopeId: "dining" },
			"same-rule",
		],
	];
	for (const [name, over, why] of cases) {
		it(`says nothing for ${name}`, () => {
			expect(ruleFromFix(input(over))).toEqual({ kind: "nothing", why });
		});
	}

	it("says nothing, with the form's words, when the new alias would not pass its checks", () => {
		const out = ruleFromFix(input({ merchant: "Card" }));
		expect(out.kind).toBe("nothing");
		if (out.kind === "nothing") {
			expect(out.why).toBe("blocked");
			expect(out.message).toBeTruthy();
		}
	});
});

describe("ruleFromFix: offer", () => {
	it("offers one new alias whose Match is the name, for the chosen envelope", () => {
		const out = ruleFromFix(input());
		expect(out).toMatchObject({
			kind: "offer",
			merchant: "Gloom Coffee",
			envelopeId: "dining",
			envelopeLabel: "Dining",
			question: "Always put Gloom Coffee in Dining?",
			yesLabel: "Yes, always",
			onceLabel: "Just this once",
			applyLabel: "Also apply to earlier entries",
			request: { match: "Gloom Coffee", merchant: "Gloom Coffee", envelopeId: "dining", cardPayment: false },
		});
		if (out.kind === "offer") expect(out.request.id).toBeUndefined();
	});

	it("also offers when the line had no envelope, and ignores #tags in the name", () => {
		const out = ruleFromFix(input({ fromEnvelopeId: "", merchant: "Gloom Coffee #treat" }));
		expect(out).toMatchObject({ kind: "offer", merchant: "Gloom Coffee" });
	});
});

describe("ruleFromFix: change", () => {
	it("offers to change the alias that has the name, never a second one", () => {
		const out = ruleFromFix(input({ merchant: "graveside  grocer", toEnvelopeId: "dining" }));
		expect(out).toMatchObject({
			kind: "change",
			aliasId: "a1",
			fromLabel: "Groceries",
			envelopeLabel: "Dining",
			yesLabel: "Yes, change it",
			question: "Change the rule for Graveside Grocer from Groceries to Dining?",
		});
		if (out.kind !== "change") return;
		// The row as it is, with only the envelope changed.
		expect(out.request).toEqual({
			id: "a1",
			match: "Graveside",
			merchant: "Graveside Grocer",
			envelopeId: "dining",
			cardPayment: false,
			notes: "Near home",
		});
	});

	it("reads the alias by its words too (a longer note that the Match catches)", () => {
		const out = ruleFromFix(input({ merchant: "Graveside Grocer #12", toEnvelopeId: "dining" }));
		expect(out).toMatchObject({ kind: "change", aliasId: "a1" });
	});

	it("says no envelope when the alias had none, and keeps owner and the card flag", () => {
		const none = ruleFromFix(
			input({ merchant: "The Raven's Roost", fromEnvelopeId: "", toEnvelopeId: "dining" }),
		);
		expect(none).toMatchObject({ kind: "change", fromLabel: "no envelope" });
		if (none.kind === "change") expect(none.request).toMatchObject({ owner: "household" });
		const card = ruleFromFix(input({ merchant: "Moon Fuel", fromEnvelopeId: "gas", toEnvelopeId: "dining" }));
		if (card.kind === "change") expect(card.request.cardPayment).toBe(true);
		else throw new Error("expected change");
	});

	it("reads an alias with an empty envelope as no envelope", () => {
		const t = table({ aliases: [{ id: "z", match: "Zed", merchant: "Zed", envelopeId: "", notes: "" }] });
		const out = ruleFromFix(input({ table: t, merchant: "Zed" }));
		expect(out.kind === "change" && out.fromLabel).toBe("no envelope");
	});

	it("names an alias's envelope the viewer can't see as another envelope", () => {
		const t = table({
			aliases: [{ id: "z", match: "Zed", merchant: "Zed", envelopeId: "hidden", notes: "" }],
		});
		const out = ruleFromFix(input({ table: t, merchant: "Zed" }));
		expect(out.kind === "change" && out.fromLabel).toBe("another envelope");
	});
});

describe("bulkRuleMerchant", () => {
	it("returns the one name when every line has it, however it is spelled", () => {
		expect(bulkRuleMerchant([{ name: "Gloom Coffee" }, { name: "gloom  coffee #x" }])).toBe("Gloom Coffee");
	});
	it("returns nothing for no lines, mixed names, a Private line or a nameless one", () => {
		expect(bulkRuleMerchant([])).toBeUndefined();
		expect(bulkRuleMerchant([{ name: "A Shop" }, { name: "B Shop" }])).toBeUndefined();
		expect(bulkRuleMerchant([{ name: "A Shop" }, { name: "A Shop", private: true }])).toBeUndefined();
		expect(bulkRuleMerchant([{ name: "A Shop", private: false }])).toBe("A Shop");
		expect(bulkRuleMerchant([{ name: "#tag" }])).toBeUndefined();
		expect(bulkRuleMerchant([{ name: "!!!" }])).toBeUndefined();
	});
});

describe("the words after an answer", () => {
	it("says what was done, and what applying did", () => {
		const offer = ruleFromFix(input());
		const change = ruleFromFix(input({ merchant: "Graveside Grocer" }));
		if (offer.kind !== "offer" || change.kind !== "change") throw new Error("fixture");
		expect(ruleDoneWords(offer)).toBe("Done. Later charges from Gloom Coffee go to Dining.");
		expect(ruleDoneWords(change, "Applied to 3 entries.")).toBe(
			"Done. Graveside Grocer now goes to Dining. Applied to 3 entries.",
		);
		expect(ruleDoneWords(offer, "")).toBe("Done. Later charges from Gloom Coffee go to Dining.");
		expect(ruleOnceWords("Gloom Coffee")).toBe("Okay, just this once. No rule for Gloom Coffee.");
	});
});

describe("ruleApplyWords", () => {
	it("says how many earlier entries would change, before anything is saved", () => {
		expect(ruleApplyWords(0)).toBe("No earlier entries would change.");
		expect(ruleApplyWords(1)).toBe("1 earlier entry would change.");
		expect(ruleApplyWords(12)).toBe("12 earlier entries would change.");
		expect(ruleApplyWords(200, "Only the newest 200 are applied now. 35 more wait.")).toBe(
			"200 earlier entries would change. Only the newest 200 are applied now. 35 more wait.",
		);
	});
});
