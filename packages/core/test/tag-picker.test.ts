import { describe, expect, it } from "vitest";
import { pickTag, tagChoices, unpickTag, type DefinedTag, type TagWord } from "../src/index.ts";

const tag = (name: string, label: string, extra: Partial<DefinedTag> = {}): DefinedTag => ({
	id: `tag-${name}`,
	name,
	label,
	note: "",
	archived: false,
	...extra,
});
const bill = tag("bill", "Bill");
const gift = tag("gift", "Gift");
const eating = tag("eating-treat", "Eating out");
const tags = [bill, gift, eating];
const words: TagWord[] = [
	{ tag: "groceries", kind: "envelope" },
	{ tag: "gomez", kind: "owner" },
];

describe("tagChoices", () => {
	it("keeps the list's order and ticks what the note carries", () => {
		expect(tagChoices("Power #gift", tags).map((c) => [c.tag.name, c.picked])).toEqual([
			["bill", false],
			["gift", true],
			["eating-treat", false],
		]);
	});

	it("ticks a tag typed by its label, in any case, with _ or - for a space", () => {
		expect(tagChoices("Out #Eating_Out", tags).map((c) => c.picked)).toEqual([false, false, true]);
		expect(tagChoices("Out #BILL", tags).map((c) => c.picked)).toEqual([true, false, false]);
	});

	it("leaves a word on no list as plain text, and ticks nothing for a note with no tags", () => {
		expect(tagChoices("Dinner #pumpkins", tags).every((c) => !c.picked)).toBe(true);
		expect(tagChoices("", tags).every((c) => !c.picked)).toBe(true);
		expect(tagChoices("Bill money", tags).every((c) => !c.picked)).toBe(true);
	});

	it("lets an envelope's, a fund's or a person's word keep its meaning", () => {
		const clash = [tag("groceries", "Groceries"), tag("gomez", "Gomez"), gift];
		expect(tagChoices("#groceries #gomez #gift", clash, words).map((c) => c.picked)).toEqual([
			false,
			false,
			true,
		]);
	});

	it("offers nothing when there are no tags", () => {
		expect(tagChoices("Dinner #gift", [])).toEqual([]);
	});
});

describe("pickTag", () => {
	it("writes #name after the note, one space between", () => {
		expect(pickTag("Corner Grocer", bill, tags, 200)).toEqual({ ok: true, note: "Corner Grocer #bill" });
		expect(pickTag("Corner Grocer   ", bill, tags, 200)).toEqual({ ok: true, note: "Corner Grocer #bill" });
	});

	it("makes a blank note just the tag", () => {
		expect(pickTag("", bill, tags, 200)).toEqual({ ok: true, note: "#bill" });
		expect(pickTag("   ", bill, tags, 200)).toEqual({ ok: true, note: "#bill" });
	});

	it("adds a second tag after the first and leaves a split alone", () => {
		expect(pickTag("Hemlock #groceries:30 #shopping", gift, tags, 200)).toEqual({
			ok: true,
			note: "Hemlock #groceries:30 #shopping #gift",
		});
		expect(pickTag("Dinner #gift", bill, tags, 200)).toEqual({ ok: true, note: "Dinner #gift #bill" });
	});

	it("changes nothing when the note already carries it, however it is spelled", () => {
		expect(pickTag("Dinner #Gift", gift, tags, 200)).toEqual({ ok: true, note: "Dinner #Gift" });
		expect(pickTag("Out #eating_out", eating, tags, 200)).toEqual({ ok: true, note: "Out #eating_out" });
	});

	it("takes a note that ends exactly at the limit, and refuses one character more, in words", () => {
		const note = "x".repeat(200 - " #bill".length);
		expect(pickTag(note, bill, tags, 200)).toEqual({ ok: true, note: `${note} #bill` });
		expect(pickTag(`${note}y`, bill, tags, 200)).toEqual({
			ok: false,
			message: "There isn't room for #bill: a note holds 200 characters.",
		});
		expect(pickTag("", bill, tags, 4)).toEqual({
			ok: false,
			message: "There isn't room for #bill: a note holds 4 characters.",
		});
		expect(pickTag("", bill, tags, 5)).toEqual({ ok: true, note: "#bill" });
	});
});

describe("unpickTag", () => {
	it("takes the tag and its space out, and nothing else", () => {
		expect(unpickTag("Corner Grocer #bill", bill, tags)).toBe("Corner Grocer");
		expect(unpickTag("Corner #bill Grocer", bill, tags)).toBe("Corner Grocer");
		expect(unpickTag("#bill Corner Grocer", bill, tags)).toBe("Corner Grocer");
		expect(unpickTag("Dinner #gift #bill #pumpkins", bill, tags)).toBe("Dinner #gift #pumpkins");
	});

	it("takes out every spelling of the tag, and keeps the other tags and the user's spacing", () => {
		expect(unpickTag("A  B #gift #Gift #bill", gift, tags)).toBe("A  B #bill");
		expect(unpickTag("Out #eating_out #bill", eating, tags)).toBe("Out #bill");
	});

	it("keeps the punctuation before a tag", () => {
		expect(unpickTag("Dinner (#gift)", gift, tags)).toBe("Dinner ()");
	});

	it("takes a split amount with the tag, and leaves a note that doesn't carry it as it was", () => {
		expect(unpickTag("Dinner #gift:10", gift, tags)).toBe("Dinner");
		const same = "  Dinner   #bill ";
		expect(unpickTag(same, gift, tags)).toBe(same);
	});

	it("leaves an envelope's word alone even when a tag has the same word", () => {
		const clash = [tag("groceries", "Groceries")];
		expect(unpickTag("Lunch #groceries", clash[0] ?? gift, clash, words)).toBe("Lunch #groceries");
	});

	it("is the way back from picking", () => {
		const note = "Corner Grocer";
		const picked = pickTag(note, gift, tags, 200);
		expect(picked.ok && unpickTag(picked.note, gift, tags)).toBe(note);
	});
});

describe("the picker reads a note the way the note is typed", () => {
	const ticked = (note: string) => tagChoices(note, tags).map((c) => c.picked);

	it("ticks a tag that carries a split amount, and unticking takes the amount with it (what a tick and an untick do)", () => {
		expect(ticked("Power #bill:30")).toEqual([true, false, false]);
		expect(pickTag("Power #bill:30", bill, tags, 200)).toEqual({ ok: true, note: "Power #bill:30" });
		expect(unpickTag("Power #bill:30", bill, tags)).toBe("Power");
		expect(unpickTag("Power #bill:30 #gift", bill, tags)).toBe("Power #gift");
		// Ticking again after that writes the plain tag, no amount.
		expect(pickTag(unpickTag("Power #bill:30", bill, tags), bill, tags, 200)).toEqual({
			ok: true,
			note: "Power #bill",
		});
	});

	it("doesn't read a tag inside a longer word, either side: #billing and foo#bill are not #bill", () => {
		expect(ticked("Power #billing")).toEqual([false, false, false]);
		expect(ticked("Power foo#bill")).toEqual([false, false, false]);
		expect(ticked("Power #bill-ing #bills")).toEqual([false, false, false]);
		expect(pickTag("Power #billing", bill, tags, 200)).toEqual({ ok: true, note: "Power #billing #bill" });
		expect(unpickTag("Power #billing #bill", bill, tags)).toBe("Power #billing");
		expect(unpickTag("Power foo#bill", bill, tags)).toBe("Power foo#bill");
		expect(unpickTag("Power #billing", bill, tags)).toBe("Power #billing");
	});

	it("takes out each spelling when a tag is typed twice, whatever the case", () => {
		expect(ticked("Power #bill #Bill")).toEqual([true, false, false]);
		expect(unpickTag("Power #bill #Bill", bill, tags)).toBe("Power");
		expect(unpickTag("#bill Power #BILL", bill, tags)).toBe("Power");
		expect(pickTag("Power #bill #Bill", bill, tags, 200)).toEqual({ ok: true, note: "Power #bill #Bill" });
	});

	it("reads a tag at the start of the note and inside brackets", () => {
		expect(ticked("(#bill) Power")).toEqual([true, false, false]);
		expect(ticked("#bill Power")).toEqual([true, false, false]);
		expect(unpickTag("(#bill) Power", bill, tags)).toBe("() Power");
		expect(unpickTag("#bill Power", bill, tags)).toBe("Power");
		expect(unpickTag("#bill", bill, tags)).toBe("");
		expect(pickTag("(#bill)", bill, tags, 200)).toEqual({ ok: true, note: "(#bill)" });
	});

	it("counts a tag typed by its name and again by its label as one tick, and unticking takes both out", () => {
		expect(ticked("Out #eating-treat #Eating_Out")).toEqual([false, false, true]);
		expect(unpickTag("Out #eating-treat #Eating_Out #bill", eating, tags)).toBe("Out #bill");
		expect(pickTag("Out #Eating_Out", eating, tags, 200)).toEqual({ ok: true, note: "Out #Eating_Out" });
	});
});
