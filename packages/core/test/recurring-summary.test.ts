import { describe, expect, it } from "vitest";
import {
	inWords,
	monthlyCentsOf,
	parseIsoDate,
	recurringSummary,
	type IsoDate,
	type RecurringRecord,
	type Schedule,
	type Shift,
} from "../src/index.ts";

const d = parseIsoDate;
const TODAY = d("2026-12-03");

const item = (id: string, over: Partial<RecurringRecord> & { schedule: Schedule }): RecurringRecord => ({
	id,
	name: id,
	amountCents: -1_000,
	kind: "fixed",
	entriesAhead: 0,
	...over,
});
interface Extra {
	every?: number;
	start?: IsoDate;
	end?: IsoDate;
	shift?: Shift;
}
const monthly = (day: number | "last", extra: Extra = {}): Schedule => ({
	unit: "month",
	every: 1,
	day,
	start: d("2026-01-01"),
	shift: "none",
	...extra,
});
const yearly = (extra: Extra = {}): Schedule => ({ ...monthly(1, extra), unit: "year", day: 1 });
const weekly = (every: number, extra: Extra = {}): Schedule => ({
	unit: "week",
	every,
	weekday: 5,
	start: d("2026-01-02"),
	shift: "none",
	...extra,
});

describe("a month's share of an item (MR-171)", () => {
	it("counts 52 weeks, 12 months and 1 year over 12 months, each repeated every N", () => {
		// $100.00 a week: 52 times over 12 months = $433.33 (433.333...)
		expect(monthlyCentsOf({ amountCents: -10_000, schedule: weekly(1) })).toBe(-43_333);
		// every 2 weeks: 26 times = $216.67 (216.666...)
		expect(monthlyCentsOf({ amountCents: -10_000, schedule: weekly(2) })).toBe(-21_667);
		// every 3 weeks: 52/3 times = 1733.33 / 12 = 144.44
		expect(monthlyCentsOf({ amountCents: -10_000, schedule: weekly(3) })).toBe(-14_444);
		expect(monthlyCentsOf({ amountCents: -10_000, schedule: monthly(1) })).toBe(-10_000);
		// every 3 months: a third
		expect(monthlyCentsOf({ amountCents: -10_000, schedule: monthly(1, { every: 3 }) })).toBe(-3_333);
		// once a year: a twelfth
		expect(monthlyCentsOf({ amountCents: 120_000, schedule: yearly() })).toBe(10_000);
		// every 2 years: a twenty-fourth
		expect(monthlyCentsOf({ amountCents: 240_000, schedule: yearly({ every: 2 }) })).toBe(10_000);
	});

	it("rounds half away from zero, the same for money out and money in", () => {
		// 5 cents a year over 12 months is 0.42 of a cent, so it rounds to 0 (a plain 0, never -0 for money out);
		// 6 cents is exactly half a cent and rounds away from zero
		const yearlySchedule = yearly();
		expect(monthlyCentsOf({ amountCents: 5, schedule: yearlySchedule })).toBe(0);
		expect(monthlyCentsOf({ amountCents: -5, schedule: yearlySchedule })).toBe(0);
		expect(monthlyCentsOf({ amountCents: 6, schedule: yearlySchedule })).toBe(1);
		expect(monthlyCentsOf({ amountCents: -6, schedule: yearlySchedule })).toBe(-1);
		expect(monthlyCentsOf({ amountCents: -7, schedule: yearlySchedule })).toBe(-1);
		expect(monthlyCentsOf({ amountCents: 17, schedule: yearlySchedule })).toBe(1);
		expect(monthlyCentsOf({ amountCents: 18, schedule: yearlySchedule })).toBe(2);
	});

	it("is exact at the biggest amount: no floating point drift", () => {
		expect(monthlyCentsOf({ amountCents: -100_000_000, schedule: weekly(1) })).toBe(-433_333_333);
	});

	it("is 0 for a schedule that can't fall", () => {
		expect(monthlyCentsOf({ amountCents: -1_000, schedule: monthly(1, { every: 0 }) })).toBe(0);
		expect(monthlyCentsOf({ amountCents: -1_000, schedule: monthly(1, { end: d("2025-01-01") }) })).toBe(0);
	});
});

describe("how far off a day is, in words", () => {
	it("says today, tomorrow, days, weeks, months and years", () => {
		expect(inWords(-3)).toBe("today");
		expect(inWords(0)).toBe("today");
		expect(inWords(1)).toBe("tomorrow");
		expect(inWords(2)).toBe("in 2 days");
		expect(inWords(6)).toBe("in 6 days");
		expect(inWords(7)).toBe("in 1 week");
		expect(inWords(13)).toBe("in 1 week");
		expect(inWords(14)).toBe("in 2 weeks");
		expect(inWords(55)).toBe("in 7 weeks");
		expect(inWords(56)).toBe("in 2 months");
		expect(inWords(90)).toBe("in 3 months");
		expect(inWords(729)).toBe("in 24 months");
		expect(inWords(730)).toBe("in 2 years");
		expect(inWords(1000)).toBe("in 2 years");
	});
});

describe("the grouped list (MR-171)", () => {
	const items: RecurringRecord[] = [
		item("rent", { name: "Rent", amountCents: -120_000, schedule: monthly(1, { shift: "after" }) }),
		item("power", { name: "Power", amountCents: -9_000, kind: "variable bill", schedule: monthly(20) }),
		item("pay", {
			name: "Paycheck",
			amountCents: 250_000,
			kind: "income",
			paycheck: "paycheck",
			schedule: weekly(2),
		}),
		item("sweep", { name: "Sweep", amountCents: -50_000, kind: "transfer", schedule: monthly("last") }),
		item("gym", { name: "New gym", amountCents: -4_000, schedule: monthly(3, { start: d("2027-01-03") }) }),
		item("tv", {
			name: "Old TV",
			amountCents: -1_500,
			schedule: monthly(8, { start: d("2025-01-08"), end: d("2026-10-31") }),
		}),
	];
	const summary = recurringSummary({ today: TODAY, items });

	it("files by what the item is, Ended apart, in a fixed order", () => {
		expect(summary.groups.map((g) => [g.id, g.heading, g.countText])).toEqual([
			["out", "Money out", "3 items"],
			["in", "Money in", "1 item"],
			["transfers", "Transfers", "1 item"],
			["ended", "Ended", "1 item"],
		]);
	});

	it("sorts a group by next day, then name", () => {
		// Today is Thu Dec 3: power on Dec 20, the new gym on Sun Jan 3, rent on Jan 1 moved to Mon Jan 4 (a bank holiday)
		expect(summary.groups.find((g) => g.id === "out")?.ids).toEqual(["power", "gym", "rent"]);
	});

	it("words each next day with the days away", () => {
		expect(summary.items["power"]?.nextText).toBe("Dec 20, in 2 weeks");
		expect(summary.items["rent"]?.nextText).toBe("Jan 4, 2027, in 4 weeks");
		expect(summary.items["pay"]?.nextText).toBe("Dec 4, tomorrow");
		expect(summary.items["tv"]?.nextText).toBe("");
		expect(summary.items["tv"]?.nextDay).toBeUndefined();
	});

	it("says today for an item that falls today, and no more times for one with none left", () => {
		const s = recurringSummary({
			today: TODAY,
			items: [
				item("a", { schedule: monthly(3) }),
				item("b", { schedule: monthly(1, { start: d("2026-12-01"), end: d("2026-12-03") }) }),
			],
		});
		expect(s.items["a"]?.nextText).toBe("Dec 3, today");
		expect(s.items["b"]?.nextText).toBe("No more times.");
		expect(s.items["b"]?.group).toBe("out");
		// ... and it adds nothing to the month, because there is no time left to come
		expect(s.items["b"]?.monthlyCents).toBe(0);
		expect(s.groups.at(0)?.monthlyCents).toBe(-1_000);
	});

	it("counts only an item with a time to come: one that has none left adds nothing", () => {
		const s = recurringSummary({
			today: TODAY,
			items: [
				item("last", { amountCents: -2_000, schedule: monthly(1, { end: TODAY }) }),
				item("live", { amountCents: -3_000, schedule: monthly(20) }),
			],
		});
		expect(s.items["last"]?.nextText).toBe("No more times.");
		expect(s.items["last"]?.monthlyCents).toBe(0);
		expect(s.groups.at(0)?.monthlyCents).toBe(-3_000);
		expect(s.groups.at(0)?.monthlyText).toBe("About $30.00 a month out.");
		const alone = recurringSummary({
			today: TODAY,
			items: [item("last", { schedule: monthly(1, { end: TODAY }) })],
		});
		expect(alone.groups.at(0)?.monthlyText).toBe("Nothing a month yet.");
	});

	it("says what a transfers group sends and what it takes in, each way, when it goes both ways", () => {
		const s = recurringSummary({
			today: TODAY,
			items: [
				item("out", { kind: "transfer", amountCents: -4_000, schedule: monthly(5) }),
				item("back", { kind: "transfer", amountCents: 2_500, schedule: monthly(6) }),
			],
		});
		const group = s.groups.at(0);
		expect(group?.id).toBe("transfers");
		expect(group?.outCents).toBe(4_000);
		expect(group?.inCents).toBe(2_500);
		expect(group?.monthlyCents).toBe(-1_500);
		expect(group?.monthlyText).toBe("About $40.00 a month out and $25.00 a month in.");
		// one way only: the old words
		const oneWay = recurringSummary({
			today: TODAY,
			items: [item("back", { kind: "transfer", amountCents: 2_500, schedule: monthly(6) })],
		});
		expect(oneWay.groups.at(0)?.monthlyText).toBe("About $25.00 a month in.");
		expect(oneWay.groups.at(0)?.outCents).toBe(0);
	});

	it("adds a group's running items into a month, rounded per item, and leaves out one that starts later", () => {
		const out = summary.groups.find((g) => g.id === "out");
		// rent -1200.00 + power -90.00; the gym starts later and isn't counted
		expect(out?.monthlyCents).toBe(-129_000);
		expect(out?.monthlyText).toBe("About $1,290.00 a month out.");
		expect(out?.notCountedText).toBe("1 item that starts later is not counted.");
		const pay = summary.groups.find((g) => g.id === "in");
		// 2500.00 every 2 weeks = 26 times / 12 = 5416.67
		expect(pay?.monthlyCents).toBe(541_667);
		expect(pay?.monthlyText).toBe("About $5,416.67 a month in.");
		expect(pay?.notCountedText).toBe("");
		expect(summary.groups.find((g) => g.id === "transfers")?.monthlyText).toBe("About $500.00 a month out.");
	});

	it("the total is the sum of each item's rounded share", () => {
		const s = recurringSummary({
			today: TODAY,
			items: [
				item("a", { amountCents: -10_000, schedule: weekly(3) }),
				item("b", { amountCents: -10_000, schedule: weekly(3) }),
			],
		});
		expect(s.groups.at(0)?.monthlyCents).toBe(-28_888);
	});

	it("the ended group has no total and is newest end first", () => {
		const s = recurringSummary({
			today: TODAY,
			items: [
				item("old", { name: "Old", schedule: monthly(1, { end: d("2026-01-31") }) }),
				item("newer", { name: "Newer", schedule: monthly(1, { end: d("2026-11-30") }) }),
			],
		});
		const ended = s.groups.at(0);
		expect(ended?.id).toBe("ended");
		expect(ended?.ids).toEqual(["newer", "old"]);
		expect(ended?.monthlyText).toBe("");
		expect(ended?.notCountedText).toBe("");
		expect(ended?.monthlyCents).toBe(0);
		expect(s.items["newer"]?.monthlyCents).toBe(0);
	});

	it("an item that starts today is running and counts", () => {
		const s = recurringSummary({
			today: TODAY,
			items: [item("a", { schedule: monthly(3, { start: TODAY }) })],
		});
		expect(s.items["a"]?.monthlyCents).toBe(-1_000);
		expect(s.groups.at(0)?.notCountedText).toBe("");
	});

	it("an item whose last day is today still runs", () => {
		const s = recurringSummary({
			today: TODAY,
			items: [item("a", { schedule: monthly(3, { end: TODAY }) })],
		});
		expect(s.items["a"]?.group).toBe("out");
		expect(s.items["a"]?.monthlyCents).toBe(-1_000);
	});

	it("files a transfer apart whichever way it goes, and the rest by which way the money goes", () => {
		const s = recurringSummary({
			today: TODAY,
			items: [
				item("t", { kind: "transfer", amountCents: 5_000, schedule: monthly(5) }),
				item("refund", { amountCents: 2_500, schedule: monthly(5) }),
				item("nothing", { kind: "income", amountCents: 0, schedule: monthly(5) }),
				item("zero", { kind: "flex", amountCents: 0, schedule: monthly(5) }),
			],
		});
		expect(s.items["t"]?.group).toBe("transfers");
		expect(s.items["refund"]?.group).toBe("in");
		expect(s.items["nothing"]?.group).toBe("in");
		expect(s.items["zero"]?.group).toBe("out");
	});

	it("says so when a group has nothing running yet, and has no groups for an empty table", () => {
		const s = recurringSummary({
			today: TODAY,
			items: [item("a", { schedule: monthly(3, { start: d("2027-02-03") }) })],
		});
		expect(s.groups.at(0)?.monthlyText).toBe("Nothing a month yet.");
		expect(s.groups.at(0)?.notCountedText).toBe("1 item that starts later is not counted.");
		expect(recurringSummary({ today: TODAY, items: [] }).groups).toEqual([]);
	});

	it("pluralises items that start later", () => {
		const s = recurringSummary({
			today: TODAY,
			items: [
				item("a", { schedule: monthly(3, { start: d("2027-02-03") }) }),
				item("b", { schedule: monthly(3, { start: d("2027-03-03") }) }),
			],
		});
		expect(s.groups.at(0)?.notCountedText).toBe("2 items that start later are not counted.");
	});

	it("breaks a tie on the same next day by name, then id", () => {
		const s = recurringSummary({
			today: TODAY,
			items: [
				item("2", { name: "Same", schedule: monthly(10) }),
				item("1", { name: "Same", schedule: monthly(10) }),
				item("3", { name: "Apple", schedule: monthly(10) }),
				item("4", { name: "Zed", schedule: monthly(9) }),
			],
		});
		expect(s.groups.at(0)?.ids).toEqual(["4", "3", "1", "2"]);
	});

	it("puts an item with no next day after the ones that have one", () => {
		const s = recurringSummary({
			today: TODAY,
			items: [
				item("none", { name: "A", schedule: monthly(1, { start: d("2026-12-01"), end: d("2026-12-03") }) }),
				item("soon", { name: "B", schedule: monthly(20) }),
			],
		});
		expect(s.groups.at(0)?.ids).toEqual(["soon", "none"]);
	});

	it("puts an item with no next day last whichever order the table lists them", () => {
		const none = item("none", {
			name: "A",
			schedule: monthly(1, { start: d("2026-12-01"), end: d("2026-12-03") }),
		});
		const soon = item("soon", { name: "B", schedule: monthly(20) });
		for (const items of [
			[none, soon],
			[soon, none],
		]) {
			expect(recurringSummary({ today: TODAY, items }).groups.at(0)?.ids).toEqual(["soon", "none"]);
		}
	});
});
