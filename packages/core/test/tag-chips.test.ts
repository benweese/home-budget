import { describe, expect, it } from "vitest";
import {
	ledgerView,
	lineTagChips,
	PRIVATE_DESCRIPTION,
	tagSearchPath,
	type LedgerEntryView,
	type PickerTag,
	type TagWord,
} from "../src/index.ts";
import { d, entry, ledgerOf, now, weekly } from "./ledger-fixture.ts";

const tag = (name: string, label: string, archived = false): PickerTag => ({
	id: `tag-${name}`,
	name,
	label,
	archived,
});
const defined = [tag("gift", "Gift"), tag("bill", "Bill"), tag("old-fees", "Old fees", true)];
const words: TagWord[] = [{ tag: "groceries", kind: "envelope" }];

describe("lineTagChips (MR-275)", () => {
	it("makes one chip for a defined tag, however many spellings the note uses", () => {
		expect(lineTagChips("Dinner #gift #Gift", defined, words)).toEqual([
			{ tagId: "tag-gift", label: "Gift", query: "gift" },
		]);
	});

	it("makes one chip when the name and the label are both written", () => {
		const night = [tag("eating-out-treat", "Treat night")];
		expect(lineTagChips("Out #treat-night #eating-out-treat", night, []).map((c) => c.query)).toEqual([
			"treat-night",
		]);
	});

	it("keeps the order the tags are written in and the spelling the note used", () => {
		expect(lineTagChips("Power #bill then #gift", defined, words).map((c) => c.label)).toEqual([
			"Bill",
			"Gift",
		]);
		expect(lineTagChips("Old fees #OLD-FEES", defined, words).map((c) => c.query)).toEqual(["OLD-FEES"]);
	});

	it("leaves out envelope words, unknown words and a note with no tags", () => {
		expect(lineTagChips("Corner Grocer #groceries #pumpkins", defined, words)).toEqual([]);
		expect(lineTagChips("Plain note", defined, words)).toEqual([]);
		expect(lineTagChips("", defined, words)).toEqual([]);
	});

	it("keeps an archived tag so an old note keeps its meaning", () => {
		expect(lineTagChips("Fees #old-fees", defined, words).map((c) => c.label)).toEqual(["Old fees"]);
	});

	it("lets an envelope's meaning win over a defined tag of the same word", () => {
		expect(lineTagChips("x #gift", defined, [{ tag: "gift", kind: "envelope" }])).toEqual([]);
	});

	it("has no chips with no tag list", () => {
		expect(lineTagChips("x #gift", [], words)).toEqual([]);
	});
});

describe("tagSearchPath", () => {
	it("asks the Search page for the word and keeps the other switches in the address", () => {
		expect(tagSearchPath("/ledger/search", "gift")).toBe("/ledger/search?tag=gift");
		expect(tagSearchPath("/ledger/search", "gift", "?as=admin")).toBe("/ledger/search?as=admin&tag=gift");
		expect(tagSearchPath("/ledger/search", "a b&c", "?tag=old")).toBe("/ledger/search?tag=a+b%26c");
	});
});

describe("chips on the Ledger's lines (MR-275)", () => {
	const lines = (view: ReturnType<typeof ledgerView>): LedgerEntryView[] =>
		view.columns.flatMap((c) => c.entries);
	const snapshot = (note: string, privateBy?: string) =>
		ledgerOf({
			envelopes: [weekly("groceries", "Groceries", 10_000)],
			entries: [entry("2026-12-03", -2_500, { id: "x1", note })],
			...(privateBy === undefined
				? {}
				: { facts: [{ entryId: "x1", source: "typed", confirmed: false, privateBy }] }),
		});

	it("puts a defined tag on the line and nothing for other words", () => {
		const view = ledgerView(snapshot("Dinner #gift #groceries #pumpkins"), now, d("2026-12-03"), defined);
		expect(lines(view).find((l) => l.id === "x1")?.tagChips).toEqual([
			{ tagId: "tag-gift", label: "Gift", query: "gift" },
		]);
	});

	it("has no chips without the list, and none on a line with no tag", () => {
		expect(
			lines(ledgerView(snapshot("Dinner #gift"), now)).find((l) => l.id === "x1")?.tagChips,
		).toBeUndefined();
		expect(
			lines(ledgerView(snapshot("Dinner"), now, d("2026-12-03"), defined)).find((l) => l.id === "x1")
				?.tagChips,
		).toBeUndefined();
	});

	it("shows none on another person's Private transaction, but shows the owner their own", () => {
		const theirs = ledgerView(snapshot("Gift #gift", "morticia"), now, d("2026-12-03"), defined);
		const line = lines(theirs).find((l) => l.id === "x1");
		expect(line?.name).toBe(PRIVATE_DESCRIPTION);
		expect(line?.tagChips).toBeUndefined();
		const own = ledgerView(snapshot("Gift #gift", "gomez"), now, d("2026-12-03"), defined);
		expect(lines(own).find((l) => l.id === "x1")?.tagChips).toHaveLength(1);
	});
});
