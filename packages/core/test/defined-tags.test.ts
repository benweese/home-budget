import { describe, expect, it } from "vitest";
import {
	TAG_NAME_MAX,
	labelKey,
	parseIsoDate,
	readNoteTags,
	resolveNoteTags,
	stripNoteTags,
	tagNameProblem,
	tagUsage,
	takenWordProblem,
	tidyTagLabel,
	tidyTagName,
	wordOwnerText,
	unlistedNoteTags,
	type DefinedTag,
	type TagUsageEntry,
	type TagWord,
} from "../src/index.ts";

const d = parseIsoDate;

const tag = (name: string, label: string, extra: Partial<DefinedTag> = {}): DefinedTag => ({
	id: `tag-${name}`,
	name,
	label,
	note: "",
	archived: false,
	...extra,
});

const defined: DefinedTag[] = [
	tag("bill", "Bill"),
	tag("subscription", "Subscription"),
	tag("eating-out-treat", "Treat night"),
	tag("old-fees", "Old fees", { archived: true }),
	tag("tax-year", "Tax year"),
];

const words: TagWord[] = [
	{ tag: "groceries", kind: "envelope" },
	{ tag: "eatingout", kind: "envelope" },
	{ tag: "fester", kind: "fund" },
	{ tag: "gomez", kind: "owner" },
];

describe("tag names", () => {
	it("tidies what was typed: spaces, one leading #, lower case", () => {
		expect(tidyTagName("  #Bill ")).toBe("bill");
		expect(tidyTagName("##bill")).toBe("#bill");
		expect(tidyTagLabel("  Eating   out  ")).toBe("Eating out");
	});

	it("takes lowercase letters and single hyphens only, the way every other tag in a note is read", () => {
		for (const ok of ["bill", "a", "eating-out", "a-b-c", "x".repeat(TAG_NAME_MAX)]) {
			expect(tagNameProblem(ok), ok).toBeUndefined();
		}
		for (const bad of [
			"Bill",
			"2026",
			"-bill",
			"bill-",
			"a--b",
			"eating out",
			"eating_out",
			"bill!",
			"#bill",
			"é",
			// A digit would change how notes that already hold `#A123` or `#xmas2` read, so no name has one.
			"tax2026",
			"a1",
			"tax-2026",
		]) {
			expect(tagNameProblem(bad), bad).toMatch(/lowercase letters and hyphens/);
		}
		expect(tagNameProblem("")).toBe("Enter a name for the tag.");
		expect(tagNameProblem("x".repeat(TAG_NAME_MAX + 1))).toBe(
			`Use at most ${String(TAG_NAME_MAX)} characters.`,
		);
	});

	it("says which meaning a word already has, comparing like the note reader (ignoring case, _ and -)", () => {
		expect(takenWordProblem("groceries", words)).toBe(
			"#groceries is already an envelope's tag, and that meaning stays. Pick another word.",
		);
		expect(takenWordProblem("eating-out", words)).toMatch(/already an envelope's tag/);
		expect(takenWordProblem("fester", words)).toMatch(/already a fund's tag/);
		expect(takenWordProblem("gomez", words)).toMatch(/already a person's tag/);
		expect(takenWordProblem("none", words)).toMatch(/takes a charge out of the envelopes/);
		expect(takenWordProblem("bill", words)).toBeUndefined();
	});

	it("matches a person's tag whatever its case in the list of words", () => {
		const cased: TagWord[] = [{ tag: "Gomez", kind: "owner" }];
		expect(resolveNoteTags("#gomez #GOMEZ", [], cased).map((t) => t.kind)).toEqual(["owner"]);
	});

	it("says nothing about whose a private envelope's word is, and reads that word as an envelope", () => {
		const hidden: TagWord[] = [
			...words,
			{ tag: "surprise", kind: "hidden" },
			{ tag: "private", kind: "hidden" },
		];
		expect(takenWordProblem("surprise", hidden)).toBe("#surprise can't be used as a tag. Pick another word.");
		expect(takenWordProblem("Private", hidden)).toBe("#Private can't be used as a tag. Pick another word.");
		expect(takenWordProblem("surprise", hidden)).not.toMatch(/envelope|fund|person/);
		expect(
			resolveNoteTags("#surprise #private", [tag("surprise", "Surprise")], hidden).map((t) => t.kind),
		).toEqual(["envelope", "envelope"]);
	});

	it("keys a label by its letters and digits", () => {
		expect(labelKey("Eating out!")).toBe("eatingout");
		expect(labelKey("Tax 2026")).toBe("tax2026");
	});

	it("a hand-typed #word with a digit after a letter is not a tag word: it reads as it always did", () => {
		const kinds = (note: string) => resolveNoteTags(note, defined, words).map((t) => t.name);
		expect(kinds("Order #A123 Hardware")).toEqual([]);
		expect(kinds("#tax2026 #xmas2")).toEqual([]);
		// The part before a hyphen and digit is the word, as it was.
		expect(kinds("Hardware #groceries-2:30")).toEqual(["groceries"]);
	});
});

describe("resolveNoteTags", () => {
	it("sorts each word: an owner, #none, an envelope or fund, a defined tag, else unknown", () => {
		const note = "Hemlock #groceries:30 #Bill #fester #gomez #none #wat #subscription";
		expect(resolveNoteTags(note, defined, words).map((t) => [t.text, t.kind])).toEqual([
			["#groceries:30", "envelope"],
			["#Bill", "defined"],
			["#fester", "fund"],
			["#gomez", "owner"],
			["#none", "none"],
			["#wat", "unknown"],
			["#subscription", "defined"],
		]);
	});

	it("gives a defined word its row, by name or by label, ignoring case, _ and -", () => {
		const row = (note: string) => resolveNoteTags(note, defined, words).at(0)?.tag?.name;
		expect(row("#BILL")).toBe("bill");
		expect(row("#eating_out_treat")).toBe("eating-out-treat");
		expect(row("#eatingouttreat")).toBe("eating-out-treat");
		// The label: "Treat night" is #treatnight, #treat-night or #Treat_Night.
		expect(row("#treat-night")).toBe("eating-out-treat");
		expect(row("#Treat_Night")).toBe("eating-out-treat");
		expect(row("#tax-year")).toBe("tax-year");
		expect(row("#TaxYear")).toBe("tax-year");
		expect(row("#tax-years")).toBeUndefined();
	});

	it("lets the name win over another tag's label", () => {
		const two = [tag("alpha", "Beta"), tag("beta", "Other")];
		expect(resolveNoteTags("#beta", two, []).at(0)?.tag?.name).toBe("beta");
	});

	it("never lets a defined tag take a word that already means something (existing meaning wins)", () => {
		// Defined first, an envelope added later with the same word: the note reads as the envelope.
		const clash = [
			tag("groceries", "Groceries"),
			tag("gomez", "Gomez"),
			tag("none", "None"),
			tag("fester", "Fester"),
		];
		expect(resolveNoteTags("#groceries #gomez #none #fester", clash, words).map((t) => t.kind)).toEqual([
			"envelope",
			"owner",
			"none",
			"fund",
		]);
		// Even by label.
		expect(resolveNoteTags("#groceries", [tag("food", "Groceries")], words).at(0)?.kind).toBe("envelope");
	});

	it("keeps an archived tag defined, so old notes keep their meaning", () => {
		const found = resolveNoteTags("#old-fees", defined, words).at(0);
		expect(found?.kind).toBe("defined");
		expect(found?.tag?.archived).toBe(true);
	});

	it("reads each word once, and keeps the split's amount on the first", () => {
		expect(resolveNoteTags("#bill #Bill #bill:5 #bill_", defined, words).map((t) => t.text)).toEqual([
			"#bill",
		]);
		expect(resolveNoteTags("#groceries:30 #shopping #groceries", [], words).map((t) => t.text)).toEqual([
			"#groceries:30",
			"#shopping",
		]);
	});

	it("reads plain text and a note with no tags as nothing", () => {
		expect(resolveNoteTags("", defined, words)).toEqual([]);
		expect(resolveNoteTags("Corner Grocer, no tags here # alone and word#bill", defined, words)).toEqual([]);
	});

	it("leaves the existing readers alone: envelope, owner and split tags still mean what they did", () => {
		const vocabulary = {
			envelopes: [
				{ tag: "groceries", envelopeId: "groceries" },
				{ tag: "shopping", envelopeId: "shopping" },
			],
			owners: [{ tag: "gomez", ownerId: "gomez" }],
		};
		const read = readNoteTags("Hemlock #groceries:30 #shopping #gomez #bill", 5_000, vocabulary);
		expect(read.owner).toBe("gomez");
		expect(read.envelopeParts).toEqual([
			{ envelopeId: "groceries", cents: 3_000 },
			{ envelopeId: "shopping", cents: 2_000 },
		]);
		expect(read.splitProblems).toEqual([]);
		// A defined tag is only text to the split reader, so it neither blocks nor changes a split.
		expect(stripNoteTags("Hemlock #groceries:30 #bill")).toBe("Hemlock");
	});

	it("strips what it always stripped and nothing more: a word with a digit stays in the note", () => {
		expect(stripNoteTags("Taxes #tax-year paid")).toBe("Taxes paid");
		expect(stripNoteTags("Taxes #tax2026 paid")).toBe("Taxes #tax2026 paid");
		expect(stripNoteTags("Order #A123 Hardware")).toBe("Order #A123 Hardware");
	});
});

describe("unlistedNoteTags", () => {
	it("lists the unknown words, most used first, each note counting a word once", () => {
		const notes = [
			"Pumpkins #pumpkin",
			"#Pumpkin #pumpkin again",
			"#cobweb_repair",
			"#cobweb-repair #cobweb-repair",
			"#bill #groceries #gomez #none #fester",
			"#zed",
			"no tags",
		];
		expect(unlistedNoteTags(notes, defined, words)).toEqual([
			{ name: "cobweb-repair", count: 2 },
			{ name: "pumpkin", count: 2 },
			{ name: "zed", count: 1 },
		]);
	});

	it("breaks a tie by name, and leaves out a word that couldn't be a list name", () => {
		expect(unlistedNoteTags(["#b", "#a", "#c-"], [], [])).toEqual([
			{ name: "a", count: 1 },
			{ name: "b", count: 1 },
		]);
		expect(unlistedNoteTags(["#" + "x".repeat(TAG_NAME_MAX + 1)], [], [])).toEqual([]);
		expect(unlistedNoteTags([], defined, words)).toEqual([]);
	});
});

describe("tagUsage", () => {
	const entry = (date: string, amountCents: number, note: string): TagUsageEntry => ({
		date: d(date),
		amountCents,
		note,
	});
	const range = { from: d("2026-12-01"), to: d("2026-12-31") };

	it("counts entries and totals out and in apart, in whole cents", () => {
		const usage = tagUsage(
			[
				entry("2026-12-02", -12_000, "Power #bill"),
				entry("2026-12-03", -4_550, "Streaming #subscription"),
				entry("2026-12-04", -999, "Box #subscription #bill"),
				entry("2026-12-05", 2_500, "Refund #subscription"),
				entry("2026-12-06", 0, "Free month #subscription"),
				entry("2026-12-07", -300, "Just an envelope #groceries"),
				entry("2026-12-08", -100, "Nothing at all"),
			],
			defined,
			range,
			words,
		);
		expect(usage.rows).toEqual([
			{
				tagId: "tag-subscription",
				name: "subscription",
				label: "Subscription",
				archived: false,
				count: 4,
				outCents: 5_549,
				inCents: 2_500,
			},
			{
				tagId: "tag-bill",
				name: "bill",
				label: "Bill",
				archived: false,
				count: 2,
				outCents: 12_999,
				inCents: 0,
			},
		]);
		expect(usage.untaggedCount).toBe(2);
		expect(usage.unlisted).toEqual([]);
	});

	it("counts an entry once under a tag however many ways its note spells it (the name and the label)", () => {
		const labelled = [tag("sub", "Subscription"), tag("bill", "Bill")];
		const usage = tagUsage(
			[
				entry("2026-12-02", -1_000, "Box #sub #subscription"),
				entry("2026-12-03", -2_000, "Box #Subscription #SUB #sub:5 #bill"),
				entry("2026-12-04", 500, "Back #sub #subscription"),
			],
			labelled,
			range,
			words,
		);
		expect(usage.rows.map((r) => [r.name, r.count, r.outCents, r.inCents])).toEqual([
			["sub", 3, 3_000, 500],
			["bill", 1, 2_000, 0],
		]);
		// An unknown word spelled twice is one use too.
		const unknown = tagUsage([entry("2026-12-02", -700, "#pumpkin #Pumpkin")], [], range, words);
		expect(unknown.unlisted).toEqual([{ name: "pumpkin", count: 1, outCents: 700, inCents: 0 }]);
	});

	it("keeps the range's two days and leaves out the days around it", () => {
		const usage = tagUsage(
			[
				entry("2026-11-30", -100, "#bill"),
				entry("2026-12-01", -200, "#bill"),
				entry("2026-12-31", -400, "#bill"),
				entry("2027-01-01", -800, "#bill"),
			],
			defined,
			range,
		);
		expect(usage.rows.map((r) => [r.count, r.outCents])).toEqual([[2, 600]]);
		expect(usage.untaggedCount).toBe(0);
	});

	it("counts an archived tag, a tag read by its label, and offers the unknown words with their totals", () => {
		const usage = tagUsage(
			[
				entry("2026-12-02", -100, "#old-fees"),
				entry("2026-12-03", -250, "#treat-night"),
				entry("2026-12-04", -700, "#pumpkin #bill"),
				entry("2026-12-05", 90, "#Pumpkin"),
			],
			defined,
			range,
			words,
		);
		expect(usage.rows.map((r) => [r.name, r.archived, r.count, r.outCents])).toEqual([
			["bill", false, 1, 700],
			["eating-out-treat", false, 1, 250],
			["old-fees", true, 1, 100],
		]);
		expect(usage.unlisted).toEqual([{ name: "pumpkin", count: 2, outCents: 700, inCents: 90 }]);
		expect(usage.untaggedCount).toBe(1);
	});

	it("never counts a word that already meant something, even when a tag on the list has the same word", () => {
		const clash = [tag("groceries", "Groceries")];
		const usage = tagUsage([entry("2026-12-02", -100, "#groceries")], clash, range, words);
		expect(usage.rows).toEqual([]);
		expect(usage.untaggedCount).toBe(1);
		// Without the words it can't know, so it counts (the caller says what is taken).
		expect(tagUsage([entry("2026-12-02", -100, "#groceries")], clash, range).rows).toHaveLength(1);
	});

	it("is empty for no entries", () => {
		expect(tagUsage([], defined, range)).toEqual({ rows: [], unlisted: [], untaggedCount: 0 });
	});

	it("lists the unknown words most used first, then by name", () => {
		const usage = tagUsage(
			[
				entry("2026-12-02", -100, "#zeta #alpha"),
				entry("2026-12-03", -100, "#zeta #mu"),
				entry("2026-12-04", -100, "#zeta #alpha"),
			],
			defined,
			range,
		);
		expect(usage.unlisted.map((u) => [u.name, u.count])).toEqual([
			["zeta", 3],
			["alpha", 2],
			["mu", 1],
		]);
	});

	it("breaks a tie by name", () => {
		const usage = tagUsage([entry("2026-12-02", -1, "#subscription #bill")], defined, range);
		expect(usage.rows.map((r) => r.name)).toEqual(["bill", "subscription"]);
	});
});

describe("a debt's word (MR-484)", () => {
	it("is a word that already means something, said as a debt's tag", () => {
		expect(wordOwnerText("debt")).toBe("a debt's tag");
		expect(takenWordProblem("examplecard", [{ tag: "examplecard", kind: "debt" }])).toBe(
			"#examplecard is already a debt's tag, and that meaning stays. Pick another word.",
		);
		expect(wordOwnerText("fund")).toBe("a fund's tag");
	});

	it("reads in a note as a debt's tag, not an envelope's", () => {
		const out = resolveNoteTags("Paid #examplecard:20", [], [{ tag: "examplecard", kind: "debt" }]);
		expect(out).toEqual([{ text: "#examplecard:20", name: "examplecard", kind: "debt" }]);
	});
});
