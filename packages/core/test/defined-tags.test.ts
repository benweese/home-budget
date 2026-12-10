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
	tag("tax2026", "Tax 2026"),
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

	it("takes lowercase letters, digits and single hyphens, starting with a letter", () => {
		for (const ok of ["bill", "a", "eating-out", "tax2026", "a1-b2-c3", "x".repeat(TAG_NAME_MAX)]) {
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
		]) {
			expect(tagNameProblem(bad), bad).toMatch(/lowercase letters, digits and hyphens/);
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
		expect(resolveNoteTags("#gomez #GOMEZ2", [], cased).map((t) => t.kind)).toEqual(["owner", "unknown"]);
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
		expect(row("#tax2026")).toBe("tax2026");
		expect(row("#tax-2026")).toBe("tax2026");
		expect(row("#tax2027")).toBeUndefined();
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

	it("reads a tag with digits, which the note reader now strips too", () => {
		expect(stripNoteTags("Taxes #tax2026 paid")).toBe("Taxes paid");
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
