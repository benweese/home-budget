import { describe, expect, it } from "vitest";
import {
	dayFromText,
	formatDay,
	formatMoment,
	formatMoney,
	formatTime,
	parseAmountText,
	parseIsoDate,
} from "../src/index.ts";

describe("formatMoney", () => {
	it.each([
		[0, "$0.00"],
		[5, "$0.05"],
		[100, "$1.00"],
		[123_456, "$1,234.56"],
		[100_000_000, "$1,000,000.00"],
		[-1_200, "-$12.00"],
		[-5, "-$0.05"],
	])("%i is %s", (cents, text) => {
		expect(formatMoney(cents)).toBe(text);
	});
	it("refuses a number that isn't whole cents", () => {
		expect(() => formatMoney(12.5)).toThrow(RangeError);
	});
});

describe("formatDay and formatTime", () => {
	it("writes the weekday, month and day", () => {
		expect(formatDay(parseIsoDate("2026-12-15"))).toBe("Tue, Dec 15");
		expect(formatDay(parseIsoDate("2027-01-03"))).toBe("Sun, Jan 3");
	});
	it.each([
		[0, 5, "12:05 AM"],
		[9, 2, "9:02 AM"],
		[11, 59, "11:59 AM"],
		[12, 0, "12:00 PM"],
		[13, 30, "1:30 PM"],
		[23, 59, "11:59 PM"],
	])("%i:%i is %s", (hour, minute, text) => {
		expect(formatTime(hour, minute)).toBe(text);
	});
});

describe("parseAmountText", () => {
	it.each([
		["12", 1_200],
		["12.5", 1_250],
		["12.50", 1_250],
		["$1,200.00", 120_000],
		[" 0.07 ", 7],
		[".5", 50],
		["19.99", 1_999],
		["1.10", 110],
	])("%s is %i cents", (text, cents) => {
		expect(parseAmountText(text)).toEqual({ cents });
	});
	it.each(["", "abc", "-5", "1.234", "1.", ".", "1.2.3", "12 50 x", "1e3"])("%j is a problem", (text) => {
		expect(parseAmountText(text)).toEqual({ problem: "Enter an amount in dollars and cents, like 12.50." });
	});
	it("refuses an amount too big for whole cents", () => {
		expect(parseAmountText("9".repeat(20))).toEqual({ problem: "That amount is too big." });
	});
});

describe("dayFromText", () => {
	it("is the date for a real day and nothing else", () => {
		expect(dayFromText("2026-12-03")).toBe("2026-12-03");
		expect(dayFromText("2026-02-30")).toBeUndefined();
		expect(dayFromText("")).toBeUndefined();
	});
});

describe("formatMoment", () => {
	const at = (daysAgo: number, hour: number, minute: number) => ({
		date: parseIsoDate("2026-11-30"),
		hour,
		minute,
		daysAgo,
	});
	it("says today and yesterday, then the day", () => {
		expect(formatMoment(at(0, 9, 2))).toBe("today, 9:02 AM");
		expect(formatMoment(at(1, 18, 30))).toBe("yesterday, 6:30 PM");
		expect(formatMoment(at(2, 0, 5))).toBe("Mon, Nov 30, 12:05 AM");
	});
});
