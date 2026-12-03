import { describe, expect, it } from "vitest";
import { parseIsoDate } from "../../src/dates.ts";
import {
	buildImportPlan,
	checkText,
	compareText,
	importSummary,
	reviewText,
	type CheckResult,
	type CompareLine,
	type CompareResult,
	type ImportPlan,
	type Outcome,
	type ReviewList,
} from "../../src/import.ts";

const base = buildImportPlan({
	workbook: { sheets: [] },
	household: { people: [] },
	existing: { people: [], envelopes: [] },
});
const outcomes = (n: number): Outcome[] =>
	Array.from({ length: n }, (_, i) => ({
		tab: "T",
		row: i + 2,
		label: `L${String(i)}`,
		reason: `why ${String(i)}`,
	}));
const plan = (over: Partial<ImportPlan>): ImportPlan => ({
	...base,
	notices: [],
	missingSettings: [],
	rejected: [],
	skipped: [],
	...over,
});
const more = (lines: readonly string[]): string[] => lines.filter((l) => l.includes("… and"));

describe("importSummary", () => {
	it("says none when nothing was rejected or left out, and omits empty notice sections", () => {
		const text = importSummary(plan({})).join("\n");
		expect(text).toContain("Rejected (0), each with its reason:\n  none");
		expect(text).toContain("Left out on purpose (0), each with its reason:\n  none");
		expect(text).not.toContain("Notices:");
		expect(text).not.toContain("Settings the app needs");
	});

	it("lists every row when there is no limit, and one notice or one missing setting is enough for its section", () => {
		const lines = importSummary(
			plan({
				rejected: outcomes(3),
				skipped: outcomes(2),
				notices: ["one notice"],
				missingSettings: ["cushion"],
			}),
		);
		const text = lines.join("\n");
		expect(text).toContain("Rejected (3)");
		expect(text).toContain("  T row 4 (L2): why 2");
		expect(text).toContain("Left out on purpose (2)");
		expect(text).not.toContain("none");
		expect(more(lines)).toEqual([]);
		expect(text).toContain("Notices:\n  one notice");
		expect(text).toContain(
			"Settings the app needs that neither the file nor the household file gave (cushion)",
		);
	});

	it("cuts each list at the limit and counts the rest, but not when the list fits", () => {
		const cut = importSummary(plan({ rejected: outcomes(3), skipped: outcomes(2) }), { limit: 2 });
		expect(more(cut)).toEqual(["  … and 1 more (the full list is in the report file)"]);
		expect(cut.join("\n")).toContain("  T row 3 (L1): why 1");
		expect(cut.join("\n")).not.toContain("T row 4 (L2)");
		const one = importSummary(plan({ rejected: outcomes(2), skipped: outcomes(2) }), { limit: 1 });
		expect(more(one)).toHaveLength(2);
		expect(one.join("\n")).toContain("T row 2 (L0)");
		expect(one.join("\n")).not.toContain("T row 3 (L1)");
		expect(more(importSummary(plan({ rejected: outcomes(2), skipped: outcomes(2) }), { limit: 2 }))).toEqual(
			[],
		);
	});
});

const check = (over: Partial<CheckResult> = {}): CheckResult => ({
	pass: true,
	counts: [],
	database: [],
	balances: [],
	databaseEntries: [],
	databaseBalances: [],
	continuity: [],
	notes: [],
	problems: [],
	...over,
});
const diff = (day: number, entries = 1) => ({
	tab: "T",
	date: parseIsoDate(`2026-03-${String(day).padStart(2, "0")}`),
	fileCents: 1000,
	appCents: 900,
	differenceCents: 100,
	entries: Array.from({ length: entries }, (_, i) => ({
		address: `A${String(i + 2)}`,
		cents: -5,
		note: "n",
		how: "loaded",
	})),
});

describe("checkText", () => {
	it("says the database part was not checked when there is no read-back, and lists it when there is", () => {
		expect(checkText(check()).join("\n")).toContain("not checked (no database read-back in this report)");
		const withDb = checkText(
			check({
				database: [
					{ what: "entries", expected: 2, found: 2, ok: true },
					{ what: "cards", expected: 2, found: 1, ok: false },
				],
			}),
		).join("\n");
		expect(withDb).not.toContain("not checked");
		expect(withDb).toContain("  ok   entries: expected 2, found 2");
		expect(withDb).toContain("  FAIL cards: expected 2, found 1");
		expect(
			checkText(check({ database: [{ what: "entries", expected: 2, found: 2, ok: true }] })).join("\n"),
		).not.toContain("not checked");
	});

	it("shows the entry-by-entry result and each month's balances from the database's rows", () => {
		const database = [{ what: "entries", expected: 2, found: 2, ok: true }];
		const day = { tab: "T", compared: 3, blankDays: [], differences: [] };
		const good = checkText(check({ database, databaseBalances: [day] })).join("\n");
		expect(good).toContain(
			"  ok   every entry one by one: day, amount, owner, status and envelope parts are the file's",
		);
		expect(good).toContain(
			"  ok   T: 3 days worked out again from the database's rows, all agree with the file",
		);
		expect(good.match(/FAIL/g)).toBeNull();
		const bad = checkText(
			check({
				pass: false,
				database,
				databaseEntries: ["T A2: the database has the day x, the file's is y", "T A3: z"],
				databaseBalances: [{ ...day, differences: [diff(5)] }],
			}),
		).join("\n");
		expect(bad).toContain("  FAIL 2 entries differ, entry by entry:\n    T A2: the database has the day x");
		expect(bad).toContain("  FAIL T: 1 day differs when worked out again from the database's rows");
		expect(bad).toContain("    2026-03-05: the file says $10.00, the database's rows give $9.00 (100 cents)");
		expect(bad).not.toContain("every entry one by one");
		expect(checkText(check({ databaseEntries: ["x"] })).join("\n")).not.toContain("entry by entry");
	});

	it("lists a continuity note even when it is the only one, and ends in PASS or FAIL", () => {
		const one = checkText(check({ continuity: ["X opens with $1.00 but Y closes with $2.00."] })).join("\n");
		expect(one).toContain("Months that don't open where the one before closed");
		expect(one).toContain("  X opens with $1.00");
		expect(checkText(check()).join("\n")).not.toContain("Months that don't open");
		expect(checkText(check()).at(-1)).toBe(
			"PASS (database not checked): 0 rows on 0 tabs are all accounted for; the 6 list tabs (settings, aliases, recurring, cards, accounts, envelopes) were found and read; 0 month tabs () with no month missing, 0 end-of-day balances agree with the loaded entries; the database was not checked.",
		);
		expect(checkText(check({ pass: false, problems: ["a.", "b."] })).at(-1)).toBe("FAIL: a. b.");
		const noted = checkText(check({ notes: ["Something to know."] }));
		expect(noted.join("\n")).toContain("Notes (said, not counted as a failure):\n  Something to know.");
		expect(noted.at(-1)).toContain("PASS (database not checked): ");
		expect(checkText(check()).join("\n")).not.toContain("Notes (said");
	});

	it("cuts a month's differing days at the limit, and says when a day has no entries", () => {
		const balances = [{ tab: "T", compared: 10, blankDays: [], differences: [diff(1), diff(2, 0), diff(3)] }];
		const cut = checkText(check({ pass: false, balances }), { limit: 2 });
		expect(more(cut)).toEqual(["    … and 1 more days"]);
		expect(cut.join("\n")).toContain(
			"no entries on that day: the difference carries from an earlier day or the opening balance",
		);
		expect(more(checkText(check({ pass: false, balances }), { limit: 3 }))).toEqual([]);
		expect(more(checkText(check({ pass: false, balances })))).toEqual([]);
		const one = checkText(
			check({ pass: false, balances: [{ tab: "T", compared: 10, blankDays: [], differences: [diff(1)] }] }),
		).join("\n");
		expect(one).toContain("FAIL T: 1 day differs out of 10");
		expect(one).toContain("the file is $1.00 higher; 100 cents");
		expect(one).not.toContain("no entries on that day");
		expect(
			checkText(
				check({
					pass: false,
					balances: [{ tab: "T", compared: 0, notCompared: "no balances", blankDays: [], differences: [] }],
				}),
			).join("\n"),
		).toContain("skipped T: no balances");
	});
});

const rl = (n: number): ReviewList => ({
	total: n,
	cleanup: [],
	sections: [
		{
			id: "other",
			title: "Things",
			items: Array.from({ length: n }, (_, i) => ({ where: `w${String(i)}`, text: `t${String(i)}` })),
		},
	],
});

describe("reviewText", () => {
	it("shows every item without a limit, one item as singular, and an empty section not at all", () => {
		expect(reviewText(rl(1))[0]).toBe("Review list (1 item to look at; nothing here was changed or guessed)");
		expect(reviewText(rl(3)).filter((l) => l.startsWith("  w"))).toEqual([
			"  w0: t0",
			"  w1: t1",
			"  w2: t2",
		]);
		expect(
			reviewText({ total: 0, cleanup: [], sections: [{ id: "other", title: "Things", items: [] }] }).join(
				"\n",
			),
		).not.toContain("Things");
	});
	it("cuts at the limit", () => {
		expect(more(reviewText(rl(3), { limit: 2 }))).toEqual([
			"  … and 1 more (the full list is in the report file)",
		]);
		expect(more(reviewText(rl(2), { limit: 2 }))).toEqual([]);
	});
});

const line = (i: number, difference?: string): CompareLine => ({
	kind: "matched",
	date: parseIsoDate("2026-03-01"),
	words: `Matched ${String(i)}.`,
	...(difference === undefined ? {} : { difference }),
});
const cmp = (over: Partial<CompareResult>): CompareResult => ({
	window: {
		from: parseIsoDate("2026-03-01"),
		to: parseIsoDate("2026-03-31"),
		today: parseIsoDate("2026-03-31"),
	},
	hasMarks: true,
	lines: [],
	counts: { matched: 0, added: 0, "amount differs": 0, "not at bank": 0, "didn't post": 0 },
	differences: [],
	outsideWindow: 0,
	bankLines: { inFile: 0, accounted: 0 },
	reconciled: true,
	problems: [],
	...over,
});

describe("compareText", () => {
	it("says SAME when the marks agree, with each line and no difference list", () => {
		const t = compareText(cmp({ lines: [line(1), line(2)] })).join("\n");
		expect(t).toContain("0 differences.");
		expect(t).toContain("SAME: the app's outcomes agree with the Sheet's marks.");
		expect(t).toContain("  Matched 1.\n  Matched 2.");
	});
	it("cuts the differences and the lines at the limit, separately", () => {
		const d = [line(1, "x"), line(2, "y"), line(3, "z")];
		const t = compareText(cmp({ lines: d, differences: d }), { limit: 2 });
		expect(more(t)).toEqual(["  … and 1 more", "  … and 1 more (the full list is in the report file)"]);
		expect(more(compareText(cmp({ lines: d, differences: d }), { limit: 3 }))).toEqual([]);
		expect(compareText(cmp({ lines: d, differences: d })).join("\n")).toContain(
			"DIFFERENT: 3 lines differ from the Sheet's marks.",
		);
		expect(compareText(cmp({ lines: [line(1, "x")], differences: [line(1, "x")] })).join("\n")).toContain(
			"DIFFERENT: 1 line differs from the Sheet's marks.",
		);
	});
	it("prints a problem as a note, and shows a mark beside a line that agrees", () => {
		const t = compareText(
			cmp({
				problems: ["There are no bank lines to compare with."],
				lines: [{ ...line(1), sheetMark: "cleared (dark fill)" }],
			}),
		).join("\n");
		expect(t).toContain("Note: There are no bank lines to compare with.");
		expect(t).toContain("  Matched 1. [Sheet: cleared (dark fill)]");
	});
});
