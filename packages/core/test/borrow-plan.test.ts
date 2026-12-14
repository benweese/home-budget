import { describe, expect, it } from "vitest";
import {
	BORROW_NOTE,
	borrowAnswerText,
	borrowEntryOf,
	borrowFormCheck,
	borrowHeadline,
	borrowRows,
	latestBorrowDate,
	parseIsoDate,
	planBorrow,
	type BorrowPlan,
	type ForecastEntry,
	type ForecastInput,
	type ForecastRecurring,
} from "../src/index.ts";

const d = parseIsoDate;
const today = d("2026-12-05");
const CUSHION = 20_000;

const monthlyOn = (day: number): ForecastRecurring["schedule"] => ({
	unit: "month",
	every: 1,
	day,
	start: d("2026-01-01"),
	shift: "before",
});
const pay = (id: string, day: number): ForecastRecurring => ({
	id,
	name: `Paycheck ${id}`,
	amountCents: 300_000,
	schedule: monthlyOn(day),
	paycheck: "mortgage paycheck",
});
const setAside = (id: string, date: string, cents: number): ForecastEntry => ({
	id,
	date: d(date),
	amountCents: -cents,
	status: "posted",
	note: "Mortgage to trust",
	parts: [],
	mortgage: "set-aside",
});

/** The Addams month, today Dec 5: $1,450.00 Escrow, paychecks Dec 4 (its $725.00 set-aside is in the trust) and Dec 18. */
const ledger = (over: Partial<Omit<ForecastInput, "today">> = {}): Omit<ForecastInput, "today"> => ({
	openingCents: 500_000,
	entries: [setAside("aside-1", "2026-12-04", 72_500)],
	recurring: [pay("a", 4), pay("b", 18)],
	envelopes: [],
	moves: [],
	mortgageMonthly: [{ from: d("2026-01-01"), cents: 145_000 }],
	...over,
});

const plan = (
	cents: number,
	date: string,
	input: Omit<ForecastInput, "today"> = ledger(),
	now = today,
): BorrowPlan => planBorrow(input, now, CUSHION, { date: d(date), cents });

describe("planBorrow (MR-285)", () => {
	it("$150.00 on Dec 5: the pot, the refill on Dec 18 and the spend room", () => {
		const p = plan(15_000, "2026-12-05");
		expect(p).toMatchObject({
			status: "ok",
			potNowCents: 72_500,
			potBeforeCents: 72_500,
			potAfterCents: 57_500,
			refillTotalCents: 15_000,
			shortCents: 0,
			locked: false,
		});
		expect(p.refills).toEqual([
			{ date: d("2026-12-18"), beforeCents: 72_500, afterCents: 87_500, extraCents: 15_000 },
		]);
		expect(p.issues).toEqual([]);
		// The borrow puts $150.00 in checking now; Dec 18 takes it back, after today's horizon (Dec 15): $150.00 more room.
		expect(p.spendRoomAfterCents - p.spendRoomBeforeCents).toBe(15_000);
	});

	it("spreads the extra over two paychecks left in the month, the odd cent to the earliest", () => {
		const input = ledger({ recurring: [pay("a", 4), pay("b", 18), pay("c", 28)] });
		const p = plan(15_001, "2026-12-05", input);
		expect(p.refills.map((r) => r.extraCents)).toEqual([7_501, 7_500]);
		expect(p.refillTotalCents).toBe(15_001);
	});

	it("the refill goes on the paycheck that is left, whichever day it is", () => {
		const input = ledger({ recurring: [pay("a", 4), pay("b", 10)] });
		const p = plan(15_000, "2026-12-05", input);
		expect(p.refills.map((r) => r.date)).toEqual([d("2026-12-10")]);
		expect(p.refills.map((r) => r.extraCents)).toEqual([15_000]);
	});

	it("blocks a borrow bigger than the pot that day", () => {
		const p = plan(72_501, "2026-12-05");
		expect(p.status).toBe("blocked");
		expect(p.issues.map((i) => i.code)).toContain("pot-too-small");
		expect(p.issues.at(0)?.text).toBe("The pot only has $725.00 on Sat, Dec 5.");
		// Exactly the pot is fine.
		expect(plan(72_500, "2026-12-05").status).toBe("ok");
	});

	it("blocks a borrow in the lock window with no paycheck left to put it back", () => {
		const late = ledger({
			entries: [setAside("aside-1", "2026-12-04", 72_500), setAside("aside-2", "2026-12-18", 72_500)],
		});
		const p = plan(15_000, "2026-12-20", late, d("2026-12-19"));
		expect(p.locked).toBe(true);
		expect(p.status).toBe("blocked");
		expect(p.issues.map((i) => i.code)).toEqual(["locked"]);
		expect(p.shortCents).toBe(15_000);
	});

	it("notes, but allows, a lock-window day the paychecks still to come fill", () => {
		// Dec 20 is locked, but the Dec 18 paycheck still has no set-aside entry: its transfer grows (the pot is the month's).
		const p = plan(15_000, "2026-12-20");
		expect(p.locked).toBe(true);
		expect(p.status).toBe("ok");
		expect(p.issues.map((i) => [i.code, i.severity])).toEqual([["lock-note", "note"]]);
		expect(p.lockedUntil).toBeDefined();
	});

	it("warns when the Escrow isn't set: nothing puts it back", () => {
		const p = plan(15_000, "2026-12-05", ledger({ mortgageMonthly: [] }));
		expect(p.status).toBe("warn");
		expect(p.issues.map((i) => i.code)).toEqual(["not-refilled"]);
		expect(p.issues.at(0)?.text).toBe("The Escrow isn't set, so nothing puts this back.");
		expect(p.refills).toEqual([]);
		expect(p.shortCents).toBe(15_000);
	});

	it("warns with the amount left when the month's paychecks can't cover it all", () => {
		// The Escrow is already met: a borrow of $150.00 is put back by the paycheck only up to what the month needs.
		const input = ledger({ mortgageMonthly: [{ from: d("2026-01-01"), cents: 72_500 }] });
		const p = plan(15_000, "2026-12-05", input);
		expect(p.status).toBe("ok");
		expect(p.refillTotalCents).toBe(15_000);
	});

	it("refuses an amount of $0 or less and a day outside the forecast, changing nothing", () => {
		for (const cents of [0, -1]) {
			const p = plan(cents, "2026-12-05");
			expect(p.status).toBe("blocked");
			expect(p.issues.map((i) => i.code)).toEqual(["amount"]);
			expect(p.potAfterCents).toBe(p.potNowCents);
		}
		expect(plan(1.5, "2026-12-05").issues.map((i) => i.code)).toEqual(["amount"]);
		expect(plan(100_000_001, "2026-12-05").issues.map((i) => i.code)).toEqual(["amount"]);
		expect(plan(100_000_000, "2026-12-05").issues.map((i) => i.code)).not.toContain("amount");
		expect(plan(100, "2026-12-04").issues.map((i) => i.code)).toEqual(["date"]);
		expect(plan(100, "2026-12-05").issues.map((i) => i.code)).not.toContain("date");
		const latest = latestBorrowDate(today);
		expect(plan(100, latest).issues.map((i) => i.code)).not.toContain("date");
		expect(plan(100, "2027-03-01").issues.map((i) => i.code)).toEqual(["date"]);
	});

	it("never changes the input", () => {
		const input = ledger();
		const copy = structuredClone(input);
		plan(15_000, "2026-12-05", input);
		expect(input).toEqual(copy);
	});
});

describe("planBorrow: the spend room", () => {
	it("is the lowest balance through the horizon less the cushion, the horizon day included", () => {
		// Opening $5,000.00; a $4,000.00 bill on Dec 15 (the horizon) is the low point: $1,000.00 − $200.00 cushion.
		const bill: ForecastRecurring = {
			id: "bill",
			name: "Big bill",
			amountCents: -400_000,
			schedule: monthlyOn(15),
		};
		const input = ledger({ recurring: [pay("a", 4), pay("b", 28), bill] });
		const p = plan(15_000, "2026-12-05", input);
		expect(p.spendRoomBeforeCents).toBe(80_000);
		expect(p.spendRoomAfterCents).toBe(95_000);
	});
	it("is never below $0", () => {
		const p = plan(15_000, "2026-12-05", ledger({ openingCents: 10_000 }));
		expect(p.spendRoomBeforeCents).toBe(0);
	});
});

describe("latestBorrowDate", () => {
	it("is the end of the last whole month the forecast covers", () => {
		// Dec 5 + 89 days = Mar 4: February is the last whole month.
		expect(latestBorrowDate(d("2026-12-05"))).toBe("2027-02-28");
		// Dec 3 + 89 = Mar 2.
		expect(latestBorrowDate(d("2026-12-03"))).toBe("2027-02-28");
		// A forecast that ends on a month's last day covers that month whole: Jan 1 + 89 = Mar 31.
		expect(latestBorrowDate(d("2027-01-01"))).toBe("2027-03-31");
	});
});

describe("borrowFormCheck", () => {
	it("a good form is the request", () => {
		expect(borrowFormCheck(today, { amountText: "$150", dateText: "2026-12-10" })).toEqual({
			ok: true,
			request: { date: d("2026-12-10"), cents: 15_000 },
		});
	});
	it("takes today", () => {
		expect(borrowFormCheck(today, { amountText: "5", dateText: "2026-12-05" }).ok).toBe(true);
	});
	it("says what is wrong on each field and which to fix first", () => {
		const both = borrowFormCheck(today, { amountText: "abc", dateText: "" });
		expect(both).toMatchObject({ ok: false, first: "amount" });
		const day = borrowFormCheck(today, { amountText: "5", dateText: "2026-12-04" });
		expect(day).toEqual({
			ok: false,
			errors: { date: "Pick a day from today to Sun, Feb 28." },
			first: "date",
		});
		expect(borrowFormCheck(today, { amountText: "0", dateText: "2026-12-05" })).toMatchObject({
			ok: false,
			errors: { amount: "Enter an amount more than $0." },
		});
		expect(borrowFormCheck(today, { amountText: "1000000.01", dateText: "2026-12-05" })).toMatchObject({
			ok: false,
			errors: { amount: "That amount is too large." },
		});
		expect(borrowFormCheck(today, { amountText: "1000000", dateText: "2027-02-28" }).ok).toBe(true);
		expect(borrowFormCheck(today, { amountText: "5", dateText: "2027-03-01" }).ok).toBe(false);
	});
});

describe("borrowEntryOf and the words", () => {
	it("is a planned money-in borrow entry", () => {
		expect(borrowEntryOf({ date: d("2026-12-05"), cents: 15_000 }, "x")).toEqual({
			id: "x",
			date: "2026-12-05",
			amountCents: 15_000,
			status: "planned",
			note: BORROW_NOTE,
			parts: [],
			mortgage: "borrow",
		});
	});
	it("answers in plain sentences with every figure from the plan, and says nothing was saved", () => {
		expect(borrowAnswerText(plan(15_000, "2026-12-05")).split("\n")).toEqual([
			"Yes: borrowing $150.00 on Sat, Dec 5 works.",
			"The pot goes from $725.00 to $575.00 on Sat, Dec 5.",
			"Each paycheck still to come puts back: $150.00 more on Fri, Dec 18.",
			expect.stringMatching(/^Can I spend today: up to \$[\d,.]+ now, \$[\d,.]+ after\.$/),
			"Nothing was saved.",
		]);
		expect(borrowAnswerText(plan(72_501, "2026-12-05")).split("\n")).toEqual([
			"No: borrowing $725.01 on Sat, Dec 5 isn't allowed.",
			"The pot only has $725.00 on Sat, Dec 5.",
			"Nothing was saved.",
		]);
		expect(borrowAnswerText(plan(15_000, "2026-12-05", ledger({ mortgageMonthly: [] }))).split("\n")[0]).toBe(
			"Careful: borrowing $150.00 on Sat, Dec 5 leaves the mortgage short.",
		);
	});
});

/** The plan with no lock end (a lock window the paydays don't bound). */
const withoutEnd = (p: BorrowPlan): BorrowPlan => {
	const { lockedUntil, ...rest } = p;
	return lockedUntil === undefined ? p : rest;
};

describe("borrowRows and borrowHeadline", () => {
	it("a good plan previews the pot, each refill, the lock window and the spend room", () => {
		const rows = borrowRows(plan(15_000, "2026-12-10"));
		expect(rows.slice(0, 4)).toEqual([
			{ term: "Pot now", text: "$725.00" },
			{ term: "Pot on Thu, Dec 10", text: "$725.00 now, $575.00 after the borrow" },
			{
				term: "Paycheck Fri, Dec 18",
				text: "$150.00 more to the trust ($725.00 becomes $875.00)",
			},
			{ term: "Lock window", text: "Not in it" },
		]);
		expect(rows.at(-1)?.term).toBe("Can I spend today");
	});
	it("says so when nothing puts it back, and when it is in the lock window", () => {
		const none = borrowRows(plan(15_000, "2026-12-05", ledger({ mortgageMonthly: [] })));
		expect(none.map((r) => r.term)).toContain("Put back");
		expect(none.at(2)).toEqual({ term: "Put back", text: "Nothing: no paycheck puts it back" });
		expect(none.map((r) => r.term)).toContain("Not put back this month");
		const late = borrowRows(plan(15_000, "2026-12-20"));
		expect(late.find((r) => r.term === "Lock window")?.text).toMatch(/^In it/);
		const noEnd = withoutEnd(plan(15_000, "2026-12-20"));
		expect(borrowRows(noEnd).find((r) => r.term === "Lock window")?.text).toBe("In it");
	});
	it("a blocked plan has no rows", () => {
		expect(borrowRows(plan(72_501, "2026-12-05"))).toEqual([]);
	});
	it("the headline follows the status", () => {
		expect(borrowHeadline(plan(15_000, "2026-12-05"))).toBe("Yes: borrowing $150.00 on Sat, Dec 5 works.");
		expect(borrowHeadline(plan(72_501, "2026-12-05"))).toBe(
			"No: borrowing $725.01 on Sat, Dec 5 isn't allowed.",
		);
		expect(borrowHeadline(plan(15_000, "2026-12-05", ledger({ mortgageMonthly: [] })))).toBe(
			"Careful: borrowing $150.00 on Sat, Dec 5 leaves the mortgage short.",
		);
	});
});
