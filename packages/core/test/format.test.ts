import { describe, expect, it } from "vitest";
import {
	centsInputText,
	dayFromText,
	formatDay,
	formatMoment,
	formatMoney,
	formatTime,
	MINUS,
	moneyDirection,
	parseAmountText,
	parseIsoDate,
	parseRateText,
	partsText,
	signedMoney,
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

describe("signedMoney (MR-160): money out is red with a minus, money in is green with no sign", () => {
	it("uses the real minus sign, not a hyphen", () => {
		expect(MINUS).toBe("\u2212");
		expect(MINUS).not.toBe("-");
	});
	it.each([
		[-1_250, "\u2212$12.50", "out", "Money out"],
		[-5, "\u2212$0.05", "out", "Money out"],
		[-1, "\u2212$0.01", "out", "Money out"],
		[-100_000_000, "\u2212$1,000,000.00", "out", "Money out"],
		[-123_456_789, "\u2212$1,234,567.89", "out", "Money out"],
		[1_250, "$12.50", "in", "Money in"],
		[1, "$0.01", "in", "Money in"],
		[310_000, "$3,100.00", "in", "Money in"],
		[100_000_000, "$1,000,000.00", "in", "Money in"],
		[Number.MAX_SAFE_INTEGER, "$90,071,992,547,409.91", "in", "Money in"],
		[-Number.MAX_SAFE_INTEGER, "\u2212$90,071,992,547,409.91", "out", "Money out"],
		[0, "$0.00", "zero", ""],
	] as const)("%i is %s (%s)", (cents, text, direction, words) => {
		expect(signedMoney(cents)).toEqual({ text, direction, words });
	});
	it("treats -0 as zero: no sign, neutral", () => {
		expect(signedMoney(-0)).toEqual({ text: "$0.00", direction: "zero", words: "" });
		expect(moneyDirection(-0)).toBe("zero");
	});
	it("never puts a plus sign on money in, and never a hyphen on money out", () => {
		for (const cents of [-99, 99, 12_345, -12_345]) {
			const { text } = signedMoney(cents);
			expect(text).not.toContain("+");
			expect(text).not.toContain("-");
		}
	});
	it("keeps the digits of formatMoney (only the sign differs)", () => {
		for (const cents of [-1_234_567, -1, 0, 1, 1_234_567]) {
			expect(signedMoney(cents).text.replace(MINUS, "")).toBe(formatMoney(Math.abs(cents)));
		}
	});
	it("refuses a number that isn't whole cents, NaN and infinity", () => {
		for (const bad of [12.5, -0.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
			expect(() => signedMoney(bad)).toThrow(RangeError);
			expect(() => moneyDirection(bad)).toThrow(RangeError);
		}
	});
	it("moneyDirection names the three directions", () => {
		expect(moneyDirection(-1)).toBe("out");
		expect(moneyDirection(1)).toBe("in");
		expect(moneyDirection(0)).toBe("zero");
	});
});

describe("partsText", () => {
	it("joins words and amounts, writing each amount by the one rule", () => {
		expect(partsText(["Open ", { cents: 25_850 }, " held back"])).toBe("Open $258.50 held back");
		expect(partsText([{ cents: -7_500 }, " over"])).toBe("\u2212$75.00 over");
		expect(partsText([{ cents: 0 }])).toBe("$0.00");
		expect(partsText([{ cents: 72_500 }, " of ", { cents: 150_000, plain: true }])).toBe(
			"$725.00 of $1,500.00",
		);
		expect(partsText([])).toBe("");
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

describe("centsInputText", () => {
	it.each([
		[0, "0.00"],
		[5, "0.05"],
		[12_050, "120.50"],
		[100, "1.00"],
	])("%i is %s", (cents, text) => {
		expect(centsInputText(cents)).toBe(text);
	});
	it("round-trips through parseAmountText", () => {
		expect(parseAmountText(centsInputText(123_456))).toEqual({ cents: 123_456 });
	});
});

describe("parseRateText", () => {
	it.each([
		["24.99", 2499],
		["5%", 500],
		[" 12.5 % ", 1250],
		["0", 0],
		["100", 10_000],
		["0.05", 5],
	])("%j is %i basis points", (text, basisPoints) => {
		expect(parseRateText(text)).toEqual({ basisPoints });
	});
	it("treats blank as no rate", () => {
		expect(parseRateText("  ")).toEqual({ basisPoints: undefined });
	});
	it.each(["abc", "-5", "1.234", "1.", "1000", "1e2", "5,5"])("%j is a problem", (text) => {
		expect(parseRateText(text)).toEqual({ problem: "Enter a yearly rate like 24.99 (0 if there is none)." });
	});
});
