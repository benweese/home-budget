import { describe, expect, it } from "vitest";
import {
	addDays,
	compareDates,
	dateInZone,
	daysBetween,
	isIsoDate,
	parseIsoDate,
	weekday,
} from "../src/index.ts";

const d = parseIsoDate;

describe("isIsoDate / parseIsoDate", () => {
	it.each(["2026-01-01", "2028-02-29", "1999-12-31"])("accepts %s", (value) => {
		expect(isIsoDate(value)).toBe(true);
		expect(parseIsoDate(value)).toBe(value);
	});

	it.each([
		"2026-02-30",
		"2027-02-29",
		"2026-13-01",
		"2026-1-01",
		"26-01-01",
		"2026-01-01T00:00",
		"",
		"0999-12-31",
		"10000-01-01",
	])("rejects %j", (value) => {
		expect(isIsoDate(value)).toBe(false);
		expect(() => parseIsoDate(value)).toThrow(RangeError);
	});
});

describe("addDays / daysBetween", () => {
	it("crosses month and year ends", () => {
		expect(addDays(d("2026-12-31"), 1)).toBe("2027-01-01");
		expect(addDays(d("2028-03-01"), -1)).toBe("2028-02-29");
		expect(addDays(d("2026-01-15"), 0)).toBe("2026-01-15");
	});

	it("never drifts across a daylight-saving change", () => {
		// Calendar dates carry no time zone, so a 23- or 25-hour local day is still one day.
		expect(addDays(d("2026-03-28"), 2)).toBe("2026-03-30");
		expect(addDays(d("2026-10-24"), 2)).toBe("2026-10-26");
		expect(daysBetween(d("2026-03-01"), d("2026-04-01"))).toBe(31);
	});

	it("counts both directions", () => {
		expect(daysBetween(d("2026-11-24"), d("2026-11-30"))).toBe(6);
		expect(daysBetween(d("2026-11-30"), d("2026-11-24"))).toBe(-6);
	});

	it("stays within years 1000–9999", () => {
		expect(addDays(d("9999-12-30"), 1)).toBe("9999-12-31");
		expect(() => addDays(d("9999-12-31"), 1)).toThrow(/out of range/);
		expect(() => addDays(d("1000-01-01"), -1)).toThrow(/out of range/);
	});

	it("rejects fractional days", () => {
		expect(() => addDays(d("2026-01-01"), 0.5)).toThrow(RangeError);
	});
});

describe("compareDates", () => {
	it("is negative for an earlier day, 0 for the same day and positive for a later one", () => {
		expect(compareDates(d("2026-12-03"), d("2026-12-04"))).toBeLessThan(0);
		expect(compareDates(d("2026-12-03"), d("2026-12-03"))).toBe(0);
		expect(compareDates(d("2026-12-04"), d("2026-12-03"))).toBeGreaterThan(0);
	});

	it("orders across months, years and a leap day like daysBetween does", () => {
		const days = [
			"1000-01-01",
			"1999-12-31",
			"2027-02-28",
			"2028-02-28",
			"2028-02-29",
			"2028-03-01",
			"2028-12-31",
			"2029-01-01",
			"9999-12-31",
		].map(d);
		for (const a of days) {
			for (const b of days) {
				expect(Math.sign(compareDates(a, b))).toBe(Math.sign(daysBetween(b, a)) || 0);
			}
		}
	});
});

describe("weekday", () => {
	it("is Sunday = 0 through Saturday = 6", () => {
		expect(weekday(d("2026-11-22"))).toBe(0);
		expect(weekday(d("2026-11-23"))).toBe(1);
		expect(weekday(d("2026-11-24"))).toBe(2);
		expect(weekday(d("2026-11-28"))).toBe(6);
	});
});

describe("dateInZone", () => {
	const instant = new Date("2026-06-30T23:30:00Z");

	it("gives the calendar date in the given zone", () => {
		expect(dateInZone(instant, "UTC")).toBe("2026-06-30");
		expect(dateInZone(instant, "Pacific/Kiritimati")).toBe("2026-07-01"); // UTC+14
		expect(dateInZone(instant, "Pacific/Pago_Pago")).toBe("2026-06-30"); // UTC−11
	});

	it("follows daylight saving: the same UTC hour is a different date in summer and winter", () => {
		// Europe/London is UTC+1 in summer, UTC+0 in winter.
		expect(dateInZone(new Date("2026-07-15T23:30:00Z"), "Europe/London")).toBe("2026-07-16");
		expect(dateInZone(new Date("2026-01-15T23:30:00Z"), "Europe/London")).toBe("2026-01-15");
	});

	it("is exact at local midnight", () => {
		expect(dateInZone(new Date("2026-01-15T23:59:59.999Z"), "Europe/London")).toBe("2026-01-15");
		expect(dateInZone(new Date("2026-01-16T00:00:00Z"), "Europe/London")).toBe("2026-01-16");
	});

	it("throws on an unknown zone or an invalid instant", () => {
		expect(() => dateInZone(instant, "Not/AZone")).toThrow(RangeError);
		expect(() => dateInZone(new Date(Number.NaN), "UTC")).toThrow(RangeError);
	});
});
