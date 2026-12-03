import { describe, expect, it } from "vitest";
import { parseIsoDate } from "../../src/dates.ts";
import { readNoteTags } from "../../src/tags.ts";
import { resolveMerchant } from "../../src/merchants.ts";
import type { BankItem } from "../../src/reconcile.ts";
import {
	buildImportPlan,
	compareText,
	reconcileCompare,
	type HouseholdFacts,
	type ImportPlan,
	type PlanEntry,
	type PlanSetting,
} from "../../src/import.ts";

const day = parseIsoDate;
const empty = buildImportPlan({
	workbook: { sheets: [] },
	household: { people: [] },
	existing: { people: [], envelopes: [] },
});
const words = {
	virtualCard: { start: "", marker: "" },
	debitLeads: [],
	cardWord: "",
	placeCodes: [],
	transferWords: [],
};
const household: HouseholdFacts = { people: [], bankLineWords: words, paycheckWords: ["payroll"] };

function entry(
	seq: number,
	date: string,
	note: string,
	cents: number,
	over: Partial<PlanEntry> = {},
): PlanEntry {
	return {
		seq,
		tab: "T",
		address: `A${String(seq)}`,
		row: seq,
		date: day(date),
		cents,
		note,
		status: "charged",
		source: "typed",
		confirmed: false,
		owner: "gomez",
		parts: [],
		marks: { fill: "none", underline: false, italic: false },
		tags: readNoteTags(note, cents, { envelopes: [], owners: [{ tag: "gomez", ownerId: "gomez" }] }),
		resolution: resolveMerchant(note, [], [], { amountCents: cents, words }),
		...over,
	};
}
const dark = { fill: "dark", underline: false, italic: false } as const;
const yellow = { fill: "yellow", underline: false, italic: false } as const;
const under = { fill: "none", underline: true, italic: false } as const;

const bank = (id: string, date: string, description: string, cents: number, pending = false): BankItem => ({
	id,
	amountCents: cents,
	description,
	...(pending ? {} : { posted: day(date) }),
	pending,
});

const setting = (key: string, value: string): PlanSetting => ({
	key,
	value,
	label: key,
	from: day("2026-01-01"),
	notes: "",
	source: "sheet",
});

const planOf = (entries: PlanEntry[], over: Partial<ImportPlan> = {}): ImportPlan => ({
	...empty,
	asOf: day("2026-03-20"),
	entries,
	...over,
});

describe("reconcileCompare outcomes", () => {
	it("matches by amount and merchant, says so in words, and agrees with a dark mark", () => {
		const r = reconcileCompare({
			plan: planOf([entry(0, "2026-03-04", "Grocer", -1234, { marks: dark })]),
			household,
			bankLines: [bank("b1", "2026-03-04", "Grocer", -1234)],
		});
		expect(r.counts.matched).toBe(1);
		expect(r.hasMarks).toBe(true);
		expect(r.differences).toEqual([]);
		const line = r.lines[0];
		expect(line?.kind).toBe("matched");
		expect(line?.sheetMark).toBe("cleared (dark fill)");
		expect(line?.words).toContain("same amount and merchant");
		expect(line?.words).not.toContain("still pending");
	});

	it("says a match on amount alone is 'same amount', and a pending bank line is 'still pending'", () => {
		const posted = reconcileCompare({
			plan: planOf([entry(0, "2026-03-04", "Xyz", -500, { marks: dark })]),
			household,
			bankLines: [bank("b1", "2026-03-04", "Qrs", -500)],
		});
		const w = posted.lines[0]?.words ?? "";
		expect(w).toContain("(same amount).");
		expect(w).not.toContain("merchant");
		expect(posted.differences).toEqual([]);
		const pending = reconcileCompare({
			plan: planOf([entry(0, "2026-03-04", "Xyz", -500, { marks: dark })], { asOf: day("2026-03-05") }),
			household,
			bankLines: [bank("b1", "2026-03-04", "Xyz", -500, true)],
			from: day("2026-03-02"),
		});
		expect(pending.lines[0]?.words).toContain("(same amount and merchant; still pending at the bank).");
		expect(pending.lines[0]?.words).toContain("(pending)");
		expect(pending.differences.map((d) => d.difference)).toEqual([
			"the app matches it to a bank line that is still pending, but the Sheet marks it cleared (dark fill)",
		]);
	});

	it("differs on a pending match the Sheet marks cleared but not one it marks underlined, and differs on a posted match with no mark", () => {
		const plain = reconcileCompare({
			plan: planOf([
				entry(0, "2026-03-04", "Grocer", -1234),
				entry(1, "2026-03-05", "Cafe", -300, { marks: dark }),
			]),
			household,
			bankLines: [bank("b1", "2026-03-04", "Grocer", -1234), bank("b2", "2026-03-05", "Cafe", -300)],
		});
		expect(plain.differences.map((d) => d.difference)).toEqual([
			"the app matches it to a posted bank line, but the Sheet shows no mark",
		]);
		const pendingCleared = reconcileCompare({
			plan: planOf(
				[
					entry(0, "2026-03-04", "Grocer", -1234, { marks: dark }),
					entry(1, "2026-03-04", "Cafe", -300, { marks: under }),
				],
				{ asOf: day("2026-03-04") },
			),
			household,
			bankLines: [
				bank("b1", "2026-03-04", "Grocer", -1234, true),
				bank("b2", "2026-03-04", "Cafe", -300, true),
				bank("b3", "2026-03-02", "Old", -1),
			],
		});
		expect(pendingCleared.counts.matched).toBe(2);
		expect(pendingCleared.differences.map((d) => d.difference)).toEqual([
			"the app matches it to a bank line that is still pending, but the Sheet marks it cleared (dark fill)",
			"the bank has a line the Sheet has no entry for",
		]);
	});

	it("matches a split of two or three bank lines to one entry and says how many", () => {
		const r = reconcileCompare({
			plan: planOf([entry(0, "2026-03-04", "Grocer", -1000, { marks: dark })]),
			household,
			bankLines: [
				bank("b1", "2026-03-04", "Grocer part", -400),
				bank("b2", "2026-03-04", "Grocer part", -600),
			],
			from: day("2026-03-02"),
		});
		expect(r.lines.some((l) => l.words.includes("one of 2 bank lines that add up to it"))).toBe(true);
		expect(r.counts.matched).toBe(2);
	});

	it("reports an amount that differs, which direction and by how much, and agrees with yellow only", () => {
		const more = reconcileCompare({
			plan: planOf([entry(0, "2026-03-04", "Grocer", -1000, { marks: yellow })]),
			household,
			bankLines: [bank("b1", "2026-03-04", "Grocer", -1001)],
		});
		expect(more.counts["amount differs"]).toBe(1);
		expect(more.lines[0]?.words).toContain("(the bank's amount is $0.01 lower)");
		expect(more.lines[0]?.words).toContain("the app would set it to the bank's amount");
		expect(more.differences).toEqual([]);
		const less = reconcileCompare({
			plan: planOf([entry(0, "2026-03-04", "Grocer", -1000, { marks: dark })]),
			household,
			bankLines: [bank("b1", "2026-03-04", "Grocer", -900)],
		});
		expect(less.lines[0]?.words).toContain("(the bank's amount is $1.00 higher)");
		const oneCent = reconcileCompare({
			plan: planOf([entry(0, "2026-03-04", "Grocer", -1000, { marks: yellow })]),
			household,
			bankLines: [bank("b1", "2026-03-04", "Grocer", -999)],
		});
		expect(oneCent.lines[0]?.words).toContain("(the bank's amount is $0.01 higher)");
		expect(less.differences.map((d) => d.difference)).toEqual([
			"the app sees a different amount at the bank, but the Sheet shows cleared (dark fill)",
		]);
	});

	it("adds a bank line the record has no entry for (as pending when it is), and calls it a difference when marks exist", () => {
		const r = reconcileCompare({
			plan: planOf([entry(0, "2026-03-04", "Grocer", -1000, { marks: dark })]),
			household,
			bankLines: [
				bank("b1", "2026-03-04", "Grocer", -1000),
				bank("b2", "2026-03-05", "Cafe", -300),
				bank("b3", "2026-03-04", "Bakery", -200, true),
			],
			from: day("2026-03-02"),
		});
		expect(r.counts.added).toBe(2);
		expect(r.lines.filter((l) => l.kind === "added").map((l) => l.words.includes("as pending"))).toEqual([
			false,
			true,
		]);
		expect(r.differences.map((d) => d.difference)).toEqual([
			"the bank has a line the Sheet has no entry for",
			"the bank has a line the Sheet has no entry for",
		]);
	});

	it("has no differences to list when the file keeps no marks, and says so", () => {
		const r = reconcileCompare({
			plan: planOf([entry(0, "2026-03-04", "Grocer", -1000)]),
			household,
			bankLines: [bank("b1", "2026-03-04", "Grocer", -1000), bank("b2", "2026-03-05", "Cafe", -300)],
		});
		expect(r.hasMarks).toBe(false);
		expect(r.differences).toEqual([]);
		expect(compareText(r).join("\n")).toContain("keeps no marks");
	});

	it("treats an underline alone as a mark, and flags an underlined entry that has no bank line", () => {
		const r = reconcileCompare({
			plan: planOf([entry(0, "2026-03-18", "Gone", -700, { marks: under })]),
			household,
			bankLines: [bank("b1", "2026-03-10", "Other", -1)],
			from: day("2026-03-10"),
		});
		expect(r.hasMarks).toBe(true);
		const l = r.lines.find((x) => x.entry !== undefined);
		expect(l?.difference).toBe(
			"the app finds no bank line for it, but the Sheet marks it added by reconcile (underlined)",
		);
	});

	it("says an entry with no bank line is 'not at bank' and where the app would roll it", () => {
		const r = reconcileCompare({
			plan: planOf([entry(0, "2026-03-19", "Later", -700)], { asOf: day("2026-03-20") }),
			household,
			bankLines: [bank("b1", "2026-03-10", "Other", -1)],
			from: day("2026-03-10"),
		});
		const l = r.lines.find((x) => x.entry !== undefined);
		expect(l?.kind).toBe("not at bank");
		expect(l?.words).toContain("has no bank line yet");
		expect(l?.difference).toBeUndefined();
	});
});

describe("reconcileCompare didn't post and the roll limit", () => {
	const run = (settings: PlanSetting[], note = "Lost", extra: Partial<PlanEntry> = {}) =>
		reconcileCompare({
			plan: planOf([entry(0, "2026-03-04", note, -700, extra)], { settings, asOf: day("2026-03-20") }),
			household,
			bankLines: [bank("b1", "2026-03-10", "Other", -1)],
			from: day("2026-03-02"),
		});
	const didnt = (r: ReturnType<typeof run>) => r.lines.find((l) => l.kind === "didn't post")?.words ?? "";

	it("uses a limit of 3 business days with no setting, or a setting that isn't a whole number or is negative", () => {
		expect(didnt(run([]))).toContain("(3 business days);");
		expect(didnt(run([setting("roll_cap_days", "abc")]))).toContain("(3 business days);");
		expect(didnt(run([setting("roll_cap_days", "-1")]))).toContain("(3 business days);");
		expect(didnt(run([setting("roll_cap_days", "1.5")]))).toContain("(3 business days);");
	});

	it("reads the limit from the setting, singular for 1 and plural otherwise", () => {
		expect(didnt(run([setting("roll_cap_days", "1")]))).toContain("(1 business day);");
		expect(didnt(run([setting("roll_cap_days", "4")]))).toContain("(4 business days)");
	});

	it("rolls an entry forward while it is within the limit, and says where", () => {
		const r = run([setting("roll_cap_days", "5")]);
		expect(r.counts["didn't post"]).toBe(0);
		expect(r.lines[0]?.words).toContain("the app would move it to");
	});

	it("gives a paycheck one business day whatever the setting, and says so", () => {
		const r = run([setting("roll_cap_days", "5")], "Payroll", { cents: 700 });
		expect(didnt(r)).toContain("(1 business day, a paycheck);");
	});

	it("takes a limit of 0: an entry with no line the day after the bank's last one didn't post", () => {
		const at = (cap: string) =>
			reconcileCompare({
				plan: planOf([entry(0, "2026-03-10", "Lost", -700)], {
					settings: [setting("roll_cap_days", cap)],
					asOf: day("2026-03-20"),
				}),
				household,
				bankLines: [bank("b1", "2026-03-10", "Other", -1)],
				from: day("2026-03-02"),
			});
		expect(at("0").counts["didn't post"]).toBe(1);
		expect(at("0").lines[0]?.words).toContain("(0 business days)");
		expect(at("1").counts["didn't post"]).toBe(0);
		expect(at("1").counts["not at bank"]).toBe(1);
	});
});

describe("reconcileCompare window and ordering", () => {
	it("runs from the earliest posted bank line, through today or the latest line, and counts entries outside it", () => {
		const r = reconcileCompare({
			plan: planOf(
				[
					entry(0, "2026-02-01", "Old", -100),
					entry(1, "2026-03-05", "In", -100),
					entry(2, "2026-04-02", "Late", -100),
				],
				{
					asOf: day("2026-03-20"),
				},
			),
			household,
			bankLines: [
				bank("b1", "2026-03-04", "A", -1),
				bank("b2", "2026-03-06", "B", -2),
				bank("b3", "2026-03-30", "C", -3, true),
			],
		});
		expect(r.window).toEqual({ from: "2026-03-04", to: "2026-03-20", today: "2026-03-20" });
		expect(r.outsideWindow).toBe(2);
		const later = reconcileCompare({
			plan: planOf([], { asOf: day("2026-03-05") }),
			household,
			bankLines: [bank("b1", "2026-03-04", "A", -1), bank("b2", "2026-03-30", "B", -2)],
		});
		expect(later.window.to).toBe("2026-03-30");
		const noLines = reconcileCompare({
			plan: planOf([], { asOf: day("2026-03-05") }),
			household,
			bankLines: [],
		});
		expect(noLines.window).toEqual({ from: "2026-03-05", to: "2026-03-05", today: "2026-03-05" });
	});

	it("keeps the cells' order within a day and puts added lines last on their day", () => {
		const r = reconcileCompare({
			plan: planOf([entry(5, "2026-03-04", "Second", -200), entry(2, "2026-03-04", "First", -100)]),
			household,
			bankLines: [
				bank("b1", "2026-03-04", "Second", -200),
				bank("b2", "2026-03-04", "Zed", -900),
				bank("b3", "2026-03-04", "First", -100),
				bank("b4", "2026-03-03", "Early", -50),
			],
		});
		expect(r.lines.map((l) => l.entry?.note ?? l.bank?.description)).toEqual([
			"Early",
			"First",
			"Second",
			"Zed",
		]);
	});

	it("notes when there are no bank lines or the household file has no bank-line words", () => {
		const r = reconcileCompare({
			plan: planOf([]),
			household: { people: [] },
			bankLines: [],
		});
		expect(r.problems).toEqual([
			"There are no bank lines to compare with.",
			"The household file has no bank-line words, so card lines can't be read the way the bank writes them.",
		]);
		expect(
			reconcileCompare({ plan: planOf([]), household, bankLines: [bank("b", "2026-03-02", "A", -1)] })
				.problems,
		).toEqual([]);
	});
});

describe("every bank line is accounted for", () => {
	it("counts the lines in the file and those the outcomes cover, and says so in the text", () => {
		const r = reconcileCompare({
			plan: planOf([entry(0, "2026-03-04", "Grocer", -1000, { marks: dark })]),
			household,
			bankLines: [bank("b1", "2026-03-04", "Grocer", -1000), bank("b2", "2026-03-05", "Cafe", -300)],
			from: day("2026-03-02"),
		});
		expect(r.bankLines).toEqual({ inFile: 2, accounted: 2 });
		expect(r.reconciled).toBe(true);
		expect(compareText(r).join("\n")).toContain("Bank lines: 2 in the file, 2 accounted for.");
	});

	it("counts the parts of a split match, and an amount that differs, each once", () => {
		const r = reconcileCompare({
			plan: planOf([
				entry(0, "2026-03-04", "Grocer", -1000, { marks: dark }),
				entry(1, "2026-03-05", "Cafe", -500),
			]),
			household,
			bankLines: [
				bank("b1", "2026-03-04", "Grocer", -600),
				bank("b2", "2026-03-04", "Grocer", -400),
				bank("b3", "2026-03-05", "Cafe", -450),
			],
			from: day("2026-03-02"),
		});
		expect(r.bankLines).toEqual({ inFile: 3, accounted: 3 });
	});

	it("fails to reconcile when two lines share an id, because one of them can't be told apart", () => {
		const r = reconcileCompare({
			plan: planOf([entry(0, "2026-03-04", "Grocer", -1000, { marks: dark })]),
			household,
			bankLines: [bank("b1", "2026-03-04", "Grocer", -1000), bank("b1", "2026-03-05", "Cafe", -300)],
			from: day("2026-03-02"),
		});
		expect(r.bankLines).toEqual({ inFile: 2, accounted: 1 });
		expect(r.reconciled).toBe(false);
		const text = compareText(r).join("\n");
		expect(text).toContain("Bank lines: 2 in the file, 1 accounted for.");
		expect(text).toContain("FAIL: the bank lines don't add up: a line is missing");
		expect(compareText(r).at(-1)).toBe("FAIL: the bank lines don't add up (see above).");
		expect(r.problems.join(" ")).toContain("2 bank lines are in the file but the outcomes cover 1");
	});

	it("has no bank lines to account for when there are none", () => {
		const r = reconcileCompare({ plan: planOf([]), household, bankLines: [] });
		expect(r.bankLines).toEqual({ inFile: 0, accounted: 0 });
		expect(r.reconciled).toBe(true);
	});
});
