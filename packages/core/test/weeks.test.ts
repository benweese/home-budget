import { describe, expect, it } from "vitest";
import {
	addDays,
	daysBetween,
	envelopeWeek,
	parseIsoDate,
	TUESDAY_WEEKS_FROM,
	weekday,
} from "../src/index.ts";

const d = parseIsoDate;
const week = (start: string, end: string) => ({ start, end });

describe("envelopeWeek", () => {
	it("starts Tuesday weeks on 2026-11-24", () => {
		expect(TUESDAY_WEEKS_FROM).toBe("2026-11-24");
		expect(weekday(TUESDAY_WEEKS_FROM)).toBe(2);
	});

	it.each([
		["2026-11-24", "2026-11-24", "2026-11-30"], // Tuesday
		["2026-11-29", "2026-11-24", "2026-11-30"], // Sunday
		["2026-11-30", "2026-11-24", "2026-11-30"], // Monday closes the week
		["2026-12-01", "2026-12-01", "2026-12-07"],
		["2026-12-31", "2026-12-29", "2027-01-04"], // across a year end
	])("puts %s in the Tue–Mon week %s – %s", (date, start, end) => {
		expect(envelopeWeek(d(date))).toEqual(week(start, end));
	});

	it.each([
		["2026-11-16", "2026-11-16", "2026-11-23"], // bridge week, Monday
		["2026-11-22", "2026-11-16", "2026-11-23"], // bridge week, Sunday
		["2026-11-23", "2026-11-16", "2026-11-23"], // the one-day bridge
	])("puts %s in the eight-day bridge week %s – %s", (date, start, end) => {
		expect(envelopeWeek(d(date))).toEqual(week(start, end));
	});

	it.each([
		["2026-11-15", "2026-11-09", "2026-11-15"], // Sunday before the bridge week
		["2026-11-09", "2026-11-09", "2026-11-15"],
		["2026-03-04", "2026-03-02", "2026-03-08"],
	])("puts %s in the Mon–Sun week %s – %s", (date, start, end) => {
		expect(envelopeWeek(d(date))).toEqual(week(start, end));
	});

	it("covers every day exactly once, with no gaps or overlaps, across the switch", () => {
		let date = d("2026-10-01");
		let current = envelopeWeek(date);
		expect(current.start).toBe("2026-09-28");
		while (daysBetween(date, d("2027-02-01")) > 0) {
			const next = envelopeWeek(addDays(date, 1));
			if (next.start !== current.start) {
				expect(next.start).toBe(addDays(current.end, 1));
				current = next;
			} else {
				expect(next).toEqual(current);
			}
			date = addDays(date, 1);
		}
	});
});
