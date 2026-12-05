import { describe, expect, it } from "vitest";
import {
	clampToRange,
	columnDatesOf,
	columnIndex,
	columnKeyOf,
	columnRules,
	isBankClosed,
	isFolded,
	LEDGER_AHEAD_DAYS,
	LEDGER_BACK_DAYS,
	LEDGER_COLUMNS,
	ledgerRange,
	ledgerWindow,
	addDays,
	stepColumns,
} from "../src/index.ts";
import { d } from "./ledger-fixture.ts";

/** Thu Dec 3: every closed day in the tests below up to Sun Nov 29 is over, Sat Dec 5 and later are not. */
const T = columnRules(d("2026-12-03"), []);
/** The rules read on `day`, with the entries given (none = every line has posted). */
const on = (day: string, entries: Parameters<typeof columnRules>[1] = []) => columnRules(d(day), entries);

describe("which column holds a day", () => {
	it("a business day holds itself", () => {
		expect(columnKeyOf(d("2026-12-02"), T)).toBe("2026-12-02");
	});

	it("a weekend that is over folds into Monday", () => {
		expect(columnKeyOf(d("2026-11-28"), T)).toBe("2026-11-30");
		expect(columnKeyOf(d("2026-11-29"), T)).toBe("2026-11-30");
	});

	it("Thanksgiving's Thursday folds into Friday once Friday has come", () => {
		expect(columnKeyOf(d("2026-11-26"), T)).toBe("2026-11-27");
	});

	it("a Friday holiday and its weekend fold into Monday; a Monday holiday and its weekend into Tuesday", () => {
		expect(columnKeyOf(d("2026-12-25"), on("2026-12-29"))).toBe("2026-12-28");
		expect(columnKeyOf(d("2027-01-18"), on("2027-01-19"))).toBe("2027-01-19");
	});

	it("keeps a weekend's days apart while it is still ahead", () => {
		expect(columnKeyOf(d("2026-12-05"), T)).toBe("2026-12-05");
		expect(columnKeyOf(d("2026-12-06"), T)).toBe("2026-12-06");
		expect(columnKeyOf(d("2026-12-12"), T)).toBe("2026-12-12");
		expect(columnKeyOf(d("2026-12-26"), T)).toBe("2026-12-26");
	});

	it("keeps the weekend's days apart while it is under way (Saturday, Sunday), and folds them from Monday", () => {
		const sat = d("2026-12-05");
		const sun = d("2026-12-06");
		const mon = d("2026-12-07");
		for (const today of [on("2026-12-05"), on("2026-12-06")]) {
			expect(columnKeyOf(sat, today)).toBe(sat);
			expect(columnKeyOf(sun, today)).toBe(sun);
		}
		expect(columnKeyOf(sat, on("2026-12-07"))).toBe(mon);
		expect(columnKeyOf(sun, on("2026-12-07"))).toBe(mon);
		expect(columnKeyOf(sat, on("2026-12-08"))).toBe(mon);
	});

	it("keeps a holiday apart on the holiday itself and folds it the next business day", () => {
		const thanksgiving = d("2026-11-26");
		expect(columnKeyOf(thanksgiving, on("2026-11-26"))).toBe(thanksgiving);
		expect(columnKeyOf(thanksgiving, on("2026-11-27"))).toBe("2026-11-27");
	});
});

describe("is a day folded", () => {
	it("only a closed day whose business day has come", () => {
		const mon = d("2026-12-07");
		expect(isFolded(d("2026-12-05"), on("2026-12-06"))).toBe(false);
		expect(isFolded(d("2026-12-05"), on("2026-12-07"))).toBe(true);
		// Never a business day, even on a later day.
		expect(isFolded(mon, on("2026-12-20"))).toBe(false);
		expect(isBankClosed(d("2026-12-05"))).toBe(true);
	});
});

describe("a run that still has a line open", () => {
	const line = (date: string, status: "planned" | "charged" | "pending" | "posted") => ({
		date: d(date),
		status,
	});

	it("stays apart until every line on it has posted, even after the business day has come", () => {
		const tue = "2026-12-08";
		const open = on(tue, [line("2026-12-06", "pending")]);
		expect(isFolded(d("2026-12-05"), open)).toBe(false);
		expect(isFolded(d("2026-12-06"), open)).toBe(false);
		expect(columnKeyOf(d("2026-12-05"), open)).toBe("2026-12-05");
		expect(columnDatesOf(d("2026-12-07"), open)).toEqual(["2026-12-07"]);
		for (const status of ["planned", "charged", "pending"] as const) {
			expect(isFolded(d("2026-12-05"), on(tue, [line("2026-12-05", status)]))).toBe(false);
		}
		// Once it posts the run collapses into Monday's column.
		const posted = on(tue, [line("2026-12-06", "posted")]);
		expect(isFolded(d("2026-12-05"), posted)).toBe(true);
		expect(columnDatesOf(d("2026-12-07"), posted)).toEqual(["2026-12-05", "2026-12-06", "2026-12-07"]);
	});

	it("keeps a whole holiday run apart when any day of it is open, and folds all of it when none is", () => {
		// Fri Dec 25 (Christmas), Sat, Sun: read on Tue Dec 29.
		const open = on("2026-12-29", [line("2026-12-26", "charged")]);
		for (const day of ["2026-12-25", "2026-12-26", "2026-12-27"]) expect(isFolded(d(day), open)).toBe(false);
		const done = on("2026-12-29", [line("2026-12-26", "posted"), line("2026-12-25", "posted")]);
		for (const day of ["2026-12-25", "2026-12-26", "2026-12-27"]) {
			expect(columnKeyOf(d(day), done)).toBe("2026-12-28");
		}
	});

	it("is only about the run's own days: an open line elsewhere changes nothing", () => {
		const elsewhere = on("2026-12-08", [line("2026-12-04", "charged"), line("2026-12-12", "planned")]);
		expect(isFolded(d("2026-12-05"), elsewhere)).toBe(true);
		// A business day's open line never opens a run.
		expect(elsewhere.openDays.has(d("2026-12-04"))).toBe(false);
		expect(elsewhere.openDays.has(d("2026-12-12"))).toBe(true);
	});

	it("keeps every day a column of its own in the range, whatever it counts", () => {
		const open = on("2026-12-08", [line("2026-12-05", "charged")]);
		expect(ledgerRange(open).count).toBe(ledgerRange(on("2026-12-08")).count + 2);
	});
});

describe("what a column holds", () => {
	it("is the folded closed days before its key, then the key", () => {
		expect(columnDatesOf(d("2026-12-02"), T)).toEqual(["2026-12-02"]);
		expect(columnDatesOf(d("2026-11-27"), T)).toEqual(["2026-11-26", "2026-11-27"]);
		expect(columnDatesOf(d("2026-11-30"), T)).toEqual(["2026-11-28", "2026-11-29", "2026-11-30"]);
		const later = on("2027-01-20");
		expect(columnDatesOf(d("2026-12-28"), later)).toEqual([
			"2026-12-25",
			"2026-12-26",
			"2026-12-27",
			"2026-12-28",
		]);
		expect(columnDatesOf(d("2027-01-19"), later)).toEqual([
			"2027-01-16",
			"2027-01-17",
			"2027-01-18",
			"2027-01-19",
		]);
	});

	it("is just the day for a weekend day that has a column of its own, and for the Monday before it has come", () => {
		expect(columnDatesOf(d("2026-12-05"), T)).toEqual(["2026-12-05"]);
		expect(columnDatesOf(d("2026-12-06"), T)).toEqual(["2026-12-06"]);
		expect(columnDatesOf(d("2026-12-07"), T)).toEqual(["2026-12-07"]);
		expect(columnDatesOf(d("2026-12-07"), on("2026-12-06"))).toEqual(["2026-12-07"]);
		expect(columnDatesOf(d("2026-12-07"), on("2026-12-07"))).toEqual([
			"2026-12-05",
			"2026-12-06",
			"2026-12-07",
		]);
	});

	it("every day belongs to exactly one column, whatever today is", () => {
		for (const today of [T, on("2026-12-05"), on("2026-12-06"), on("2026-12-07"), on("2026-12-26")]) {
			const seen = new Map<string, string>();
			for (let day = d("2026-11-23"); day <= d("2027-01-31"); day = addDays(day, 1)) {
				const key = columnKeyOf(day, today);
				expect(columnDatesOf(key, today)).toContain(day);
				expect(seen.get(day)).toBeUndefined();
				seen.set(day, key);
			}
		}
	});
});

describe("stepping between columns", () => {
	it("goes forward and back over folded days", () => {
		expect(stepColumns(d("2026-11-25"), 1, T)).toBe("2026-11-27");
		expect(stepColumns(d("2026-11-27"), 1, T)).toBe("2026-11-30");
		expect(stepColumns(d("2026-11-30"), -1, T)).toBe("2026-11-27");
		expect(stepColumns(d("2026-11-30"), 0, T)).toBe("2026-11-30");
		expect(stepColumns(d("2026-11-23"), 5, T)).toBe("2026-12-01");
		expect(stepColumns(d("2026-11-30"), -5, T)).toBe("2026-11-20");
	});

	it("steps through each day of a weekend that has not folded yet", () => {
		expect(stepColumns(d("2026-12-04"), 1, T)).toBe("2026-12-05");
		expect(stepColumns(d("2026-12-05"), 1, T)).toBe("2026-12-06");
		expect(stepColumns(d("2026-12-06"), 1, T)).toBe("2026-12-07");
		expect(stepColumns(d("2026-12-07"), -1, T)).toBe("2026-12-06");
		expect(stepColumns(d("2026-12-06"), -1, T)).toBe("2026-12-05");
		expect(stepColumns(d("2026-12-05"), -1, T)).toBe("2026-12-04");
		expect(stepColumns(d("2026-12-04"), 3, T)).toBe("2026-12-07");
	});

	it("steps over the weekend in one column once it has folded", () => {
		const mon = d("2026-12-07");
		expect(stepColumns(d("2026-12-04"), 1, on("2026-12-07"))).toBe(mon);
		expect(stepColumns(mon, -1, on("2026-12-07"))).toBe("2026-12-04");
	});
});

describe("the ledger's range", () => {
	it("runs 28 days back to 120 ahead, as the dashboard's Pick a day", () => {
		expect(LEDGER_BACK_DAYS).toBe(28);
		expect(LEDGER_AHEAD_DAYS).toBe(120);
		const r = ledgerRange(T);
		expect(r.min).toBe("2026-11-05");
		expect(r.max).toBe("2027-04-02");
		expect(r.firstKey).toBe("2026-11-05");
		expect(r.lastKey).toBe("2027-04-02");
	});

	it("counts its columns: one per day, except the closed days folded into a business day", () => {
		for (const today of [T, on("2026-12-05"), on("2026-12-06"), on("2026-12-07")]) {
			const r = ledgerRange(today);
			let columns = 0;
			for (let day = r.firstKey; day <= r.lastKey; day = addDays(day, 1)) {
				if (!isFolded(day, today)) columns++;
			}
			expect(r.count).toBe(columns);
			expect(r.rules).toBe(today);
		}
	});

	it("starts at the next business day when the earliest day is a folded closed day, and ends on the latest day when it has a column of its own", () => {
		// Sat Dec 5: 28 days back is Sat Nov 7 (folded into Mon Nov 9's column); 120 ahead is Sun Apr 4, still ahead, so its own.
		const r = ledgerRange(on("2026-12-05"));
		expect(r.min).toBe("2026-11-07");
		expect(r.firstKey).toBe("2026-11-09");
		expect(r.max).toBe("2027-04-04");
		expect(r.lastKey).toBe("2027-04-04");
	});

	it("holds a day inside it", () => {
		const r = ledgerRange(T);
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
		const r = ledgerRange(T);
		expect(columnIndex(r.firstKey, r)).toBe(0);
		expect(columnIndex(d("2026-11-06"), r)).toBe(1);
		expect(columnIndex(r.lastKey, r)).toBe(r.count - 1);
	});
});

describe("the five-column window", () => {
	const r = ledgerRange(T);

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
		expect(ledgerWindow(stepColumns(r.lastKey, -1, r.rules), r).focusAt).toBe(3);
		expect(ledgerWindow(stepColumns(r.lastKey, -2, r.rules), r).focusAt).toBe(2);
	});
});
