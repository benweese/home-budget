import { describe, expect, it } from "vitest";
import {
	debtCheck,
	DEBT_MAX_CENTS,
	DEBT_PLAN_NAME_MAX,
	debtPlanCheck,
	newPlanPullsCheck,
	parseIsoDate,
	planBillWords,
	planPullFields,
	planPulls,
	planSummary,
	simulatePayoff,
	type Debt,
	type DebtInput,
} from "../src/index.ts";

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
const enrolled = (
	id: string,
	balance: number,
	apr: number,
	minimum: number,
	kind: Debt["kind"] = "revolving",
) => debt({ id, kind, balanceCents: balance, aprBp: apr, minimumCents: minimum, planId: "plan-1" });

describe("debtPlanCheck (MR-480)", () => {
	it("trims the name and accepts 1 to 60 characters", () => {
		expect(debtPlanCheck({ name: "  Example Credit Counseling  " })).toEqual({
			ok: true,
			name: "Example Credit Counseling",
		});
		expect(debtPlanCheck({ name: "x".repeat(DEBT_PLAN_NAME_MAX) }).ok).toBe(true);
	});
	it("refuses a blank name and one over 60 characters, in words", () => {
		expect(debtPlanCheck({ name: "   " })).toEqual({ ok: false, error: "Type a name for this plan." });
		expect(debtPlanCheck({ name: "x".repeat(DEBT_PLAN_NAME_MAX + 1) })).toEqual({
			ok: false,
			error: "Keep the name to 60 characters or fewer.",
		});
	});
});

describe("debtCheck with a plan (MR-480)", () => {
	const base: DebtInput = {
		name: "Plan Card",
		kind: "revolving",
		balanceCents: 100_000,
		aprBp: 0,
		minimumCents: 5_000,
		inPlan: true,
	};
	it("a card or a loan may be in the plan, at a rate of 0", () => {
		const card = debtCheck(base);
		expect(card).toMatchObject({ ok: true, debt: { inPlan: true, aprBp: 0 } });
		const loan = debtCheck({ ...base, kind: "installment", endDate: "2028-01-01" });
		expect(loan).toMatchObject({ ok: true, debt: { inPlan: true } });
	});
	it("a debt that is not in the plan carries no mark", () => {
		const out = debtCheck({ ...base, inPlan: false });
		expect(out.ok && "inPlan" in out.debt).toBe(false);
		const none = debtCheck({ ...base, inPlan: undefined });
		expect(none.ok && "inPlan" in none.debt).toBe(false);
	});
	it.each(["promo_purchase", "informal", "fixed_term", "managed_plan"] as const)(
		"%s can't be in the plan, and the words say why on the plan field",
		(kind) => {
			const extra: Partial<DebtInput> =
				kind === "promo_purchase"
					? { promoDeadline: "2027-06-01" }
					: kind === "fixed_term"
						? { endDate: "2027-06-01" }
						: {};
			const out = debtCheck({ ...base, kind, ...extra });
			expect(out).toMatchObject({
				ok: false,
				errors: { plan: "Only a credit card or a loan with an end day can be in a debt management plan." },
			});
		},
	);
	it("the plan field comes right after the kind in the order the form fixes", () => {
		const out = debtCheck({ ...base, kind: "informal", name: "", balanceCents: -1, minimumCents: 0 });
		expect(out).toMatchObject({ ok: false, first: "name" });
		const kindOk = debtCheck({ ...base, kind: "informal", balanceCents: -1 });
		expect(kindOk).toMatchObject({ ok: false, first: "plan" });
	});
	it("an enrolled debt still needs a payment above $0.00 and a rate (0 is a rate)", () => {
		const noPayment = debtCheck({ ...base, minimumCents: 0 });
		expect(noPayment.ok ? undefined : noPayment.errors.minimum).toBeTruthy();
		const noRate = debtCheck({
			name: "Plan Card",
			kind: "revolving",
			balanceCents: 100_000,
			minimumCents: 5_000,
			inPlan: true,
		});
		expect(noRate.ok ? undefined : noRate.errors.apr).toBeTruthy();
	});
});

describe("planBillWords (MR-480)", () => {
	it("an enrolled debt can't carry its own bill; the plan's bill is the payment", () => {
		expect(planBillWords(true, true)).toBe(
			"A debt in the plan is paid through the plan's bill. Take off its own payment link.",
		);
		expect(planBillWords(true, false)).toBeUndefined();
		expect(planBillWords(false, true)).toBeUndefined();
		expect(planBillWords(false, false)).toBeUndefined();
	});
});

describe("planSummary (MR-482)", () => {
	// A $300.00 at 12% for $200.00 a month and B $40.00 at 0% for $100.00 a month are in the plan; O is outside.
	const a = enrolled("a", 30_000, 1200, 20_000);
	const b = enrolled("b", 4_000, 0, 10_000, "installment");
	const o = debt({ id: "o", kind: "revolving", balanceCents: 50_000, aprBp: 2400, minimumCents: 5_000 });
	const run = (debts: Debt[], extra = 0) => simulatePayoff({ today, debts, extraCents: extra });

	it("the plan is paid off when its last debt clears: months, date, the interest inside it and what it pays", () => {
		const summary = planSummary({ planId: "plan-1", debts: [a, b, o], plan: run([a, b, o]).plan });
		expect(summary).toMatchObject({
			status: "paid_off",
			monthlyPaymentCents: 30_000,
			months: 2,
			debtFreeDate: "2027-02-03",
			totalInterestCents: 343,
			totalPaidCents: 34_343,
		});
		expect(summary.debts).toEqual([
			{
				debtId: "b",
				name: "b",
				aprBp: 0,
				monthlyCents: 10_000,
				status: "paid_off",
				month: 1,
				date: "2027-01-03",
			},
			{
				debtId: "a",
				name: "a",
				aprBp: 1200,
				monthlyCents: 20_000,
				status: "paid_off",
				month: 2,
				date: "2027-02-03",
			},
		]);
	});
	it("outside debts and extra money never change the plan's summary", () => {
		const base = planSummary({ planId: "plan-1", debts: [a, b, o], plan: run([a, b, o]).plan });
		const rich = planSummary({ planId: "plan-1", debts: [a, b, o], plan: run([a, b, o], 80_000).plan });
		expect(rich).toEqual(base);
		const without = planSummary({ planId: "plan-1", debts: [a, b], plan: run([a, b]).plan });
		expect(without).toEqual(base);
	});
	it("one enrolled debt that never clears makes the whole plan never", () => {
		const stuck = enrolled("stuck", 5_000_000, 2999, 15_000);
		const summary = planSummary({ planId: "plan-1", debts: [a, stuck], plan: run([a, stuck]).plan });
		expect(summary.status).toBe("never");
		expect(summary.debtFreeDate).toBeUndefined();
		expect(summary.debts.map((x) => [x.debtId, x.status])).toEqual([
			["a", "paid_off"],
			["stuck", "never"],
		]);
		expect(summary.monthlyPaymentCents).toBe(35_000);
	});
	it("the payment adds up only the enrolled debts that are open and owe something (a $0.00 one is dropped, as the run drops it)", () => {
		const zero = enrolled("zero", 0, 1200, 12_000);
		const summary = planSummary({ planId: "plan-1", debts: [a, b, zero], plan: run([a, b, zero]).plan });
		expect(summary.monthlyPaymentCents).toBe(30_000);
		expect(summary.debts.map((x) => x.debtId)).toEqual(["b", "a"]);
		const onlyZero = planSummary({ planId: "plan-1", debts: [zero], plan: run([zero]).plan });
		expect(onlyZero).toMatchObject({ status: "none", monthlyPaymentCents: 0 });
	});
	it("no enrolled debt that owes anything is status none, with no date", () => {
		const summary = planSummary({ planId: "plan-1", debts: [o], plan: run([o]).plan });
		expect(summary).toMatchObject({
			status: "none",
			monthlyPaymentCents: 0,
			months: 0,
			totalPaidCents: 0,
			debts: [],
		});
		const empty = planSummary({ planId: "plan-1", debts: [], plan: run([]).plan });
		expect(empty.status).toBe("none");
	});
	it("a paid-off debt that was enrolled is not in the plan's lines or its payment", () => {
		const done = { ...b, status: "paid_off" as const, balanceCents: 0, endedAt: d("2026-11-01") };
		const summary = planSummary({ planId: "plan-1", debts: [a, done], plan: run([a, done]).plan });
		expect(summary.monthlyPaymentCents).toBe(20_000);
		expect(summary.debts.map((x) => x.debtId)).toEqual(["a"]);
		expect(summary.months).toBe(2);
	});
	it("an enrolled debt with nothing owed adds nothing to the payment and has no line or date", () => {
		const clear = enrolled("clear", 0, 0, 5_000);
		const summary = planSummary({ planId: "plan-1", debts: [a, clear], plan: run([a, clear]).plan });
		expect(summary.monthlyPaymentCents).toBe(20_000);
		expect(summary.debts.map((x) => x.debtId)).toEqual(["a"]);
	});
	it("a tie on the day and the rate goes by name, then id", () => {
		const q = enrolled("q", 20_000, 500, 10_000);
		const p = enrolled("p", 20_000, 500, 10_000);
		const byName = planSummary({
			planId: "plan-1",
			debts: [
				{ ...q, name: "Alpha" },
				{ ...p, name: "Beta" },
			],
			plan: run([
				{ ...q, name: "Alpha" },
				{ ...p, name: "Beta" },
			]).plan,
		});
		expect(byName.debts.map((l) => l.debtId)).toEqual(["q", "p"]);
		const same = [
			{ ...q, name: "Same" },
			{ ...p, name: "Same" },
		];
		expect(
			planSummary({ planId: "plan-1", debts: same, plan: run(same).plan }).debts.map((l) => l.debtId),
		).toEqual(["p", "q"]);
	});
	it("debts of another plan are not counted", () => {
		const other = { ...b, id: "z", planId: "plan-2" };
		const summary = planSummary({ planId: "plan-1", debts: [a, other], plan: run([a, other]).plan });
		expect(summary.debts.map((x) => x.debtId)).toEqual(["a"]);
	});
	it("lines are ordered by the day they clear, then the plan rate, then the name", () => {
		const x = enrolled("x", 20_000, 500, 10_000);
		const y = enrolled("y", 20_000, 900, 10_000);
		const summary = planSummary({ planId: "plan-1", debts: [x, y], plan: run([x, y]).plan });
		expect(summary.debts.map((l) => l.debtId)).toEqual(["y", "x"]);
	});
});

describe("what each linked bill takes (MR-508)", () => {
	const item = (id: string, amountCents: number, day: number, start: string, end?: string) => ({
		id,
		amountCents,
		schedule: {
			unit: "month" as const,
			every: 1,
			day,
			start: d(start),
			shift: "after" as const,
			...(end === undefined ? {} : { end: d(end) }),
		},
	});
	const items = [
		item("first", -20_000, 5, "2026-12-01"),
		item("second", -16_500, 20, "2026-12-03"),
		item("later", -1_000, 2, "2026-12-04"),
		item("over", -1_000, 2, "2026-01-01", "2026-12-02"),
		item("lastDay", -1_000, 2, "2026-01-01", "2026-12-03"),
	];

	it("reads the amount and the day from the bills, in the links' order, without their names", () => {
		expect(planPulls(["second", "first"], items, today)).toEqual([
			{ cents: 16_500, when: "On the 20th of every month" },
			{ cents: 20_000, when: "On the 5th of every month" },
		]);
		expect(planPulls([null, "first"], items, today)).toHaveLength(1);
		expect(planPulls(["removed", null], items, today)).toEqual([]);
	});

	it("says when a rule starts later, stops later or has ended; a start today says nothing", () => {
		expect(planPulls(["later"], items, today)).toMatchObject([{ from: "2026-12-04" }]);
		expect(planPulls(["over"], items, today)).toMatchObject([{ ended: "2026-12-02" }]);
		expect(planPulls(["lastDay"], items, today).at(0)).toMatchObject({ until: today });
		expect(planPulls(["lastDay"], items, today).at(0)?.ended).toBeUndefined();
		expect(planPulls(["second"], items, today).at(0)?.from).toBeUndefined();
	});
});

describe("the pulls the plan form adds (MR-508)", () => {
	const snapshot = { today, items: [] };
	const pull = (amountCents: number, day: number) => ({ amountCents, day });

	it("each becomes a monthly fixed bill named after the plan, from today, moving to the next business day", () => {
		const checked = newPlanPullsCheck(snapshot, "Example Credit Counseling", [undefined, pull(16_500, 20)]);
		expect(checked).toEqual({
			ok: true,
			fields: [
				undefined,
				{
					name: "Example Credit Counseling",
					amountCents: -16_500,
					kind: "fixed",
					schedule: { unit: "month", every: 1, day: 20, start: today, shift: "after" },
				},
			],
		});
		expect(planPullFields("x", pull(1, 1), today).amountCents).toBe(-1);
	});

	it("takes an amount from one cent to the cap and a day from 1 to 31", () => {
		for (const good of [pull(1, 1), pull(DEBT_MAX_CENTS, 31)]) {
			expect(newPlanPullsCheck(snapshot, "Plan", [good]).ok, JSON.stringify(good)).toBe(true);
		}
		for (const [bad, field] of [
			[pull(0, 5), "pullAmount1"],
			[pull(-5, 5), "pullAmount1"],
			[pull(DEBT_MAX_CENTS + 1, 5), "pullAmount1"],
			[pull(1.5, 5), "pullAmount1"],
			[pull(100, 0), "pullDay1"],
			[pull(100, 32), "pullDay1"],
			[pull(100, 1.5), "pullDay1"],
		] as const) {
			const checked = newPlanPullsCheck(snapshot, "Plan", [bad]);
			expect(checked, JSON.stringify(bad)).toMatchObject({ ok: false, first: field });
		}
		// Both boxes wrong: the amount is the one to go to.
		expect(newPlanPullsCheck(snapshot, "Plan", [pull(0, 0)])).toMatchObject({ first: "pullAmount1" });
		// The day box's own words, not the Recurring form's.
		for (const day of [32, 1.5]) {
			expect(newPlanPullsCheck(snapshot, "Plan", [pull(100, day)]), String(day)).toMatchObject({
				errors: { pullDay1: "Enter a day from 1 to 31." },
			});
		}
		expect(newPlanPullsCheck(snapshot, "Plan", [undefined, pull(0, 0)])).toMatchObject({
			ok: false,
			first: "pullAmount2",
			errors: {
				pullAmount2: "Enter an amount from $0.01 to $1,000,000.00.",
				pullDay2: "Enter a day from 1 to 31.",
			},
		});
	});

	it("checks the second against the first: the same day twice is refused, two days are fine", () => {
		expect(newPlanPullsCheck(snapshot, "Plan", [pull(100, 5), pull(100, 20)]).ok).toBe(true);
		expect(newPlanPullsCheck(snapshot, "Plan", [pull(100, 5), pull(200, 5)])).toMatchObject({
			ok: false,
			first: "pullDay2",
		});
	});

	it("is refused when the list already has a bill of that name on that day", () => {
		const taken = {
			today,
			items: [{ ...planPullFields("Plan", pull(100, 5), today), id: "old", entriesAhead: 0 }],
		};
		expect(newPlanPullsCheck(taken, "Plan", [pull(100, 5)])).toMatchObject({ ok: false, first: "pullDay1" });
	});
});

describe("what the agency lists for a debt (MR-509)", () => {
	const input: DebtInput = {
		name: "Plan Card",
		kind: "revolving",
		balanceCents: 1_000,
		aprBp: 0,
		minimumCents: 100,
		inPlan: true,
	};

	it("keeps a day from 1 to 31 and a real payoff day for a debt in the plan", () => {
		for (const agencyDay of [1, 31]) {
			expect(debtCheck({ ...input, agencyDay })).toMatchObject({ ok: true, debt: { agencyDay } });
		}
		expect(debtCheck({ ...input, agencyPayoffDate: "2029-03-12" })).toMatchObject({
			ok: true,
			debt: { agencyPayoffDate: "2029-03-12" },
		});
		expect(debtCheck({ ...input, agencyPayoffDate: "2100-12-31" }).ok).toBe(true);
		const none = debtCheck({ ...input, agencyPayoffDate: "" });
		expect(none.ok).toBe(true);
		expect(none.ok && "agencyPayoffDate" in none.debt).toBe(false);
	});

	it("refuses anything else, and either field outside the plan", () => {
		for (const agencyDay of [0, 32, 1.5]) {
			expect(debtCheck({ ...input, agencyDay }), String(agencyDay)).toMatchObject({
				ok: false,
				first: "agencyDay",
			});
		}
		for (const agencyPayoffDate of ["2029-02-30", "soon", "2101-01-01"]) {
			expect(debtCheck({ ...input, agencyPayoffDate }), agencyPayoffDate).toMatchObject({
				ok: false,
				first: "agencyPayoffDate",
			});
		}
		const outside = { ...input, inPlan: false, agencyDay: 5, agencyPayoffDate: "2029-03-12" };
		expect(debtCheck(outside)).toMatchObject({
			ok: false,
			errors: {
				agencyDay: "Only a debt in the plan has an agency payment day.",
				agencyPayoffDate: "Only a debt in the plan has an agency payoff date.",
			},
		});
	});
});
