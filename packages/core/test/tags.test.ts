import { describe, expect, it } from "vitest";
import { editDistance, noteTags, readNoteTags, type TagVocabulary } from "../src/index.ts";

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
