import { describe, expect, it } from "vitest";
import { monthsText, parseIsoDate, simulatePayoff, type Debt } from "../src/index.ts";

const d = parseIsoDate;
const today = d("2026-12-03");

const debt = (over: Partial<Debt> & Pick<Debt, "id" | "kind" | "balanceCents" | "minimumCents">): Debt => ({
	name: over.id,
	balanceAsOf: d("2026-12-01"),
	aprBp: 0,
	deferredInterestCents: 0,
	status: "active",
	...over,
});
const card = (id: string, balanceCents: number, aprBp: number, minimumCents: number): Debt =>
	debt({ id, kind: "revolving", balanceCents, aprBp, minimumCents });
const run = (debts: Debt[], extraCents = 0, maxMonths?: number) =>
	simulatePayoff({ today, debts, extraCents, ...(maxMonths === undefined ? {} : { maxMonths }) });

describe("simulatePayoff: one card, hand-checked", () => {
	// $1,000.00 at 24% ($20.00 a month at first), $100.00 a month. Interest each month on what is left: 2000, 1840, 1677,
	// 1510, 1341, 1167, 991, 811, 627, 439, 248, 53 = 12,704. Eleven payments of 10,000 and a last of 2,704.
	const result = run([card("c", 100_000, 2400, 10_000)]);
	it("takes 12 months and $127.04 of interest", () => {
		expect(result.plan).toMatchObject({
			status: "paid_off",
			months: 12,
			debtFreeDate: "2027-12-03",
			totalInterestCents: 12_704,
			totalPaidCents: 112_704,
			deferredChargedCents: 0,
			warnings: [],
		});
		expect(result.plan.order).toEqual([{ debtId: "c", name: "c", month: 12, date: "2027-12-03" }]);
	});
	it("steps month by month", () => {
		const balances = result.plan.steps.map((s) => s.balanceCents);
		expect(balances).toEqual([
			92_000, 83_840, 75_517, 67_027, 58_368, 49_535, 40_526, 31_337, 21_964, 12_403, 2651, 0,
		]);
		expect(result.plan.steps.at(0)).toMatchObject({
			month: 1,
			date: "2027-01-03",
			paidCents: 10_000,
			interestCents: 2000,
			payments: [{ debtId: "c", interestCents: 2000, paidCents: 10_000, balanceCents: 92_000 }],
		});
		expect(result.plan.steps.at(-1)).toMatchObject({ paidCents: 2704, interestCents: 53, balanceCents: 0 });
	});
	it("one debt: the snowball is the same plan", () => {
		expect(result.snowball.totalInterestCents).toBe(12_704);
		expect(result.savedInterestCents).toBe(0);
	});
});

describe("simulatePayoff: avalanche against snowball, hand-checked", () => {
	// A: $200.00 at 12%, $20.00 a month. B: $500.00 at 30%, $20.00 a month. $60.00 extra.
	// Month 1, avalanche: A 20000 + 200 - 2000 = 18200; B 50000 + 1250 - 2000 = 49250, then the $60.00 pool on B: 43250.
	const debts = [card("a", 20_000, 1200, 2000), card("b", 50_000, 3000, 2000)];
	const result = run(debts, 6000);
	it("sends the extra to the highest rate first", () => {
		expect(result.plan.steps.at(0)?.payments).toEqual([
			{ debtId: "a", interestCents: 200, paidCents: 2000, balanceCents: 18_200 },
			{ debtId: "b", interestCents: 1250, paidCents: 8000, balanceCents: 43_250 },
		]);
		expect(result.plan.order.map((c) => [c.debtId, c.month])).toEqual([
			["b", 7],
			["a", 8],
		]);
		expect(result.plan).toMatchObject({ months: 8, totalInterestCents: 6130, totalPaidCents: 76_130 });
	});
	it("sends it to the smallest balance first in the snowball, and says what that costs", () => {
		expect(result.snowball.steps.at(0)?.payments.map((p) => p.balanceCents)).toEqual([12_200, 51_250 - 2000]);
		expect(result.snowball.order.map((c) => [c.debtId, c.month])).toEqual([
			["a", 3],
			["b", 8],
		]);
		expect(result.snowball).toMatchObject({ months: 8, totalInterestCents: 7284, totalPaidCents: 77_284 });
		expect(result.savedInterestCents).toBe(1154);
	});
	it("a tie on rate goes to the smaller balance", () => {
		const tie = run([card("big", 80_000, 2000, 2000), card("small", 30_000, 2000, 2000)], 5000);
		expect(tie.plan.steps.at(0)?.payments.map((p) => [p.debtId, p.paidCents])).toEqual([
			["big", 2000],
			["small", 7000],
		]);
	});
	it("with no extra money everything is paid its minimum", () => {
		const none = run(debts, 0);
		expect(none.plan.steps.at(0)?.payments.map((p) => p.paidCents)).toEqual([2000, 2000]);
	});
});

describe("simulatePayoff: payments freed by a paid-off debt move on", () => {
	// A $300.00 car loan at 0%, $100.00 a month (3 months), and a $200.00 card at 12%, $20.00 a month.
	// The card: 18200, 16382, 14546 over three months; the loan is gone in month 3 and its $100.00 flows on, so month 4 pays
	// 2000 + 10000: 14546 + 145 - 12000 = 2691; month 5: 2691 + 27 = 2718, which the $120.00 clears.
	const result = run([
		debt({ id: "loan", kind: "fixed_term", balanceCents: 30_000, minimumCents: 10_000 }),
		card("card", 20_000, 1200, 2000),
	]);
	it("pays the card off in 5 months", () => {
		expect(result.plan.steps.map((s) => s.payments.find((p) => p.debtId === "card")?.balanceCents)).toEqual([
			18_200, 16_382, 14_546, 2691, 0,
		]);
		expect(result.plan.order.map((c) => [c.debtId, c.month])).toEqual([
			["loan", 3],
			["card", 5],
		]);
		expect(result.plan).toMatchObject({ months: 5, totalInterestCents: 718, totalPaidCents: 50_718 });
	});
	it("a debt gone leaves no line in later months", () => {
		expect(result.plan.steps.at(3)?.payments.map((p) => p.debtId)).toEqual(["card"]);
	});
	it("the last payment's change is passed on in the same month", () => {
		// The loan's last month needs less than its minimum; the card gets the rest.
		const r = run([
			debt({ id: "loan", kind: "fixed_term", balanceCents: 25_000, minimumCents: 10_000 }),
			card("card", 20_000, 0, 2000),
		]);
		expect(r.plan.steps.at(2)?.payments).toEqual([
			{ debtId: "loan", interestCents: 0, paidCents: 5000, balanceCents: 0 },
			{ debtId: "card", interestCents: 0, paidCents: 7000, balanceCents: 20_000 - 2000 * 2 - 7000 },
		]);
	});
});

describe("simulatePayoff: kinds that take no extra", () => {
	it("a fixed term, a payment plan and money owed to a person get only their minimum", () => {
		const r = run(
			[
				debt({ id: "fixed", kind: "fixed_term", balanceCents: 50_000, minimumCents: 5000 }),
				debt({ id: "plan", kind: "managed_plan", balanceCents: 50_000, minimumCents: 5000, aprBp: 0 }),
				debt({ id: "friend", kind: "informal", balanceCents: 50_000, minimumCents: 5000 }),
				card("card", 90_000, 0, 5000),
			],
			10_000,
		);
		expect(r.plan.steps.at(0)?.payments.map((p) => [p.debtId, p.paidCents])).toEqual([
			["fixed", 5000],
			["plan", 5000],
			["friend", 5000],
			["card", 15_000],
		]);
	});
	it("an installment loan takes extra money like a card", () => {
		const r = run(
			[debt({ id: "loan", kind: "installment", balanceCents: 50_000, minimumCents: 5000 })],
			5000,
		);
		expect(r.plan.steps.at(0)?.paidCents).toBe(10_000);
		expect(r.plan.months).toBe(5);
	});
	it("a debt with no set payment is left out, with a warning", () => {
		const r = run([
			card("card", 20_000, 0, 5000),
			debt({ id: "friend", kind: "informal", balanceCents: 40_000, minimumCents: 0 }),
		]);
		expect(r.plan).toMatchObject({ status: "paid_off", months: 4 });
		expect(r.plan.warnings).toEqual([
			{
				kind: "no_payment",
				debtId: "friend",
				text: "friend has no monthly payment set, so it is left out of the payoff date.",
			},
		]);
	});
	it("a store deal with no deadline is not in a deal: its rate runs and nothing deferred is charged (MR-422)", () => {
		const r = run([
			debt({
				id: "deal",
				kind: "promo_purchase",
				balanceCents: 100_000,
				aprBp: 2400,
				minimumCents: 10_000,
				deferredInterestCents: 5000,
			}),
		]);
		const same = run([card("deal", 100_000, 2400, 10_000)]);
		expect(r.plan.deferredChargedCents).toBe(0);
		expect(r.plan.warnings).toEqual([]);
		expect(r.plan.totalInterestCents).toBe(same.plan.totalInterestCents);
		expect(r.plan.totalPaidCents).toBe(same.plan.totalPaidCents);
		expect(r.plan.months).toBe(same.plan.months);
	});
	it("the month the deferred interest is charged, that month's interest runs on balance plus deferred (MR-422)", () => {
		const r = run([
			debt({
				id: "deal",
				kind: "promo_purchase",
				balanceCents: 100_000,
				aprBp: 2400,
				minimumCents: 10_000,
				deferredInterestCents: 5000,
				promoDeadline: d("2026-12-01"),
			}),
		]);
		// Month 1: 100,000 + 5,000 deferred = 105,000; interest on that is 2,100 (not 2,000).
		expect(r.plan.steps.at(0)?.payments.at(0)).toMatchObject({ interestCents: 7100, paidCents: 10_000 });
		expect(r.plan.steps.at(0)?.payments.at(0)?.balanceCents).toBe(97_100);
		expect(r.plan.deferredChargedCents).toBe(5000);
	});
	it("says nothing is saved when either plan does not pay off", () => {
		const r = run([card("c", 100_000, 2400, 1000), card("d", 5000, 0, 500)]);
		expect(r.plan.status).toBe("never");
		expect(r.savedInterestCents).toBeUndefined();
		expect(run([card("c", 20_000, 0, 5000)]).savedInterestCents).toBe(0);
	});
	it("paid-off debts and debts with nothing owed are ignored", () => {
		const r = run([
			card("card", 20_000, 0, 5000),
			{ ...card("old", 99_999, 0, 7000), status: "paid_off" },
			card("zero", 0, 0, 9000),
		]);
		expect(r.plan.steps.at(0)?.payments.map((p) => p.debtId)).toEqual(["card"]);
		expect(r.plan.steps.at(0)?.paidCents).toBe(5000);
	});
	it("a debt owing a single cent still counts", () => {
		const r = run([card("c", 1, 0, 100)]);
		expect(r.plan).toMatchObject({ status: "paid_off", months: 1, totalPaidCents: 1 });
	});
	it("nothing to plan says so", () => {
		for (const debts of [[], [{ ...card("old", 1, 0, 1), status: "paid_off" as const }]]) {
			const r = run(debts, 5000);
			expect(r.plan).toMatchObject({
				status: "none",
				months: 0,
				steps: [],
				order: [],
				totalInterestCents: 0,
			});
			expect(r.plan).not.toHaveProperty("debtFreeDate");
			expect(r.snowball.status).toBe("none");
		}
	});
});

describe("simulatePayoff: a store deal with a deadline (MR-422)", () => {
	const deadline = d("2027-06-03"); // month 6 falls on it
	const deal = (over: Partial<Debt> = {}): Debt =>
		debt({
			id: "deal",
			kind: "promo_purchase",
			balanceCents: 60_000,
			aprBp: 2999,
			minimumCents: 2000,
			promoDeadline: deadline,
			deferredInterestCents: 5000,
			...over,
		});
	const rev = card("rev", 100_000, 2400, 3000);

	it("is cleared first, by the deadline, before a higher-rate card", () => {
		// It needs 60000 / 6 = 10000 a month: 2000 minimum + 8000 of the 20000 extra; the other 12000 goes to the card.
		const r = run([deal(), rev], 20_000);
		expect(r.plan.steps.at(0)?.payments).toEqual([
			{ debtId: "deal", interestCents: 0, paidCents: 10_000, balanceCents: 50_000 },
			{ debtId: "rev", interestCents: 2000, paidCents: 15_000, balanceCents: 87_000 },
		]);
		expect(r.plan.order.map((c) => [c.debtId, c.month])).toEqual([
			["deal", 6],
			["rev", 7],
		]);
		expect(r.plan.warnings).toEqual([]);
		expect(r.plan).toMatchObject({
			months: 7,
			totalInterestCents: 8354,
			totalPaidCents: 168_354,
			deferredChargedCents: 0,
		});
		// The snowball takes the smaller balance first, here the deal, but at its own pace.
		expect(r.snowball).toMatchObject({ months: 7, totalInterestCents: 10_396 });
		expect(r.savedInterestCents).toBe(2042);
	});

	it("on the deadline's own day is still on time; a day later is a month late", () => {
		expect(run([deal()], 8000).plan.warnings).toEqual([]);
		const late = run([deal({ promoDeadline: d("2027-06-02") })], 8000);
		expect(late.plan.warnings).toHaveLength(1);
		expect(late.plan.warnings[0]).toMatchObject({ kind: "deferred_interest", debtId: "deal" });
	});

	it("a missed deadline adds the interest so far plus what built up, and warns", () => {
		// No extra: 6 payments of 2000 leave 48000. Interest that built up on 60000, 58000 ... 50000 at 29.99%:
		// 1500, 1450, 1400, 1350, 1300, 1250 = 8250, on top of the 5000 from the statement = 13250.
		const r = run([deal()]);
		expect(r.plan.warnings).toEqual([
			{
				kind: "deferred_interest",
				debtId: "deal",
				name: "deal",
				deadline,
				addedCents: 13_250,
				text: "deal is not paid off by its deadline, so $132.50 of deferred interest is added to what you owe.",
			},
		]);
		expect(r.plan.deferredChargedCents).toBe(13_250);
		expect(r.plan.steps.at(5)?.payments.at(0)).toMatchObject({
			interestCents: 0,
			balanceCents: 50_000 - 2000,
		});
		// Month 7: 48000 + 13250 = 61250, then a month's interest at the full rate (1531) as usual, less the payment.
		expect(r.plan.steps.at(6)?.payments.at(0)).toMatchObject({
			interestCents: 13_250 + 1531,
			paidCents: 2000,
		});
		expect(r.plan).toMatchObject({
			status: "paid_off",
			months: 65,
			totalInterestCents: 69_460,
			totalPaidCents: 129_460,
		});
	});

	it("a deadline already past charges it in the first month", () => {
		const r = run([deal({ promoDeadline: d("2026-11-01") })], 0);
		expect(r.plan.steps.at(0)?.payments.at(0)).toMatchObject({ interestCents: 5000 + 1624 }); // 65000 at 29.99% a year is 1624.46 a month
		expect(r.plan.warnings.at(0)).toMatchObject({ kind: "deferred_interest", addedCents: 5000 });
	});

	it("a deal paid early never charges the interest", () => {
		const r = run([deal()], 40_000);
		expect(r.plan.totalInterestCents).toBe(0);
		expect(r.plan.months).toBe(2);
		expect(r.plan.warnings).toEqual([]);
	});

	it("two deals: the one needing more a month is topped up first", () => {
		// a needs 60000 / 6 = 10000; b needs 36000 / 6 = 6000. Extra 12000: a gets 8000 on its 2000 minimum, b gets 4000 on its.
		const r = run(
			[
				deal({ id: "a" }),
				deal({ id: "b", balanceCents: 36_000, minimumCents: 2000, deferredInterestCents: 0 }),
			],
			12_000,
		);
		expect(r.plan.steps.at(0)?.payments.map((p) => [p.debtId, p.paidCents])).toEqual([
			["a", 10_000],
			["b", 6000],
		]);
		expect(r.plan.warnings).toEqual([]);
		// With less extra the larger need is served first and the other falls short.
		const short = run(
			[deal({ id: "a" }), deal({ id: "b", balanceCents: 36_000, deferredInterestCents: 0 })],
			8000,
		);
		expect(short.plan.steps.at(0)?.payments.map((p) => [p.debtId, p.paidCents])).toEqual([
			["a", 10_000],
			["b", 2000],
		]);
		// $120.00 a month cannot clear $960.00 in six months, so both deals miss.
		expect(short.plan.warnings.map((w) => w.kind)).toEqual(["deferred_interest", "deferred_interest"]);
	});

	it("deals the same in everything but the name go in id order", () => {
		const r = run([deal({ id: "b" }), deal({ id: "a" })], 8000);
		expect(r.plan.steps.at(0)?.payments.map((p) => [p.debtId, p.paidCents])).toEqual([
			["b", 2000],
			["a", 10_000],
		]);
	});

	it("a tie on need goes to the nearer deadline", () => {
		const r = run(
			[deal({ id: "later", promoDeadline: d("2027-07-03"), balanceCents: 70_000 }), deal({ id: "sooner" })],
			8000,
		);
		expect(r.plan.steps.at(0)?.payments.map((p) => [p.debtId, p.paidCents])).toEqual([
			["later", 2000],
			["sooner", 10_000],
		]);
	});

	it("a deal that needs no top-up leaves the extra to the rest", () => {
		const r = run([deal({ minimumCents: 12_000 }), rev], 5000);
		expect(r.plan.steps.at(0)?.payments.map((p) => p.paidCents)).toEqual([12_000, 8000]);
	});

	it("with nothing else to pay, extra left over after the deal's need still goes to the deal", () => {
		const r = run([deal()], 40_000);
		expect(r.plan.steps.at(0)?.payments.at(0)?.paidCents).toBe(42_000);
	});

	it("after the deadline it is an ordinary debt at its rate", () => {
		const r = run(
			[deal({ promoDeadline: d("2026-11-01"), deferredInterestCents: 0 }), card("low", 50_000, 1000, 2000)],
			5000,
		);
		expect(r.plan.steps.at(0)?.payments.map((p) => p.paidCents)).toEqual([7000, 2000]);
	});

	it("the snowball ignores the deadline and shows what that costs", () => {
		const r = run([deal(), card("tiny", 10_000, 0, 1000)], 8000);
		expect(r.plan.warnings).toEqual([]);
		expect(r.snowball.warnings.map((w) => w.kind)).toEqual(["deferred_interest"]);
		expect(r.savedInterestCents).toBeGreaterThan(0);
	});
});

describe("simulatePayoff: a debt that never pays off", () => {
	it("stops at 600 months when the payment does not cover the interest", () => {
		// $1,000.00 at 24% is $20.00 of interest a month; $10.00 never covers it.
		const r = run([card("c", 100_000, 2400, 1000)]);
		expect(r.plan.status).toBe("never");
		expect(r.plan.months).toBe(600);
		expect(r.plan).not.toHaveProperty("debtFreeDate");
		expect(r.plan.steps).toHaveLength(600);
		expect(r.plan.warnings).toEqual([
			{
				kind: "never_pays_off",
				debtIds: ["c"],
				text: "At these payments c would not be paid off in 50 years: the payments barely cover the interest. Raise a payment or add extra.",
			},
		]);
	});
	it("says the cap in whole years", () => {
		const r = run([card("c", 100_000, 2400, 1000)], 0, 30);
		expect(r.plan.warnings.at(0)?.text).toContain("not be paid off in 2 years");
	});
	it("pays off at exactly the cap and not one month more", () => {
		const r = run([card("c", 500_000, 0, 1000)], 0, 500);
		expect(r.plan).toMatchObject({ status: "paid_off", months: 500 });
		expect(run([card("c", 500_000, 0, 1000)], 0, 499).plan).toMatchObject({ status: "never", months: 499 });
	});
	it("a payment equal to the interest never lowers the balance", () => {
		expect(run([card("c", 100_000, 2400, 2000)]).plan.status).toBe("never");
		expect(run([card("c", 100_000, 2400, 2001)]).plan.status).toBe("paid_off");
	});
	it("the other debts still finish and only the stuck one is named", () => {
		const r = run([card("stuck", 1_000_000, 2400, 1000), card("fine", 10_000, 0, 5000)]);
		expect(r.plan.warnings.at(0)).toMatchObject({ kind: "never_pays_off", debtIds: ["stuck"] });
		expect(r.plan.order.map((c) => c.debtId)).toEqual(["fine"]);
	});
	it("enough extra money turns it round", () => {
		expect(run([card("c", 100_000, 2400, 1000)], 9000).plan.status).toBe("paid_off");
	});
});

describe("simulatePayoff: its input", () => {
	it("refuses extra money that is not whole cents, 0 or more, and a bad cap", () => {
		expect(() => run([], -1)).toThrow(RangeError);
		expect(() => run([], 1.5)).toThrow(RangeError);
		expect(() => run([], 0, 0)).toThrow(RangeError);
		expect(() => run([], 0, 2.5)).toThrow(RangeError);
		expect(() => run([], 0)).not.toThrow();
		expect(() => run([], 0, 1)).not.toThrow();
	});
	it("a deadline on the 31st lands on the last day of a short month", () => {
		const r = simulatePayoff({
			today: d("2027-01-31"),
			extraCents: 0,
			debts: [card("c", 3000, 0, 1000)],
		});
		expect(r.plan.steps.map((s) => s.date)).toEqual(["2027-02-28", "2027-03-31", "2027-04-30"]);
		expect(r.plan.debtFreeDate).toBe("2027-04-30");
	});
});

describe("monthsText", () => {
	it("says months, then years and months", () => {
		expect(monthsText(1)).toBe("1 month");
		expect(monthsText(11)).toBe("11 months");
		expect(monthsText(12)).toBe("1 year");
		expect(monthsText(13)).toBe("1 year, 1 month");
		expect(monthsText(30)).toBe("2 years, 6 months");
		expect(monthsText(24)).toBe("2 years");
	});
});

describe("simulatePayoff: debts in a debt management plan (MR-481)", () => {
	const inPlan = (
		id: string,
		kind: "revolving" | "installment",
		balance: number,
		apr: number,
		minimum: number,
	) => debt({ id, kind, balanceCents: balance, aprBp: apr, minimumCents: minimum, planId: "plan-1" });

	// Plan debts: A $300.00 at 12% for $200.00 a month, B $40.00 at 0% for $100.00 a month. Outside: O $500.00 at 24%, $50.00 a month.
	// Month 1: A 30,000 + 300 interest, paid 20,000, leaves 10,300. B paid 4,000 (all it owes) and frees 6,000, which goes to A: 4,300.
	// Month 2: A 4,300 + 43 interest = 4,343: paid in full, and the 15,657 left over of its $200.00 has no other plan debt to go to.
	const a = inPlan("a", "revolving", 30_000, 1200, 20_000);
	const b = inPlan("b", "installment", 4_000, 0, 10_000);
	const o = card("o", 50_000, 2400, 5_000);
	const both = (extra: number) => run([a, b, o], extra);

	it("the freed money stays in the plan and finishes the other plan debt a month early", () => {
		const { plan } = both(0);
		const m1 = plan.steps.at(0);
		expect(m1?.payments.find((p) => p.debtId === "a")).toMatchObject({
			interestCents: 300,
			paidCents: 26_000,
			balanceCents: 4_300,
		});
		expect(m1?.payments.find((p) => p.debtId === "b")).toMatchObject({ paidCents: 4_000, balanceCents: 0 });
		const m2 = plan.steps.at(1);
		expect(m2?.payments.find((p) => p.debtId === "a")).toMatchObject({
			interestCents: 43,
			paidCents: 4_343,
			balanceCents: 0,
		});
		expect(plan.order.filter((c) => c.debtId !== "o").map((c) => [c.debtId, c.month])).toEqual([
			["b", 1],
			["a", 2],
		]);
	});

	it("never leaks into the outside debts: with no extra money the card is paid its $50.00 and no more", () => {
		const { plan } = both(0);
		// Month 1 on the outside card: 50,000 + 1,000 interest, $50.00 paid, even though the plan freed money.
		expect(plan.steps.at(0)?.payments.find((p) => p.debtId === "o")).toMatchObject({
			interestCents: 1_000,
			paidCents: 5_000,
			balanceCents: 46_000,
		});
		// Month 2: the plan's last payment is smaller than its $200.00, and the 15,657 left over still does not reach the card.
		expect(plan.steps.at(1)?.payments.find((p) => p.debtId === "o")).toMatchObject({
			interestCents: 920,
			paidCents: 5_000,
			balanceCents: 41_920,
		});
	});

	it("extra money goes only to the outside debts, never to a plan debt", () => {
		const { plan } = both(10_000);
		// Month 1: the plan is exactly as before; the outside card gets its $50.00 and the $100.00 extra.
		expect(plan.steps.at(0)?.payments.find((p) => p.debtId === "a")?.paidCents).toBe(26_000);
		expect(plan.steps.at(0)?.payments.find((p) => p.debtId === "o")).toMatchObject({
			paidCents: 15_000,
			balanceCents: 36_000,
		});
		expect(plan.order.find((c) => c.debtId === "a")?.month).toBe(2);
	});

	it("the plan's own timeline is the same with or without extra money, and in avalanche and snowball", () => {
		const timeline = (plan: ReturnType<typeof run>["plan"]) =>
			plan.steps.map((s) => s.payments.filter((p) => p.debtId !== "o"));
		const zero = both(0);
		const lots = both(50_000);
		expect(timeline(lots.plan)).toEqual(timeline(zero.plan).slice(0, timeline(lots.plan).length));
		expect(timeline(zero.snowball)).toEqual(timeline(zero.plan));
		expect(timeline(lots.snowball)).toEqual(timeline(lots.plan).slice(0, timeline(lots.snowball).length));
	});

	it("freed money goes to the smallest balance first, then the higher plan rate, then the id", () => {
		// P pays $100.00 and owes $10.00, so it frees $90.00 (less its interest-free last payment). Q, R and S are each paid $10.00 a month.
		// S has the smallest balance and the lowest rate: the smallest balance wins over the higher rate.
		const p = inPlan("p", "revolving", 1_000, 0, 10_000);
		const q = inPlan("q", "revolving", 100_000, 1000, 1_000);
		const r = inPlan("r", "revolving", 100_000, 2000, 1_000);
		const s = inPlan("s", "revolving", 50_000, 500, 1_000);
		const { plan } = run([p, q, r, s], 0);
		const m1 = plan.steps.at(0)?.payments ?? [];
		const paid = (id: string) => m1.find((x) => x.debtId === id)?.paidCents;
		expect(paid("p")).toBe(1_000);
		expect(paid("s")).toBe(1_000 + 9_000);
		expect(paid("r")).toBe(1_000);
		expect(paid("q")).toBe(1_000);
	});

	it("freed money goes to the smaller balance even when a larger one has the higher rate, in avalanche and snowball alike", () => {
		const p = inPlan("p", "revolving", 1_000, 0, 10_000);
		const big = inPlan("big", "revolving", 100_000, 2999, 1_000);
		const small = inPlan("small", "revolving", 20_000, 0, 1_000);
		const result = run([p, big, small], 0);
		for (const plan of [result.plan, result.snowball]) {
			const m1 = plan.steps.at(0)?.payments ?? [];
			expect(m1.find((x) => x.debtId === "small")?.paidCents).toBe(10_000);
			expect(m1.find((x) => x.debtId === "big")?.paidCents).toBe(1_000);
		}
	});

	it("on the same balance the higher plan rate takes the freed money, then the smaller id", () => {
		// Equal balances after the month's interest need equal interest: 12% on $500.00 and 0% on $505.00.
		const p = inPlan("p", "revolving", 1_000, 0, 10_000);
		const low = inPlan("a-low", "revolving", 50_500, 0, 1_000);
		const high = inPlan("z-high", "revolving", 50_000, 1200, 1_000);
		const m1 = run([p, low, high], 0).plan.steps.at(0)?.payments ?? [];
		// Both stand at $505.00 when the freed money is handed out (50,000 + 500 interest, and 50,500): the rate decides.
		expect(m1.find((x) => x.debtId === "z-high")?.paidCents).toBe(10_000);
		expect(m1.find((x) => x.debtId === "a-low")?.paidCents).toBe(1_000);
	});

	it("with the highest-rate order the freed money goes to the higher rate, not the smaller balance (avalanche and snowball alike)", () => {
		const p = inPlan("p", "revolving", 1_000, 0, 10_000);
		const big = inPlan("big", "revolving", 100_000, 2999, 1_000);
		const small = inPlan("small", "revolving", 20_000, 0, 1_000);
		const result = simulatePayoff({
			today,
			debts: [p, big, small],
			extraCents: 0,
			planRollover: "highest_rate",
		});
		for (const plan of [result.plan, result.snowball]) {
			const m1 = plan.steps.at(0)?.payments ?? [];
			expect(m1.find((x) => x.debtId === "big")?.paidCents).toBe(10_000);
			expect(m1.find((x) => x.debtId === "small")?.paidCents).toBe(1_000);
		}
	});

	it("with the highest-rate order a tie on rate goes to the smaller balance, then the smaller id", () => {
		const p = inPlan("p", "revolving", 1_000, 0, 10_000);
		const bigger = inPlan("a", "revolving", 60_000, 2000, 1_000);
		const smaller = inPlan("z", "revolving", 50_000, 2000, 1_000);
		let m1 =
			simulatePayoff({
				today,
				debts: [p, bigger, smaller],
				extraCents: 0,
				planRollover: "highest_rate",
			}).plan.steps.at(0)?.payments ?? [];
		expect(m1.find((x) => x.debtId === "z")?.paidCents).toBe(10_000);
		const x = inPlan("x", "revolving", 50_000, 2000, 1_000);
		const y = inPlan("y", "revolving", 50_000, 2000, 1_000);
		m1 =
			simulatePayoff({ today, debts: [p, y, x], extraCents: 0, planRollover: "highest_rate" }).plan.steps.at(
				0,
			)?.payments ?? [];
		expect(m1.find((q) => q.debtId === "x")?.paidCents).toBe(10_000);
	});

	it("smallest_balance given outright is the same as leaving it out", () => {
		const p = inPlan("p", "revolving", 1_000, 0, 10_000);
		const big = inPlan("big", "revolving", 100_000, 2999, 1_000);
		const small = inPlan("small", "revolving", 20_000, 0, 1_000);
		const debts = [p, big, small];
		expect(simulatePayoff({ today, debts, extraCents: 0, planRollover: "smallest_balance" })).toEqual(
			simulatePayoff({ today, debts, extraCents: 0 }),
		);
	});

	it("a tie on rate and balance goes to the smaller id", () => {
		const p = inPlan("p", "revolving", 1_000, 0, 10_000);
		const x = inPlan("x", "revolving", 50_000, 2000, 1_000);
		const y = inPlan("y", "revolving", 50_000, 2000, 1_000);
		const m1 = run([p, y, x], 0).plan.steps.at(0)?.payments ?? [];
		expect(m1.find((q) => q.debtId === "x")?.paidCents).toBe(10_000);
		expect(m1.find((q) => q.debtId === "y")?.paidCents).toBe(1_000);
	});

	it("a plan debt with no other plan debt to hand money to just has its payment cut to what it owes", () => {
		const alone = inPlan("solo", "revolving", 5_000, 0, 10_000);
		const { plan } = run([alone, o], 0);
		expect(plan.steps.at(0)?.payments.find((p) => p.debtId === "solo")?.paidCents).toBe(5_000);
		expect(plan.steps.at(0)?.payments.find((p) => p.debtId === "o")?.paidCents).toBe(5_000);
	});

	it("a household with nobody in a plan gets the answer it always did", () => {
		const plain = [card("a", 30_000, 1200, 20_000), card("b", 4_000, 0, 10_000), o];
		const marked = plain.map((x) => ({ ...x, planId: undefined }));
		expect(JSON.stringify(run(marked, 10_000))).toBe(JSON.stringify(run(plain, 10_000)));
		// With no plan, the freed $60.00 of b's payment goes by the usual rule: the highest rate first, which is the outside card.
		expect(
			run(plain, 0)
				.plan.steps.at(0)
				?.payments.find((p) => p.debtId === "o")?.paidCents,
		).toBe(11_000);
	});

	it("a plan debt that never clears is reported while the outside debts still finish", () => {
		const stuck = inPlan("stuck", "revolving", 900_000, 2999, 15_000);
		const { plan } = run([stuck, o], 0);
		expect(plan.status).toBe("never");
		expect(plan.warnings.find((w) => w.kind === "never_pays_off")).toMatchObject({ debtIds: ["stuck"] });
		expect(plan.order.map((c) => c.debtId)).toEqual(["o"]);
	});
});
