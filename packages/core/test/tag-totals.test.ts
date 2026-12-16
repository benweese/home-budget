import { describe, expect, it } from "vitest";
import {
	TAG_TOTALS_ROWS,
	parseIsoDate,
	tagFiguresText,
	tagTotalsView,
	type PickerTag,
	type TagTotalsEntry,
	type TagWord,
} from "../src/index.ts";

const d = parseIsoDate;
const tag = (name: string, label: string): PickerTag => ({ id: `tag-${name}`, name, label, archived: false });
const defined = [tag("bill", "Bill"), tag("gift", "Gift"), tag("subscription", "Subscription")];
const words: TagWord[] = [{ tag: "groceries", kind: "envelope" }];
const range = { from: d("2026-12-01"), to: d("2026-12-10") };
const line = (date: string, amountCents: number, note: string, hidden = false): TagTotalsEntry => ({
	date: d(date),
	amountCents,
	note,
	hidden,
});
const view = (entries: readonly TagTotalsEntry[], tags = defined) =>
	tagTotalsView(entries, tags, words, range, "December 2026, so far");

describe("tagFiguresText", () => {
	it("says lines and the money out and in, in words", () => {
		expect(tagFiguresText(1, 100, 0)).toBe("1 line, $1.00 out");
		expect(tagFiguresText(3, 4_100, 500)).toBe("3 lines, $41.00 out, $5.00 in");
		expect(tagFiguresText(2, 0, 250)).toBe("2 lines, $2.50 in");
		expect(tagFiguresText(2, 0, 0)).toBe("2 lines");
	});
});

describe("tagTotalsView (MR-276)", () => {
	it("totals each tag, money out and in apart, most lines first", () => {
		const v = view([
			line("2026-12-01", -1_200, "Power #bill"),
			line("2026-12-02", -3_000, "Bday #bill #gift"),
			line("2026-12-03", 500, "Return #gift"),
			line("2026-12-04", -900, "Corner Grocer #groceries"),
		]);
		expect(v.state).toBe("ok");
		expect(v.rangeText).toBe("December 2026, so far");
		expect(v.rows.map((r) => [r.label, r.count, r.outCents, r.inCents, r.text])).toEqual([
			["Bill", 2, 4_200, 0, "2 lines, $42.00 out"],
			["Gift", 2, 3_000, 500, "2 lines, $30.00 out, $5.00 in"],
		]);
		expect(v.untaggedCount).toBe(1);
		expect(v.moreCount).toBe(0);
		expect(v.private).toBeUndefined();
	});

	it("counts only the days in the range, both ends included", () => {
		const v = view([
			line("2026-11-30", -100, "a #bill"),
			line("2026-12-01", -200, "b #bill"),
			line("2026-12-10", -400, "c #bill"),
			line("2026-12-11", -800, "d #bill"),
		]);
		expect(v.rows.map((r) => [r.count, r.outCents])).toEqual([[2, 600]]);
	});

	it("counts a hidden line in one Private row and never sorts it by tag", () => {
		const v = view([
			line("2026-12-02", -5_400, "#gift secret", true),
			line("2026-12-03", 100, "refund #gift", true),
			line("2026-12-04", -900, "Dinner #gift"),
		]);
		expect(v.rows.map((r) => [r.label, r.count, r.outCents])).toEqual([["Gift", 1, 900]]);
		expect(v.private).toEqual({
			count: 2,
			outCents: 5_400,
			inCents: 100,
			text: "2 lines, $54.00 out, $1.00 in",
		});
		expect(v.untaggedCount).toBe(0);
		expect(JSON.stringify(v)).not.toContain("secret");
	});

	it("shows a Private row even when nothing else is tagged", () => {
		const v = view([line("2026-12-02", -700, "x", true)]);
		expect(v.state).toBe("ok");
		expect(v.rows).toEqual([]);
		expect(v.private?.text).toBe("1 line, $7.00 out");
	});

	it("is empty, in words, when nothing carries a defined tag or nothing was spent", () => {
		const none = view([line("2026-12-02", -700, "Plain")]);
		expect(none.state).toBe("empty");
		expect(none.emptyText).toContain("No lines carry a tag");
		const nothing = view([]);
		expect(nothing.state).toBe("empty");
		expect(nothing.emptyText).toBe("Nothing has been spent this month yet.");
		expect(view([line("2026-12-02", -700, "x #bill")]).emptyText).toBeUndefined();
	});

	it("keeps the first eight rows and says how many more there are", () => {
		const many = Array.from({ length: 10 }, (_, i) => tag(`t${"abcdefghij".charAt(i)}`, `Tag ${String(i)}`));
		const entries = many.map((t, i) => line("2026-12-02", -100 * (i + 1), `x #${t.name}`));
		const v = view(entries, many);
		expect(TAG_TOTALS_ROWS).toBe(8);
		expect(v.rows).toHaveLength(8);
		expect(v.moreCount).toBe(2);
	});

	it("counts the words not on the list", () => {
		const v = view([
			line("2026-12-02", -700, "x #pumpkins #bill"),
			line("2026-12-03", -1, "y #pumpkins #squash"),
		]);
		expect(v.unlistedCount).toBe(2);
	});

	it("never uses floats: a zero line counts and adds nothing", () => {
		const v = view([line("2026-12-02", 0, "x #bill")]);
		expect(v.rows.map((r) => [r.count, r.outCents, r.inCents, r.text])).toEqual([[1, 0, 0, "1 line"]]);
	});
});
