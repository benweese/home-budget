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
	summaryRows: t.summaryRows,
});

const eods = (known: Record<number, number>): (number | null)[] =>
	Array.from({ length: 31 }, (_, i) => known[i + 1] ?? null);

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

describe("oneTimeCheck balances", () => {
	it("passes when every day's balance is the opening plus the entries up to it, placeholders included", () => {
		const p = planOf({
			monthTabs: [tab({ eodCents: eods({ 2: 750, 10: 650 }) })],
			entries: [entry(0, "2026-03-02", "A", -250)],
			placeholders: [
				{ tab: "March 2026", address: "A9", date: day("2026-03-10"), cents: -100, name: "Food" },
			],
		});
		const r = oneTimeCheck(p);
		expect(r.pass).toBe(true);
		expect(r.balances[0]).toEqual({ tab: "March 2026", compared: 2, differences: [] });
	});

	it("starts from 0 when the tab has no carried-over balance, and reads day numbers of two digits", () => {
		const p = planOf({
			monthTabs: [bare(tab({ eodCents: eods({ 12: -300 }) }))],
			entries: [entry(0, "2026-03-12", "A", -300)],
		});
		expect(oneTimeCheck(p).pass).toBe(true);
	});

	it("names the day, both balances, the difference (file minus app) and the entries behind it", () => {
		const p = planOf({
			monthTabs: [tab({ eodCents: eods({ 5: 0 }) })],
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
		const p = planOf({ monthTabs: [tab({ eodCents: eods({ 1: 5, 2: 6 }) })] });
		expect(oneTimeCheck(p).problems).toEqual([
			"March 2026: 2 days where the balance in the file isn't the balance of the loaded entries.",
		]);
	});

	it("does not compare a tab that holds no end-of-day balances, and does not fail it", () => {
		const r = oneTimeCheck(planOf({ monthTabs: [tab()] }));
		expect(r.pass).toBe(true);
		expect(r.balances[0]).toEqual({
			tab: "March 2026",
			compared: 0,
			notCompared: "the file holds no end-of-day balances for this month",
			differences: [],
		});
	});

	it("ignores another tab's entries", () => {
		const p = planOf({
			monthTabs: [tab({ eodCents: eods({ 3: 1000 }) })],
			entries: [entry(0, "2026-03-03", "Other", -500, { tab: "April 2026" })],
		});
		expect(oneTimeCheck(p).pass).toBe(true);
	});

	it("fails on a tab that couldn't be read, with why", () => {
		const r = oneTimeCheck(planOf({ unreadableTabs: [{ tab: "May 2026", reason: "no day row" }] }));
		expect(r.pass).toBe(false);
		expect(r.problems).toEqual(["May 2026: the tab couldn't be read (no day row)."]);
	});
});

describe("oneTimeCheck counts, database and continuity", () => {
	it("passes when every row is accounted for and fails with the numbers when one is missing", () => {
		const tabs = [{ tab: "Aliases", kind: "aliases", inFile: 3, loaded: 1, rejected: 1, skipped: 1 }];
		expect(oneTimeCheck(planOf({ tabs })).counts).toEqual([
			{ tab: "Aliases", kind: "aliases", inFile: 3, accounted: 3, ok: true },
		]);
		const bad = oneTimeCheck(planOf({ tabs: tabs.map((t) => ({ ...t, loaded: 0 })) }));
		expect(bad.pass).toBe(false);
		expect(bad.problems).toEqual(["Aliases: the file has 3 rows but 2 are accounted for."]);
	});

	const matching = (p: ImportPlan): DatabaseCounts => plannedCounts(p);
	it("compares what the database holds with the plan, kind by kind, in words", () => {
		const p = planOf({ entries: [entry(0, "2026-03-02", "A", -250)] });
		expect(oneTimeCheck(p, matching(p)).database.every((r) => r.ok)).toBe(true);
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
			eodCents: eods({ 28: 500 }).slice(0, 28),
		});
		const mar = tab({ openingCents: 800 });
		const r = oneTimeCheck(planOf({ monthTabs: [feb, mar] }));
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
