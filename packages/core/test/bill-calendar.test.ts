import { describe, expect, it } from "vitest";
import {
	addMonths,
	billCalendar,
	isCalendarMonth,
	calendarMonthLabel,
	monthOf,
	parseIsoDate,
	PRIVATE_DESCRIPTION,
	type ForecastEntry,
	type ForecastRecurring,
	type PartnerSnapshot,
} from "../src/index.ts";

const d = parseIsoDate;
// Thu Dec 3 2026, 10:00 in New York. The forecast covers Dec 3 to Mar 1 2027 (90 days).
const NOW = new Date("2026-12-03T15:00:00Z");

const monthly = (id: string, day: number, amountCents: number): ForecastRecurring => ({
	id,
	name: `Name ${id}`,
	amountCents,
	schedule: { unit: "month", every: 1, day, start: d("2026-01-01"), shift: "none" },
});
const planned = (
	id: string,
	date: string,
	amountCents: number,
	over: Partial<ForecastEntry> = {},
): ForecastEntry => ({
	id,
	date: d(date),
	amountCents,
	status: "planned",
	note: `note ${id}`,
	parts: [],
	...over,
});
const snap = (ledger: Partial<PartnerSnapshot["ledger"]> = {}): PartnerSnapshot => ({
	viewerId: "morticia",
	people: [
		{ id: "gomez", name: "Gomez", role: "admin", avatar: null },
		{ id: "morticia", name: "Morticia", role: "member", avatar: null },
	],
	timeZone: "America/New_York",
	cushionCents: 50_000,
	freshness: { trouble: false, lastLiveOkAt: NOW.getTime() },
	tagVocabulary: { envelopes: [], owners: [] },
	ledger: { openingCents: 1_000_000, entries: [], recurring: [], moves: [], envelopes: [], ...ledger },
});

describe("month helpers", () => {
	it("checks, steps and words a month", () => {
		expect(isCalendarMonth("2026-12")).toBe(true);
		for (const bad of ["2026-13", "2026-00", "0999-12", "2026-1", "2026-12-01", "x"]) {
			expect(isCalendarMonth(bad)).toBe(false);
		}
		expect(monthOf(d("2026-12-03"))).toBe("2026-12");
		expect(addMonths("2026-12", 1)).toBe("2027-01");
		expect(addMonths("2026-01", -1)).toBe("2025-12");
		expect(addMonths("2026-05", 0)).toBe("2026-05");
		expect(addMonths("2026-05", 12)).toBe("2027-05");
		expect(addMonths("1000-06", 0)).toBe("1000-06");
		expect(addMonths("9999-06", 0)).toBe("9999-06");
		expect(addMonths("1000-02", -1)).toBe("1000-01");
		expect(addMonths("9999-11", 1)).toBe("9999-12");
		expect(() => addMonths("9999-12", 1)).toThrow(RangeError);
		expect(() => addMonths("1000-01", -1)).toThrow(RangeError);
		expect(() => addMonths("nope", 1)).toThrow(RangeError);
		expect(calendarMonthLabel("2026-12")).toBe("December 2026");
		expect(calendarMonthLabel("2027-01")).toBe("January 2027");
		expect(() => calendarMonthLabel("nope")).toThrow(RangeError);
	});
});

describe("the bill calendar", () => {
	it("defaults to this month and lays it out as Sunday-first weeks", () => {
		const cal = billCalendar(snap(), NOW);
		expect(cal.month).toBe("2026-12");
		expect(cal.label).toBe("December 2026");
		expect(cal.first).toBe("2026-12-01");
		expect(cal.last).toBe("2026-12-31");
		expect(cal.days).toHaveLength(31);
		// Dec 1 2026 is a Tuesday: two blanks, then 31 days, padded to five rows.
		expect(cal.weeks).toHaveLength(5);
		expect(cal.weeks.every((w) => w.length === 7)).toBe(true);
		expect(
			cal.weeks
				.at(0)
				?.slice(0, 3)
				.map((x) => x?.dayOfMonth),
		).toEqual([undefined, undefined, 1]);
		expect(cal.weeks.at(4)?.map((x) => x?.dayOfMonth)).toEqual([27, 28, 29, 30, 31, undefined, undefined]);
		expect(cal.days.at(0)?.weekday).toBe(2);
		expect(cal.today).toBe("2026-12-03");
		expect(cal.days.filter((x) => x.today).map((x) => x.date)).toEqual(["2026-12-03"]);
	});

	it("marks days before today as past with no balance, and the rest as forecast", () => {
		const cal = billCalendar(snap({ recurring: [monthly("a", 2, -10_000), monthly("b", 4, -20_000)] }), NOW);
		const dec2 = cal.days.at(1);
		expect(dec2?.state).toBe("past");
		expect(dec2?.bills).toEqual([]);
		expect(dec2?.endingCents).toBeUndefined();
		expect(dec2?.level).toBeUndefined();
		expect(dec2?.lowest).toBe(false);
		const dec3 = cal.days.at(2);
		expect(dec3?.state).toBe("forecast");
		expect(dec3?.today).toBe(true);
		expect(cal.days.at(3)?.bills.map((b) => b.amountCents)).toEqual([-20_000]);
		expect(cal.coverage).toBe("partial");
		expect(cal.forecastFrom).toBe("2026-12-03");
		expect(cal.forecastTo).toBe("2027-03-02");
	});

	it("totals the month's bills and money in and finds the lowest day", () => {
		const cal = billCalendar(
			snap({
				openingCents: 100_000,
				recurring: [monthly("a", 10, -30_000), monthly("pay", 20, 250_000)],
				entries: [planned("p", "2026-12-15", -45_000)],
			}),
			NOW,
		);
		expect(cal.count).toBe(2);
		expect(cal.totalCents).toBe(-75_000);
		expect(cal.incomeCents).toBe(250_000);
		expect(cal.lowest).toEqual({ date: "2026-12-15", cents: 25_000, level: "under-cushion" });
		expect(cal.days.filter((x) => x.lowest).map((x) => x.date)).toEqual(["2026-12-15"]);
		const dec20 = cal.days.at(19);
		expect(dec20?.income.map((i) => i.amountCents)).toEqual([250_000]);
		expect(dec20?.incomeCents).toBe(250_000);
		expect(dec20?.billsCents).toBe(0);
		expect(cal.days.at(9)?.billsCents).toBe(-30_000);
	});

	it("levels each day: ok at the cushion, under it below, below zero under zero", () => {
		const cal = billCalendar(
			snap({
				openingCents: 60_000,
				entries: [planned("a", "2026-12-05", -10_000), planned("b", "2026-12-06", -60_000)],
			}),
			NOW,
		);
		expect(cal.days.at(3)?.level).toBe("ok");
		expect(cal.days.at(3)?.endingCents).toBe(60_000);
		expect(cal.days.at(4)?.level).toBe("ok");
		expect(cal.days.at(4)?.endingCents).toBe(50_000);
		expect(cal.days.at(5)?.level).toBe("below-zero");
		expect(cal.days.at(5)?.endingCents).toBe(-10_000);
		const under = billCalendar(
			snap({ openingCents: 60_000, entries: [planned("a", "2026-12-05", -10_001)] }),
			NOW,
		);
		expect(under.days.at(4)?.level).toBe("under-cushion");
	});

	it("leaves out what is not a bill or money in", () => {
		const cal = billCalendar(
			snap({
				entries: [
					planned("zero", "2026-12-08", 0),
					planned("spent", "2026-12-08", -500, { status: "charged" }),
					planned("pend", "2026-12-08", 700, { status: "pending" }),
					planned("in", "2026-12-08", 900),
				],
			}),
			NOW,
		);
		const day = cal.days.at(7);
		expect(day?.bills).toEqual([]);
		expect(day?.income.map((i) => i.amountCents)).toEqual([900]);
		expect(cal.count).toBe(0);
	});

	it("keeps a private bill's and a private income's amount and day but no name", () => {
		const cal = billCalendar(
			snap({
				entries: [
					planned("secret", "2026-12-08", -1_234, { note: PRIVATE_DESCRIPTION }),
					planned("tagged", "2026-12-08", 4_321, { note: "gift #private" }),
					planned("open", "2026-12-08", -100, { note: "water" }),
				],
			}),
			NOW,
		);
		const day = cal.days.at(7);
		expect(day?.bills.map((b) => [b.private, b.name, b.amountCents])).toEqual([
			[true, undefined, -1_234],
			[false, "water", -100],
		]);
		expect(day?.income.map((i) => [i.private, i.name, i.amountCents])).toEqual([[true, undefined, 4_321]]);
		const json = JSON.stringify(cal);
		for (const leak of ["secret", "tagged", "gift", PRIVATE_DESCRIPTION]) expect(json).not.toContain(leak);
	});

	it("says a month wholly after the forecast is beyond it and invents nothing", () => {
		const cal = billCalendar(snap({ recurring: [monthly("a", 10, -30_000)] }), NOW, "2027-05");
		expect(cal.coverage).toBe("beyond");
		expect(
			cal.days.every((x) => x.state === "beyond" && x.endingCents === undefined && x.bills.length === 0),
		).toBe(true);
		expect(cal.count).toBe(0);
		expect(cal.totalCents).toBe(0);
		expect(cal.lowest).toBeUndefined();
		expect(cal.next).toBeUndefined();
		expect(cal.previous).toBe("2027-04");
	});

	it("covers a month that straddles the forecast's last day only as far as it goes", () => {
		const cal = billCalendar(
			snap({ recurring: [monthly("a", 1, -30_000), monthly("b", 28, -10_000)] }),
			NOW,
			"2027-03",
		);
		expect(cal.coverage).toBe("partial");
		expect(cal.days.at(0)?.state).toBe("forecast");
		expect(cal.days.at(0)?.date).toBe("2027-03-01");
		expect(cal.days.at(1)?.state).toBe("forecast");
		expect(cal.days.at(2)?.state).toBe("beyond");
		expect(cal.count).toBe(1);
		expect(cal.next).toBe("2027-04");
	});

	it("says a month wholly before today is past", () => {
		const cal = billCalendar(snap(), NOW, "2026-11");
		expect(cal.coverage).toBe("past");
		expect(cal.days.every((x) => x.state === "past")).toBe(true);
		expect(cal.lowest).toBeUndefined();
		expect(cal.previous).toBeUndefined();
		expect(cal.next).toBe("2026-12");
	});

	it("is full for a month inside the forecast", () => {
		const cal = billCalendar(snap(), NOW, "2027-01");
		expect(cal.coverage).toBe("full");
		expect(cal.previous).toBe("2026-12");
		expect(cal.next).toBe("2027-02");
		expect(cal.weeks.flat().filter((x) => x !== undefined)).toHaveLength(31);
	});

	it("steps back from next month but not from this one, and forward to the first month after the forecast", () => {
		expect(billCalendar(snap(), NOW).previous).toBeUndefined();
		expect(billCalendar(snap(), NOW, "2027-01").previous).toBe("2026-12");
		expect(billCalendar(snap(), NOW, "2027-02").next).toBe("2027-03");
		expect(billCalendar(snap(), NOW, "2027-03").next).toBe("2027-04");
		expect(billCalendar(snap(), NOW, "2027-04").next).toBeUndefined();
	});

	it("handles February in a leap year, a Sunday start and a 28-day month with four rows", () => {
		const leap = billCalendar(snap(), new Date("2028-01-10T15:00:00Z"), "2028-02");
		expect(leap.days).toHaveLength(29);
		const plain = billCalendar(snap(), new Date("2026-02-01T15:00:00Z"), "2026-02");
		expect(plain.days).toHaveLength(28);
		// Feb 1 2026 is a Sunday: no blanks, exactly four rows.
		expect(plain.weeks).toHaveLength(4);
		expect(plain.weeks.at(0)?.at(0)?.dayOfMonth).toBe(1);
		expect(plain.weeks.at(3)?.at(6)?.dayOfMonth).toBe(28);
	});

	it("is partial for a month with one day before today, or only today in it", () => {
		const one = billCalendar(snap(), new Date("2026-12-02T15:00:00Z"));
		expect(one.coverage).toBe("partial");
		expect(one.days.filter((x) => x.state === "past")).toHaveLength(1);
		const last = billCalendar(snap(), new Date("2026-11-30T15:00:00Z"));
		expect(last.coverage).toBe("partial");
		expect(last.days.filter((x) => x.state === "forecast").map((x) => x.date)).toEqual(["2026-11-30"]);
		expect(last.lowest?.date).toBe("2026-11-30");
	});

	it("counts a zero recurring amount as neither a bill nor money in", () => {
		const cal = billCalendar(snap({ recurring: [monthly("z", 10, 0)] }), NOW);
		expect(cal.days.at(9)?.income).toEqual([]);
		expect(cal.days.at(9)?.bills).toEqual([]);
	});

	it("rejects a month that is not YYYY-MM", () => {
		expect(() => billCalendar(snap(), NOW, "2026-13")).toThrow(RangeError);
		expect(() => billCalendar(snap(), NOW, "December")).toThrow(RangeError);
	});

	it("names the month asked for, not the missing argument, when it is not YYYY-MM", () => {
		expect(() => billCalendar(snap(), NOW, "2026-13")).toThrow(/2026-13/);
	});

	it("works at the ends of the calendar: no next month after 9999-12, no previous before 1000-01", () => {
		const end = billCalendar(snap(), NOW, "9999-12");
		expect(end.month).toBe("9999-12");
		expect(end.last).toBe("9999-12-31");
		expect(end.coverage).toBe("beyond");
		expect(end.next).toBeUndefined();
		expect(end.previous).toBe("9999-11");
		const start = billCalendar(snap(), NOW, "1000-01");
		expect(start.first).toBe("1000-01-01");
		expect(start.coverage).toBe("past");
		expect(start.next).toBe("1000-02");
		expect(start.previous).toBeUndefined();
	});

	it("names a past-due bill's own day and counts it today", () => {
		const cal = billCalendar(snap({ entries: [planned("late", "2026-12-01", -2_000)] }), NOW);
		const today = cal.days.at(2);
		expect(today?.bills.map((b) => b.wasDue)).toEqual(["2026-12-01"]);
		expect(cal.days.at(0)?.bills).toEqual([]);
	});

	it("uses the household's day, not the instant's", () => {
		expect(billCalendar(snap(), new Date("2026-12-01T03:00:00Z")).today).toBe("2026-11-30");
		expect(billCalendar(snap(), new Date("2026-12-01T03:00:00Z")).month).toBe("2026-11");
	});
});
