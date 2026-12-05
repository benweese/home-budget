import { describe, expect, it } from "vitest";
import { postedBalanceToday, recordBalanceOnDay, type AnchorEntry } from "../src/index.ts";
import { d } from "./ledger-fixture.ts";

const entry = (date: string, amountCents: number, extra: Partial<AnchorEntry> = {}): AnchorEntry => ({
	date: d(date),
	amountCents,
	status: "posted",
	source: "typed",
	confirmed: false,
	...extra,
});

describe("which day the bank's balance belongs to", () => {
	const today = d("2026-12-05");

	it("is the balance as it is when it is fresh (as of today, later, or no day given)", () => {
		const posted = [entry("2026-12-04", -2_000)];
		expect(postedBalanceToday(100_000, today, today, posted)).toBe(100_000);
		expect(postedBalanceToday(100_000, d("2026-12-06"), today, posted)).toBe(100_000);
		expect(postedBalanceToday(100_000, undefined, today, posted)).toBe(100_000);
	});

	it("brings an older balance forward by the hand-posted entries after its day, up to today", () => {
		const asOf = d("2026-12-02");
		const posted = [
			entry("2026-12-01", -1_000), // before the as-of day: already in the balance
			entry("2026-12-02", -700), // on the as-of day: in the balance
			entry("2026-12-03", -2_000),
			entry("2026-12-05", -500), // today: counts
			entry("2026-12-06", -9_000), // after today: not in anything yet
		];
		expect(postedBalanceToday(100_000, asOf, today, posted)).toBe(100_000 - 2_000 - 500);
	});

	it("never adds what the bank already holds: a bank entry, a confirmed one, or one that has not posted", () => {
		const asOf = d("2026-12-02");
		const rows = [
			entry("2026-12-03", -2_000, { source: "bank" }),
			entry("2026-12-03", -3_000, { confirmed: true }),
			entry("2026-12-03", -4_000, { status: "charged" }),
			entry("2026-12-03", -5_000, { status: "pending" }),
			entry("2026-12-03", -6_000, { status: "planned" }),
		];
		expect(postedBalanceToday(100_000, asOf, today, rows)).toBe(100_000);
	});

	it("refuses a balance that is not whole cents", () => {
		expect(() => postedBalanceToday(10.5, today, today, [])).toThrow(RangeError);
		expect(() => postedBalanceToday(100, d("2026-12-01"), today, [entry("2026-12-02", 0.5)])).toThrow(
			RangeError,
		);
	});

	it("puts the balance on its own day: the days before and after chain from it", () => {
		// The bank said $1,000.00 at the end of Wed Dec 2. Fri Dec 4 has a hand-posted -$20.00; Thu Dec 3 has nothing.
		// Today is Sat Dec 5.
		const asOf = d("2026-12-02");
		const rows = [entry("2026-12-01", -1_000), entry("2026-12-02", -700), entry("2026-12-04", -2_000)];
		const opening = postedBalanceToday(100_000, asOf, today, rows);
		expect(opening).toBe(98_000);
		const endOf = (day: string): number => recordBalanceOnDay(d(day), today, opening, rows);
		expect(endOf("2026-12-01")).toBe(100_700); // the balance, less what Dec 2 spent
		expect(endOf("2026-12-02")).toBe(100_000); // the bank's own number, on its own day
		expect(endOf("2026-12-03")).toBe(100_000);
		expect(endOf("2026-12-04")).toBe(98_000);
		expect(endOf("2026-12-05")).toBe(98_000);
		// Without the bring-forward the balance sits on today and every day is off by what posted since.
		expect(recordBalanceOnDay(d("2026-12-02"), today, 100_000, rows)).toBe(102_000);
	});
});
