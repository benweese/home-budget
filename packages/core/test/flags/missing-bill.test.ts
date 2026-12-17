import { beforeEach, describe, expect, it } from "vitest";
import {
	FLAG_LIMITS,
	billPaid,
	isWatchedBill,
	missingBillFlags,
	missingBillReason,
	missingBillSeverity,
	type FlagEntry,
	type FlagRecurring,
} from "../../src/index.ts";
import { TODAY, ago, bill, charge, d, input, resetIds } from "./support.ts";

beforeEach(resetIds);
const run = (recurring: FlagRecurring[], entries: FlagEntry[] = [], today = TODAY) =>
	missingBillFlags(input({ today, recurring, entries }), FLAG_LIMITS);

/** The electric bill falls on the 20th: Nov 20 is 13 days before Dec 3. */
const electric = bill("electric", "Electric (Fester's light bulbs)", 21350, { kind: "variable bill" });

describe("missing-bill (MR-243)", () => {
	it("flags a bill that should have landed more than five days ago with nothing standing for it", () => {
		const [flag] = run([electric]);
		expect(flag).toMatchObject({
			rule: "missing-bill",
			severity: "medium",
			amountCents: -21350,
			date: d("2026-11-20"),
			subject: { entryIds: [], recurringId: "electric" },
			facts: {
				rule: "missing-bill",
				recurringId: "electric",
				amountCents: 21350,
				dueDate: d("2026-11-20"),
				daysLate: 13,
			},
		});
		expect(flag?.reason).toBe(
			"Electric (Fester's light bulbs) (about $213.50) should have landed Fri, Nov 20 and hasn't shown up: it is 13 days late.",
		);
		expect(missingBillReason("Water", 7800, d("2026-12-02"), 1)).toContain("it is 1 day late");
		expect(missingBillReason(undefined, 7800, d("2026-12-02"), 2)).toContain("A bill (about");
	});

	it("does not take a transfer, a fund return or another item's payment for the bill", () => {
		const same = (over: Partial<FlagEntry>): FlagEntry =>
			charge("2026-11-21", 21350, "Hemlock Savings", over);
		expect(run([electric], [same({ movement: true })])).toHaveLength(1);
		expect(run([electric], [same({ fundReturn: true })])).toHaveLength(1);
		const other = same({ recurring: { itemId: "water", scheduled: d("2026-11-21") } });
		expect(run([electric], [other])).toHaveLength(1);
		// A plain charge for about the same money, at any store, still stands for it.
		expect(run([electric], [same({})])).toEqual([]);
	});

	it("waits five days: due 5 days ago is not news yet, 6 days ago is", () => {
		const due = (daysAgo: number): FlagRecurring =>
			bill("b", "Water", 7800, {
				schedule: {
					unit: "month",
					every: 1,
					day: Number(ago(daysAgo).slice(8)),
					start: d("2026-01-01"),
					shift: "none",
				},
			});
		expect(run([due(5)])).toEqual([]);
		expect(run([due(6)])).toHaveLength(1);
	});

	it("stops after 26 days: older than that is old news", () => {
		const due = (daysAgo: number): FlagRecurring =>
			bill("b", "Water", 7800, {
				// One-off: starts and ends on the day, so only that day can fall.
				schedule: {
					unit: "month",
					every: 12,
					day: Number(ago(daysAgo).slice(8)),
					start: ago(daysAgo),
					end: ago(daysAgo),
					shift: "none",
				},
			});
		expect(run([due(26)])).toHaveLength(1);
		expect(run([due(27)])).toEqual([]);
	});

	it("is satisfied by an entry that stands for that day of the item", () => {
		const link = charge("2026-11-20", 21350, "Whatever the bank calls it", {
			recurring: { itemId: "electric", scheduled: d("2026-11-20") },
			status: "posted",
		});
		expect(run([electric], [link])).toEqual([]);
		// A Charged one (the person typed it, the bank hasn't shown it) is still a charge that happened; a Planned one is only a plan.
		expect(run([electric], [{ ...link, status: "charged" }])).toEqual([]);
		expect(run([electric], [{ ...link, status: "planned" }])).toHaveLength(1);
		// Standing for another day of the item does not.
		expect(
			run(
				[electric],
				[
					{
						...link,
						recurring: { itemId: "electric", scheduled: d("2026-10-20") },
						amountCents: -999,
						note: "Other",
					},
				],
			),
		).toHaveLength(1);
	});

	it("is satisfied by a charge at a store with the item's name, any amount, from three days before the day", () => {
		const named = (date: string, cents = 30000): FlagEntry =>
			charge(date, cents, "Electric (Fester's light bulbs)");
		expect(run([electric], [named("2026-11-17")])).toEqual([]);
		resetIds();
		expect(run([electric], [named("2026-11-16")])).toHaveLength(1);
		resetIds();
		expect(run([electric], [named("2026-12-02", 31234)])).toEqual([]);
	});

	it("is satisfied by a charge within 15% of the bill's amount, and not by one just outside", () => {
		const near = (cents: number): FlagEntry => charge("2026-11-21", cents, "Some Utility Co");
		// 15% of $213.50 is $32.025: within is 245 or 21350 − 3202.
		expect(run([electric], [near(21350 + 3202)])).toEqual([]);
		resetIds();
		expect(run([electric], [near(21350 - 3202)])).toEqual([]);
		resetIds();
		expect(run([electric], [near(21350 + 3203)])).toHaveLength(1);
	});

	it("counts a charge exactly 15% off as the bill: a $200.00 bill and $230.00 or $170.00", () => {
		const rent = bill("rent", "Crypt Rent", 20000);
		const at = (cents: number): FlagEntry => charge("2026-11-21", cents, "Some Landlord Co");
		expect(run([rent], [at(23000)])).toEqual([]);
		resetIds();
		expect(run([rent], [at(17000)])).toEqual([]);
		resetIds();
		expect(run([rent], [at(23001)])).toHaveLength(1);
	});

	it("ignores money in, and an unrelated charge", () => {
		expect(
			run(
				[electric],
				[
					charge("2026-11-21", 500, "Gloom Coffee"),
					charge("2026-11-21", 21350, "Refund", { amountCents: 21350 }),
				],
			),
		).toHaveLength(1);
	});

	it("only watches money-out bills: not a paycheck, income, a transfer, the old set-aside, or one that varies", () => {
		const base: FlagRecurring = { ...electric };
		expect(isWatchedBill(base)).toBe(true);
		expect(isWatchedBill({ ...base, amountCents: 100 })).toBe(false);
		expect(isWatchedBill({ ...base, paycheck: "paycheck" })).toBe(false);
		expect(isWatchedBill({ ...base, setAside: true })).toBe(false);
		expect(isWatchedBill({ ...base, varies: true })).toBe(false);
		expect(isWatchedBill({ ...base, kind: "income" })).toBe(false);
		expect(isWatchedBill({ ...base, kind: "transfer" })).toBe(false);
		expect(isWatchedBill({ ...base, kind: "subscription" })).toBe(true);
		expect(run([{ ...base, varies: true }])).toEqual([]);
	});

	it("gives an item that has ended, or not started, no day to miss", () => {
		const ended = bill("b", "Water", 7800, {
			schedule: {
				unit: "month",
				every: 1,
				day: 20,
				start: d("2026-01-01"),
				end: d("2026-10-31"),
				shift: "none",
			},
		});
		expect(run([ended])).toEqual([]);
		const later = bill("b", "Water", 7800, {
			schedule: { unit: "month", every: 1, day: 20, start: d("2026-12-01"), shift: "none" },
		});
		expect(run([later])).toEqual([]);
	});

	it("keeps only the latest missed day of an item, and shifts a day that falls on a closed bank day", () => {
		const weeklyBill = bill("w", "Moat service", 4500, {
			schedule: { unit: "week", every: 1, weekday: 1, start: d("2026-09-07"), shift: "none" },
		});
		const flags = run([weeklyBill]);
		expect(flags).toHaveLength(1);
		// Mondays: Nov 30 is 3 days ago (inside the grace), so the latest missed one is Nov 23.
		expect(flags[0]?.facts).toMatchObject({ dueDate: d("2026-11-23"), daysLate: 10 });
		const sunday = bill("s", "Crypt rent", 90000, {
			schedule: { unit: "month", every: 1, day: 22, start: d("2026-01-01"), shift: "after" },
		});
		// Sun Nov 22 shifts to Mon Nov 23.
		expect(run([sunday]).at(0)?.facts).toMatchObject({ dueDate: d("2026-11-23") });
	});

	it("grades the size: $300.00 or more is high", () => {
		expect(missingBillSeverity(29999, FLAG_LIMITS)).toBe("medium");
		expect(missingBillSeverity(30000, FLAG_LIMITS)).toBe("high");
	});

	it("matches by schedule day across a clock change", () => {
		const item = bill("b", "Water", 7800, {
			schedule: { unit: "month", every: 1, day: 1, start: d("2026-01-01"), shift: "none" },
		});
		expect(run([item], [], d("2026-11-09"))).toHaveLength(1);
		expect(
			billPaid(
				item,
				{ scheduled: d("2026-11-01"), actual: d("2026-11-01") },
				[charge("2026-11-01", 7800, "Water")],
				FLAG_LIMITS,
			),
		).toBe(true);
	});
});

describe("missing-bill with a longer-named item (the most specific wins)", () => {
	const plain = bill("plain", "Gargoyle", 999, { kind: "subscription" });
	const plus = bill("plus", "Gargoyle Plus", 1999, { kind: "subscription" });
	const paidPlus = [charge(ago(14), 1_500, "Gargoyle Plus")];

	it("does not let a Plus charge pay the plain bill, so the plain bill is missing", () => {
		const flags = run([plain, plus], paidPlus).map((f) => f.subject.recurringId);
		expect(flags).toContain("plain");
		expect(flags).not.toContain("plus");
	});

	it("does not let a Plus charge pay the plain bill by amount either", () => {
		const near = [charge(ago(14), 999, "Gargoyle Plus")];
		expect(run([plain, plus], near).map((f) => f.subject.recurringId)).toContain("plain");
	});

	it("does not call two bills paid by one charge that fits both equally", () => {
		const kids = bill("kids", "Gargoyle Kids", 1999, { kind: "subscription" });
		const ids = run([plus, kids], [charge(ago(14), 1_500, "Gargoyle")]).map((f) => f.subject.recurringId);
		expect(ids).toEqual(expect.arrayContaining(["plus", "kids"]));
	});
});
