import { describe, expect, it } from "vitest";
import { postedBalanceToday, recordBalanceOnDay, type AnchorEntry } from "../src/index.ts";
import { d } from "./ledger-fixture.ts";

const entry = (date: string, amountCents: number, extra: Partial<AnchorEntry> = {}): AnchorEntry => ({
	date: d(date),
	amountCents,
	status: "posted",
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

	it("adds a Posted bank line dated after the balance's day too, and never an unposted one", () => {
		// A bank file loaded after the balance was taken holds lines the balance cannot contain.
		const asOf = d("2026-12-02");
		const rows = [
			entry("2026-12-03", -2_000),
			entry("2026-12-03", -4_000, { status: "charged" }),
			entry("2026-12-03", -5_000, { status: "pending" }),
			entry("2026-12-03", -6_000, { status: "planned" }),
		];
		expect(postedBalanceToday(100_000, asOf, today, rows)).toBe(98_000);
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

	it("keeps both days right when a bank file lands after the balance: Dec 2 ends on the bank's number, Dec 3 on the next", () => {
		// The bank said $1,500.00 at 3:38pm Wed Dec 2. Dec 3: a bank line (posted, -$19.00) and three typed lines
		// (-$12.50, -$70.00, +$6.40). Whether those three are Planned or Posted, the days must not move.
		const asOf = d("2026-12-02");
		for (const typedStatus of ["planned", "posted"] as const) {
			const rows = [
				entry("2026-12-02", -2_300),
				entry("2026-12-02", -4_700),
				entry("2026-12-03", -1_900),
				entry("2026-12-03", -1_250, { status: typedStatus }),
				entry("2026-12-03", -7_000, { status: typedStatus }),
				entry("2026-12-03", 640, { status: typedStatus }),
				entry("2026-12-04", -1_100, { status: "charged" }),
				entry("2026-12-05", -350, { status: "planned" }),
			];
			const opening = postedBalanceToday(150_000, asOf, today, rows);
			const endOf = (day: string): number => recordBalanceOnDay(d(day), today, opening, rows);
			expect(endOf("2026-12-02")).toBe(150_000);
			expect(endOf("2026-12-03")).toBe(150_000 - 1_900 - 1_250 - 7_000 + 640);
			expect(endOf("2026-12-01")).toBe(150_000 + 2_300 + 4_700);
		}
	});
});
