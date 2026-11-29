import { describe, expect, it } from "vitest";
import {
	bankHolidayName,
	bankHolidays,
	businessDayOnOrAfter,
	businessDayOnOrBefore,
	businessDaysBetween,
	isBankClosed,
	isBusinessDay,
	isClearingWeekend,
	nextBusinessDay,
	parseIsoDate,
	previousBusinessDay,
} from "../src/index.ts";

const d = parseIsoDate;

describe("bankHolidays", () => {
	it("lists the Federal Reserve holidays for 2026", () => {
		expect([...bankHolidays(2026)].sort()).toEqual([
			["2026-01-01", "New Year's Day"],
			["2026-01-19", "Martin Luther King Jr. Day"],
			["2026-02-16", "Washington's Birthday"],
			["2026-05-25", "Memorial Day"],
			["2026-06-19", "Juneteenth"],
			["2026-07-04", "Independence Day"], // a Saturday: not moved
			["2026-09-07", "Labor Day"],
			["2026-10-12", "Columbus Day"],
			["2026-11-11", "Veterans Day"],
			["2026-11-26", "Thanksgiving Day"],
			["2026-12-25", "Christmas Day"],
		]);
	});

	it("also lists the Monday after a Sunday holiday", () => {
		expect(bankHolidayName(d("2022-12-25"))).toBe("Christmas Day");
		expect(bankHolidayName(d("2022-12-26"))).toBe("Christmas Day (observed)");
		expect(bankHolidayName(d("2023-01-02"))).toBe("New Year's Day (observed)");
		expect(bankHolidayName(d("2027-07-05"))).toBe("Independence Day (observed)");
	});

	it("never moves a Saturday holiday to Friday", () => {
		expect(bankHolidayName(d("2026-07-03"))).toBeUndefined();
		expect(isBusinessDay(d("2026-07-03"))).toBe(true);
	});

	it("has Juneteenth from 2022 only", () => {
		expect(bankHolidayName(d("2021-06-18"))).toBeUndefined();
		expect(bankHolidayName(d("2021-06-19"))).toBeUndefined();
		expect(bankHolidayName(d("2022-06-19"))).toBe("Juneteenth");
		expect(bankHolidayName(d("2022-06-20"))).toBe("Juneteenth (observed)");
	});

	it("finds the last Monday of May when May has five", () => {
		expect(bankHolidayName(d("2027-05-31"))).toBe("Memorial Day");
		expect(bankHolidayName(d("2027-05-24"))).toBeUndefined();
	});

	it("works at the ends of the supported years", () => {
		expect(bankHolidayName(d("1000-01-01"))).toBe("New Year's Day");
		expect(bankHolidayName(d("9999-12-25"))).toBe("Christmas Day"); // a Saturday: not moved
		expect(() => businessDayOnOrBefore(d("1000-01-01"))).toThrow(RangeError); // would step into year 999
	});

	it("returns undefined on an ordinary day", () => {
		expect(bankHolidayName(d("2026-03-10"))).toBeUndefined();
	});
});

describe("closed days, business days and the clearing weekend", () => {
	it.each([
		["2026-11-27", false, true, false], // Friday after Thanksgiving: open
		["2026-11-28", true, false, true], // Saturday
		["2026-11-29", true, false, true], // Sunday
		["2026-11-30", false, true, true], // Monday: open, but clearing weekend
		["2026-12-01", false, true, false], // Tuesday
		["2026-11-26", true, false, true], // Thanksgiving (a Thursday)
		["2026-01-19", true, false, true], // holiday Monday
	])("%s: closed %s, business %s, clearing weekend %s", (date, closed, business, clearing) => {
		expect(isBankClosed(d(date))).toBe(closed);
		expect(isBusinessDay(d(date))).toBe(business);
		expect(isClearingWeekend(d(date))).toBe(clearing);
	});
});

describe("moving to a business day", () => {
	it("keeps a business day", () => {
		expect(businessDayOnOrBefore(d("2026-12-01"))).toBe("2026-12-01");
		expect(businessDayOnOrAfter(d("2026-12-01"))).toBe("2026-12-01");
	});

	it("skips a weekend plus a holiday Monday", () => {
		// Sat 2026-01-17, Sun 18, holiday Mon 19.
		expect(businessDayOnOrBefore(d("2026-01-19"))).toBe("2026-01-16");
		expect(businessDayOnOrAfter(d("2026-01-17"))).toBe("2026-01-20");
		expect(nextBusinessDay(d("2026-01-16"))).toBe("2026-01-20");
		expect(previousBusinessDay(d("2026-01-20"))).toBe("2026-01-16");
	});

	it("crosses month and year ends", () => {
		expect(businessDayOnOrBefore(d("2026-08-01"))).toBe("2026-07-31"); // Saturday → Friday
		expect(businessDayOnOrAfter(d("2022-12-31"))).toBe("2023-01-03"); // Sat, Sun, observed Mon
		expect(previousBusinessDay(d("2027-01-01"))).toBe("2026-12-31");
	});

	it("next and previous always move at least one day", () => {
		expect(nextBusinessDay(d("2026-12-01"))).toBe("2026-12-02");
		expect(previousBusinessDay(d("2026-12-02"))).toBe("2026-12-01");
	});
});

describe("businessDaysBetween", () => {
	it("counts business days after `from`, up to and including `to`", () => {
		expect(businessDaysBetween(d("2026-11-25"), d("2026-11-30"))).toBe(2); // Fri 27, Mon 30
		expect(businessDaysBetween(d("2026-12-01"), d("2026-12-01"))).toBe(0);
		expect(businessDaysBetween(d("2026-12-01"), d("2026-12-02"))).toBe(1);
	});

	it("is 0 when `to` isn't after `from`", () => {
		expect(businessDaysBetween(d("2026-12-02"), d("2026-12-01"))).toBe(0);
	});
});
