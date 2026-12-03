import { describe, expect, it } from "vitest";
import { parseIsoDate } from "../../src/dates.ts";
import { readNoteTags } from "../../src/tags.ts";
import { resolveMerchant } from "../../src/merchants.ts";
import {
	buildImportPlan,
	linkRecurring,
	makeSheet,
	REQUIRED_SETTINGS,
	statusOf,
	type Cell,
	type PlanEntry,
	type RecurringImport,
	type Sheet,
	type Workbook,
} from "../../src/import.ts";

const day = parseIsoDate;

describe("statusOf", () => {
	const today = day("2026-03-10");
	it("gives each look its status, source and confirmation", () => {
		expect(statusOf({ fill: "yellow", underline: false }, day("2026-03-01"), today)).toEqual({
			status: "posted",
			source: "typed",
			confirmed: true,
		});
		expect(statusOf({ fill: "yellow", underline: true }, day("2026-03-01"), today)).toEqual({
			status: "posted",
			source: "typed",
			confirmed: true,
		});
		expect(statusOf({ fill: "dark", underline: false }, day("2026-03-01"), today)).toEqual({
			status: "posted",
			source: "typed",
			confirmed: false,
		});
		expect(statusOf({ fill: "dark", underline: true }, day("2026-03-01"), today)).toEqual({
			status: "posted",
			source: "bank",
			confirmed: true,
		});
		expect(statusOf({ fill: "none", underline: true }, day("2026-03-01"), today)).toEqual({
			status: "pending",
			source: "bank",
			confirmed: false,
		});
		expect(statusOf({ fill: "other", underline: false }, day("2026-03-01"), today)).toEqual({
			status: "charged",
			source: "typed",
			confirmed: false,
		});
	});
	it("calls an unmarked cell planned only when its day is after the day of the download", () => {
		expect(statusOf({ fill: "none", underline: false }, day("2026-03-10"), today).status).toBe("charged");
		expect(statusOf({ fill: "none", underline: false }, day("2026-03-11"), today).status).toBe("planned");
		expect(statusOf({ fill: "none", underline: false }, day("2026-03-09"), today).status).toBe("charged");
	});
});

const base = {
	row: 2,
	name: "Rent",
	amountCents: -100000,
	kind: "fixed",
	every: 1,
	start: day("2026-01-05"),
	shift: "none",
	kindGuessed: false,
} as const;
const recurring = (over: Partial<RecurringImport> = {}): RecurringImport => ({
	...base,
	unit: "month",
	dayOfMonth: 5,
	lastDay: false,
	...over,
});
const weeklyItem: RecurringImport = {
	...base,
	name: "Pay",
	unit: "week",
	weekday: 5,
	every: 2,
	lastDay: false,
	start: day("2026-01-02"),
};
const lastDayItem: RecurringImport = { ...base, name: "Fee", unit: "month", lastDay: true };

function entry(seq: number, date: string, note: string, over: Partial<PlanEntry> = {}): PlanEntry {
	return {
		seq,
		tab: "T",
		address: `A${String(seq)}`,
		row: seq,
		date: day(date),
		cents: -100,
		note,
		status: "posted",
		source: "typed",
		confirmed: false,
		owner: "gomez",
		parts: [],
		marks: { fill: "none", underline: false, italic: false },
		tags: readNoteTags(note, -100, { envelopes: [], owners: [{ tag: "gomez", ownerId: "gomez" }] }),
		resolution: resolveMerchant(note, [], [], {
			amountCents: -100,
			words: {
				virtualCard: { start: "", marker: "" },
				debitLeads: [],
				cardWord: "",
				placeCodes: [],
				transferWords: [],
			},
		}),
		...over,
	};
}

describe("linkRecurring", () => {
	it("links an entry with the item's name within a week of the schedule, and gives it the schedule's day", () => {
		const [a] = linkRecurring([entry(0, "2026-03-07", "rent")], [recurring()]);
		expect(a).toMatchObject({ recurringSeq: 0, scheduledDate: "2026-03-05", owner: "household" });
	});
	it("doesn't link a different name, or an entry more than a week from the day", () => {
		const out = linkRecurring(
			[entry(0, "2026-03-05", "Utilities"), entry(1, "2026-03-13", "Rent")],
			[recurring()],
		);
		expect(out.map((e) => e.recurringSeq)).toEqual([undefined, undefined]);
		expect(linkRecurring([entry(0, "2026-03-12", "Rent")], [recurring()])[0]?.recurringSeq).toBe(0);
	});
	it("gives each occurrence one entry, the nearest, and the other stays unlinked", () => {
		const out = linkRecurring(
			[entry(0, "2026-03-08", "Rent"), entry(1, "2026-03-05", "Rent")],
			[recurring()],
		);
		expect(out.map((e) => e.recurringSeq)).toEqual([undefined, 0]);
	});
	it("ignores tags and case in the note, and keeps an owner chosen by a tag or alias", () => {
		const tagged = entry(0, "2026-03-05", "RENT #gomez");
		expect(tagged.tags.owner).toBe("gomez");
		expect(linkRecurring([tagged], [recurring()])[0]).toMatchObject({ recurringSeq: 0, owner: "gomez" });
	});
	it("reads weekly, last-day and ended schedules", () => {
		const weekly = weeklyItem;
		expect(linkRecurring([entry(0, "2026-02-27", "Pay")], [weekly])[0]?.scheduledDate).toBe("2026-02-27");
		const last = lastDayItem;
		expect(linkRecurring([entry(0, "2026-02-28", "Fee")], [last])[0]?.scheduledDate).toBe("2026-02-28");
		const ended = recurring({ end: day("2026-02-01") });
		expect(linkRecurring([entry(0, "2026-03-05", "Rent")], [ended])[0]?.recurringSeq).toBeUndefined();
	});
	it("returns the entries unchanged when there is nothing to link", () => {
		const e = entry(0, "2026-03-05", "Rent");
		expect(linkRecurring([e], [])).toEqual([e]);
		expect(linkRecurring([], [recurring()])).toEqual([]);
		expect(
			linkRecurring([entry(0, "2026-03-05", "#gomez")], [recurring({ name: "#x" })])[0]?.recurringSeq,
		).toBeUndefined();
	});
});

const txt = (value: string): Cell => ({ kind: "text", value });
const num = (value: number, extra: Partial<Cell> = {}): Cell => ({ kind: "number", value, ...extra });

function monthSheet(name: string, cells: readonly [number, number, Cell][] = [], days = 28): Sheet {
	const out: [number, number, Cell][] = [];
	for (let d = 1; d <= days; d++) {
		out.push([1, d, num(d)]);
		out.push([9, d, num(0, { formula: `A2+SUMIF(A3:A7,">0")` })]);
		out.push([10, d, num(0, { formula: `SUMIF(A3:A7,"<0")` })]);
		out.push([11, d, num(0, { formula: "A9+A10" })]);
	}
	return makeSheet(name, [...out, ...cells]);
}

const build = (wb: Workbook, extra: Partial<Parameters<typeof buildImportPlan>[0]> = {}) =>
	buildImportPlan({
		workbook: wb,
		household: { people: [] },
		existing: { people: [], envelopes: [] },
		...extra,
	});

describe("buildImportPlan on small workbooks", () => {
	it("says what's missing instead of throwing, for an empty download", () => {
		const p = build({ sheets: [] });
		expect(p.notices).toEqual([
			"There is no Settings tab in the file.",
			"There is no Aliases tab in the file.",
			"There is no Recurring tab in the file.",
		]);
		expect(p.entries).toEqual([]);
		expect(p.missingSettings).toEqual([...REQUIRED_SETTINGS]);
		expect(p.asOf).toBe("2000-01-01");
		expect(p.asOfSource).toBe("the last cleared cell (the file has no saved date)");
	});
	it("takes the day from the last cleared cell when the file has no saved date", () => {
		const p = build({
			sheets: [
				monthSheet(
					"March 2026",
					[
						[2, 5, num(-5, { fill: "333333" })],
						[2, 9, num(-5, { fill: "333333" })],
						[2, 20, num(-5)],
					],
					31,
				),
			],
		});
		expect(p.asOf).toBe("2026-03-09");
		expect(p.entries.map((e) => e.status)).toEqual(["posted", "posted", "planned"]);
	});
	it("falls back to the first of the first month when nothing is cleared", () => {
		expect(build({ sheets: [monthSheet("March 2026", [[2, 5, num(-5)]], 31)] }).asOf).toBe("2026-03-01");
	});
	it("prefers a given day, then the saved day in the household's zone", () => {
		const wb: Workbook = { sheets: [], savedAt: "2026-03-10T01:00:00Z" };
		expect(build(wb).asOf).toBe("2026-03-10");
		expect(build(wb).asOfSource).toContain("UTC: no time zone");
		expect(build(wb, { household: { people: [], timeZone: "America/New_York" } }).asOf).toBe("2026-03-09");
		expect(build(wb, { asOf: day("2026-01-01") }).asOf).toBe("2026-01-01");
		expect(build({ sheets: [], savedAt: "garbage" }).asOfSource).toContain("last cleared cell");
	});
	it("rejects a month tab it can't read, counting its rows, and lists tabs it doesn't read", () => {
		const bad = makeSheet("April 2026", [
			[1, 1, txt("hello")],
			[2, 1, txt("x")],
		]);
		const other = makeSheet("Scratch", [
			[1, 1, txt("a")],
			[2, 1, txt("b")],
			[2, 2, txt("c")],
		]);
		const p = build({ sheets: [bad, other] });
		expect(p.unreadableTabs).toEqual([
			{
				tab: "April 2026",
				reason: "row 1 doesn't hold the day numbers 1, 2, 3, … so the grid can't be read",
			},
		]);
		expect(p.rejected[0]?.reason).toContain("(2 rows in the tab not loaded)");
		expect(p.tabs).toContainEqual({
			tab: "April 2026",
			kind: "month",
			inFile: 2,
			loaded: 0,
			rejected: 2,
			skipped: 0,
		});
		expect(p.tabs).toContainEqual({
			tab: "Scratch",
			kind: "not read",
			inFile: 2,
			loaded: 0,
			rejected: 0,
			skipped: 2,
		});
		expect(
			p.notices.some((n) => n.startsWith('The tab "Scratch" (2 rows) isn\'t one the import reads')),
		).toBe(true);
	});
	it("puts month tabs in date order whatever the file's order", () => {
		const p = build({ sheets: [monthSheet("May 2026"), monthSheet("March 2026"), monthSheet("April 2026")] });
		expect(p.monthTabs.map((t) => t.tab)).toEqual(["March 2026", "April 2026", "May 2026"]);
	});
	it("rejects error, date, text and zero cells with their own reasons, and keeps the count of rows", () => {
		const cells: [number, number, Cell][] = [
			[2, 2, { kind: "error", value: "#REF!" }],
			[3, 2, { kind: "date", value: 46083 }],
			[4, 2, txt("TBD")],
			[5, 2, num(0, { note: "nothing" })],
			[6, 2, { kind: "bool", value: 1 }],
			[2, 3, num(-4.5, { note: "ok" })],
		];
		const p = build({ sheets: [monthSheet("March 2026", cells)] });
		expect(p.entries.map((e) => e.address)).toEqual(["C2"]);
		expect(p.rejected.map((r) => r.reason)).toEqual([
			"an error value (#REF!), not an amount",
			"a date, not an amount",
			"text where an amount goes",
			"a zero amount",
			"text where an amount goes",
		]);
		expect(p.tabs[0]).toMatchObject({ inFile: 6, loaded: 1, rejected: 5, skipped: 0 });
	});
	it("has the three standard envelopes always, and rejects a weekly amount for an envelope the app has no key for", () => {
		const settings = makeSheet("Settings", [
			[1, 1, txt("Key")],
			[1, 2, txt("Value")],
			[1, 3, txt("Label")],
			[1, 4, txt("Effective from")],
			[2, 1, txt("envelope_pets")],
			[2, 2, num(30)],
			[2, 3, txt("Pets")],
			[2, 4, { kind: "date", value: 45901 }],
		]);
		const p = build({ sheets: [settings] });
		expect(p.envelopes.map((e) => e.tag)).toEqual(["groceries", "shopping", "eatingout"]);
		expect(p.weeklyAmounts).toEqual([]);
		expect(p.rejected.map((r) => r.reason)).toContain("a setting key the app doesn't know");
	});
});
