/**
 * The Sheet-versus-app comparison on the Addams household's export (made up): every number passes, and when one
 * number or one entry is changed, exactly the right rows fail.
 */
import { describe, expect, it } from "vitest";
import {
	compareExitCode,
	compareSheetToApp,
	formatCompareTable,
	parseIsoDate,
	parseSheetSnapshot,
	type CompareResult,
	type SheetSnapshot,
} from "@home-budget/core";
import { addamsSheetExport, demoNow } from "../src/index.ts";

const d = parseIsoDate;

/** The export as the script would read it from disk: JSON text, then the schema. */
const fromDisk = (exp: SheetSnapshot): SheetSnapshot => parseSheetSnapshot(JSON.parse(JSON.stringify(exp)));
const run = (exp: SheetSnapshot): CompareResult => compareSheetToApp(fromDisk(exp), demoNow);
const failing = (r: CompareResult): string[] => r.rows.filter((x) => x.status !== "PASS").map((x) => x.id);
const rowOf = (r: CompareResult, id: string) => {
	const found = r.rows.find((x) => x.id === id);
	if (found === undefined) throw new RangeError(`No row ${id}`);
	return found;
};

describe("the Addams export", () => {
	it("passes on every number, exits 0 and prints no warnings", () => {
		const result = run(addamsSheetExport());
		expect(failing(result)).toEqual([]);
		expect(result.warnings).toEqual([]);
		expect(compareExitCode(result)).toBe(0);
		expect(result.rows.length).toBe(17);
		expect(formatCompareTable(result)).toContain("17 of 17 numbers match.");
	});

	it("is the contract: the schema accepts it unchanged", () => {
		const exp = addamsSheetExport();
		expect(fromDisk(exp)).toEqual(exp);
	});

	it("compares at a later moment the same day", () => {
		const later = new Date(demoNow.getTime() + 3_600_000);
		expect(
			failing({ rows: compareSheetToApp(fromDisk(addamsSheetExport()), later).rows, warnings: [] }),
		).toEqual([]);
	});
});

describe("one Sheet number is off", () => {
	const exp = addamsSheetExport();

	it("checking today, by a cent", () => {
		const r = run({
			...exp,
			sheet: { ...exp.sheet, checkingTodayCents: (exp.sheet.checkingTodayCents ?? 0) + 1 },
		});
		expect(failing(r)).toEqual(["checking"]);
		expect(rowOf(r, "checking").diffCents).toBe(-1);
		expect(rowOf(r, "checking").behind.length).toBeGreaterThan(0);
		expect(compareExitCode(r)).toBe(1);
	});

	it("the scariest day's date", () => {
		const r = run({
			...exp,
			sheet: {
				...exp.sheet,
				scariestDay: { date: d("2026-12-10"), cents: exp.sheet.scariestDay?.cents ?? 0 },
			},
		});
		expect(failing(r)).toEqual(["scariest-date"]);
	});

	it("the scariest day's amount", () => {
		const low = exp.sheet.scariestDay;
		const r = run({
			...exp,
			sheet: {
				...exp.sheet,
				scariestDay: { date: low?.date ?? d("2026-12-03"), cents: (low?.cents ?? 0) - 5 },
			},
		});
		expect(failing(r)).toEqual(["scariest-amount"]);
		expect(rowOf(r, "scariest-amount").diffCents).toBe(5);
	});

	it("the verdict's tone and the days below zero", () => {
		const r = run({ ...exp, sheet: { ...exp.sheet, verdict: { tone: "tight", belowZeroDays: 1 } } });
		expect(failing(r)).toEqual(["verdict", "below-zero"]);
	});

	it("the next payday's date, pay and checks", () => {
		const pay = exp.sheet.nextPayday;
		const date = run({
			...exp,
			sheet: { ...exp.sheet, nextPayday: { date: d("2026-12-11"), cents: pay?.cents ?? 0, checks: 1 } },
		});
		expect(failing(date)).toEqual(["payday-date"]);
		const cents = run({
			...exp,
			sheet: {
				...exp.sheet,
				nextPayday: { date: pay?.date ?? d("2026-12-04"), cents: (pay?.cents ?? 0) + 100, checks: 2 },
			},
		});
		expect(failing(cents)).toEqual(["payday-amount", "payday-checks"]);
		const none = run({ ...exp, sheet: { ...exp.sheet, nextPayday: null } });
		expect(failing(none)).toEqual(["payday-date", "payday-amount", "payday-checks"]);
	});

	it("an envelope's left amount, and lists what was counted", () => {
		const envs = exp.sheet.envelopes.map((e) =>
			e.key === "groceries" ? { ...e, leftCents: (e.leftCents ?? 0) + 200 } : e,
		);
		const r = run({ ...exp, sheet: { ...exp.sheet, envelopes: envs } });
		expect(failing(r)).toEqual(["envelope-groceries"]);
		expect(rowOf(r, "envelope-groceries").diffCents).toBe(-200);
		expect(rowOf(r, "envelope-groceries").behind.join("\n")).toMatch(/Graveside Grocer/);
	});

	it("the needs-a-note count, listing the payments", () => {
		const r = run({
			...exp,
			sheet: {
				...exp.sheet,
				needsNote: { ...exp.sheet.needsNote, items: exp.sheet.needsNote.items.slice(1) },
			},
		});
		expect(failing(r)).toEqual(["needs-note-dashboard", "needs-note-partner"]);
		expect(rowOf(r, "needs-note-dashboard").behind.length).toBe(1);
	});

	it("the mortgage pot, lock, lock end and target", () => {
		const m = exp.sheet.mortgage;
		expect(failing(run({ ...exp, sheet: { ...exp.sheet, mortgage: { ...m, potCents: 1 } } }))).toEqual([
			"mortgage-pot",
		]);
		expect(failing(run({ ...exp, sheet: { ...exp.sheet, mortgage: { ...m, locked: !m.locked } } }))).toEqual([
			"mortgage-locked",
		]);
		expect(failing(run({ ...exp, sheet: { ...exp.sheet, mortgage: { ...m, lockedUntil: null } } }))).toEqual([
			"mortgage-until",
		]);
		expect(failing(run({ ...exp, sheet: { ...exp.sheet, mortgage: { ...m, escrowCents: 1 } } }))).toEqual([
			"mortgage-target",
		]);
	});
});

describe("one ledger entry is off", () => {
	const exp = addamsSheetExport();

	it("a bigger grocery charge shrinks the envelope, and so the reserve that checking holds back", () => {
		const entries = exp.ledger.entries.map((e) =>
			e.note === "Graveside Grocer"
				? {
						...e,
						amountCents: e.amountCents - 1_000,
						envelopeParts: e.envelopeParts.map((p) => ({ ...p, cents: p.cents + 1_000 })),
					}
				: e,
		);
		const r = run({ ...exp, ledger: { ...exp.ledger, entries } });
		expect(failing(r)).toEqual(["checking", "scariest-amount", "envelope-groceries"]);
		expect(rowOf(r, "envelope-groceries").diffCents).toBe(-1_000);
		expect(rowOf(r, "checking").diffCents).toBe(1_000);
	});

	it("a paycheck entry that is missing is still counted: its recurring item stands in", () => {
		const entries = exp.ledger.entries.filter((e) => e.note !== "Gomez's dividends");
		const r = run({ ...exp, ledger: { ...exp.ledger, entries } });
		expect(failing(r)).toEqual([]);
	});

	it("an extra planned bill the Sheet's numbers don't know about moves the balance rows", () => {
		const extra = {
			id: "Demo tab!99",
			date: d("2026-12-03"),
			amountCents: -50_000,
			note: "Surprise coffin",
			status: "charged" as const,
			source: "typed" as const,
			confirmed: false,
			amountChanged: false,
			owner: null,
			envelopeParts: [],
			mortgage: null,
		};
		const r = run({ ...exp, ledger: { ...exp.ledger, entries: [...exp.ledger.entries, extra] } });
		expect(failing(r)).toContain("checking");
		expect(rowOf(r, "checking").diffCents).toBe(-50_000);
		expect(rowOf(r, "checking").behind.join("\n")).toMatch(/Surprise coffin/);
	});

	it("a Venmo entry with a real note stops needing one", () => {
		const entries = exp.ledger.entries.map((e) =>
			e.note === "Venmo" ? { ...e, note: "Venmo - swim lessons" } : e,
		);
		const r = run({ ...exp, ledger: { ...exp.ledger, entries } });
		expect(failing(r)).toEqual(["needs-note-dashboard", "needs-note-partner"]);
	});

	it("the bank balance moves every balance row together", () => {
		const bank = {
			...exp.ledger.bank,
			checkingPostedCents: (exp.ledger.bank.checkingPostedCents ?? 0) - 700_000,
		};
		const r = run({ ...exp, ledger: { ...exp.ledger, bank } });
		expect(failing(r)).toEqual(["checking", "scariest-amount", "verdict", "below-zero"]);
	});
});
