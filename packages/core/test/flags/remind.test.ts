import { describe, expect, it } from "vitest";
import { MAX_SNOOZE_DAYS, REMIND_DAYS, hidesOn, remindInAWeek, snoozeAllowed } from "../../src/index.ts";
import { parseIsoDate } from "../../src/dates.ts";

const d = parseIsoDate;

describe("remindInAWeek (MR-247)", () => {
	it("hides through the 6 days after today and raises the flag again on the 7th", () => {
		expect(remindInAWeek(d("2026-12-12"))).toEqual({
			hiddenThrough: "2026-12-18",
			comesBackOn: "2026-12-19",
		});
		expect(REMIND_DAYS).toBe(7);
	});

	it("counts days on the calendar, across a month, a year and a leap day", () => {
		expect(remindInAWeek(d("2026-12-28"))).toEqual({
			hiddenThrough: "2027-01-03",
			comesBackOn: "2027-01-04",
		});
		expect(remindInAWeek(d("2028-02-25"))).toEqual({
			hiddenThrough: "2028-03-02",
			comesBackOn: "2028-03-03",
		});
	});

	it("always makes a last day the route accepts", () => {
		for (const today of ["2026-12-12", "2027-03-14", "2026-11-01", "2028-02-27"] as const) {
			expect(snoozeAllowed(d(today), remindInAWeek(d(today)).hiddenThrough)).toBe(true);
		}
	});
});

describe("snoozeAllowed", () => {
	const today = d("2026-12-12");
	it("needs a day after today", () => {
		expect(snoozeAllowed(today, d("2026-12-12"))).toBe(false);
		expect(snoozeAllowed(today, d("2026-12-11"))).toBe(false);
		expect(snoozeAllowed(today, d("2026-12-13"))).toBe(true);
	});
	it("allows up to a year out and no further", () => {
		expect(MAX_SNOOZE_DAYS).toBe(365);
		expect(snoozeAllowed(today, d("2027-12-12"))).toBe(true);
		expect(snoozeAllowed(today, d("2027-12-13"))).toBe(false);
	});
});

describe("hidesOn: the newest row for a flag decides", () => {
	const row = (kind: "dismissed" | "undone", snoozeUntil: string | null = null) => ({ kind, snoozeUntil });
	it("a dismissal with no last day hides for good", () => {
		expect(hidesOn(row("dismissed"), d("2026-12-12"))).toBe(true);
		expect(hidesOn(row("dismissed"), d("2030-01-01"))).toBe(true);
	});
	it("a reminded flag stays hidden through its last day and comes back the day after", () => {
		const reminded = row("dismissed", "2026-12-18");
		expect(hidesOn(reminded, d("2026-12-12"))).toBe(true);
		expect(hidesOn(reminded, d("2026-12-18"))).toBe(true);
		expect(hidesOn(reminded, d("2026-12-19"))).toBe(false);
		expect(hidesOn(reminded, d("2027-02-01"))).toBe(false);
	});
	it("an Undo shows it, on any day", () => {
		expect(hidesOn(row("undone"), d("2026-12-12"))).toBe(false);
	});
});
