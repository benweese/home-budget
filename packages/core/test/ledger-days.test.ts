import { describe, expect, it } from "vitest";
import {
	businessDaysBetween,
	clampToRange,
	columnDatesOf,
	columnIndex,
	columnKeyOf,
	isBusinessDay,
	LEDGER_AHEAD_DAYS,
	LEDGER_BACK_DAYS,
	LEDGER_COLUMNS,
	ledgerRange,
	ledgerWindow,
	addDays,
	stepColumns,
} from "../src/index.ts";
import { d } from "./ledger-fixture.ts";

describe("which column holds a day", () => {
	it("a business day holds itself", () => {
		expect(columnKeyOf(d("2026-12-02"))).toBe("2026-12-02");
	});

	it("a weekend folds into Monday", () => {
		expect(columnKeyOf(d("2026-11-28"))).toBe("2026-11-30");
		expect(columnKeyOf(d("2026-11-29"))).toBe("2026-11-30");
	});

	it("Thanksgiving's Thursday folds into Friday", () => {
		expect(columnKeyOf(d("2026-11-26"))).toBe("2026-11-27");
	});

	it("a Friday holiday and its weekend fold into Monday; a Monday holiday and its weekend into Tuesday", () => {
		expect(columnKeyOf(d("2026-12-25"))).toBe("2026-12-28");
		expect(columnKeyOf(d("2027-01-18"))).toBe("2027-01-19");
	});
});

describe("what a column holds", () => {
	it("is the closed days before its key, then the key", () => {
		expect(columnDatesOf(d("2026-12-02"))).toEqual(["2026-12-02"]);
		expect(columnDatesOf(d("2026-11-27"))).toEqual(["2026-11-26", "2026-11-27"]);
		expect(columnDatesOf(d("2026-11-30"))).toEqual(["2026-11-28", "2026-11-29", "2026-11-30"]);
		expect(columnDatesOf(d("2026-12-28"))).toEqual(["2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28"]);
		expect(columnDatesOf(d("2027-01-19"))).toEqual(["2027-01-16", "2027-01-17", "2027-01-18", "2027-01-19"]);
	});

	it("every day belongs to exactly one column", () => {
		const seen = new Map<string, string>();
		for (let day = d("2026-11-23"); day <= d("2027-01-31"); day = addDays(day, 1)) {
			const key = columnKeyOf(day);
			expect(columnDatesOf(key)).toContain(day);
			expect(seen.get(day)).toBeUndefined();
			seen.set(day, key);
		}
	});
});

describe("stepping between columns", () => {
	it("goes forward and back over closed days", () => {
		expect(stepColumns(d("2026-11-25"), 1)).toBe("2026-11-27");
		expect(stepColumns(d("2026-11-27"), 1)).toBe("2026-11-30");
		expect(stepColumns(d("2026-11-30"), -1)).toBe("2026-11-27");
		expect(stepColumns(d("2026-11-30"), 0)).toBe("2026-11-30");
		expect(stepColumns(d("2026-11-23"), 5)).toBe("2026-12-01");
		expect(stepColumns(d("2026-11-30"), -5)).toBe("2026-11-20");
	});
});

describe("the ledger's range", () => {
	it("runs 28 days back to 120 ahead, as the dashboard's Pick a day", () => {
		expect(LEDGER_BACK_DAYS).toBe(28);
		expect(LEDGER_AHEAD_DAYS).toBe(120);
		const r = ledgerRange(d("2026-12-03"));
		expect(r.min).toBe("2026-11-05");
		expect(r.max).toBe("2027-04-02");
		expect(r.firstKey).toBe("2026-11-05");
		expect(r.lastKey).toBe("2027-04-02");
	});

	it("counts its columns: one per business day, first through last", () => {
		const r = ledgerRange(d("2026-12-03"));
		let business = 0;
		for (let day = r.firstKey; day <= r.lastKey; day = addDays(day, 1)) if (isBusinessDay(day)) business++;
		expect(r.count).toBe(business);
		expect(r.count).toBe(businessDaysBetween(r.firstKey, r.lastKey) + 1);
	});

	it("starts at the next business day when the earliest day is closed, and ends there when the latest is", () => {
		// Sat Dec 5: 28 days back is Sat Nov 7 (Monday Nov 9's column); 120 ahead is Sun Apr 4 (Mon Apr 5's column).
		const r = ledgerRange(d("2026-12-05"));
		expect(r.min).toBe("2026-11-07");
		expect(r.firstKey).toBe("2026-11-09");
		expect(r.max).toBe("2027-04-04");
		expect(r.lastKey).toBe("2027-04-05");
	});

	it("holds a day inside it", () => {
		const r = ledgerRange(d("2026-12-03"));
		expect(clampToRange(d("2026-10-01"), r)).toBe("2026-11-05");
		expect(clampToRange(d("2026-11-05"), r)).toBe("2026-11-05");
		expect(clampToRange(d("2026-12-25"), r)).toBe("2026-12-25");
		expect(clampToRange(d("2027-04-02"), r)).toBe("2027-04-02");
		expect(clampToRange(d("2027-06-01"), r)).toBe("2027-04-02");
		// One day outside either end is pulled in, one day inside stays.
		expect(clampToRange(d("2026-11-04"), r)).toBe("2026-11-05");
		expect(clampToRange(d("2026-11-06"), r)).toBe("2026-11-06");
		expect(clampToRange(d("2027-04-03"), r)).toBe("2027-04-02");
		expect(clampToRange(d("2027-04-01"), r)).toBe("2027-04-01");
	});

	it("numbers its columns from 0", () => {
		const r = ledgerRange(d("2026-12-03"));
		expect(columnIndex(r.firstKey, r)).toBe(0);
		expect(columnIndex(d("2026-11-06"), r)).toBe(1);
		expect(columnIndex(r.lastKey, r)).toBe(r.count - 1);
	});
});

describe("the five-column window", () => {
	const r = ledgerRange(d("2026-12-03"));

	it("puts the focus in the middle, two columns each side", () => {
		expect(LEDGER_COLUMNS).toBe(5);
		const w = ledgerWindow(d("2026-11-27"), r);
		expect(w.keys).toEqual(["2026-11-24", "2026-11-25", "2026-11-27", "2026-11-30", "2026-12-01"]);
		expect(w.focusAt).toBe(2);
		expect(w.focusIndex).toBe(columnIndex(d("2026-11-27"), r));
		expect(w.firstIndex).toBe(w.focusIndex - 2);
	});

	it("stops at the start of the ledger and puts the focus off-centre", () => {
		const first = ledgerWindow(r.firstKey, r);
		expect(first.keys.at(0)).toBe(r.firstKey);
		expect(first.focusAt).toBe(0);
		expect(first.firstIndex).toBe(0);
		expect(ledgerWindow(d("2026-11-06"), r).focusAt).toBe(1);
		expect(ledgerWindow(d("2026-11-09"), r).focusAt).toBe(2);
	});

	it("stops at the end of the ledger", () => {
		const last = ledgerWindow(r.lastKey, r);
		expect(last.keys.at(-1)).toBe(r.lastKey);
		expect(last.focusAt).toBe(4);
		expect(last.firstIndex).toBe(r.count - 5);
		expect(ledgerWindow(stepColumns(r.lastKey, -1), r).focusAt).toBe(3);
		expect(ledgerWindow(stepColumns(r.lastKey, -2), r).focusAt).toBe(2);
	});
});
