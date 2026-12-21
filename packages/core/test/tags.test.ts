import { describe, expect, it } from "vitest";
import {
	NOTE_TAG_PATTERN,
	editDistance,
	noteTags,
	stripNoteTags,
	parseTagAliases,
	readNoteTags,
	removeNoteTags,
	tagSpellings,
	withTagAliases,
	type TagVocabulary,
} from "../src/index.ts";

const vocabulary: TagVocabulary = {
	envelopes: [
		{ tag: "snacks", envelopeId: "env-snacks" },
		{ tag: "snack", envelopeId: "env-snacks" },
		{ tag: "games", envelopeId: "env-games" },
		{ tag: "eatingout", envelopeId: "env-out" },
	],
	owners: [
		{ tag: "pat", ownerId: "p1" },
		{ tag: "sam", ownerId: "p2" },
		{ tag: "household", ownerId: "household" },
	],
};
const read = (note: string, amountCents = -10_000) => readNoteTags(note, amountCents, vocabulary);

describe("noteTags", () => {
	it("finds tags and amount parts, not inside words or after another #", () => {
		expect(noteTags("Corner Deli #snacks:62 #games, mail#pat ##sam #9x")).toEqual([
			{ name: "snacks", part: ":62", text: "#snacks:62" },
			{ name: "games", part: "", text: "#games" },
		]);
	});
});

describe("removeNoteTags", () => {
	it("takes out the tags it is told to, each with the space before it", () => {
		expect(removeNoteTags("Lunch #a #b #c", (n) => n === "b")).toBe("Lunch #a #c");
		expect(removeNoteTags("Lunch #a #b", (n) => n === "b")).toBe("Lunch #a");
	});

	it("asks about each word as typed, and takes the split amount with it", () => {
		const asked: string[] = [];
		expect(
			removeNoteTags("x #Eating_Out:12.50 #y", (n) => {
				asked.push(n);
				return n === "Eating_Out";
			}),
		).toBe("x #y");
		expect(asked).toEqual(["Eating_Out", "y"]);
	});

	it("keeps a note with nothing to take out exactly as it was, spaces and all", () => {
		const note = "  Lunch   #a  ";
		expect(removeNoteTags(note, () => false)).toBe(note);
		expect(removeNoteTags("no tags here", () => true)).toBe("no tags here");
	});

	it("leaves the character before a tag that isn't a space, and drops the space left at the start", () => {
		expect(removeNoteTags("(#a)", () => true)).toBe("()");
		expect(removeNoteTags("#a Lunch", () => true)).toBe("Lunch");
		expect(removeNoteTags("a,#b", (n) => n === "b")).toBe("a,");
	});

	it("doesn't touch a # inside a word", () => {
		expect(removeNoteTags("item#4 #a", () => true)).toBe("item#4");
	});
});

/** The pattern notes were read with before the defined tag list (copied here on purpose: it must never drift). */
// eslint-disable-next-line security/detect-unsafe-regex -- no nested repetition; runs on one short note
const LEGACY_TAG = /(^|[^\w#])#([a-z][a-z_-]*)(:[^\s#]*)?(?!\w)/gi;

describe("the note reader reads every existing note as it always did", () => {
	const notes = [
		"Hardware #groceries-2:30",
		"Hardware #groceries-2",
		"#none-2",
		"#none-2:5 #shopping",
		"#xmas:34",
		"#xmas2",
		"Order #A123 Hardware",
		"#tax2026",
		"#tax-2026",
		"#tax_2026 paid",
		"#a1",
		"#a_1:5",
		"#eating-out:12.50 #Eating_Out",
		"#groceries:62 #shopping",
		"mail#pat ##sam #9x #-x",
		"(#bill) and [#gift]",
		"#bill, #gift. #fun!",
		"#snacks:$5.5,#games",
		"#éclair #naïve",
		"#x_ #y- #_z",
		"café #latte2 later",
		"",
		"no tags # at all",
	];

	it.each(notes)("%s", (note) => {
		const old = [...note.matchAll(LEGACY_TAG)].map((m) => [m.index, m[0], m[1], m[2], m[3]]);
		const now = [...note.matchAll(NOTE_TAG_PATTERN)].map((m) => [m.index, m[0], m[1], m[2], m[3]]);
		expect(now).toEqual(old);
		expect(stripNoteTags(note)).toBe(note.replace(LEGACY_TAG, "$1").replace(/\s+/g, " ").trim());
	});

	it("is the very same pattern, so a note that read one way can't read another", () => {
		expect(NOTE_TAG_PATTERN.source).toBe(LEGACY_TAG.source);
		expect(NOTE_TAG_PATTERN.flags).toBe(LEGACY_TAG.flags);
	});

	it("pins what a word with a digit reads as: the letters before it when a hyphen or an underscore comes first, else plain text", () => {
		expect(noteTags("Hardware #groceries-2:30").map((t) => t.text)).toEqual(["#groceries"]);
		expect(noteTags("#none-2").map((t) => t.text)).toEqual(["#none"]);
		expect(noteTags("#xmas:34").map((t) => t.text)).toEqual(["#xmas:34"]);
		expect(noteTags("Order #A123 Hardware")).toEqual([]);
		expect(noteTags("#tax2026 #xmas2")).toEqual([]);
		expect(stripNoteTags("Order #A123 Hardware")).toBe("Order #A123 Hardware");
	});

	it("reads #none-2 as #none and #snacks-2 as #snacks, as a split, with no look-alike", () => {
		expect(read("Hardware #snacks-2").envelopeParts).toEqual([{ envelopeId: "env-snacks", cents: 10_000 }]);
		expect(read("#none-2").envelopeParts).toEqual([]);
		expect(read("Order #A123 Hardware").lookAlikes).toEqual([]);
		expect(read("#snacks2").lookAlikes).toEqual([]);
	});
});

describe("editDistance", () => {
	it("counts a swapped pair as one change", () => {
		expect(editDistance("sncaks", "snacks", 2)).toBe(1);
		expect(editDistance("snaks", "snacks", 2)).toBe(1);
		expect(editDistance("cat", "dog", 2)).toBe(3);
		expect(editDistance("a", "abcdef", 2)).toBe(3);
	});
});

describe("readNoteTags: envelopes", () => {
	it("a lone tag puts the whole entry in the envelope", () => {
		expect(read("Corner Deli #snacks").envelopeParts).toEqual([{ envelopeId: "env-snacks", cents: 10_000 }]);
	});

	it("splits, with one part taking the rest, adding other spellings together", () => {
		expect(read("#snacks:62 #games").envelopeParts).toEqual([
			{ envelopeId: "env-snacks", cents: 6_200 },
			{ envelopeId: "env-games", cents: 3_800 },
		]);
		expect(read("#snacks:12.5 #snack:$7.50 #games").envelopeParts).toEqual([
			{ envelopeId: "env-snacks", cents: 2_000 },
			{ envelopeId: "env-games", cents: 8_000 },
		]);
	});

	it("matches tags ignoring case, _ and -", () => {
		expect(read("#Eating-Out").envelopeParts).toEqual([{ envelopeId: "env-out", cents: 10_000 }]);
		expect(read("#eating_out").envelopeParts).toEqual([{ envelopeId: "env-out", cents: 10_000 }]);
	});

	it("#none takes the entry, or a part, out of the envelopes", () => {
		expect(read("#none").envelopeParts).toEqual([]);
		expect(read("#snacks:30 #none").envelopeParts).toEqual([{ envelopeId: "env-snacks", cents: 3_000 }]);
	});

	it("names the tag as typed in a problem, #none too", () => {
		expect(read("#snacks:100 #none").splitProblems).toEqual([
			"the parts add up to $100.00, leaving nothing for the #none part (the entry is $100.00)",
		]);
	});

	it("reads money in by its size", () => {
		expect(read("#snacks:40 #games", 10_000).envelopeParts).toEqual([
			{ envelopeId: "env-snacks", cents: 4_000 },
			{ envelopeId: "env-games", cents: 6_000 },
		]);
	});

	it("an empty amount after : is a problem", () => {
		expect(read("#snacks: #games").splitProblems).toEqual([
			'#snacks:: the amount after ":" must be like 62 or 12.50',
		]);
	});

	it("gives no parts without envelope tags", () => {
		expect(read("Corner Deli").envelopeParts).toBeUndefined();
	});

	it.each([
		["#snacks:62 #games:30", "the parts add up to $92.00 but the entry is $100.00"],
		["#snacks #games", "only one part can leave its amount off and take the rest"],
		["#snacks:abc #games", '#snacks:abc: the amount after ":" must be like 62 or 12.50'],
		["#snacks:0 #games", '#snacks:0: the amount after ":" must be like 62 or 12.50'],
		["#snacks:1.234 #games", '#snacks:1.234: the amount after ":" must be like 62 or 12.50'],
		[
			"#snacks:100 #games",
			"the parts add up to $100.00, leaving nothing for the #games part (the entry is $100.00)",
		],
	])("%s is a split problem, and gives no parts", (note, problem) => {
		const tags = read(note);
		expect(tags.splitProblems).toEqual([problem]);
		expect(tags.envelopeParts).toBeUndefined();
	});
});

describe("readNoteTags: owners", () => {
	it("reads one owner tag", () => {
		expect(read("Corner Deli #sam").owner).toBe("p2");
		expect(read("#SAM #sam").owner).toBe("p2");
	});

	it("matches owner tags on case only, not _ or -", () => {
		expect(read("#house-hold").owner).toBeUndefined();
		expect(read("#HouseHold").owner).toBe("household");
	});

	it("flags an owner tag with an amount, and two owners", () => {
		expect(read("#sam:20")).toMatchObject({ ownerProblems: ["#sam:20: an owner tag can't take an amount"] });
		const two = read("#sam #pat");
		expect(two.ownerProblems).toEqual(["two owners in one note: keep one"]);
		expect(two.owner).toBeUndefined();
	});
});

describe("readNoteTags: look-alikes", () => {
	it("suggests the known tag a typo looks like", () => {
		expect(read("#snakcs #houshold #sma").lookAlikes).toEqual([
			{ text: "#snakcs", suggestion: "#snacks" },
			{ text: "#houshold", suggestion: "#household" },
			{ text: "#sma", suggestion: "#sam" },
		]);
	});

	it("allows two letters off for tags of 8 or more letters, one for shorter", () => {
		expect(read("#housholt").lookAlikes).toEqual([{ text: "#housholt", suggestion: "#household" }]);
		expect(read("#snkcs").lookAlikes).toEqual([]);
	});

	it("suggests the tag as spelled in settings", () => {
		const v: TagVocabulary = { envelopes: [{ tag: "Eating_Out", envelopeId: "env-out" }], owners: [] };
		expect(readNoteTags("#eatingot", -100, v).lookAlikes).toEqual([
			{ text: "#eatingot", suggestion: "#Eating_Out" },
		]);
	});

	it("leaves other tags alone", () => {
		expect(read("#vacation #ffund").lookAlikes).toEqual([]);
	});

	it("a look-alike doesn't block the rest", () => {
		const tags = read("#snacks #houshold");
		expect(tags.envelopeParts).toEqual([{ envelopeId: "env-snacks", cents: 10_000 }]);
		expect(tags.splitProblems).toEqual([]);
	});
});

describe("parseTagAliases", () => {
	it("reads a JSON object of tag -> other spellings", () => {
		expect(parseTagAliases('{"groceries":["grocery","grocer"],"pat":["patrick"]}')).toEqual({
			aliases: { groceries: ["grocery", "grocer"], pat: ["patrick"] },
			problems: [],
		});
		expect(parseTagAliases("{}")).toEqual({ aliases: {}, problems: [] });
	});
	it("says in plain words when the list can't be read, and then has no spellings", () => {
		const unreadable =
			'The tag spellings in Settings can\'t be read. Use a JSON list like {"tag": ["spelling"]}.';
		for (const bad of ["", "nope", "[]", "null", "3", '{"a":"b"}', '{"a":[1]}', '{"a":["ok",2]}']) {
			expect(parseTagAliases(bad)).toEqual({ aliases: {}, problems: [unreadable] });
		}
	});
	it("accepts spellings with letters, '_' and '-' in any case", () => {
		expect(parseTagAliases('{"eatingout":["dining-out","Dining_Out","a"]}')).toEqual({
			aliases: { eatingout: ["dining-out", "Dining_Out", "a"] },
			problems: [],
		});
	});
	it("refuses spellings that couldn't be a tag, naming the spelling", () => {
		const out = parseTagAliases('{"groceries":["fine","two words","#hash","","9lives"]}');
		expect(out.aliases).toEqual({ groceries: ["fine"] });
		expect(out.problems).toEqual([
			'"two words" can\'t be a tag spelling: use letters, "_" or "-", starting with a letter.',
			'"#hash" can\'t be a tag spelling: use letters, "_" or "-", starting with a letter.',
			'"" can\'t be a tag spelling: use letters, "_" or "-", starting with a letter.',
			'"9lives" can\'t be a tag spelling: use letters, "_" or "-", starting with a letter.',
		]);
	});
});

describe("withTagAliases", () => {
	const add = (aliases: Record<string, string[]>) => withTagAliases(vocabulary, aliases);

	it("adds each spelling next to its tag: an envelope's or an owner's", () => {
		const { vocabulary: out, problems } = add({ eatingout: ["restaurants"], pat: ["patrick"] });
		expect(problems).toEqual([]);
		expect(out.envelopes).toContainEqual({ tag: "restaurants", envelopeId: "env-out" });
		expect(out.owners).toContainEqual({ tag: "patrick", ownerId: "p1" });
		expect(out.envelopes).toHaveLength(vocabulary.envelopes.length + 1);
		expect(out.owners).toHaveLength(vocabulary.owners.length + 1);
	});
	it("lets the parser read a note with the other spelling, as the envelope's tag", () => {
		const { vocabulary: out } = add({ eatingout: ["dining_out", "restaurants"], pat: ["patrick"] });
		const read = (note: string) => readNoteTags(note, -10_000, out);
		expect(read("Cafe #restaurants").envelopeParts).toEqual([{ envelopeId: "env-out", cents: 10_000 }]);
		expect(read("Cafe #Dining-Out").envelopeParts).toEqual([{ envelopeId: "env-out", cents: 10_000 }]);
		expect(read("Cafe #eatingout:40 #restaurants").envelopeParts).toEqual([
			{ envelopeId: "env-out", cents: 10_000 },
		]);
		expect(read("Cafe #patrick").owner).toBe("p1");
		expect(read("Cafe #restaurants").lookAlikes).toEqual([]);
	});
	it("without the spelling the same note is a look-alike or nothing: it needs the data", () => {
		expect(read("Cafe #restaurants").envelopeParts).toBeUndefined();
	});
	it("finds a tag the way a note does: ignoring case, '_' and '-' for envelopes, case only for owners", () => {
		const { vocabulary: out, problems } = add({ "Eating-Out": ["dining"], PAT: ["paddy"] });
		expect(problems).toEqual([]);
		expect(out.envelopes).toContainEqual({ tag: "dining", envelopeId: "env-out" });
		expect(out.owners).toContainEqual({ tag: "paddy", ownerId: "p1" });
	});
	it("ignores a spelling that only repeats its own tag or another spelling of it, without a problem", () => {
		const { vocabulary: out, problems } = add({ snacks: ["snacks", "SNACK", "Snacks", "treats", "treats"] });
		expect(problems).toEqual([]);
		expect(out.envelopes.filter((e) => e.envelopeId === "env-snacks").map((e) => e.tag)).toEqual([
			"snacks",
			"snack",
			"treats",
		]);
	});
	it("ignores and reports a spelling already used for a different tag, without naming that tag", () => {
		const { vocabulary: out, problems } = add({ games: ["snacks", "pat", "household", "none", "fun"] });
		expect(problems).toEqual([
			"#snacks is already a tag or another tag's spelling, so it is ignored.",
			"#pat is already a tag or another tag's spelling, so it is ignored.",
			"#household is already a tag or another tag's spelling, so it is ignored.",
			"#none is already a tag or another tag's spelling, so it is ignored.",
		]);
		expect(out.envelopes.filter((e) => e.envelopeId === "env-games").map((e) => e.tag)).toEqual([
			"games",
			"fun",
		]);
		expect(out.envelopes.find((e) => e.tag === "snacks")?.envelopeId).toBe("env-snacks");
	});
	it("compares an owner's spelling ignoring case only", () => {
		const { vocabulary: out, problems } = add({ games: ["PAT", "Sam"], pat: ["Patty"] });
		expect(problems).toEqual([
			"#PAT is already a tag or another tag's spelling, so it is ignored.",
			"#Sam is already a tag or another tag's spelling, so it is ignored.",
		]);
		expect(out.owners.map((o) => o.tag)).toEqual(["pat", "sam", "household", "Patty"]);
	});
	it("reports a tag nothing uses, and skips its spellings", () => {
		const { vocabulary: out, problems } = add({ ghosts: ["boo"] });
		expect(problems).toEqual(["Nothing is tagged #ghosts, so its spellings are ignored."]);
		expect(out).toEqual(vocabulary);
	});
	it("keeps the list in order and leaves the input alone", () => {
		const before = JSON.stringify(vocabulary);
		const { vocabulary: out } = add({ snacks: ["treats"], games: ["fun"] });
		expect(out.envelopes.map((e) => e.tag)).toEqual([
			"snacks",
			"snack",
			"games",
			"eatingout",
			"treats",
			"fun",
		]);
		expect(JSON.stringify(vocabulary)).toBe(before);
	});
});

describe("tagSpellings", () => {
	it("lists the other spellings of a tag, found the way notes read tags", () => {
		const aliases = { "Eating-Out": ["dining", "restaurants"], pat: ["patrick"] };
		expect(tagSpellings(aliases, "eatingout")).toEqual(["dining", "restaurants"]);
		expect(tagSpellings(aliases, "PAT")).toEqual(["patrick"]);
		expect(tagSpellings(aliases, "p-a-t")).toEqual(["patrick"]);
		expect(tagSpellings(aliases, "pa")).toEqual([]);
		expect(tagSpellings(aliases, "games")).toEqual([]);
	});
});

describe("readNoteTags with debt tags (MR-486)", () => {
	const withDebts: TagVocabulary = {
		...vocabulary,
		debts: [
			{ tag: "examplecard", debtId: "debt-a" },
			{ tag: "sample-loan", debtId: "debt-b" },
		],
	};
	const readDebts = (note: string, amountCents = -20_000) => readNoteTags(note, amountCents, withDebts);

	it("splits one payment across debts by amount, a bare tag taking the rest", () => {
		const tags = readDebts("Agency payment #examplecard:120 #sample-loan");
		expect(tags.splitProblems).toEqual([]);
		expect(tags.debtParts).toEqual([
			{ debtId: "debt-a", cents: 12_000 },
			{ debtId: "debt-b", cents: 8_000 },
		]);
		// A debt takes its part out of the envelopes, like #none: no envelope part.
		expect(tags.envelopeParts).toEqual([]);
	});

	it("reads a lone debt tag as the whole payment", () => {
		expect(readDebts("Card #examplecard").debtParts).toEqual([{ debtId: "debt-a", cents: 20_000 }]);
	});

	it("mixes envelope and debt parts and holds them to the total", () => {
		const tags = readDebts("Mixed #games:50 #examplecard", -20_000);
		expect(tags.envelopeParts).toEqual([{ envelopeId: "env-games", cents: 5_000 }]);
		expect(tags.debtParts).toEqual([{ debtId: "debt-a", cents: 15_000 }]);
		const over = readDebts("Mixed #games:150 #examplecard:100", -20_000);
		expect(over.splitProblems.length).toBeGreaterThan(0);
		expect(over.debtParts).toBeUndefined();
	});

	it("reads a debt tag in any case or with dashes, and adds two spellings of one debt together", () => {
		expect(readDebts("x #ExampleCard:50 #examplecard").debtParts).toEqual([
			{ debtId: "debt-a", cents: 20_000 },
		]);
		expect(readDebts("x #sampleloan").debtParts).toEqual([{ debtId: "debt-b", cents: 20_000 }]);
	});

	it("refuses an amount that can't be read, the way an envelope's is", () => {
		const bad = readDebts("x #examplecard:abc");
		expect(bad.splitProblems).toEqual(['#examplecard:abc: the amount after ":" must be like 62 or 12.50']);
		expect(bad.debtParts).toBeUndefined();
	});

	it("gives no debt parts when no debt tag is used, and the envelope result is the same as without debts", () => {
		const note = "Corner Deli #snacks:62 #games";
		expect(readDebts(note)).toEqual(read(note, -20_000));
		expect("debtParts" in readDebts(note)).toBe(false);
	});

	it("keeps an envelope's tag an envelope's, and warns about a look-alike of a debt tag", () => {
		const tags = readDebts("x #examplecrad");
		expect(tags.lookAlikes).toEqual([{ text: "#examplecrad", suggestion: "#examplecard" }]);
	});

	it("is unchanged for a vocabulary with no debts at all", () => {
		expect(readNoteTags("x #examplecard", -100, vocabulary)).toEqual(read("x #examplecard", -100));
		expect("debtParts" in read("x #examplecard", -100)).toBe(false);
	});
});

describe("a debt's tag next to other words (MR-484, MR-486)", () => {
	const both: TagVocabulary = {
		...vocabulary,
		debts: [
			{ tag: "games", debtId: "debt-games" },
			{ tag: "dup-card", debtId: "debt-first" },
			{ tag: "dupcard", debtId: "debt-second" },
		],
	};

	it("an envelope's tag wins a word a debt also has, so it never moves the debt", () => {
		const tags = readNoteTags("x #games:30", -10_000, both);
		expect(tags.debtParts).toBeUndefined();
		expect(readNoteTags("x #games", -10_000, both).envelopeParts).toEqual([
			{ envelopeId: "env-games", cents: 10_000 },
		]);
	});

	it("two debts with the same word (as notes read it): the first one has it", () => {
		expect(readNoteTags("x #dupcard", -10_000, both).debtParts).toEqual([
			{ debtId: "debt-first", cents: 10_000 },
		]);
	});

	it("other spellings of an envelope's tag are added and the debts' tags go along", () => {
		const out = withTagAliases(both, { snacks: ["munchies"] }).vocabulary;
		expect(out.debts).toEqual(both.debts);
		expect(out.envelopes.some((e) => e.tag === "munchies")).toBe(true);
		expect("debts" in withTagAliases(vocabulary, {}).vocabulary).toBe(false);
	});
});
