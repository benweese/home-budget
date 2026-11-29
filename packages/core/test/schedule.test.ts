import { describe, expect, it } from "vitest";
import {
	changeSchedule,
	parseIsoDate,
	scheduledDates,
	scheduleProblems,
	type MonthlySchedule,
	type Schedule,
	type ScheduleChange,
	type WeeklySchedule,
} from "../src/index.ts";

const d = parseIsoDate;
const month = (o: Partial<MonthlySchedule> & Pick<MonthlySchedule, "start" | "day">): MonthlySchedule => ({
	unit: "month",
	every: 1,
	shift: "none",
	...o,
});
const week = (o: Partial<WeeklySchedule> & Pick<WeeklySchedule, "start" | "weekday">): WeeklySchedule => ({
	unit: "week",
	every: 1,
	shift: "none",
	...o,
});
const actual = (s: Schedule, from: string, to: string) =>
	scheduledDates(s, d(from), d(to)).map((o) => o.actual);

describe("scheduleProblems", () => {
	it("a good schedule has none", () => {
		expect(scheduleProblems(month({ start: d("2026-01-01"), day: 15 }))).toEqual([]);
		expect(scheduleProblems(week({ start: d("2026-01-01"), weekday: 5, every: 2 }))).toEqual([]);
	});

	it("lists every problem in plain words", () => {
		expect(
			scheduleProblems(month({ start: d("2026-05-01"), end: d("2026-04-30"), day: 32, every: 0 })),
		).toEqual([
			'"every" must be a whole number of 1 or more',
			"end date is before the start date",
			'day must be 1–31 or "last"',
		]);
		expect(scheduleProblems(month({ start: d("2026-01-01"), day: 1.5, every: 1.5 }))).toHaveLength(2);
		expect(scheduleProblems(week({ start: d("2026-01-01"), weekday: 5 }))).toEqual([]);
	});

	it("an invalid schedule gives no dates and never throws", () => {
		expect(actual(month({ start: d("2026-01-01"), day: 1, every: 0 }), "2026-01-01", "2026-12-31")).toEqual(
			[],
		);
	});
});

describe("month unit", () => {
	it("respects the end date (inclusive, on the scheduled date)", () => {
		const s = month({ start: d("2026-01-01"), end: d("2026-04-15"), day: 15 });
		expect(actual(s, "2026-01-01", "2026-12-31")).toEqual([
			"2026-01-15",
			"2026-02-15",
			"2026-03-15",
			"2026-04-15",
		]);
	});

	it('"last" in February, normal and leap years', () => {
		const s = month({ start: d("2027-01-01"), day: "last" });
		expect(actual(s, "2027-02-01", "2027-02-28")).toEqual(["2027-02-28"]);
		expect(actual(s, "2028-02-01", "2028-02-29")).toEqual(["2028-02-29"]);
	});

	it('"last" in December', () => {
		expect(actual(month({ start: d("2026-01-01"), day: "last" }), "2026-12-01", "2026-12-31")).toEqual([
			"2026-12-31",
		]);
	});

	it("clamps the 31st to a 30-day month", () => {
		expect(actual(month({ start: d("2026-01-01"), day: 31 }), "2026-11-01", "2026-11-30")).toEqual([
			"2026-11-30",
		]);
	});

	it("a start after the day of the month: first hit is next month", () => {
		const s = month({ start: d("2026-11-10"), day: 5 });
		expect(actual(s, "2026-11-01", "2027-01-31")).toEqual(["2026-12-05", "2027-01-05"]);
	});

	it("every 3 months from the start month", () => {
		const s = month({ start: d("2026-01-15"), day: 1, every: 3 });
		expect(actual(s, "2026-01-01", "2026-12-31")).toEqual(["2026-04-01", "2026-07-01", "2026-10-01"]);
	});
});

describe("year unit", () => {
	it("a start after the day: first hit is next year", () => {
		const s = month({ unit: "year", start: d("2026-11-10"), day: 5 });
		expect(actual(s, "2026-01-01", "2028-12-31")).toEqual(["2027-11-05", "2028-11-05"]);
	});

	it("clamps the 29th–31st to February 28 in a common year", () => {
		const s = month({ unit: "year", start: d("2026-02-01"), day: 31 });
		expect(actual(s, "2026-01-01", "2028-12-31")).toEqual(["2026-02-28", "2027-02-28", "2028-02-29"]);
	});

	it("every 2 years", () => {
		const s = month({ unit: "year", every: 2, start: d("2026-03-01"), day: 20 });
		expect(actual(s, "2026-01-01", "2031-12-31")).toEqual(["2026-03-20", "2028-03-20", "2030-03-20"]);
	});
});

describe("week unit", () => {
	it("anchors every 3 weeks on the first weekday on or after the start", () => {
		// Start Wed 2026-11-04 → first Tuesday is 11-10, then 12-01, 12-22.
		const s = week({ every: 3, start: d("2026-11-04"), weekday: 2 });
		expect(actual(s, "2026-11-01", "2026-12-31")).toEqual(["2026-11-10", "2026-12-01", "2026-12-22"]);
	});

	it("stays on its weekday across a daylight-saving change", () => {
		const s = week({ start: d("2026-10-18"), weekday: 0 });
		expect(actual(s, "2026-10-18", "2026-11-15")).toEqual([
			"2026-10-18",
			"2026-10-25",
			"2026-11-01",
			"2026-11-08",
			"2026-11-15",
		]);
	});

	it("never falls before the start date", () => {
		const s = week({ start: d("2026-11-20"), weekday: 5 });
		expect(actual(s, "2026-11-01", "2026-11-30")).toEqual(["2026-11-20", "2026-11-27"]);
	});

	it("finds the right week when the range starts long after the anchor", () => {
		const s = week({ every: 2, start: d("2026-01-02"), weekday: 5 });
		expect(actual(s, "2026-12-01", "2026-12-31")).toEqual(["2026-12-04", "2026-12-18"]);
	});
});

describe("shift", () => {
	const labor = month({ start: d("2026-01-01"), day: 7 }); // Mon 2026-09-07 is a bank holiday

	it("before / after / none around a Monday bank holiday", () => {
		const on = (s: Schedule) =>
			scheduledDates(s, d("2026-09-01"), d("2026-09-30")).find((o) => o.scheduled === "2026-09-07")?.actual;
		expect(on({ ...labor, shift: "before" })).toBe("2026-09-04");
		expect(on({ ...labor, shift: "after" })).toBe("2026-09-08");
		expect(on({ ...labor, shift: "none" })).toBe("2026-09-07");
	});

	it('a payday on "last" falling on a Saturday before a holiday Monday moves to Friday, same month', () => {
		// 2024-08-31 is a Saturday; Mon 2024-09-02 is a bank holiday.
		const pay = month({ start: d("2024-01-01"), day: "last", shift: "before" });
		expect(scheduledDates(pay, d("2024-08-01"), d("2024-08-31")).slice(-1)).toEqual([
			{ scheduled: "2024-08-31", actual: "2024-08-30" },
		]);
	});

	it("crosses month ends in both directions", () => {
		const after = month({ start: d("2024-01-01"), day: "last", shift: "after" });
		expect(actual(after, "2024-08-01", "2024-08-31")).toEqual([]); // pushed out of August…
		expect(actual(after, "2024-09-01", "2024-09-30")[0]).toBe("2024-09-03"); // …past the holiday Monday
		const before = month({ start: d("2026-01-01"), day: 1, shift: "before" }); // Sun 2026-11-01
		expect(actual(before, "2026-10-01", "2026-10-31")).toContain("2026-10-30");
		expect(actual(before, "2026-11-01", "2026-11-30")).not.toContain("2026-11-01");
	});

	it("sorts by the actual date", () => {
		const s = week({ start: d("2026-01-01"), weekday: 1, shift: "after" }); // Mondays; 2026-01-19 is a holiday
		expect(actual(s, "2026-01-12", "2026-01-26")).toEqual(["2026-01-12", "2026-01-20", "2026-01-26"]);
	});
});

describe("changeSchedule", () => {
	it("ends the old rule the day before and starts the new one: no gap, no overlap", () => {
		const old = month({ start: d("2026-01-01"), day: 15 });
		const { ended, started } = changeSchedule(old, d("2026-07-01"), {
			unit: "month",
			every: 1,
			day: 20,
			shift: "none",
		});
		expect(ended).toEqual({ ...old, end: "2026-06-30" });
		expect(started.start).toBe("2026-07-01");
		const both = [
			...actual(ended, "2026-05-01", "2026-08-31"),
			...actual(started, "2026-05-01", "2026-08-31"),
		];
		expect(both).toEqual(["2026-05-15", "2026-06-15", "2026-07-20", "2026-08-20"]);
	});

	it("can change the unit", () => {
		const old = month({ start: d("2026-01-01"), day: 1 });
		const { started } = changeSchedule(old, d("2026-03-01"), {
			unit: "week",
			every: 2,
			weekday: 5,
			shift: "before",
		});
		expect(started).toEqual({ unit: "week", every: 2, weekday: 5, shift: "before", start: "2026-03-01" });
	});

	it("shortens a rule that already has an end", () => {
		const old = month({ start: d("2026-01-01"), end: d("2026-12-31"), day: 1 });
		const next: ScheduleChange = { unit: "month", every: 1, day: 2, shift: "none" };
		expect(changeSchedule(old, d("2026-08-01"), next).ended.end).toBe("2026-07-31");
	});

	it("starts the new rule's cycle from the change date", () => {
		const old = week({ every: 2, start: d("2026-01-02"), weekday: 5 }); // Fridays 01-02, 01-16, 01-30…
		const next: ScheduleChange = { unit: "week", every: 2, weekday: 5, shift: "none" };
		const { started } = changeSchedule(old, d("2026-01-20"), next);
		expect(actual(started, "2026-01-20", "2026-02-28")).toEqual(["2026-01-23", "2026-02-06", "2026-02-20"]);
	});

	it("refuses an invalid new rule", () => {
		const old = month({ start: d("2026-01-01"), day: 1 });
		const bad: ScheduleChange = { unit: "month", every: 0, day: 1, shift: "none" };
		expect(() => changeSchedule(old, d("2026-02-01"), bad)).toThrow(/invalid/);
	});

	it("refuses a change on or before the old start, or after the old end", () => {
		const old = month({ start: d("2026-03-01"), end: d("2026-05-31"), day: 1 });
		const next: ScheduleChange = { unit: "month", every: 1, day: 2, shift: "none" };
		expect(() => changeSchedule(old, d("2026-03-01"), next)).toThrow(RangeError);
		expect(() => changeSchedule(old, d("2026-06-02"), next)).toThrow(RangeError);
		expect(changeSchedule(old, d("2026-06-01"), next).ended.end).toBe("2026-05-31");
	});
});
