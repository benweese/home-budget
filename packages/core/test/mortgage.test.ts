import { describe, expect, it } from "vitest";
import {
	isInLockWindow,
	mortgagePaydayShifts,
	mortgagePot,
	parseIsoDate,
	scheduledDates,
	type MortgageEntry,
	type MonthlySchedule,
} from "../src/index.ts";

const d = parseIsoDate;
const e = (date: string, amountCents: number, kind: MortgageEntry["kind"]): MortgageEntry => ({
	date: d(date),
	amountCents,
	kind,
});

describe("mortgagePot", () => {
	const entries = [
		e("2026-10-30", -70_000, "set-aside"), // last month: never carries over
		e("2026-11-13", -70_000, "set-aside"),
		e("2026-11-20", 25_000, "borrow"),
		e("2026-11-25", -25_000, "payback"),
		e("2026-11-27", -70_000, "set-aside"),
		e("2026-12-01", 10_000, "borrow"), // next month
	];

	it("sums set-asides − borrows + paybacks from the 1st through the day", () => {
		expect(mortgagePot(entries, d("2026-11-12"))).toBe(0);
		expect(mortgagePot(entries, d("2026-11-13"))).toBe(70_000);
		expect(mortgagePot(entries, d("2026-11-20"))).toBe(45_000);
		expect(mortgagePot(entries, d("2026-11-25"))).toBe(70_000);
		expect(mortgagePot(entries, d("2026-11-30"))).toBe(140_000);
	});

	it("starts each month at 0: a late borrow never shrinks next month", () => {
		expect(mortgagePot(entries, d("2026-12-01"))).toBe(-10_000);
		expect(mortgagePot([e("2026-11-28", 30_000, "borrow")], d("2026-12-05"))).toBe(0);
	});

	it("never returns -0", () => {
		expect(Object.is(mortgagePot([], d("2026-11-30")), 0)).toBe(true);
	});

	it("rejects amounts that aren't whole cents", () => {
		expect(() => mortgagePot([e("2026-11-13", -0.5, "set-aside")], d("2026-11-30"))).toThrow(RangeError);
	});
});

describe("mortgagePaydayShifts", () => {
	// A last-day mortgage paycheck shifted after: Sat 2026-10-31 → Mon 2026-11-02 (Sun 11-01 closed too).
	const lastDay: MonthlySchedule = {
		unit: "month",
		every: 1,
		start: d("2026-01-01"),
		day: "last",
		shift: "after",
	};
	const paydays = scheduledDates(lastDay, d("2026-10-01"), d("2026-11-30"));

	it("maps a payday shifted into the next month back to its scheduled date", () => {
		expect(paydays.map((o) => o.actual)).toEqual(["2026-11-02", "2026-11-30"]);
		expect(mortgagePaydayShifts(paydays)).toEqual(new Map([["2026-11-02", "2026-10-31"]]));
	});

	it("counts a set-aside on a shifted payday toward the scheduled month", () => {
		const shifts = mortgagePaydayShifts(paydays);
		const setAside = [e("2026-11-02", -70_000, "set-aside")];
		expect(mortgagePot(setAside, d("2026-10-30"), shifts)).toBe(0); // only from the scheduled date
		expect(mortgagePot(setAside, d("2026-10-31"), shifts)).toBe(70_000);
		expect(mortgagePot(setAside, d("2026-11-30"), shifts)).toBe(0);
		// Without the shift it would fund November.
		expect(mortgagePot(setAside, d("2026-11-30"))).toBe(70_000);
	});

	it("moves only set-asides: a borrow on that day stays on its own date", () => {
		const shifts = mortgagePaydayShifts(paydays);
		expect(mortgagePot([e("2026-11-02", 5_000, "borrow")], d("2026-11-30"), shifts)).toBe(-5_000);
	});

	it("maps a payday shifted back into the previous month to its scheduled month", () => {
		// The 1st, shifted before: Sun 2026-11-01 → Fri 2026-10-30; its set-aside funds November.
		const shifts = mortgagePaydayShifts([{ scheduled: d("2026-11-01"), actual: d("2026-10-30") }]);
		expect(shifts).toEqual(new Map([["2026-10-30", "2026-11-01"]]));
		const setAside = [e("2026-10-30", -70_000, "set-aside")];
		expect(mortgagePot(setAside, d("2026-10-31"), shifts)).toBe(0);
		expect(mortgagePot(setAside, d("2026-11-01"), shifts)).toBe(70_000);
	});

	it("ignores a shift that stays in the month", () => {
		expect(mortgagePaydayShifts([{ scheduled: d("2026-11-29"), actual: d("2026-11-27") }]).size).toBe(0);
	});

	it("leaves a date alone when paychecks landing there were scheduled in different months", () => {
		const mixed = [
			{ scheduled: d("2026-10-31"), actual: d("2026-11-02") },
			{ scheduled: d("2026-11-02"), actual: d("2026-11-02") },
		];
		expect(mortgagePaydayShifts(mixed).size).toBe(0);
	});

	it("uses the earliest scheduled date when several from one month land together", () => {
		const two = [
			{ scheduled: d("2026-10-31"), actual: d("2026-11-02") },
			{ scheduled: d("2026-10-30"), actual: d("2026-11-02") },
		];
		expect(mortgagePaydayShifts(two)).toEqual(new Map([["2026-11-02", "2026-10-30"]]));
	});
});

describe("isInLockWindow", () => {
	const paydays = [d("2026-11-13"), d("2026-11-27"), d("2026-12-11")];

	it("locks from the month's last mortgage payday on, and before its first", () => {
		expect(isInLockWindow(d("2026-11-12"), paydays)).toBe(true); // tail of last month's window
		expect(isInLockWindow(d("2026-11-13"), paydays)).toBe(false);
		expect(isInLockWindow(d("2026-11-26"), paydays)).toBe(false);
		expect(isInLockWindow(d("2026-11-27"), paydays)).toBe(true);
		expect(isInLockWindow(d("2026-11-30"), paydays)).toBe(true);
		expect(isInLockWindow(d("2026-12-10"), paydays)).toBe(true);
	});

	it("a single payday in a month: locked from it on and before it", () => {
		expect(isInLockWindow(d("2026-12-11"), paydays)).toBe(true);
		expect(isInLockWindow(d("2026-12-01"), paydays)).toBe(true);
	});

	it("a month with no mortgage payday is locked throughout", () => {
		expect(isInLockWindow(d("2027-01-15"), paydays)).toBe(true);
	});
});
