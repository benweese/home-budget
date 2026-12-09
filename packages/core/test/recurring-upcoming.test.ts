import { describe, expect, it } from "vitest";
import {
	UPCOMING_DAYS,
	parseIsoDate,
	recurringUpcoming,
	type IsoDate,
	type RecurringRecord,
	type RecurringSnapshot,
	type Schedule,
	type Shift,
} from "../src/index.ts";

const d = parseIsoDate;
// Thu Dec 3 2026
const TODAY = d("2026-12-03");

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
const weekly = (weekday: 0 | 1 | 2 | 3 | 4 | 5 | 6, extra: Extra = {}): Schedule => ({
	unit: "week",
	every: 1,
	weekday,
	start: d("2026-01-02"),
	shift: "none",
	...extra,
});
const item = (id: string, over: Partial<RecurringRecord> & { schedule: Schedule }): RecurringRecord => ({
	id,
	name: id,
	amountCents: -1_000,
	kind: "fixed",
	entriesAhead: 0,
	...over,
});
const upcoming = (items: RecurringRecord[], today: IsoDate = TODAY) =>
	recurringUpcoming({ today, items } satisfies RecurringSnapshot);
const days = (items: RecurringRecord[], today?: IsoDate): string[] =>
	upcoming(items, today).groups.flatMap((g) => g.lines.map((l) => `${l.name} ${l.day}`));

describe("what falls soon (MR-172)", () => {
	it("looks 30 days ahead, today included, and says so", () => {
		expect(UPCOMING_DAYS).toBe(30);
		// The 3rd of each month: today (day 0) and Jan 3 (day 31, outside).
		expect(days([item("a", { schedule: monthly(3) })])).toEqual(["a 2026-12-03"]);
		// The last day of the window is Jan 1 (day 29); Jan 2 (day 30) is out.
		expect(days([item("a", { schedule: monthly(1) })])).toEqual(["a 2027-01-01"]);
		expect(days([item("a", { schedule: monthly(2) })])).toEqual([]);
		// Day 30 is no line at all: not counted, and not "something is coming".
		const beyond = upcoming([item("a", { schedule: monthly(2) })]);
		expect([beyond.none, beyond.countText]).toEqual([true, "Nothing is due in the next 30 days."]);
		expect(
			upcoming([item("a", { schedule: monthly(1) }), item("b", { schedule: monthly(2) })]).countText,
		).toBe("1 coming up in the next 30 days.");
	});

	it("files a line by how far off it is: 0-6, 7-13 and 14-29 days", () => {
		const items = [
			item("d6", { schedule: monthly(9) }), // Dec 9, 6 days
			item("d7", { schedule: monthly(10) }), // Dec 10, 7 days
			item("d13", { schedule: monthly(16) }), // Dec 16, 13 days
			item("d14", { schedule: monthly(17) }), // Dec 17, 14 days
			item("d29", { schedule: monthly(1, { start: d("2026-12-01") }) }), // Jan 1, 29 days
		];
		const groups = upcoming(items).groups;
		expect(groups.map((g) => [g.id, g.heading, g.rangeText, g.lines.map((l) => l.name)])).toEqual([
			["week", "Within a week", "Thu, Dec 3 to Wed, Dec 9", ["d6"]],
			["fortnight", "In 1 to 2 weeks", "Thu, Dec 10 to Wed, Dec 16", ["d7", "d13"]],
			["month", "In 2 to 4 weeks", "Thu, Dec 17 to Fri, Jan 1", ["d14", "d29"]],
		]);
		expect(groups.map((g) => g.countText)).toEqual(["1 time", "2 times", "2 times"]);
	});

	it("leaves out a bucket with nothing in it", () => {
		const groups = upcoming([item("far", { schedule: monthly(20) })]).groups;
		expect(groups.map((g) => g.id)).toEqual(["month"]);
	});

	it("gives a weekly item a line each time it falls, soonest first, ties by name then id", () => {
		const out = days([
			item("b", { name: "Bravo", schedule: weekly(5) }),
			item("a2", { name: "Alpha", schedule: monthly(4) }),
			item("a1", { name: "Alpha", schedule: monthly(4) }),
		]);
		expect(out.slice(0, 4)).toEqual([
			"Alpha 2026-12-04",
			"Alpha 2026-12-04",
			"Bravo 2026-12-04",
			"Bravo 2026-12-11",
		]);
		// five Fridays in Dec 4 to Jan 1, plus the monthly 4th once
		expect(out).toHaveLength(7);
		expect(
			upcoming([
				item("a2", { name: "Alpha", schedule: monthly(4) }),
				item("a1", { name: "Alpha", schedule: monthly(4) }),
			]).groups[0]?.lines.map((l) => l.id),
		).toEqual(["a1", "a2"]);
	});

	it("uses the day the bank sees, and says when it moved", () => {
		// Dec 6 2026 is a Sunday: "after" moves it to Monday Dec 7.
		const out = upcoming([item("rent", { schedule: monthly(6, { shift: "after" }) })]).groups[0]?.lines.at(0);
		expect(out).toMatchObject({
			day: "2026-12-07",
			dayText: "Mon, Dec 7",
			inText: "in 4 days",
			movedText: "Scheduled for Sun, Dec 6; the bank is closed, so it moves.",
		});
		const same = upcoming([item("rent", { schedule: monthly(7, { shift: "after" }) })]).groups[0]?.lines.at(
			0,
		);
		expect(same?.movedText).toBe("");
	});

	it("words how far off a day is the way the list does", () => {
		const lines = upcoming([
			item("t", { schedule: monthly(3) }),
			item("m", { schedule: monthly(4) }),
			item("w", { schedule: monthly(10) }),
		]).groups.flatMap((g) => g.lines);
		expect(lines.map((l) => [l.name, l.inText])).toEqual([
			["t", "today"],
			["m", "tomorrow"],
			["w", "in 1 week"],
		]);
	});

	it("carries each line's amount, kind and paycheck words, and its item's id", () => {
		const line = upcoming([
			item("pay", {
				name: "Paycheck",
				amountCents: 310_000,
				kind: "income",
				paycheck: "mortgage paycheck",
				schedule: monthly(4),
			}),
		]).groups[0]?.lines.at(0);
		expect(line).toMatchObject({
			key: "pay@2026-12-04",
			id: "pay",
			amountCents: 310_000,
			kindLabel: "Income",
			paycheckLabel: "Mortgage paycheck",
			problems: [],
		});
	});

	it("leaves out ended items, items that start after the window and schedules that can't fall", () => {
		const out = days([
			item("ended", { schedule: monthly(4, { end: d("2026-12-02") }) }),
			item("later", { schedule: monthly(4, { start: d("2027-02-01") }) }),
			item("broken", { schedule: monthly(4, { every: 0 }) }),
			item("ok", { schedule: monthly(5) }),
		]);
		expect(out).toEqual(["ok 2026-12-05"]);
	});

	it("keeps an item that starts inside the window from its start day, and one that ends inside it until its last day", () => {
		expect(
			days([
				item("starts", { schedule: weekly(5, { start: d("2026-12-10") }) }),
				item("ends", { schedule: weekly(5, { end: d("2026-12-11") }) }),
			]),
		).toEqual([
			"ends 2026-12-04",
			"ends 2026-12-11",
			"starts 2026-12-11",
			"starts 2026-12-18",
			"starts 2026-12-25",
			"starts 2027-01-01",
		]);
	});

	it("counts the lines in words, and says so when there are none", () => {
		expect(upcoming([item("a", { schedule: monthly(4) })]).countText).toBe(
			"1 coming up in the next 30 days.",
		);
		expect(upcoming([item("a", { schedule: weekly(5) })]).countText).toBe("5 coming up in the next 30 days.");
		const none = upcoming([item("a", { schedule: monthly(20, { end: d("2026-12-01") }) })]);
		expect(none).toMatchObject({ none: true, countText: "Nothing is due in the next 30 days.", groups: [] });
		expect(upcoming([]).none).toBe(true);
		expect(upcoming([item("a", { schedule: monthly(4) })]).none).toBe(false);
	});

	it("carries a line's problems in the list's own words, as the list finds them", () => {
		const twinA = item("x1", { name: "Twin", schedule: monthly(4) });
		const twinB = item("x2", { name: "Twin", schedule: monthly(4) });
		const zero = item("z", { amountCents: 0, schedule: monthly(5) });
		const fine = item("f", { schedule: monthly(6) });
		const lines = upcoming([twinA, twinB, zero, fine]).groups.flatMap((g) => g.lines);
		expect(lines.map((l) => [l.id, l.problems.length])).toEqual([
			["x1", 1],
			["x2", 1],
			["z", 1],
			["f", 0],
		]);
		expect(lines.at(0)?.problems.at(0)).toMatch(/^Another item named "Twin" runs at the same time/);
		expect(lines.at(2)?.problems.at(0)).toMatch(/0\.00|amount/i);
	});

	it("follows the snapshot's today, not the machine's clock", () => {
		// A year later the same item falls on a different day text.
		expect(days([item("a", { schedule: monthly(4) })], d("2027-06-01"))).toEqual(["a 2027-06-04"]);
	});

	it("crosses a year end and a leap day", () => {
		expect(days([item("a", { schedule: monthly("last") })], d("2027-12-20"))).toEqual(["a 2027-12-31"]);
		expect(days([item("a", { schedule: monthly(29) })], d("2028-02-10"))).toEqual(["a 2028-02-29"]);
	});
});
