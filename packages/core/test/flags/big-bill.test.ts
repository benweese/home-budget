import { beforeEach, describe, expect, it } from "vitest";
import {
	FLAG_LIMITS,
	bigBillFlags,
	bigBillReason,
	bigBillSeverity,
	computeFlags,
	flagForViewer,
	isBigBillItem,
	perPaycheckCents,
	type FlagEntry,
	type FlagRecurring,
} from "../../src/index.ts";
import { flagSchema } from "../../src/flags/wire.ts";
import { ago, bill, charge, d, input, resetIds } from "./support.ts";

beforeEach(resetIds);

/** A yearly bill that falls on `day` of `month` (the schedule starts a year before the household's day). */
const yearly = (
	month: number,
	day: number,
	cents: number,
	over: Partial<FlagRecurring> = {},
): FlagRecurring =>
	bill("plates", "Hearse registration", cents, {
		schedule: {
			unit: "year",
			every: 1,
			day,
			start: d(`2025-${String(month).padStart(2, "0")}-01`),
			shift: "none",
		},
		...over,
	});

/** A paycheck every other Friday (Dec 4 2026 is a Friday): Dec 4, Dec 18, Jan 1, Jan 15, ... */
const pay = (over: Partial<FlagRecurring> = {}): FlagRecurring => ({
	id: "pay",
	name: "Paycheck",
	amountCents: 200_000,
	schedule: { unit: "week", every: 2, weekday: 5, start: d("2026-01-02"), shift: "none" },
	paycheck: "paycheck",
	kind: "income",
	...over,
});

const run = (recurring: FlagRecurring[], entries: FlagEntry[] = []) =>
	bigBillFlags(input({ recurring, entries }), FLAG_LIMITS);

describe("big-bill warnings (MR-380)", () => {
	it("warns 'in 90 days' (low) with what to set aside per paycheck, from 31 to 90 days out", () => {
		// Feb 15 2027 is 74 days after Thu Dec 3 2026. Paychecks before it: Dec 4, 18, Jan 1, 15, 29, Feb 12 = 6.
		const flags = run([yearly(2, 15, 60_000), pay()]);
		expect(flags).toHaveLength(1);
		const [flag] = flags;
		expect(flag).toMatchObject({
			rule: "big-bill",
			severity: "low",
			amountCents: -60_000,
			date: d("2027-02-15"),
			name: "Hearse registration",
			subject: { entryIds: [], recurringId: "plates" },
			facts: {
				rule: "big-bill",
				recurringId: "plates",
				amountCents: 60_000,
				dueDate: d("2027-02-15"),
				daysAway: 74,
				stage: 90,
				estimate: false,
				paychecksLeft: 6,
				perPaycheckCents: 10_000,
			},
		});
		expect(flag?.title).toBe("A big bill is coming");
		expect(flag?.chip).toBe("Flag: big bill coming");
		expect(flag?.reason).toBe(
			"Hearse registration ($600.00) is due Mon, Feb 15, in 74 days: set aside $100.00 a paycheck (6 paychecks before then).",
		);
		expect(flag?.id).toMatch(/^flag-big-bill-[0-9a-z]{11}$/);
	});

	it("warns again at 30 days (medium), as a new flag with its own id", () => {
		// Dec 28 is 25 days out. Paychecks: Dec 4, Dec 18 = 2 (Jan 1 is after the bill).
		const near = run([yearly(12, 28, 60_000), pay()]);
		expect(near).toHaveLength(1);
		expect(near[0]).toMatchObject({
			severity: "medium",
			facts: { stage: 30, daysAway: 25, paychecksLeft: 2, perPaycheckCents: 30_000 },
		});
		const far = run([yearly(2, 15, 60_000), pay()]);
		expect(near[0]?.id).not.toBe(far[0]?.id);
		// The same occurrence at the same stage keeps its id day to day.
		const later = bigBillFlags(
			input({ today: d("2026-12-04"), recurring: [yearly(12, 28, 60_000), pay()] }),
			FLAG_LIMITS,
		);
		expect(later[0]?.id).toBe(near[0]?.id);
	});

	it("gives the 90-day and the 30-day warning for the same time of one bill different ids", () => {
		const at = (day: string) =>
			bigBillFlags(input({ today: d(day), recurring: [yearly(2, 15, 60_000)] }), FLAG_LIMITS)[0];
		const far = at("2026-11-20");
		const near = at("2027-01-20");
		expect(far?.facts).toMatchObject({ stage: 90 });
		expect(near?.facts).toMatchObject({ stage: 30 });
		expect(far?.id).not.toBe(near?.id);
		// A day later in the same stage keeps the id (an answer sticks).
		expect(at("2026-11-21")?.id).toBe(far?.id);
	});

	it("does not count an income item with no money in it as a paycheck", () => {
		const empty = pay({ id: "zero", name: "Nothing", amountCents: 0 });
		const [flag] = run([yearly(12, 28, 60_000), pay(), empty]);
		expect(flag?.facts).toMatchObject({ paychecksLeft: 2 });
	});

	it("counts a paycheck that lands today, for a bill due tomorrow, and none for a bill due today", () => {
		const thursdays = pay({
			schedule: { unit: "week", every: 1, weekday: 4, start: d("2026-01-01"), shift: "none" },
		});
		expect(run([yearly(12, 4, 60_000), thursdays])[0]?.facts).toMatchObject({
			daysAway: 1,
			paychecksLeft: 1,
		});
		expect(run([yearly(12, 3, 60_000), thursdays])[0]?.facts).toMatchObject({
			daysAway: 0,
			paychecksLeft: 0,
		});
	});

	it("leaves out a bill marked as income, even with money going out", () => {
		expect(run([yearly(2, 15, 60_000, { kind: "income" })])).toHaveLength(0);
	});

	it("puts a shifted bill on the bank's day", () => {
		// Sat Feb 13 2027 is the scheduled day; "after" skips Mon Feb 15 (a bank holiday) to Tue Feb 16.
		const item = yearly(2, 13, 60_000, {
			schedule: { unit: "year", every: 1, day: 13, start: d("2025-02-01"), shift: "after" },
		});
		const [flag] = run([item]);
		expect(flag?.date).toBe(d("2027-02-16"));
		expect(flag?.facts).toMatchObject({ dueDate: "2027-02-16", daysAway: 75 });
	});

	it("skips a variable bill whose last posted amount is under $150.00, whatever its own amount", () => {
		expect(run([yearly(2, 15, 60_000, { kind: "variable bill", lastActualCents: -5_000 })])).toHaveLength(0);
	});

	it("makes a flag the wire schema accepts, for both stages and an estimate", () => {
		for (const day of ["2026-12-03", "2027-01-20"]) {
			const raw = bigBillFlags(
				input({ today: d(day), recurring: [yearly(2, 15, 60_000, { varies: true }), pay()] }),
				FLAG_LIMITS,
			);
			expect(raw).toHaveLength(1);
			for (const flag of raw) expect(flagSchema.safeParse(flagForViewer(flag, "gomez")).success).toBe(true);
		}
	});

	it("draws the stage lines at exactly 90, 31, 30 and 0 days", () => {
		const at = (days: number) =>
			bigBillFlags(
				input({
					recurring: [yearly(Number(ago(-days).slice(5, 7)), Number(ago(-days).slice(8, 10)), 60_000)],
				}),
				FLAG_LIMITS,
			)[0]?.facts;
		expect(at(91)).toBeUndefined();
		expect(at(90)).toMatchObject({ stage: 90, daysAway: 90 });
		expect(at(31)).toMatchObject({ stage: 90, daysAway: 31 });
		expect(at(30)).toMatchObject({ stage: 30, daysAway: 30 });
		expect(at(0)).toMatchObject({ stage: 30, daysAway: 0 });
	});

	it("is quiet for a bill under $150.00, and warns at exactly $150.00", () => {
		expect(run([yearly(2, 15, 14_999)])).toHaveLength(0);
		expect(run([yearly(2, 15, 15_000)])).toHaveLength(1);
	});

	it("reads a monthly or weekly bill as no big bill, but every 12 months or more as one", () => {
		const monthly = bill("rent", "Crypt rent", 90_000, {
			schedule: { unit: "month", every: 1, day: 15, start: d("2026-01-01"), shift: "none" },
		});
		expect(run([monthly])).toHaveLength(0);
		const every11 = bill("x", "Eleven", 90_000, {
			schedule: { unit: "month", every: 11, day: 15, start: d("2026-02-01"), shift: "none" },
		});
		expect(isBigBillItem(every11)).toBe(false);
		const every12 = bill("y", "Twelve", 90_000, {
			schedule: { unit: "month", every: 12, day: 15, start: d("2026-02-01"), shift: "none" },
		});
		expect(isBigBillItem(every12)).toBe(true);
		const everyTwoYears = yearly(2, 15, 90_000, {
			schedule: { unit: "year", every: 2, day: 15, start: d("2025-02-01"), shift: "none" },
		});
		expect(run([everyTwoYears])).toHaveLength(1);
	});

	it("leaves out income, paychecks, transfers, the old set-aside, and an ended or not yet started item", () => {
		expect(run([yearly(2, 15, 60_000, { amountCents: 60_000, kind: "income" })])).toHaveLength(0);
		expect(run([yearly(2, 15, 60_000, { kind: "transfer" })])).toHaveLength(0);
		expect(run([yearly(2, 15, 60_000, { setAside: true })])).toHaveLength(0);
		expect(run([yearly(2, 15, 60_000, { amountCents: 60_000, paycheck: "paycheck" })])).toHaveLength(0);
		const base = yearly(2, 15, 60_000);
		expect(run([{ ...base, schedule: { ...base.schedule, end: d("2026-12-31") } }])).toHaveLength(0);
		expect(run([{ ...base, schedule: { ...base.schedule, start: d("2027-03-01") } }])).toHaveLength(0);
	});

	it("labels a variable bill an estimate and uses what the bank last posted", () => {
		const item = yearly(2, 15, 60_000, { kind: "variable bill", lastActualCents: -72_500 });
		const [flag] = run([item, pay()]);
		expect(flag).toMatchObject({
			amountCents: -72_500,
			facts: { estimate: true, amountCents: 72_500, perPaycheckCents: 12_084 },
		});
		expect(flag?.reason).toContain("about $725.00, an estimate from the last one");
		// With nothing posted yet, the item's own amount is the estimate.
		const [bare] = run([yearly(2, 15, 60_000, { kind: "variable bill" }), pay()]);
		expect(bare).toMatchObject({ facts: { estimate: true, amountCents: 60_000 } });
		// An item marked as varying is an estimate too.
		const [varies] = run([yearly(2, 15, 60_000, { varies: true }), pay()]);
		expect(varies?.facts).toMatchObject({ estimate: true });
	});

	it("rounds the per-paycheck figure UP to the cent, so the bill is always covered", () => {
		expect(perPaycheckCents(10_000, 3)).toBe(3_334);
		expect(perPaycheckCents(10_000, 4)).toBe(2_500);
		expect(perPaycheckCents(10_001, 4)).toBe(2_501);
		expect(perPaycheckCents(10_000, 1)).toBe(10_000);
	});

	it("with no paycheck before the bill, says to set the whole amount aside", () => {
		const [flag] = run([yearly(2, 15, 60_000)]);
		expect(flag?.facts).toMatchObject({ paychecksLeft: 0, perPaycheckCents: 60_000 });
		expect(flag?.reason).toBe(
			"Hearse registration ($600.00) is due Mon, Feb 15, in 74 days: no paycheck lands before then, so set the whole $600.00 aside now.",
		);
		// A paycheck ON the bill's day does not come in time.
		const dayOf = pay({
			schedule: { unit: "month", every: 1, day: 15, start: d("2027-02-01"), shift: "none" },
		});
		expect(run([yearly(2, 15, 60_000), dayOf])[0]?.facts).toMatchObject({ paychecksLeft: 0 });
	});

	it("counts every paycheck of the household, a mortgage paycheck too, and no income that is not a paycheck", () => {
		const second = pay({ id: "pay2", name: "Second paycheck", paycheck: "mortgage paycheck" });
		const bonus: FlagRecurring = {
			id: "bonus",
			name: "Bonus",
			amountCents: 50_000,
			schedule: pay().schedule,
			kind: "income",
		};
		const [flag] = run([yearly(12, 28, 60_000), pay(), second, bonus]);
		expect(flag?.facts).toMatchObject({ paychecksLeft: 4, perPaycheckCents: 15_000 });
	});

	it("says today and tomorrow in words, and 1 paycheck in the singular", () => {
		expect(bigBillReason("Plates", 60_000, d("2026-12-03"), 0, false, 1, 60_000)).toBe(
			"Plates ($600.00) is due Thu, Dec 3, today: set aside $600.00 a paycheck (1 paycheck before then).",
		);
		expect(bigBillReason(undefined, 60_000, d("2026-12-04"), 1, false, 0, 60_000)).toContain(
			"A big bill ($600.00) is due Fri, Dec 4, tomorrow",
		);
	});

	it("stops once a charge for that time has posted", () => {
		const base = yearly(12, 28, 60_000);
		const early = charge("2026-12-02", 60_000, "Hearse registration", {
			recurring: { itemId: "plates", scheduled: d("2026-12-28") },
		});
		expect(run([base], [early])).toHaveLength(0);
		// A plan is not a payment.
		const plan: FlagEntry = { ...early, status: "planned" };
		expect(run([base], [plan])).toHaveLength(1);
	});

	it("rates 90 days low and 30 days medium, never high", () => {
		expect(bigBillSeverity(90)).toBe("low");
		expect(bigBillSeverity(31)).toBe("low");
		expect(bigBillSeverity(30)).toBe("medium");
		expect(bigBillSeverity(0)).toBe("medium");
	});

	it("is one flag per item and shows its name to everyone (a recurring item holds no private owner)", () => {
		const raw = computeFlags(input({ recurring: [yearly(2, 15, 60_000), pay()] })).filter(
			(f) => f.rule === "big-bill",
		);
		expect(raw).toHaveLength(1);
		const [only] = raw;
		if (only === undefined) throw new Error("no big-bill flag");
		const seen = flagForViewer(only, "morticia");
		expect(seen).toMatchObject({ hidden: false, name: "Hearse registration" });
	});
});
