import { describe, expect, it } from "vitest";
import {
	addDays,
	compareDates,
	dateInZone,
	daysBetween,
	instantInZone,
	isIsoDate,
	momentInZone,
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

describe("instantInZone", () => {
	const at = (date: string, hour: number, minute: number, zone: string): string =>
		instantInZone(parseIsoDate(date), hour, minute, zone).toISOString();

	it.each([
		["America/New_York", "2026-03-07", 12, 0, "2026-03-07T17:00:00.000Z"],
		["America/New_York", "2026-07-15", 9, 30, "2026-07-15T13:30:00.000Z"],
		["Europe/London", "2026-01-15", 0, 0, "2026-01-15T00:00:00.000Z"],
		["Europe/London", "2026-07-15", 0, 0, "2026-07-14T23:00:00.000Z"],
		["Etc/UTC", "2026-06-01", 0, 0, "2026-06-01T00:00:00.000Z"],
		["Asia/Tokyo", "2026-06-01", 23, 59, "2026-06-01T14:59:00.000Z"],
		["Pacific/Kiritimati", "2026-07-01", 0, 0, "2026-06-30T10:00:00.000Z"],
		["Pacific/Pago_Pago", "2026-07-01", 0, 0, "2026-07-01T11:00:00.000Z"],
	])("an ordinary time: %s %s %i:%i is %s", (zone, date, hour, minute, expected) => {
		expect(at(date, hour, minute, zone)).toBe(expected);
	});

	it.each([
		["Asia/Kolkata", "2026-06-01", 9, 15, "2026-06-01T03:45:00.000Z"],
		["Asia/Kathmandu", "2026-06-01", 0, 0, "2026-05-31T18:15:00.000Z"],
		// Chatham Islands: a 45-minute offset that also changes with the clocks (+12:45 in winter, +13:45 in summer).
		["Pacific/Chatham", "2026-07-01", 12, 0, "2026-06-30T23:15:00.000Z"],
		["Pacific/Chatham", "2026-01-15", 12, 0, "2026-01-14T22:15:00.000Z"],
		["Australia/Adelaide", "2026-07-01", 0, 0, "2026-06-30T14:30:00.000Z"],
		// Lord Howe: half-hour clock changes. The summer shift (+10:30 to +11) and the winter one back.
		["Australia/Lord_Howe", "2026-07-01", 12, 0, "2026-07-01T01:30:00.000Z"],
		["Australia/Lord_Howe", "2026-01-15", 12, 0, "2026-01-15T01:00:00.000Z"],
	])("a half-hour offset: %s %s %i:%i is %s", (zone, date, hour, minute, expected) => {
		expect(at(date, hour, minute, zone)).toBe(expected);
	});

	it("a time the clocks skip (spring forward) is the moment after the change, whatever the offsets are", () => {
		// New York 2026-03-08: 02:00 to 03:00, so 02:30 doesn't exist and is 03:30 (07:30 UTC).
		expect(at("2026-03-08", 2, 30, "America/New_York")).toBe("2026-03-08T07:30:00.000Z");
		expect(at("2026-03-08", 2, 0, "America/New_York")).toBe("2026-03-08T07:00:00.000Z");
		// Lord Howe 2026-10-04: 02:00 to 02:30, a half-hour gap: 02:10 is 02:40 local (15:40 UTC the day before).
		expect(at("2026-10-04", 2, 10, "Australia/Lord_Howe")).toBe("2026-10-03T15:40:00.000Z");
		// Chatham 2026-09-27: 02:45 to 03:45 (+12:45 to +13:45), so 02:50 doesn't exist and is 03:50 local (14:05 UTC the day before).
		expect(at("2026-09-27", 2, 50, "Pacific/Chatham")).toBe("2026-09-26T14:05:00.000Z");
		// The minute before the gap is still itself, and the minute the gap ends on is itself.
		expect(at("2026-03-08", 1, 59, "America/New_York")).toBe("2026-03-08T06:59:00.000Z");
		expect(at("2026-03-08", 3, 0, "America/New_York")).toBe("2026-03-08T07:00:00.000Z");
	});

	it.each([
		// The clocks go forward AT midnight, so 00:00 does not exist that night and the day starts at 01:00.
		["Africa/Cairo", "2026-04-24", 0, 0, "2026-04-23T22:00:00.000Z"],
		["Africa/Cairo", "2026-04-24", 0, 30, "2026-04-23T22:30:00.000Z"],
		["Africa/Cairo", "2026-04-24", 1, 0, "2026-04-23T22:00:00.000Z"],
		["Asia/Beirut", "2026-03-29", 0, 0, "2026-03-28T22:00:00.000Z"],
		["Asia/Beirut", "2026-03-29", 0, 45, "2026-03-28T22:45:00.000Z"],
		["America/Havana", "2026-03-08", 0, 0, "2026-03-08T05:00:00.000Z"],
		["America/Sao_Paulo", "2018-11-04", 0, 0, "2018-11-04T03:00:00.000Z"],
		["America/Sao_Paulo", "2017-10-15", 0, 0, "2017-10-15T03:00:00.000Z"],
		["America/Sao_Paulo", "2018-11-04", 0, 59, "2018-11-04T03:59:00.000Z"],
	])(
		"a zone that skips midnight: %s %s %i:%i is %s (never an hour early)",
		(zone, date, hour, minute, expected) => {
			expect(at(date, hour, minute, zone)).toBe(expected);
		},
	);

	it("the day before a skipped midnight, and the day after, are ordinary", () => {
		expect(at("2026-04-23", 0, 0, "Africa/Cairo")).toBe("2026-04-22T22:00:00.000Z");
		expect(at("2026-04-25", 0, 0, "Africa/Cairo")).toBe("2026-04-24T21:00:00.000Z");
		expect(at("2018-11-05", 0, 0, "America/Sao_Paulo")).toBe("2018-11-05T02:00:00.000Z");
	});

	it("a time that happens twice (the clocks go back) is the earlier one", () => {
		expect(at("2026-11-01", 1, 30, "America/New_York")).toBe("2026-11-01T05:30:00.000Z");
		expect(at("2026-10-25", 1, 30, "Europe/London")).toBe("2026-10-25T00:30:00.000Z");
		// Lord Howe 2026-04-05: 02:00 (+11) goes back to 01:30 (+10:30), so 01:45 happens twice.
		expect(at("2026-04-05", 1, 45, "Australia/Lord_Howe")).toBe("2026-04-04T14:45:00.000Z");
		// Cairo puts the clocks back at 24:00 on the last Thursday of October: 23:30 happens twice.
		expect(at("2026-10-29", 23, 30, "Africa/Cairo")).toBe("2026-10-29T20:30:00.000Z");
	});

	it("shows the wall-clock time asked for whenever that time exists, and reads back to the same instant", () => {
		const zones = [
			"America/New_York",
			"Europe/London",
			"Asia/Kolkata",
			"Australia/Lord_Howe",
			"Pacific/Chatham",
			"Africa/Cairo",
			"Asia/Beirut",
			"America/Havana",
			"America/Sao_Paulo",
			"Pacific/Auckland",
		];
		const days = [
			"2026-03-08",
			"2026-03-29",
			"2026-04-05",
			"2026-04-24",
			"2026-09-27",
			"2026-10-04",
			"2026-10-25",
			"2026-11-01",
			"2018-11-04",
		];
		for (const zone of zones) {
			for (const day of days) {
				for (const hour of [0, 1, 2, 3, 12]) {
					for (const minute of [0, 30]) {
						const when = instantInZone(parseIsoDate(day), hour, minute, zone);
						const shown = momentInZone(when, zone);
						const wanted = Date.parse(
							`${day}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00Z`,
						);
						const got = Date.parse(
							`${shown.date}T${String(shown.hour).padStart(2, "0")}:${String(shown.minute).padStart(2, "0")}:00Z`,
						);
						// Never earlier than the wall-clock time asked for; later only when that time doesn't exist (a skipped hour).
						expect(got, `${zone} ${day} ${String(hour)}:${String(minute)}`).toBeGreaterThanOrEqual(wanted);
						expect(got - wanted, `${zone} ${day} ${String(hour)}:${String(minute)}`).toBeLessThanOrEqual(
							60 * 60 * 1000,
						);
						// When the time exists, no moment before it shows it too (a time that happens twice is the earlier pass).
						if (got === wanted) {
							const earlier = momentInZone(new Date(when.getTime() - 60_000), zone);
							const before = Date.parse(
								`${earlier.date}T${String(earlier.hour).padStart(2, "0")}:${String(earlier.minute).padStart(2, "0")}:00Z`,
							);
							expect(
								before,
								`${zone} ${day} ${String(hour)}:${String(minute)}: the minute before`,
							).toBeLessThan(wanted);
						}
					}
				}
			}
		}
	});

	it("throws on an unknown zone", () => {
		expect(() => instantInZone(parseIsoDate("2026-06-01"), 0, 0, "Not/AZone")).toThrow(RangeError);
	});
});
