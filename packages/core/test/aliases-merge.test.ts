import { describe, expect, it } from "vitest";
import {
	ALIAS_MERGE_MAX,
	ALIAS_MERGE_MIN,
	aliasMergeApplyPlan,
	aliasMergeCheck,
	aliasMergeDefaults,
	aliasesPage,
	matchLine,
	parseIsoDate,
	type AliasApplyEntry,
	type AliasMergeInput,
	type AliasMergePlan,
	type AliasRecord,
	type AliasesSnapshot,
	type BankLineWords,
	type MovementRow,
	type Envelope,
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
): AliasRecord => ({ id, match, merchant, notes: "", ...over });

// The bank's reference is S and eight digits, built from parts so no long digit run sits in the source.
const REF = ["S", "0000", "1234"].join("");
const debit = (rest: string): string => `Purchase authorized on 12/01 ${rest} NJ ${REF} Card 1031`;

const snapshot = (over: Partial<AliasesSnapshot> = {}): AliasesSnapshot => ({
	aliases: [
		alias("f1", "Funko", "Funko Pop", { envelopeId: "hobbies", owner: "gomez" }),
		alias("f2", "Funko Pop", "Funko", { envelopeId: "hobbies", owner: "gomez" }),
		alias("f3", "Funko LLC", "Funko LLC", { envelopeId: "shopping" }),
		alias("f4", "FNK*Pop", "FNK Pop", { notes: "How the bank cuts it." }),
		alias("c1", "Funko Card", "Funko Card", { cardPayment: true }),
		alias("f5", "Funko Pop Fuel", "Funko Pop Fuel"),
		alias("x1", "Pop Fuel", "Pop Fuel Stop"),
		alias("x2", "Pop Mart", "Pop Mart"),
		alias("g1", "Graveside", "Graveside Grocer", { envelopeId: "groceries" }),
	],
	envelopes: [
		{ value: "hobbies", label: "Hobbies" },
		{ value: "shopping", label: "Shopping" },
		{ value: "groceries", label: "Groceries" },
	],
	people: [
		{ value: "gomez", label: "Gomez" },
		{ value: "morticia", label: "Morticia" },
	],
	movements: [{ match: "to mortgage", moneyOut: "mortgage payback" }],
	words,
	lines: [
		{ text: debit("FUNKO POP STORE"), amountCents: -2_450 },
		{ text: debit("FUNKO LLC"), amountCents: -1_800 },
		{ text: debit("GRAVESIDE GROCER"), amountCents: -8_412 },
	],
	...over,
});

const input = (over: Partial<AliasMergeInput> = {}): AliasMergeInput => ({
	ids: ["f1", "f2", "f3", "f4"],
	keepId: "f1",
	merchant: "Funko",
	envelopeId: "hobbies",
	owner: "gomez",
	removeCovered: true,
	...over,
});

const planOf = (over: Partial<AliasMergeInput> = {}, snap = snapshot()): AliasMergePlan => {
	const check = aliasMergeCheck(snap, input(over));
	if (!check.ok) throw new Error(`refused: ${JSON.stringify(check.errors)}`);
	return check.plan;
};

const refusal = (over: Partial<AliasMergeInput> = {}, snap = snapshot()) => {
	const check = aliasMergeCheck(snap, input(over));
	if (check.ok) throw new Error("expected a refusal");
	return check;
};

describe("aliasMergeDefaults", () => {
	it("keeps the shortest Match, and names it the name most rows have (a tie: the shorter one)", () => {
		expect(aliasMergeDefaults(snapshot(), ["f3", "f2", "f1"])).toEqual({
			keepId: "f1",
			merchant: "Funko",
			envelopeId: "hobbies",
			owner: "gomez",
		});
	});

	it("takes the name most rows share, ignoring case and punctuation, and shows its shortest spelling (a tie: the smaller text)", () => {
		const snap = snapshot({
			aliases: [
				alias("a", "Aaa Shop", "The Shop"),
				alias("b", "Bbb Shop", "the-shop"),
				alias("c", "Ccc Shop", "Other Place"),
			],
		});
		expect(aliasMergeDefaults(snap, ["a", "b", "c"]).merchant).toBe("The Shop");
	});

	it("a tie for envelope or owner goes to the kept row's, else the smaller text", () => {
		const snap = snapshot({
			aliases: [
				alias("a", "Aaa", "Aaa", { envelopeId: "shopping", owner: "morticia" }),
				alias("b", "Bbb Bbb", "Bbb", { envelopeId: "hobbies", owner: "gomez" }),
			],
		});
		// "Aaa" is the shortest Match, so its choices win the tie.
		expect(aliasMergeDefaults(snap, ["a", "b"])).toMatchObject({
			keepId: "a",
			envelopeId: "shopping",
			owner: "morticia",
		});
		const flip = snapshot({
			aliases: [
				alias("a", "Aaa Aaa", "Aaa", { envelopeId: "shopping" }),
				alias("b", "Bbb", "Bbb", { envelopeId: "hobbies" }),
				alias("c", "Ccc Ccc", "Ccc"),
			],
		});
		// Three different choices tie one each: the kept row's ("Bbb": hobbies) wins.
		expect(aliasMergeDefaults(flip, ["a", "b", "c"])).toMatchObject({ keepId: "b", envelopeId: "hobbies" });
	});

	it("breaks a tie for the shortest Match by letters, then by the table's order", () => {
		const snap = snapshot({
			aliases: [alias("b", "Bb Cc", "Bb Cc"), alias("a", "Aa Ccc", "Aa Ccc"), alias("c", "Aa Cc", "Aa Cc")],
		});
		expect(aliasMergeDefaults(snap, ["a", "b", "c"]).keepId).toBe("c");
		const same = snapshot({ aliases: [alias("y", "Aa Bb", "Y"), alias("x", "Bb Aa", "X")] });
		expect(aliasMergeDefaults(same, ["x", "y"]).keepId).toBe("y");
	});

	it("an empty pick gives an empty form", () => {
		expect(aliasMergeDefaults(snapshot(), ["nope"])).toEqual({
			keepId: "",
			merchant: "",
			envelopeId: "",
			owner: "",
		});
	});
});

describe("aliasMergeCheck: what is refused", () => {
	it("needs at least two aliases, and not too many", () => {
		expect(refusal({ ids: ["f1"] }).errors.ids).toBe("Pick at least 2 aliases to merge.");
		expect(refusal({ ids: [] }).first).toBe("ids");
		const many = Array.from({ length: ALIAS_MERGE_MAX + 1 }, (_, i) =>
			alias(`m${String(i)}`, `Word${String(i)} Shop`, "Shop"),
		);
		const check = refusal({ ids: many.map((a) => a.id), keepId: "m0" }, snapshot({ aliases: many }));
		expect(check.errors.ids).toBe(`Merge at most ${String(ALIAS_MERGE_MAX)} aliases at a time.`);
		// Exactly the most is fine.
		const edge = many.slice(0, ALIAS_MERGE_MAX);
		const ok = aliasMergeCheck(
			snapshot({ aliases: edge }),
			input({ ids: edge.map((a) => a.id), keepId: "m0", envelopeId: "", owner: "", removeCovered: false }),
		);
		expect(ok.ok).toBe(true);
	});

	it("counts a repeated id once", () => {
		expect(refusal({ ids: ["f1", "f1"] }).errors.ids).toBe("Pick at least 2 aliases to merge.");
		expect(planOf({ ids: ["f1", "f1", "f4"], keepId: "f1", merchant: "Funko Pop" }).request.ids).toEqual([
			"f1",
			"f4",
		]);
	});

	it("says when one of the aliases is gone", () => {
		expect(refusal({ ids: ["f1", "f2", "gone"] }).errors.ids).toBe(
			"One of these aliases is already gone. Read the list again.",
		);
	});

	it("needs the kept row to be one of the picked", () => {
		expect(refusal({ keepId: "g1" }).errors.keep).toBe("Pick which of these aliases keeps its words.");
		expect(refusal({ keepId: "" }).first).toBe("keep");
	});

	it("checks the name, envelope and owner the way the alias form does", () => {
		expect(refusal({ merchant: "  " }).errors.merchant).toBe("Enter the name to use for this merchant.");
		expect(refusal({ merchant: "x".repeat(81) }).errors.merchant).toBe(
			"Keep the name to 80 characters or fewer.",
		);
		expect(refusal({ envelopeId: "nope" }).errors.envelope).toBe("Pick one of the envelopes in the list.");
		expect(refusal({ owner: "nobody" }).errors.owner).toBe("Pick one of the people in the list.");
		const all = refusal({ ids: ["f1"], keepId: "g1", merchant: "", envelopeId: "nope", owner: "nobody" });
		expect(Object.keys(all.errors)).toEqual(["ids", "keep", "merchant", "envelope", "owner"]);
		expect(all.first).toBe("ids");
		expect(refusal({ keepId: "g1", merchant: "" }).first).toBe("keep");
		expect(refusal({ merchant: "", envelopeId: "nope" }).first).toBe("merchant");
		expect(refusal({ envelopeId: "nope", owner: "nobody" }).first).toBe("envelope");
	});

	it("takes the household as an owner, and none for the envelope", () => {
		const plan = planOf({ owner: "household", envelopeId: "" });
		expect(plan.kept.owner).toBe("household");
		expect(plan.kept.envelopeId).toBeUndefined();
		expect(plan.request.envelopeId).toBeUndefined();
		expect(plan.request.owner).toBe("household");
	});

	it("refuses a merge that would change nothing and remove nothing", () => {
		const check = refusal(
			{
				ids: ["f1", "f4"],
				keepId: "f1",
				removeCovered: false,
				merchant: "Funko Pop",
				envelopeId: "",
				owner: "",
			},
			snapshot({
				aliases: [alias("f1", "Funko", "Funko Pop"), alias("f4", "FNK*Pop", "Funko Pop")],
			}),
		);
		expect(check.errors.ids).toBe(
			"These aliases already say the same thing, and none can be removed. There is nothing to merge.",
		);
	});
});

describe("aliasMergeCheck: which removed rows' words moved", () => {
	it("compares spellings by their words, not by the letters of the text", () => {
		// Two rows write the same words differently ("FNK*Pop", "fnk pop"): the second's words reach the kept Match through the first,
		// so it says its words moved; and a row that adds nothing says the kept Match already catches it.
		const snap = snapshot({
			aliases: [
				alias("f1", "Funko", "Funko Pop", { envelopeId: "hobbies", owner: "gomez" }),
				alias("f4", "FNK*Pop", "Funko Pop"),
				alias("f6", "fnk pop", "Funko Pop"),
				alias("f3", "Funko LLC", "Funko Pop"),
			],
		});
		const plan = planOf({ ids: ["f1", "f4", "f6", "f3"], keepId: "f1", merchant: "Funko Pop" }, snap);
		expect(plan.kept.match).toBe("Funko | FNK*Pop");
		const textOf = (id: string) => plan.rows.find((r) => r.id === id)?.text;
		expect(textOf("f4")).toBe('Removed: its words move into the Match of "Funko".');
		expect(textOf("f6")).toBe('Removed: its words move into the Match of "Funko".');
		expect(textOf("f3")).toBe('Removed: "Funko" already catches these words.');
	});
});

describe("aliasMergeCheck: the plan", () => {
	it("renames every row, keeps the chosen one, removes the rows its words catch and folds the other rows' words into its Match", () => {
		const plan = planOf();
		expect(plan.kept).toEqual({
			id: "f1",
			match: "Funko | FNK*Pop",
			merchant: "Funko",
			envelopeId: "hobbies",
			owner: "gomez",
			notes: "",
		});
		expect([...plan.removedIds].sort()).toEqual(["f2", "f3", "f4"]);
		expect(plan.survivors.map((r) => [r.id, r.match, r.merchant, r.envelopeId, r.owner])).toEqual([
			["f1", "Funko | FNK*Pop", "Funko", "hobbies", "gomez"],
		]);
		expect(plan.table.map((r) => r.id)).toEqual(["f1", "c1", "f5", "x1", "x2", "g1"]);
		expect(plan.changed).toBe(1);
		expect(plan.summary).toBe("4 aliases become Funko: 3 removed, 1 changed.");
		expect(plan.rows).toEqual([
			{
				id: "f4",
				match: "FNK*Pop",
				fate: "removed",
				text: `Removed: its words move into the Match of "Funko".`,
			},
			{
				id: "f1",
				match: "Funko",
				fate: "kept",
				text: `Kept. Name Funko Pop becomes Funko, match adds "FNK*Pop".`,
			},
			{
				id: "f3",
				match: "Funko LLC",
				fate: "removed",
				text: `Removed: "Funko" already catches these words.`,
			},
			{
				id: "f2",
				match: "Funko Pop",
				fate: "removed",
				text: `Removed: "Funko" already catches these words.`,
			},
		]);
	});

	it("leaves one alias per place: the kept row catches the folded rows' lines under the one name", () => {
		const plan = planOf();
		const read = aliasesPage({ ...snapshot(), aliases: [...plan.table] });
		expect(read.rows.filter((r) => r.merchant === "Funko")).toHaveLength(1);
		expect(read.rows.every((r) => r.sameNameIds.length === 0)).toBe(true);
		const fnk = matchLine("FNK*Pop 7", -100, plan.table, [], words);
		expect(fnk.kind === "merchant" && fnk.merchant).toBe("Funko");
	});

	it("folds each row's new spellings once, in the table's order, and never one the kept Match already catches", () => {
		const snap = snapshot({
			aliases: [
				alias("k1", "Crypt Cafe", "Crypt Cafe"),
				alias("k2", "Cafe Crypt | Crypt Kitchen | CRYPT CAFE", "Crypt Cafe 2"),
				alias("k3", "Crypt Kitchen", "Crypt Cafe 3"),
			],
			lines: [],
		});
		const plan = planOf(
			{ ids: ["k1", "k2", "k3"], keepId: "k1", merchant: "Crypt Cafe", envelopeId: "", owner: "" },
			snap,
		);
		expect(plan.kept.match).toBe("Crypt Cafe | Cafe Crypt | Crypt Kitchen");
		expect([...plan.removedIds].sort()).toEqual(["k2", "k3"]);
	});

	it("refuses a merge whose words would not fit in one Match", () => {
		const spots = Array.from({ length: 45 }, (_, i) => `Spot ${String(i)}`).join(" | ");
		const snap = snapshot({
			aliases: [alias("k1", "Crypt", "Crypt Cafe"), alias("k2", spots, "Crypt Cafe 2")],
			lines: [],
		});
		const check = refusal(
			{ ids: ["k1", "k2"], keepId: "k1", merchant: "Crypt Cafe", envelopeId: "", owner: "" },
			snap,
		);
		expect(check.errors.ids).toContain("400");
	});

	it("takes a folded Match of exactly 400 characters, and refuses one more", () => {
		const fold = (last: number) => {
			const spellings = ["a", "b", "c", "d"].map((c) => c.repeat(80));
			spellings.push("e".repeat(last));
			const snap = snapshot({
				aliases: [alias("k1", "Crypt", "Crypt Cafe"), alias("k2", spellings.join(" | "), "Crypt Cafe 2")],
				lines: [],
			});
			return aliasMergeCheck(snap, {
				ids: ["k1", "k2"],
				keepId: "k1",
				merchant: "Crypt Cafe",
				envelopeId: "",
				owner: "",
				removeCovered: true,
			});
		};
		const fits = fold(60);
		expect(fits.ok && fits.plan.kept.match.length).toBe(400);
		expect(fold(61).ok).toBe(false);
	});

	it("adds the joined rows' spellings in the table's order (by Match), not the order they were saved in", () => {
		const snap = snapshot({
			aliases: [
				alias("k1", "Crypt", "Crypt Cafe"),
				alias("k3", "Zeta Cafe", "Crypt Cafe 3"),
				alias("k2", "Alpha Cafe", "Crypt Cafe 2"),
			],
			lines: [],
		});
		const plan = planOf(
			{ ids: ["k1", "k2", "k3"], keepId: "k1", merchant: "Crypt Cafe", envelopeId: "", owner: "" },
			snap,
		);
		expect(plan.kept.match).toBe("Crypt | Alpha Cafe | Zeta Cafe");
	});

	it("refuses a name another alias outside the merge already has", () => {
		const check = refusal({ ids: ["f1", "f3"], keepId: "f1", merchant: "funko" });
		expect(check.errors.merchant).toBe(
			`There's already an alias called "Funko" that isn't in this merge. Pick it too, or choose another name.`,
		);
		expect(check.first).toBe("merchant");
		// The picked rows' own names are fine, and so is a name nobody has.
		expect(planOf({ ids: ["f1", "f2"], keepId: "f1", merchant: "Funko" }).kept.merchant).toBe("Funko");
	});

	it("keeps each row's own notes and Card payment flag", () => {
		const plan = planOf({ ids: ["f4", "f1"], keepId: "f1", merchant: "Funko Pop", removeCovered: false });
		expect(plan.survivors.find((r) => r.id === "f4")?.notes).toBe("How the bank cuts it.");
		const card = planOf({ ids: ["c1", "f1"], keepId: "c1", merchant: "Funko Pop", removeCovered: false });
		expect(card.kept.cardPayment).toBe(true);
		expect(card.survivors.find((r) => r.id === "f1")?.cardPayment).toBeUndefined();
	});

	it("keeps a row marked as varying when the kept row is not, and says so", () => {
		const snap = snapshot({
			aliases: [
				alias("f1", "Funko", "Funko Pop", { envelopeId: "hobbies", owner: "gomez" }),
				alias("v1", "Funko Pop", "Funko Pop", { varies: true }),
			],
		});
		const plan = planOf({ ids: ["f1", "v1"], keepId: "f1" }, snap);
		expect(plan.removedIds).toEqual([]);
		expect(
			plan.rows
				.find((r) => r.id === "v1")
				?.text.startsWith(
					"Stays: it is marked as a store whose amount is different every time, and the kept row is not.",
				),
		).toBe(true);
		expect(plan.survivors.find((r) => r.id === "v1")?.varies).toBe(true);
		// The kept row marked: the covered row may go, and the mark stays on the kept row.
		const kept = snapshot({
			aliases: [
				alias("f1", "Funko", "Funko Pop", { envelopeId: "hobbies", owner: "gomez", varies: true }),
				alias("v1", "Funko Pop", "Funko Pop", { varies: true }),
			],
		});
		const both = planOf({ ids: ["f1", "v1"], keepId: "f1" }, kept);
		expect(both.removedIds).toEqual(["v1"]);
		expect(both.kept.varies).toBe(true);
		// A covered row that is not marked may go when the kept one is.
		const plainRow = snapshot({
			aliases: [
				alias("f1", "Funko", "Funko Pop", { envelopeId: "hobbies", owner: "gomez", varies: true }),
				alias("v1", "Funko Pop", "Funko Pop"),
			],
		});
		expect(planOf({ ids: ["f1", "v1"], keepId: "f1" }, plainRow).removedIds).toEqual(["v1"]);
	});

	it("removes nothing when not asked, and every picked row stays", () => {
		const plan = planOf({ removeCovered: false });
		expect(plan.removedIds).toEqual([]);
		expect(plan.survivors.map((r) => r.id)).toEqual(["f1", "f4", "f3", "f2"]);
		expect(plan.rows.filter((r) => r.fate === "stays").map((r) => r.text.slice(0, 20))).toEqual([
			"Stays, as you chose.",
			"Stays, as you chose.",
			"Stays, as you chose.",
		]);
		expect(plan.summary).toBe("4 aliases become Funko: 3 changed, 1 already right.");
	});

	it("keeps a row whose Card payment flag differs, and says so", () => {
		const plan = planOf({ ids: ["f1", "c1"], keepId: "f1", merchant: "Funko Pop" });
		expect(plan.removedIds).toEqual([]);
		expect(plan.rows.find((r) => r.id === "c1")?.text).toBe(
			"Stays: its Card payment setting is different. Name Funko Card becomes Funko Pop, envelope No envelope becomes Hobbies, owner Not set becomes Gomez.",
		);
		// The same flag on both: removed.
		const both = snapshot({
			aliases: [
				alias("k1", "Crypt", "Crypt", { cardPayment: true }),
				alias("k2", "Crypt Card", "Crypt Card", { cardPayment: true }),
			],
		});
		expect(
			planOf({ ids: ["k1", "k2"], keepId: "k1", merchant: "Crypt", envelopeId: "", owner: "" }, both)
				.removedIds,
		).toEqual(["k2"]);
	});

	it("keeps a row a longer alias of another company would take lines from", () => {
		// "Pop Fuel" (another company) is longer than "Funko", so without "Funko Pop Fuel" its lines would change hands.
		const plan = planOf({ ids: ["f1", "f5"], keepId: "f1", merchant: "Funko Pop" });
		expect(plan.removedIds).toEqual([]);
		expect(
			plan.rows
				.find((r) => r.id === "f5")
				?.text.startsWith(
					"Stays: without it, another alias or a different row would read some lines differently.",
				),
		).toBe(true);
	});

	it("keeps a row that won a recent line the merge would hand to someone else", () => {
		// "FUNKO POP MART": "Funko Pop" (9) wins it today; without it "Pop Mart" (8) is longer than "Funko" (5).
		const lines = [...snapshot().lines, { text: debit("FUNKO POP MART"), amountCents: -999 }];
		const plan = planOf({ ids: ["f1", "f2"], keepId: "f1" }, snapshot({ lines }));
		expect(plan.removedIds).toEqual([]);
		expect(plan.rows.find((r) => r.id === "f2")?.fate).toBe("stays");
		// Its own words alone read fine (nothing longer fits them), so only the line keeps it: without that line the row can go.
		expect(planOf({ ids: ["f1", "f2"], keepId: "f1" }).removedIds).toEqual(["f2"]);
	});

	it("checks the rest again once a row has to stay", () => {
		// f5 stays; f2 is checked against a table that still has f5 (a group row), so it can go if its own lines are fine.
		const plan = planOf({ ids: ["f1", "f5", "f3"], keepId: "f1", merchant: "Funko Pop" });
		expect(plan.removedIds).toEqual(["f3"]);
		expect(plan.survivors.map((r) => r.id)).toEqual(["f1", "f5"]);
	});

	it("never removes the kept row; a shorter row's words fold into a longer kept Match", () => {
		const plan = planOf({ ids: ["f1", "f2"], keepId: "f2", removeCovered: true }, snapshot({ lines: [] }));
		// Keeping the longer words: "Funko" is not inside "Funko Pop", so its words become a second spelling.
		expect(plan.removedIds).toEqual(["f1"]);
		expect(plan.kept.id).toBe("f2");
		expect(plan.kept.match).toBe("Funko Pop | Funko");
	});

	it("lets a money movement win a row's own words without keeping the row", () => {
		const snap = snapshot({
			aliases: [alias("m1", "Mortgage", "Mortgage"), alias("m2", "Mortgage to mortgage", "Mortgage Co")],
			movements: [{ match: "to mortgage", moneyOut: "mortgage payback", moneyIn: "mortgage borrow" }],
			lines: [],
		});
		const plan = planOf(
			{ ids: ["m1", "m2"], keepId: "m1", merchant: "Mortgage", envelopeId: "", owner: "" },
			snap,
		);
		expect(plan.removedIds).toEqual(["m2"]);
	});

	it("a row with the same words as the kept one goes", () => {
		const snap = snapshot({
			aliases: [alias("d1", "Funko", "Funko Pop"), alias("d2", "funko", "Funko Inc")],
			lines: [],
		});
		const plan = planOf(
			{ ids: ["d1", "d2"], keepId: "d1", merchant: "Funko", envelopeId: "", owner: "" },
			snap,
		);
		expect(plan.removedIds).toEqual(["d2"]);
	});

	it("keeps a row whose duplicate twin (not picked, so not in use today) would start deciding once it is gone", () => {
		const snap = snapshot({
			aliases: [
				alias("a", "Funko", "Funko"),
				alias("b", "Funko Shop", "Funko Shop"),
				alias("z", "Funko Shop", "Other"),
			],
			lines: [],
		});
		// "Funko Shop" is on two rows, so neither is in use today; with "b" gone "z" would be, and win "Funko Shop" lines.
		const plan = planOf({ ids: ["a", "b"], keepId: "a", merchant: "Funko", envelopeId: "", owner: "" }, snap);
		expect(plan.removedIds).toEqual([]);
		expect(plan.rows.find((r) => r.id === "b")?.fate).toBe("stays");
	});

	it("says the merge in one sentence for one change", () => {
		const one = planOf({
			ids: ["f1", "f3"],
			keepId: "f1",
			merchant: "Funko LLC",
			envelopeId: "hobbies",
			owner: "gomez",
		});
		expect(one.summary).toBe("2 aliases become Funko LLC: 1 removed, 1 changed.");
		const calm = planOf({
			ids: ["f1", "f4"],
			keepId: "f1",
			merchant: "Funko Pop",
			envelopeId: "hobbies",
			owner: "gomez",
			removeCovered: false,
		});
		expect(calm.summary).toBe("2 aliases become Funko Pop: 1 changed, 1 already right.");
	});
});

describe("aliasMergeApplyPlan", () => {
	const today = parseIsoDate("2026-12-05");
	const envelope = (id: string): Envelope => ({
		id,
		name: id,
		tag: id,
		kind: "budget",
		cadence: { kind: "weekly", amounts: [{ from: parseIsoDate("2026-01-06"), cents: 10_000 }] },
		private: false,
		createdBy: "gomez",
		builtIn: false,
	});
	const entry = (id: string, note: string, over: Partial<AliasApplyEntry> = {}): AliasApplyEntry => ({
		id,
		date: parseIsoDate("2026-12-01"),
		note,
		amountCents: -2_450,
		status: "posted",
		confirmed: false,
		owner: "household",
		parts: [],
		neededNote: false,
		handEdited: false,
		...over,
	});
	const entries: AliasApplyEntry[] = [
		// Won by f2 today, by the kept row after the merge.
		entry("e1", "FUNKO POP STORE", { merchant: "Funko", date: parseIsoDate("2026-12-02") }),
		// Won by the survivor "FNK*Pop".
		entry("e2", "FNK*POP ONLINE", { merchant: "FNK Pop", date: parseIsoDate("2026-12-03") }),
		// Won by the removed "Funko LLC".
		entry("e3", "FUNKO LLC", { merchant: "Funko LLC", date: parseIsoDate("2026-12-01") }),
		// A longer alias of another company keeps this one.
		entry("e4", "FUNKO POP FUEL", { merchant: "Pop Fuel Stop", date: parseIsoDate("2026-11-30") }),
		// Nothing to do: already what the merge says.
		entry("e5", "FUNKO", {
			merchant: "Funko",
			owner: "gomez",
			parts: [{ envelopeId: "hobbies", cents: 2_450 }],
			date: parseIsoDate("2026-11-29"),
		}),
		// Not about Funko at all.
		entry("e6", "GRAVESIDE GROCER", { merchant: "Graveside Grocer" }),
	];
	const run = (over: Partial<AliasMergeInput> = {}, extra: { readonly cap?: number } = {}) => {
		const snap = snapshot({ lines: [] });
		const plan = planOf(over, snap);
		return aliasMergeApplyPlan({
			plan,
			snapshot: snap,
			today,
			envelopes: [envelope("hobbies"), envelope("shopping"), envelope("groceries")],
			entries,
			...extra,
		});
	};

	it("applies the merged name to every entry the group now wins, removed rows' included", () => {
		const plan = run({ ids: ["f1", "f2", "f3", "f4", "f5"] });
		expect(plan.changes.map((c) => [c.entryId, c.merchant, c.owner, c.envelopeId])).toEqual([
			["e2", "Funko", "gomez", "hobbies"],
			["e1", undefined, "gomez", "hobbies"],
			["e3", "Funko", "gomez", "hobbies"],
			["e4", "Funko", "gomez", "hobbies"],
		]);
		expect(plan.question).toBe("Also apply to 4 earlier entries?");
	});

	it("does not call a group row's own entry 'kept by a longer alias'", () => {
		const plan = run({ ids: ["f1", "f2", "f3", "f4"] });
		expect(plan.held.longer).toBe(1);
		expect(plan.heldWords).toEqual(["1 entry is kept by a longer alias."]);
	});

	it("honours the cap", () => {
		const plan = run({}, { cap: 1 });
		expect([plan.count, plan.total, plan.rest]).toEqual([1, 3, 2]);
	});

	it("asks nothing when no entry would change", () => {
		const snap = snapshot({ lines: [] });
		const plan = planOf({}, snap);
		const none = aliasMergeApplyPlan({ plan, snapshot: snap, today, envelopes: [], entries: [] });
		expect(none.question).toBe("");
	});
});

describe("the edges a sweep of the rule found", () => {
	it("the limits are two and forty rows", () => {
		expect([ALIAS_MERGE_MIN, ALIAS_MERGE_MAX]).toEqual([2, 40]);
	});

	it("the offered name is the one most rows share; among spellings of one name, the shorter", () => {
		const base = snapshot({
			aliases: [
				alias("h1", "Hemlock", "Hemlock & Co."),
				alias("h2", "Hemlock Store", "Hemlock & Co"),
				alias("h3", "Hemlock Online", "Hemlock Online"),
			],
		});
		// Two rows say the same company (the dot is not a difference); the shorter spelling is offered.
		expect(aliasMergeDefaults(base, ["h1", "h2", "h3"]).merchant).toBe("Hemlock & Co");
	});

	it("the row kept by default has the fewest words, then the fewest letters, then comes first in the table", () => {
		const base = snapshot({
			aliases: [
				alias("z1", "Alpha Box", "Alpha"),
				alias("z2", "Zed Box", "Zed"),
				alias("z3", "Zed Box Gift", "Zed Gift"),
			],
		});
		expect(aliasMergeDefaults(base, ["z1", "z2", "z3"]).keepId).toBe("z2");
		expect(aliasMergeDefaults(base, ["z1", "z3"]).keepId).toBe("z1");
	});

	it("when every row already says it, the summary counts nothing as changed", () => {
		const base = snapshot({
			aliases: [alias("k1", "Funko", "Funko"), alias("k2", "Funko Pop", "Funko")],
		});
		const checked = aliasMergeCheck(base, {
			ids: ["k1", "k2"],
			keepId: "k1",
			merchant: "Funko",
			envelopeId: "",
			owner: "",
			removeCovered: true,
		});
		expect(checked.ok && checked.plan.summary).toBe("2 aliases become Funko: 1 removed, 1 already right.");
	});

	describe("a row is removed only if its own words read the same either way the money went", () => {
		// "Cobweb" is kept; "Cobweb Subscription Plus" would be removed, but another company's "Subscription Plus" is longer than the
		// kept words, so without the row that company wins the line, unless a money movement takes the line for one direction.
		const table = (movement: Omit<MovementRow, "match">): AliasesSnapshot =>
			snapshot({
				aliases: [
					alias("w1", "Cobweb", "Cobweb"),
					alias("w2", "Cobweb Subscription Plus", "Cobweb Plus"),
					alias("w3", "Subscription Plus", "Plus Company"),
				],
				movements: [{ match: "Subscription Plus", ...movement }],
				lines: [],
			});
		const merge = (movement: Omit<MovementRow, "match">) =>
			aliasMergeCheck(table(movement), {
				ids: ["w1", "w2"],
				keepId: "w1",
				merchant: "Cobweb",
				envelopeId: "",
				owner: "",
				removeCovered: true,
			});

		it("stays when a movement saves money out but not money in", () => {
			const checked = merge({ moneyOut: "mortgage payback" });
			expect(checked.ok && checked.plan.removedIds).toEqual([]);
		});

		it("stays when a movement saves money in but not money out", () => {
			const checked = merge({ moneyIn: "mortgage borrow" });
			expect(checked.ok && checked.plan.removedIds).toEqual([]);
		});

		it("is removed when a movement takes the words both ways", () => {
			const checked = merge({ moneyIn: "mortgage borrow", moneyOut: "mortgage payback" });
			expect(checked.ok && checked.plan.removedIds).toEqual(["w2"]);
		});
	});
});
