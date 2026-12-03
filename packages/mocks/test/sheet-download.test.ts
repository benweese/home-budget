/** The history import over the fictional download: the plan, the one-time check (PASS and FAIL), the review list and the reconcile compare. */
import { parseIsoDate } from "@home-budget/core";
import {
	buildImportPlan,
	checkText,
	compareText,
	importSummary,
	oneTimeCheck,
	parseBankLines,
	plannedCounts,
	reconcileCompare,
	reviewList,
	reviewText,
	type ExistingFacts,
	type ImportPlan,
	type PlanEntry,
	type Workbook,
} from "@home-budget/core/import";
import { describe, expect, it } from "vitest";
import { fakeBankLinesCsv, fakeHousehold, fakeSheetDownload, MARK_COLORS } from "../src/index.ts";

const household = fakeHousehold();
const plan = (
	workbook: Workbook = fakeSheetDownload(),
	existing: ExistingFacts = { people: [], envelopes: [] },
): ImportPlan => buildImportPlan({ workbook, household, existing });
const entry = (p: ImportPlan, tab: string, address: string): PlanEntry => {
	const e = p.entries.find((x) => x.tab === tab && x.address === address);
	if (!e) throw new Error(`no entry ${tab} ${address}`);
	return e;
};
const bank = parseBankLines(fakeBankLinesCsv());

describe("the plan from the fake download", () => {
	const p = plan();

	it("says the day the file was saved, in the household's time zone", () => {
		expect(p.asOf).toBe("2026-12-03");
		expect(p.asOfSource).toContain("the day the file was saved");
		expect(
			buildImportPlan({
				workbook: { ...fakeSheetDownload(), savedAt: "2026-12-04T02:00:00Z" },
				household,
				existing: { people: [], envelopes: [] },
			}).asOf,
		).toBe("2026-12-03");
		expect(
			buildImportPlan({
				workbook: { ...fakeSheetDownload(), savedAt: "2026-12-04T02:00:00Z" },
				household: { ...household, timeZone: "UTC" },
				existing: { people: [], envelopes: [] },
			}).asOf,
		).toBe("2026-12-04");
		expect(
			buildImportPlan({
				workbook: fakeSheetDownload(),
				household,
				existing: { people: [], envelopes: [] },
				asOf: parseIsoDate("2026-12-10"),
			}).asOf,
		).toBe("2026-12-10");
	});

	it("accounts for every row of every tab", () => {
		expect(p.tabs.map((t) => [t.tab, t.inFile, t.loaded, t.rejected, t.skipped])).toEqual([
			["October 2026", 21, 14, 4, 3],
			["November 2026", 11, 11, 0, 0],
			["December 2026", 8, 8, 0, 0],
			["Aliases", 10, 8, 2, 0],
			["Recurring", 12, 7, 2, 3],
			["Settings", 21, 19, 1, 1],
			["Cards", 2, 2, 0, 0],
			["Accounts", 4, 3, 1, 0],
			["Envelopes", 6, 1, 1, 4],
			["Reconcile", 2, 0, 0, 2],
		]);
		for (const t of p.tabs) expect(t.loaded + t.rejected + t.skipped).toBe(t.inFile);
	});

	it("loads the lists", () => {
		expect(plannedCounts(p)).toMatchObject({
			entries: 33,
			aliases: 8,
			recurring: 7,
			cards: 2,
			accounts: 3,
			moves: 1,
			movements: 4,
		});
		expect(p.peopleToAdd.map((x) => x.id)).toEqual(["gomez", "morticia", "pugsley", "wednesday"]);
		expect(p.settings).toHaveLength(25);
		expect(p.missingSettings).toEqual([]);
		expect(p.envelopes.map((e) => [e.tag, e.name, e.existingId])).toEqual([
			["groceries", "Groceries", undefined],
			["shopping", "Shopping", undefined],
			["eatingout", "Eating out", undefined],
		]);
		expect(p.weeklyAmounts.map((w) => [w.sheetKey, w.from, w.cents])).toEqual([
			["envelope_groceries", "2025-09-01", 22500],
			["envelope_shopping", "2025-09-01", 9000],
			["envelope_eating_out", "2025-09-01", 7500],
			["envelope_groceries", "2026-11-24", 24000],
		]);
		expect(p.accounts.map((a) => [a.role, a.last4, a.balanceCents])).toEqual([
			["checking", "4401", 341218],
			["savings", "7702", 1025000],
			["trust", "9903", 400000],
		]);
		expect(p.cards.map((c) => [c.last4, c.owner, c.from])).toEqual([
			["1313", "gomez", undefined],
			["1031", "morticia", "2026-10-01"],
		]);
		expect(p.moves[0]).toMatchObject({
			fromKey: "envelope_shopping",
			toKey: "envelope_groceries",
			cents: 2000,
			by: "gomez",
			week: "2026-12-01",
			madeOn: "2026-12-02",
		});
	});

	it("never switches the app on: the reconcile mode is dry-run, and says so", () => {
		expect(p.settings.find((s) => s.key === "reconcile_mode")?.value).toBe("dry-run");
		expect(p.notices.some((n) => n.includes("reconcile mode is live"))).toBe(true);
	});

	it("maps an owner's phone setting by its shape, not its name, and keeps the household file's values", () => {
		expect(p.settings.find((s) => s.key === "admin_phone")?.source).toBe("sheet");
		expect(p.settings.find((s) => s.key === "time_zone")).toMatchObject({
			value: "America/New_York",
			source: "household file",
			from: "2026-10-01",
		});
		expect(p.settings.find((s) => s.key === "bank_debit_leads")?.value).toBe(
			JSON.stringify(household.bankLineWords?.debitLeads),
		);
	});

	it("lists what it rejected, each with a reason", () => {
		const why = p.rejected.map((r) => `${r.tab}|${String(r.row)}|${r.reason}`);
		expect(why).toContain("October 2026|2|text where an amount goes");
		expect(why).toContain("October 2026|3|a note with no amount");
		expect(why).toContain("October 2026|4|a zero amount");
		expect(why).toContain("October 2026|13|below the totals: the Sheet's own balances don't count it");
		expect(why).toContain('Aliases|11|owner "Fester" isn\'t a person in the app yet');
		expect(why).toContain('Aliases|10|unknown default envelope "envelope_pets"');
		expect(why).toContain("Recurring|12|Unit must be week, month or year");
		expect(why).toContain("Recurring|13|End is before Start");
		expect(why).toContain("Settings|22|a setting key the app doesn't know");
		expect(why).toContain("Envelopes|11|From and To are the same envelope");
		expect(p.rejected.every((r) => r.reason.length > 0)).toBe(true);
	});

	it("leaves out envelope placeholders and the Sheet's derived tables on purpose, with a reason", () => {
		expect(p.placeholders.map((x) => [x.address, x.name])).toEqual([
			["C2", "groceries"],
			["C3", "shopping"],
			["C4", "eating out"],
		]);
		expect(p.skipped.filter((s) => s.reason.startsWith("an envelope placeholder"))).toHaveLength(6);
		expect(p.skipped.some((s) => s.reason === "a retired setting")).toBe(true);
		expect(p.notices.some((n) => n.includes('"Reconcile"'))).toBe(true);
	});

	it("gives each cell the status its marks say, on the day the file was saved", () => {
		const o = "October 2026";
		expect(entry(p, o, "B2")).toMatchObject({ status: "posted", source: "typed", confirmed: false });
		expect(entry(p, o, "I2")).toMatchObject({ status: "posted", source: "bank", confirmed: true });
		expect(entry(p, o, "T2")).toMatchObject({ status: "posted", source: "typed", confirmed: true });
		expect(entry(p, "November 2026", "T3")).toMatchObject({
			status: "charged",
			source: "typed",
			confirmed: false,
		});
		expect(entry(p, "December 2026", "C2")).toMatchObject({
			status: "pending",
			source: "bank",
			confirmed: false,
		});
		expect(entry(p, "December 2026", "D2")).toMatchObject({ status: "planned" });
		expect(entry(p, "December 2026", "B2")).toMatchObject({ status: "posted" });
	});

	it("reads merchants, owners, envelopes and movements the way the app's own rules do", () => {
		const o = "October 2026";
		expect(entry(p, o, "B2")).toMatchObject({
			merchant: "Graveside Grocer",
			owner: "household",
			cents: -8740,
			parts: [{ envelopeId: "new:groceries", cents: 8740 }],
		});
		expect(entry(p, o, "B3").parts).toEqual([
			{ envelopeId: "new:groceries", cents: 3000 },
			{ envelopeId: "new:shopping", cents: 1200 },
		]);
		expect(entry(p, "November 2026", "F2").owner).toBe("morticia");
		expect(entry(p, "December 2026", "B2").owner).toBe("gomez");
		expect(entry(p, o, "V2")).toMatchObject({ movementKind: "savings out", parts: [] });
		expect(entry(p, o, "AB3")).toMatchObject({ movementKind: "allowance", parts: [] });
		expect(entry(p, "November 2026", "M2").movementKind).toBe("family loan in");
	});

	it("keeps a bad split as a plain note with no envelope, and two owner tags as the household's", () => {
		expect(entry(p, "October 2026", "Z2").parts).toEqual([]);
		expect(entry(p, "October 2026", "X2").owner).toBe("household");
	});

	it("links an entry to the recurring item whose name and schedule it follows, one entry per occurrence", () => {
		expect(entry(p, "October 2026", "E2")).toMatchObject({ recurringSeq: 0, scheduledDate: "2026-10-09" });
		expect(entry(p, "October 2026", "AE2")).toMatchObject({ recurringSeq: 4, scheduledDate: "2026-10-31" });
		expect(entry(p, "November 2026", "AD2").recurringSeq).toBe(4);
		expect(entry(p, "October 2026", "B2").recurringSeq).toBeUndefined();
		const used = p.entries
			.filter((e) => e.recurringSeq !== undefined)
			.map((e) => `${String(e.recurringSeq)}|${String(e.scheduledDate)}`);
		expect(new Set(used).size).toBe(used.length);
	});

	it("uses people and envelopes the database already has instead of making them", () => {
		const again = plan(fakeSheetDownload(), {
			people: household.people.map((x) => ({ id: x.id, name: x.name, tag: x.tag })),
			envelopes: [{ id: "env-1", tag: "groceries", name: "Food" }],
		});
		expect(again.peopleToAdd).toEqual([]);
		expect(again.envelopes[0]).toMatchObject({ existingId: "env-1", name: "Food" });
		expect(entry(again, "October 2026", "B2").parts[0]?.envelopeId).toBe("env-1");
		expect(entry(again, "October 2026", "B3").parts[1]?.envelopeId).toBe("new:shopping");
	});

	it("prints a summary with every tab and every reason", () => {
		const text = importSummary(p).join("\n");
		expect(text).toContain("October 2026: 21 rows = 14 loaded + 4 rejected + 3 left out");
		expect(text).toContain("Rejected (11)");
		expect(text).toContain("Left out on purpose (11)");
		expect(importSummary(p, { limit: 2 }).join("\n")).toContain(
			"… and 9 more (the full list is in the report file)",
		);
	});
});

describe("the one-time check", () => {
	it("passes the fake download, day by day", () => {
		const c = oneTimeCheck(plan());
		expect(c.pass).toBe(true);
		expect(c.problems).toEqual([]);
		expect(c.balances.map((b) => [b.tab, b.compared, b.differences.length])).toEqual([
			["October 2026", 31, 0],
			["November 2026", 30, 0],
			["December 2026", 31, 0],
		]);
		expect(c.continuity).toEqual([]);
		const text = checkText(c);
		expect(text.at(-1)).toMatch(/^PASS \(database not checked\): 97 rows on 10 tabs are all accounted for; /);
		expect(text.at(-1)).toContain("3 month tabs (October 2026 to December 2026) with no month missing");
		// With the database read back (here: exactly what the plan loads) it is a plain PASS, entry by entry.
		const withDb = oneTimeCheck(plan(), plannedCounts(plan()));
		expect(withDb.problems).toEqual([]);
		expect(withDb.databaseBalances.map((b) => [b.tab, b.compared])).toEqual([
			["October 2026", 31],
			["November 2026", 30],
			["December 2026", 31],
		]);
		expect(checkText(withDb).at(-1)).toMatch(/^PASS: 97 rows .*; the database holds what the plan loaded \(/);
	});

	it("fails the mismatch case, in cents, with the entries behind the day", () => {
		const c = oneTimeCheck(plan(fakeSheetDownload({ mismatch: true })));
		expect(c.pass).toBe(false);
		const nov = c.balances.find((b) => b.tab === "November 2026");
		expect(nov?.differences).toHaveLength(1);
		const d = nov?.differences[0];
		expect(d).toMatchObject({ date: "2026-11-20", differenceCents: 1234 });
		expect(d?.fileCents).toBe((d?.appCents ?? 0) + 1234);
		expect(d?.entries.map((e) => [e.address, e.cents])).toEqual([
			["T2", -22135],
			["T3", -7250],
		]);
		const text = checkText(c).join("\n");
		expect(text).toContain("2026-11-20: the file says");
		expect(text).toContain("1234 cents");
		expect(text).toContain("T2 -$221.35");
		expect(checkText(c).at(-1)).toMatch(/^FAIL: November 2026: 1 day where the balance/);
	});

	it("counts the envelope placeholders the Sheet counts in its balances", () => {
		const c = oneTimeCheck(plan());
		const oct = c.balances.find((b) => b.tab === "October 2026");
		expect(oct?.differences).toEqual([]);
		// If the placeholders were left out of the sum, October 3 would differ.
		const without = { ...plan(), placeholders: [] };
		expect(
			oneTimeCheck(without).balances.find((b) => b.tab === "October 2026")?.differences.length,
		).toBeGreaterThan(0);
	});

	it("fails when a tab's rows aren't all accounted for", () => {
		const p = plan();
		const bad = { ...p, tabs: p.tabs.map((t) => (t.tab === "Cards" ? { ...t, loaded: 1 } : t)) };
		const c = oneTimeCheck(bad);
		expect(c.pass).toBe(false);
		expect(c.counts.find((x) => x.tab === "Cards")).toMatchObject({ ok: false, inFile: 2, accounted: 1 });
		expect(c.problems).toContain("Cards: the file has 2 rows but 1 are accounted for.");
	});

	it("compares the database's counts with the plan's, and fails on any difference", () => {
		const p = plan();
		const want = plannedCounts(p);
		expect(oneTimeCheck(p, want).pass).toBe(true);
		expect(oneTimeCheck(p, want).database).toHaveLength(8);
		const fewer = oneTimeCheck(p, { ...want, entries: want.entries - 1 });
		expect(fewer.pass).toBe(false);
		expect(fewer.problems).toEqual(["The database holds 32 for entries from this run but the file gave 33."]);
		const money = oneTimeCheck(p, { ...want, entryCents: want.entryCents + 1 });
		expect(money.pass).toBe(false);
		expect(checkText(money).join("\n")).toContain("FAIL cents in the entries' amounts");
		expect(oneTimeCheck(p).database).toEqual([]);
	});

	it("fails a month tab that can't be read, naming why", () => {
		const wb = fakeSheetDownload();
		const sheets = wb.sheets.map((s) =>
			s.name === "November 2026"
				? { ...s, cells: new Map([...s.cells].filter(([k]) => Math.floor(k / 100000) !== 1)) }
				: s,
		);
		const c = oneTimeCheck(plan({ ...wb, sheets }));
		expect(c.pass).toBe(false);
		expect(c.problems.some((x) => x.startsWith("November 2026: the tab couldn't be read"))).toBe(true);
		expect(c.counts.find((x) => x.tab === "November 2026")?.ok).toBe(true);
	});

	it("says, without failing, where a month doesn't open where the one before closed", () => {
		const wb = fakeSheetDownload();
		const sheets = wb.sheets.map((s) => {
			if (s.name !== "November 2026") return s;
			const cells = new Map(s.cells);
			cells.set(2 * 100000 + 1, { kind: "number", value: 1 });
			return { ...s, cells };
		});
		const c = oneTimeCheck(plan({ ...wb, sheets }));
		expect(c.continuity).toHaveLength(1);
		expect(c.continuity[0]).toMatch(/^November 2026 opens with \$1\.00 but October 2026 closes with /);
		expect(c.pass).toBe(false); // the balances after it no longer agree, which is the failure
	});
});

describe("the review list", () => {
	const r = reviewList(plan(), household, bank.items);
	const section = (id: string) =>
		r.sections.find((s) => s.id === id)?.items.map((i) => `${i.where}: ${i.text}`) ?? [];

	it("lists look-alike tags, bad splits, two owner tags and names that match no merchant", () => {
		expect(section("look-alike-tags")).toEqual([
			'October 2026 L2 (2026-10-12): -$55.00 "Graveside Grocer #grocries": #grocries looks like #groceries',
		]);
		expect(section("bad-splits")).toEqual([
			'October 2026 Z2 (2026-10-26): -$48.00 "Hemlock & Co. #groceries:80 #shopping:50": the parts add up to $130.00 but the entry is $48.00',
		]);
		expect(section("owner-tags")).toEqual([
			'October 2026 X2 (2026-10-24): -$61.20 "Graveside Grocer #gomez #morticia": two owners in one note: keep one',
		]);
		expect(section("unknown-names")).toEqual([
			'October 2026 T3 (2026-10-20): "and" isn\'t a usable merchant name (joining words only) (1 time)',
		]);
	});

	it("lists the bank lines that match no merchant, and cells with a fill it doesn't know", () => {
		expect(section("bank-lines")).toHaveLength(5);
		expect(section("bank-lines")[0]).toContain("matches no known merchant");
		expect(section("other")).toEqual([
			`month tabs: 1 cell has a fill colour (${MARK_COLORS.odd}) that is neither cleared nor changed; the import ignored it`,
		]);
		expect(r.total).toBe(r.sections.reduce((n, s) => n + s.items.length, 0));
		expect(r.total).toBe(10);
	});

	it("prints each section with its count, and says when there is nothing", () => {
		const text = reviewText(r).join("\n");
		expect(text).toContain("Review list (10 items to look at");
		expect(text).toContain("Splits that don't work out");
		expect(reviewText(r, { limit: 2 }).join("\n")).toContain("… and 3 more");
		expect(reviewText({ sections: [], total: 0, cleanup: [] }).join("\n")).toContain("Nothing to review.");
	});

	it("leaves out the bank lines section when there is no bank lines file", () => {
		expect(reviewList(plan(), household).sections.find((s) => s.id === "bank-lines")?.items ?? []).toEqual(
			[],
		);
	});
});

describe("the reconcile compare", () => {
	const p = plan();
	const result = reconcileCompare({ plan: p, household, bankLines: bank.items });

	it("reads the bank lines file with no problems", () => {
		expect(bank.problems).toEqual([]);
		expect(bank.items).toHaveLength(27);
		expect(bank.items.at(-1)).toMatchObject({ pending: true, amountCents: -2650 });
	});

	it("gives every entry in the days covered one outcome, and counts them", () => {
		expect(result.window).toEqual({ from: "2026-10-02", to: "2026-12-03", today: "2026-12-03" });
		expect(result.counts).toEqual({
			matched: 26,
			added: 0,
			"amount differs": 1,
			"not at bank": 0,
			"didn't post": 1,
		});
		expect(result.lines).toHaveLength(28);
		expect(result.outsideWindow).toBe(5);
		expect(result.problems).toEqual([]);
		const days = result.lines.map((l) => l.date);
		expect([...days].sort()).toEqual(days);
	});

	it("compares each outcome with the Sheet's mark and finds the deliberate difference", () => {
		expect(result.hasMarks).toBe(true);
		expect(result.differences).toHaveLength(1);
		const d = result.differences[0];
		expect(d).toMatchObject({ kind: "amount differs", sheetMark: "cleared (dark fill)" });
		expect(d?.entry?.address).toBe("AB2");
		expect(d?.words).toContain("the bank has -$36.00");
		expect(d?.difference).toBe(
			"the app sees a different amount at the bank, but the Sheet shows cleared (dark fill)",
		);
		const fuel = result.lines.find((l) => l.entry?.note === "Graveside Fuel");
		expect(fuel).toMatchObject({ kind: "didn't post", sheetMark: "no mark" });
		expect(fuel?.difference).toBeUndefined();
		expect(fuel?.words).toContain("past the limit for rolling it forward (3 business days)");
	});

	it("shows the Sheet's own marks beside the matches", () => {
		const roost = result.lines.find((l) => l.entry?.address === "I2");
		expect(roost).toMatchObject({
			kind: "matched",
			sheetMark: "cleared (dark fill) and added by reconcile (underlined)",
		});
		expect(roost?.difference).toBeUndefined();
		const electric = result.lines.find((l) => l.entry?.tab === "October 2026" && l.entry.address === "T2");
		expect(electric?.sheetMark).toBe("amount changed to the bank's (yellow)");
	});

	it("says when the Sheet and the app disagree about a match, pending or missing line", () => {
		const unmarked =
			(address: string) =>
			(e: PlanEntry): PlanEntry =>
				e.address === address && e.tab === "October 2026"
					? { ...e, marks: { fill: "none", underline: false, italic: false } }
					: e;
		const a = reconcileCompare({
			plan: { ...p, entries: p.entries.map(unmarked("B2")) },
			household,
			bankLines: bank.items,
		});
		expect(a.differences.map((l) => l.difference)).toContain(
			"the app matches it to a posted bank line, but the Sheet shows no mark",
		);
		const marked = {
			...p,
			entries: p.entries.map((e) =>
				e.tab === "November 2026" && e.address === "T3"
					? { ...e, marks: { fill: "dark" as const, underline: false, italic: false } }
					: e,
			),
		};
		const b = reconcileCompare({ plan: marked, household, bankLines: bank.items });
		expect(b.differences.map((l) => l.difference)).toContain(
			"the app finds no bank line for it, but the Sheet marks it cleared (dark fill)",
		);
		const pending = reconcileCompare({
			plan: {
				...p,
				entries: p.entries.map((e) =>
					e.tab === "December 2026" && e.address === "C2"
						? { ...e, marks: { fill: "dark" as const, underline: false, italic: false } }
						: e,
				),
			},
			household,
			bankLines: bank.items,
		});
		expect(pending.differences.map((l) => l.difference)).toContain(
			"the app matches it to a bank line that is still pending, but the Sheet marks it cleared (dark fill)",
		);
	});

	it("adds a bank line the record has no entry for, and calls it a difference where the file has marks", () => {
		const extra = parseBankLines(
			`${fakeBankLinesCsv()}2026-12-02,Purchase authorized on 12/02 Graveside Grocer Gloomsville NJ S100000099 Card 1313,-12.34,posted\n`,
		).items;
		const r = reconcileCompare({ plan: p, household, bankLines: extra });
		expect(r.counts.added).toBe(1);
		const added = r.lines.find((l) => l.kind === "added");
		expect(added?.words).toContain("the app would add");
		expect(
			r.differences.some(
				(l) => l.kind === "added" && l.difference === "the bank has a line the Sheet has no entry for",
			),
		).toBe(true);
	});

	it("without marks, lists every outcome in month-tab order and finds no differences", () => {
		const bare = {
			...p,
			entries: p.entries.map((e) => ({
				...e,
				marks: { fill: "none" as const, underline: false, italic: false },
			})),
		};
		const r = reconcileCompare({ plan: bare, household, bankLines: bank.items });
		expect(r.hasMarks).toBe(false);
		expect(r.differences).toEqual([]);
		expect(r.lines.every((l) => l.sheetMark === undefined)).toBe(true);
		expect(r.counts["amount differs"]).toBe(1);
		const text = compareText(r).join("\n");
		expect(text).toContain("The file keeps no marks on the cells");
		expect(text).toContain("No marks to compare");
	});

	it("says, in words, what it found and what it did", () => {
		const text = compareText(result).join("\n");
		expect(text).toContain("nothing was written");
		expect(text).toContain(
			"Matched 26, added 0, amount differs 1, not at bank 0, didn't post 1. Entries outside those days: 5.",
		);
		expect(text).toContain("1 difference.");
		expect(text).toContain(
			"The app sees a different amount at the bank, but the Sheet shows cleared (dark fill).",
		);
		expect(text).toContain("DIFFERENT: 1 line differs from the Sheet's marks.");
		expect(compareText(result, { limit: 3 }).join("\n")).toContain("… and 25 more");
	});

	it("notes, instead of guessing, when there are no bank lines or no bank-line words", () => {
		expect(reconcileCompare({ plan: p, household, bankLines: [] }).problems).toEqual([
			"There are no bank lines to compare with.",
		]);
		const noWords = { people: household.people };
		expect(
			reconcileCompare({ plan: p, household: noWords, bankLines: bank.items }).problems.join(" "),
		).toContain("no bank-line words");
	});

	it("gives the same words on every run (no clock, no randomness)", () => {
		expect(
			JSON.stringify(
				reconcileCompare({ plan: plan(), household, bankLines: bank.items }).lines.map((l) => l.words),
			),
		).toBe(JSON.stringify(result.lines.map((l) => l.words)));
	});
});
