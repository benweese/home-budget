import { describe, expect, it } from "vitest";
import { parseIsoDate } from "../../src/dates.ts";
import { readNoteTags } from "../../src/tags.ts";
import { resolveMerchant } from "../../src/merchants.ts";
import type { BankItem } from "../../src/reconcile.ts";
import {
	buildImportPlan,
	oneTimeCheck,
	plannedCounts,
	reviewList,
	type DatabaseCounts,
	type HouseholdFacts,
	type ImportPlan,
	type MonthTab,
	type PlanEntry,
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
const household: HouseholdFacts = { people: [], bankLineWords: words };

function entry(
	seq: number,
	date: string,
	note: string,
	cents: number,
	over: Partial<PlanEntry> = {},
): PlanEntry {
	return {
		seq,
		tab: "March 2026",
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

const tab = (over: Partial<MonthTab> = {}): MonthTab => ({
	tab: "March 2026",
	year: 2026,
	monthIndex: 2,
	days: 31,
	layout: { txStart: 2, txEnd: 2, income: 3, expense: 4, eod: 5, found: "formulas" },
	openingCents: 1000,
	eodCents: Array.from({ length: 31 }, () => null),
	cells: [],
	below: [],
	outside: [],
	rawCells: 0,
	summaryRows: 0,
	...over,
});

/** A tab with no carried-over balance. */
const bare = (t: MonthTab): MonthTab => ({
	tab: t.tab,
	year: t.year,
	monthIndex: t.monthIndex,
	days: t.days,
	layout: t.layout,
	eodCents: t.eodCents,
	cells: t.cells,
	below: t.below,
	outside: t.outside,
	rawCells: t.rawCells,
	summaryRows: t.summaryRows,
});

/** Every day's balance: the opening plus the day moves, with some days overridden by what the file says. */
const eods = (
	known: Record<number, number> = {},
	opts: { opening?: number; moves?: Record<number, number>; days?: number } = {},
): (number | null)[] => {
	let running = opts.opening ?? 1000;
	return Array.from({ length: opts.days ?? 31 }, (_, i) => {
		running += opts.moves?.[i + 1] ?? 0;
		return known[i + 1] ?? running;
	});
};

const planOf = (over: Partial<ImportPlan>): ImportPlan => ({ ...empty, ...over });

describe("plannedCounts", () => {
	it("counts the rows of each kind and adds the entries' cents, negative and positive", () => {
		const p = planOf({ entries: [entry(0, "2026-03-02", "A", -250), entry(1, "2026-03-03", "B", 1000)] });
		expect(plannedCounts(p)).toEqual({
			entries: 2,
			entryCents: 750,
			aliases: 0,
			recurring: 0,
			cards: 0,
			accounts: 0,
			moves: 0,
			movements: 0,
		});
	});
});

const anEntry = entry(0, "2026-03-31", "Last", -1);

describe("oneTimeCheck balances", () => {
	it("passes when every day's balance is the opening plus the entries up to it, placeholders included", () => {
		const p = planOf({
			monthTabs: [tab({ eodCents: eods({}, { moves: { 2: -250, 10: -100 } }) })],
			entries: [entry(0, "2026-03-02", "A", -250)],
			placeholders: [
				{ tab: "March 2026", address: "A9", date: day("2026-03-10"), cents: -100, name: "Food" },
			],
		});
		const r = oneTimeCheck(p);
		expect(r.problems).toEqual([]);
		expect(r.pass).toBe(true);
		expect(r.balances[0]).toEqual({ tab: "March 2026", compared: 31, blankDays: [], differences: [] });
	});

	it("starts from 0 when the tab has no carried-over balance, and reads day numbers of two digits", () => {
		const p = planOf({
			monthTabs: [bare(tab({ eodCents: eods({}, { opening: 0, moves: { 12: -300 } }) }))],
			entries: [entry(0, "2026-03-12", "A", -300)],
		});
		expect(oneTimeCheck(p).pass).toBe(true);
	});

	it("names the day, both balances, the difference (file minus app) and the entries behind it", () => {
		const p = planOf({
			monthTabs: [tab({ eodCents: eods({ 5: 0 }, { moves: { 4: -50, 5: -250 } }) })],
			entries: [entry(0, "2026-03-05", "A", -250), entry(1, "2026-03-04", "Earlier", -50)],
		});
		const r = oneTimeCheck(p);
		expect(r.pass).toBe(false);
		const d = r.balances[0]?.differences[0];
		expect(d).toMatchObject({ date: "2026-03-05", fileCents: 0, appCents: 700, differenceCents: -700 });
		expect(d?.entries.map((e) => [e.address, e.cents, e.how])).toEqual([["A0", -250, "loaded"]]);
		expect(r.problems).toEqual([
			"March 2026: 1 day where the balance in the file isn't the balance of the loaded entries.",
		]);
	});

	it("says days in the plural when more than one differs", () => {
		const p = planOf({
			monthTabs: [tab({ eodCents: eods({ 1: 5, 2: 6 }, { moves: { 31: -1 } }) })],
			entries: [anEntry],
		});
		expect(oneTimeCheck(p).problems).toEqual([
			"March 2026: 2 days where the balance in the file isn't the balance of the loaded entries.",
		]);
	});

	it("fails a tab that holds no end-of-day balances at all, so it cannot pass without checking anything", () => {
		const r = oneTimeCheck(planOf({ monthTabs: [tab()], entries: [anEntry] }));
		expect(r.pass).toBe(false);
		expect(r.balances[0]).toEqual({
			tab: "March 2026",
			compared: 0,
			notCompared: "the file holds no end-of-day balances for this month",
			blankDays: [],
			differences: [],
		});
		expect(r.problems).toEqual([
			"March 2026: the file holds no end-of-day balances for this month, so none of its balances were checked (the file may have formulas without saved values: open and re-save it).",
		]);
	});

	it("fails a day with no end-of-day balance on a tab that has others, listing the days", () => {
		const some = eods({}, { moves: { 31: -1 } }).map((c, i) => (i === 2 || i === 9 ? null : c));
		const one = eods({}, { moves: { 31: -1 } }).map((c, i) => (i === 6 ? null : c));
		const two = oneTimeCheck(planOf({ monthTabs: [tab({ eodCents: some })], entries: [anEntry] }));
		expect(two.pass).toBe(false);
		expect(two.balances[0]?.blankDays).toEqual([3, 10]);
		expect(two.problems).toEqual([
			"March 2026: no end-of-day balance on days 3, 10 (blank, an error value or not a number), so those days were not checked.",
		]);
		const single = oneTimeCheck(planOf({ monthTabs: [tab({ eodCents: one })], entries: [anEntry] }));
		expect(single.problems).toEqual([
			"March 2026: no end-of-day balance on day 7 (blank, an error value or not a number), so that day was not checked.",
		]);
	});

	it("fails when there are no month tabs, and when no entries were loaded", () => {
		expect(oneTimeCheck(planOf({})).problems).toEqual([
			"The file has no month tab that could be read, so no balance was checked.",
		]);
		const none = oneTimeCheck(planOf({ monthTabs: [tab({ eodCents: eods() })] }));
		expect(none.pass).toBe(false);
		expect(none.problems).toEqual(["No entries were loaded from the month tabs."]);
	});

	it("ignores another tab's entries", () => {
		const p = planOf({
			monthTabs: [tab({ eodCents: eods() })],
			entries: [entry(0, "2026-03-03", "Other", -500, { tab: "April 2026" })],
		});
		expect(oneTimeCheck(p).problems).toEqual([]);
	});

	it("fails on a tab that couldn't be read, with why", () => {
		const r = oneTimeCheck(planOf({ unreadableTabs: [{ tab: "May 2026", reason: "no day row" }] }));
		expect(r.pass).toBe(false);
		expect(r.problems).toContain("May 2026: the tab couldn't be read (no day row).");
	});
});

describe("oneTimeCheck counts, database and continuity", () => {
	it("passes when every row is accounted for and fails with the numbers when one is missing", () => {
		const tabs = [{ tab: "Aliases", kind: "aliases", inFile: 3, loaded: 1, rejected: 1, skipped: 1 }];
		const good = oneTimeCheck(planOf({ tabs }));
		expect(good.counts).toEqual([{ tab: "Aliases", kind: "aliases", inFile: 3, accounted: 3, ok: true }]);
		expect(good.problems.some((x) => x.startsWith("Aliases:"))).toBe(false);
		const bad = oneTimeCheck(planOf({ tabs: tabs.map((t) => ({ ...t, loaded: 0 })) }));
		expect(bad.pass).toBe(false);
		expect(bad.problems).toContain("Aliases: the file has 3 rows but 2 are accounted for.");
	});

	const matching = (p: ImportPlan): DatabaseCounts => plannedCounts(p);
	const whole = (): ImportPlan =>
		planOf({
			monthTabs: [tab({ eodCents: eods({}, { moves: { 2: -250 } }) })],
			entries: [entry(0, "2026-03-02", "A", -250)],
		});
	it("compares what the database holds with the plan, kind by kind, in words", () => {
		const p = whole();
		expect(oneTimeCheck(p, matching(p)).database.every((r) => r.ok)).toBe(true);
		expect(oneTimeCheck(p, matching(p)).pass).toBe(true);
		expect(oneTimeCheck(p, matching(p)).database.map((r) => r.what)).toEqual([
			"entries",
			"cents in the entries' amounts",
			"aliases",
			"recurring items",
			"cards",
			"accounts",
			"envelope moves",
			"money movements",
		]);
		const off = oneTimeCheck(p, { ...matching(p), entryCents: -251 });
		expect(off.pass).toBe(false);
		expect(off.problems).toEqual([
			"The database holds -251 for cents in the entries' amounts from this run but the file gave -250.",
		]);
		expect(oneTimeCheck(p).database).toEqual([]);
	});

	it("says, but does not fail on, a month that opens somewhere other than where the month before closed", () => {
		const feb = tab({
			openingCents: 500,
			tab: "February 2026",
			monthIndex: 1,
			days: 28,
			eodCents: eods({}, { opening: 500, days: 28 }),
		});
		const mar = tab({ openingCents: 800, eodCents: eods({}, { opening: 800, moves: { 31: -1 } }) });
		const entries = [entry(0, "2026-03-31", "A", -1)];
		const r = oneTimeCheck(planOf({ monthTabs: [feb, mar], entries }));
		expect(r.continuity).toEqual(["March 2026 opens with $8.00 but February 2026 closes with $5.00."]);
		expect(r.pass).toBe(true);
		const same = oneTimeCheck(planOf({ monthTabs: [feb, tab({ openingCents: 500 })] }));
		expect(same.continuity).toEqual([]);
		const gap = oneTimeCheck(
			planOf({ monthTabs: [tab({ tab: "January 2026", monthIndex: 0, eodCents: eods({ 31: 1 }) }), mar] }),
		);
		expect(gap.continuity).toEqual([]);
		const noOpening = oneTimeCheck(planOf({ monthTabs: [feb, bare(mar)] }));
		expect(noOpening.continuity).toEqual([]);
		const blankLast = oneTimeCheck(
			planOf({
				monthTabs: [
					tab({
						tab: "February 2026",
						monthIndex: 1,
						days: 28,
						eodCents: Array.from({ length: 28 }, () => null),
					}),
					mar,
				],
			}),
		);
		expect(blankLast.continuity).toEqual([]);
	});
});

describe("reviewList", () => {
	const section = (r: ReturnType<typeof reviewList>, id: string) =>
		r.sections.find((s) => s.id === id)?.items ?? [];

	it("lists a note about money moving between pots that no row explains, but not one that resolves or has a movement kind", () => {
		const p = planOf({
			entries: [
				entry(0, "2026-03-02", "Savings top-up", -500),
				entry(1, "2026-03-03", "Savings top-up", -500, { movementKind: "savings in" }),
				entry(2, "2026-03-04", "Groceries", -500),
				entry(3, "2026-03-05", "", -500),
			],
		});
		const items = section(reviewList(p, household), "movements");
		expect(items).toEqual([
			{
				where: "March 2026 A0 (2026-03-02)",
				text: '-$5.00 "Savings top-up" reads like money moving between pots but no Money movements row matches it',
			},
		]);
	});

	it("lists an amount with no note, and nothing for a note of spaces being a note", () => {
		const p = planOf({
			entries: [
				entry(0, "2026-03-02", "", -600),
				entry(1, "2026-03-03", "   ", 100),
				entry(2, "2026-03-04", "x", 100),
			],
		});
		expect(section(reviewList(p, household), "no-note").map((i) => i.text)).toEqual([
			"-$6.00 has no note",
			"$1.00 has no note",
		]);
	});

	it("totals the items of every section and says which fill colours it ignored, in the singular and the plural", () => {
		const p = planOf({
			entries: [entry(0, "2026-03-02", "", -600)],
			otherFills: new Map([
				["AABBCC", 1],
				["112233", 4],
			]),
		});
		const r = reviewList(p, household);
		expect(section(r, "other").map((i) => i.text)).toEqual([
			"1 cell has a fill colour (AABBCC) that is neither cleared nor changed; the import ignored it",
			"4 cells have a fill colour (112233) that is neither cleared nor changed; the import ignored it",
		]);
		expect(r.total).toBe(3 + section(r, "unknown-names").length);
	});

	it("lists a bank line that matches no merchant under bank lines, with its count", () => {
		const bank: BankItem[] = [
			{ id: "b1", amountCents: -100, description: "Zzz Mart", posted: day("2026-03-02"), pending: false },
			{ id: "b2", amountCents: -200, description: "Zzz Mart", posted: day("2026-03-03"), pending: false },
		];
		const items = section(reviewList(planOf({}), household, bank), "bank-lines");
		expect(items.map((i) => i.where)).toEqual(["bank lines"]);
		expect(items[0]?.text).toContain("matches no known merchant");
		expect(items[0]?.text).toContain("(2 times)");
	});
});
