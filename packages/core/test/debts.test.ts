import { describe, expect, it } from "vitest";
import {
	addMonthsClamped,
	DEBT_MAX_APR_BP,
	DEBT_MAX_CENTS,
	DEBT_NAME_MAX,
	debtCheck,
	isPayoffTarget,
	monthlyInterestCents,
	parseIsoDate,
	promoReminders,
	type Debt,
	type DebtKind,
	type DebtInput,
} from "../src/index.ts";

const d = parseIsoDate;

describe("monthlyInterestCents (MR-421)", () => {
	it("is a twelfth of the yearly rate, a half cent rounding up", () => {
		expect(monthlyInterestCents(100_000, 2400)).toBe(2000);
		expect(monthlyInterestCents(100_000, 2499)).toBe(2083); // 2082.5
		expect(monthlyInterestCents(60_000, 2999)).toBe(1500); // 1499.5
		expect(monthlyInterestCents(60_000, 2998)).toBe(1499); // 1499.0
		expect(monthlyInterestCents(1, 2400)).toBe(0);
		expect(monthlyInterestCents(25, 2400)).toBe(1); // 0.5
		expect(monthlyInterestCents(24, 2400)).toBe(0); // 0.48
		expect(monthlyInterestCents(0, 2400)).toBe(0);
		expect(monthlyInterestCents(50_000, 0)).toBe(0);
	});
});

describe("addMonthsClamped", () => {
	it("keeps the day and clamps to a short month", () => {
		expect(addMonthsClamped(d("2026-12-03"), 1)).toBe("2027-01-03");
		expect(addMonthsClamped(d("2026-12-03"), 0)).toBe("2026-12-03");
		expect(addMonthsClamped(d("2027-01-31"), 1)).toBe("2027-02-28");
		expect(addMonthsClamped(d("2027-12-31"), 2)).toBe("2028-02-29");
		expect(addMonthsClamped(d("2026-12-03"), 13)).toBe("2028-01-03");
		expect(addMonthsClamped(d("2026-03-15"), -3)).toBe("2025-12-15");
	});
});

describe("isPayoffTarget", () => {
	it("takes extra money only on a card, a loan and a store deal", () => {
		const takes: DebtKind[] = ["revolving", "installment", "promo_purchase"];
		const leaves: DebtKind[] = ["fixed_term", "managed_plan", "informal"];
		expect(takes.every(isPayoffTarget)).toBe(true);
		expect(leaves.some(isPayoffTarget)).toBe(false);
	});
});

const ok = (over: Partial<DebtInput> = {}): DebtInput => ({
	name: "Example Card",
	kind: "revolving",
	balanceCents: 120_000,
	aprBp: 2499,
	minimumCents: 3500,
	...over,
});

describe("debtCheck", () => {
	it("accepts a card and returns the debt as it would be saved", () => {
		expect(debtCheck(ok({ name: "  Example Card " }))).toEqual({
			ok: true,
			debt: {
				name: "Example Card",
				kind: "revolving",
				balanceCents: 120_000,
				aprBp: 2499,
				minimumCents: 3500,
				deferredInterestCents: 0,
			},
		});
	});

	it("checks the name", () => {
		expect(debtCheck(ok({ name: "   " }))).toMatchObject({ ok: false, first: "name" });
		expect(debtCheck(ok({ name: "x".repeat(DEBT_NAME_MAX) })).ok).toBe(true);
		expect(debtCheck(ok({ name: "x".repeat(DEBT_NAME_MAX + 1) }))).toMatchObject({
			ok: false,
			first: "name",
		});
	});

	it("checks money: whole cents from zero to the limit", () => {
		expect(debtCheck(ok({ balanceCents: 0 })).ok).toBe(true);
		expect(debtCheck(ok({ balanceCents: DEBT_MAX_CENTS })).ok).toBe(true);
		for (const balanceCents of [-1, DEBT_MAX_CENTS + 1, 10.5, Number.NaN]) {
			expect(debtCheck(ok({ balanceCents }))).toMatchObject({ ok: false, first: "balance" });
		}
		expect(debtCheck(ok({ minimumCents: DEBT_MAX_CENTS + 1 }))).toMatchObject({
			ok: false,
			first: "minimum",
		});
		expect(debtCheck(ok({ minimumCents: 12.5 }))).toMatchObject({ ok: false, first: "minimum" });
	});

	it("holds the limits at their own numbers", () => {
		expect(debtCheck(ok({ balanceCents: 100_000_000 })).ok).toBe(true);
		expect(debtCheck(ok({ balanceCents: 100_000_001 })).ok).toBe(false);
		expect(debtCheck(ok({ aprBp: 10_000 })).ok).toBe(true);
		expect(debtCheck(ok({ aprBp: 10_001 })).ok).toBe(false);
		expect(debtCheck(ok({ name: "x".repeat(60) })).ok).toBe(true);
		expect(debtCheck(ok({ name: "x".repeat(61) })).ok).toBe(false);
	});

	it("checks the rate: whole basis points, 0 to 100%", () => {
		expect(debtCheck(ok({ aprBp: 0 })).ok).toBe(true);
		expect(debtCheck(ok({ aprBp: DEBT_MAX_APR_BP })).ok).toBe(true);
		for (const aprBp of [-1, DEBT_MAX_APR_BP + 1, 24.5]) {
			expect(debtCheck(ok({ aprBp }))).toMatchObject({ ok: false, first: "apr" });
		}
		expect(debtCheck(ok({ aprBp: undefined }))).toMatchObject({ ok: false, first: "apr" });
	});

	it("needs a payment of more than zero, except money owed to a person", () => {
		expect(debtCheck(ok({ minimumCents: 0 }))).toMatchObject({ ok: false, first: "minimum" });
		expect(
			debtCheck({ name: "Loan from a friend", kind: "informal", balanceCents: 50_000, minimumCents: 0 }),
		).toMatchObject({
			ok: true,
		});
	});

	it("a fixed term needs an end day and may leave the rate out", () => {
		const base: DebtInput = {
			name: "Sample Auto Loan",
			kind: "fixed_term",
			balanceCents: 900_000,
			minimumCents: 30_000,
		};
		expect(debtCheck(base)).toMatchObject({ ok: false, first: "endDate" });
		expect(debtCheck({ ...base, endDate: "2029-06-30" })).toMatchObject({
			ok: true,
			debt: { aprBp: 0, endDate: "2029-06-30" },
		});
		expect(debtCheck({ ...base, endDate: "2029-02-30" })).toMatchObject({ ok: false, first: "endDate" });
		expect(debtCheck({ ...base, endDate: "2101-01-01" })).toMatchObject({ ok: false, first: "endDate" });
		expect(debtCheck({ ...base, endDate: "2100-12-31" }).ok).toBe(true);
	});

	it("an installment needs a rate and an end day", () => {
		const base: DebtInput = {
			name: "Sample Loan",
			kind: "installment",
			balanceCents: 500_000,
			minimumCents: 20_000,
			endDate: "2028-01-01",
		};
		expect(debtCheck(base)).toMatchObject({ ok: false, first: "apr" });
		expect(debtCheck({ ...base, aprBp: 599 }).ok).toBe(true);
		expect(debtCheck({ ...base, aprBp: 599, endDate: undefined })).toMatchObject({
			ok: false,
			first: "endDate",
		});
	});

	it("a store deal needs a deadline; the interest so far is optional and only for a store deal", () => {
		const base: DebtInput = {
			name: "Sample Furniture",
			kind: "promo_purchase",
			balanceCents: 80_000,
			aprBp: 2999,
			minimumCents: 4000,
		};
		expect(debtCheck(base)).toMatchObject({ ok: false, first: "promoDeadline" });
		expect(debtCheck({ ...base, promoDeadline: "2027-06-03" })).toMatchObject({
			ok: true,
			debt: { promoDeadline: "2027-06-03", deferredInterestCents: 0 },
		});
		expect(debtCheck({ ...base, promoDeadline: "2027-06-03", deferredInterestCents: 5000 })).toMatchObject({
			ok: true,
			debt: { deferredInterestCents: 5000 },
		});
		expect(debtCheck({ ...base, aprBp: undefined, promoDeadline: "2027-06-03" })).toMatchObject({
			ok: false,
			first: "apr",
		});
		expect(debtCheck({ ...base, promoDeadline: "2100-12-31" }).ok).toBe(true);
		expect(debtCheck({ ...base, promoDeadline: "2101-01-01" })).toMatchObject({
			ok: false,
			first: "promoDeadline",
		});
		for (const cents of [1, 2, 5, 6]) {
			expect(debtCheck(ok({ deferredInterestCents: cents }))).toMatchObject({
				ok: false,
				first: "deferredInterest",
			});
		}
		expect(debtCheck({ ...base, promoDeadline: "nope" })).toMatchObject({
			ok: false,
			first: "promoDeadline",
		});
		expect(debtCheck({ ...base, promoDeadline: "2027-06-03", deferredInterestCents: -1 })).toMatchObject({
			ok: false,
			first: "deferredInterest",
		});
		expect(debtCheck(ok({ deferredInterestCents: 100 }))).toMatchObject({
			ok: false,
			first: "deferredInterest",
		});
	});

	it("refuses a field the kind does not use instead of dropping it", () => {
		expect(debtCheck(ok({ endDate: "2028-01-01" }))).toMatchObject({ ok: false, first: "endDate" });
		expect(debtCheck(ok({ promoDeadline: "2028-01-01" }))).toMatchObject({
			ok: false,
			first: "promoDeadline",
		});
		const person: DebtInput = {
			name: "Loan from a friend",
			kind: "informal",
			balanceCents: 50_000,
			minimumCents: 0,
		};
		const refused = debtCheck({ ...person, aprBp: 500 });
		expect(refused).toMatchObject({ ok: false, first: "apr" });
		if (!refused.ok) expect(refused.errors.apr).toContain("blank (or 0)");
		expect(debtCheck({ ...person, aprBp: 0 }).ok).toBe(true);
		expect(debtCheck({ ...person, endDate: "2028-01-01" })).toMatchObject({ ok: false, first: "endDate" });
		const plan: DebtInput = {
			name: "Sample Hospital Plan",
			kind: "managed_plan",
			balanceCents: 200_000,
			minimumCents: 5000,
		};
		expect(debtCheck(plan).ok).toBe(true);
		expect(debtCheck({ ...plan, endDate: "2028-01-01", aprBp: 0 }).ok).toBe(true);
	});

	it("reports every mistake and the first in form order; blank day text counts as none", () => {
		const bad = debtCheck(ok({ name: "", balanceCents: -5, minimumCents: 0, endDate: "" }));
		expect(bad).toMatchObject({ ok: false, first: "name" });
		if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(["balance", "minimum", "name"]);
		expect(debtCheck(ok({ endDate: "", promoDeadline: "" })).ok).toBe(true);
		// A kind the types refuse can still arrive in a request body: set it the way a parsed body would.
		const bogus = ok();
		Reflect.set(bogus, "kind", "bogus");
		expect(debtCheck(bogus)).toMatchObject({ ok: false, first: "kind" });
	});
});

const promo = (over: Partial<Debt> = {}): Debt => ({
	id: "p1",
	name: "Sample Furniture",
	kind: "promo_purchase",
	balanceCents: 90_000,
	balanceAsOf: d("2026-12-01"),
	aprBp: 2999,
	minimumCents: 3000,
	promoDeadline: d("2027-02-01"),
	deferredInterestCents: 0,
	status: "active",
	...over,
});
const today = d("2026-12-03");
const on = (date: string, debt: Debt = promo(), paychecks: Record<string, number> = { p1: 4 }) =>
	promoReminders([debt], d(date), paychecks);

describe("promoReminders (MR-425)", () => {
	it("is quiet more than 60 days out, starts at 60 and again at 30", () => {
		expect(on("2026-12-01")).toEqual([]); // 62 days
		expect(on("2026-12-02")).toEqual([]); // 61 days
		expect(on("2026-12-03")).toHaveLength(1); // 60 days
		expect(on("2026-12-03")[0]).toMatchObject({ daysLeft: 60, stage: "sixty" });
		expect(on("2026-12-04")[0]).toMatchObject({ daysLeft: 59, stage: "sixty" });
		expect(on("2027-01-01")[0]).toMatchObject({ daysLeft: 31, stage: "sixty" });
		expect(on("2027-01-02")[0]).toMatchObject({ daysLeft: 30, stage: "thirty" });
		expect(on("2027-02-01")[0]).toMatchObject({ daysLeft: 0, stage: "thirty" });
		expect(on("2027-02-02")[0]).toMatchObject({ daysLeft: -1, stage: "past_due" });
	});

	it("says what to set aside from each paycheck left, rounded up", () => {
		const r = on("2027-01-02", promo({ balanceCents: 90_001 }), { p1: 4 })[0];
		expect(r?.neededPerPaycheckCents).toBe(22_501);
		expect(r?.text).toBe(
			"The deal on Sample Furniture ends in 30 days. You owe $900.01: set aside $225.01 from each of the 4 paychecks left to pay it in full.",
		);
		expect(on("2027-01-02", promo({ balanceCents: 90_000 }), { p1: 4 })[0]?.neededPerPaycheckCents).toBe(
			22_500,
		);
		expect(on("2027-01-02", promo(), { p1: 1 })[0]?.text).toContain("each of the 1 paycheck left");
	});

	it("with no paycheck left it says to pay now; past due has no amount", () => {
		const none = on("2027-01-30", promo(), { p1: 0 })[0];
		expect(none).not.toHaveProperty("neededPerPaycheckCents");
		expect(none?.text).toBe(
			"The deal on Sample Furniture ends in 2 days. You owe $900.00 and no paycheck is left before then: pay it in full now to avoid the interest.",
		);
		expect(on("2027-01-30", promo(), {})[0]).not.toHaveProperty("neededPerPaycheckCents");
		const late = on("2027-02-04")[0];
		expect(late).not.toHaveProperty("neededPerPaycheckCents");
		expect(late?.text).toBe(
			"The deal on Sample Furniture ended 3 days ago with $900.00 still owed. The interest it was holding back may now be charged. Check your statement.",
		);
		expect(on("2027-02-01")[0]?.text).toContain("ends today");
		expect(on("2027-01-31")[0]?.text).toContain("ends in 1 day.");
	});

	it("skips what is paid, empty, not a store deal or has no deadline", () => {
		expect(on("2027-01-02", promo({ status: "paid_off" }))).toEqual([]);
		expect(on("2027-01-02", promo({ balanceCents: 0 }))).toEqual([]);
		expect(on("2027-01-02", promo({ kind: "revolving" }))).toEqual([]);
		expect(on("2027-01-02", promo({ promoDeadline: undefined }))).toEqual([]);
	});

	it("lists the most urgent first", () => {
		const list = promoReminders(
			[
				promo({ id: "b", name: "B Deal", promoDeadline: d("2027-01-20") }),
				promo({ id: "a", name: "A Deal", promoDeadline: d("2027-01-10") }),
				promo({ id: "c", name: "C Deal", promoDeadline: d("2026-12-01") }),
				promo({ id: "z", name: "Z Deal", promoDeadline: d("2027-01-10") }),
			],
			today,
			{},
		);
		expect(list.map((r) => r.name)).toEqual(["C Deal", "A Deal", "Z Deal", "B Deal"]);
	});
});

describe("debtCheck: the family loan", () => {
	const loan = { name: "Uncle Fester", kind: "informal", balanceCents: 1_300_000, minimumCents: 0 } as const;

	it("lets money owed to a person be marked as the family loan, and carries the mark", () => {
		const checked = debtCheck({ ...loan, tracksFamilyLoan: true });
		expect(checked.ok && checked.debt.tracksFamilyLoan).toBe(true);
	});

	it("carries nothing when it isn't marked (true is the only value a draft holds)", () => {
		for (const tracksFamilyLoan of [undefined, false]) {
			const checked = debtCheck({ ...loan, tracksFamilyLoan });
			expect(checked.ok && checked.debt).not.toHaveProperty("tracksFamilyLoan");
		}
	});

	it("refuses the mark on any other kind, naming the field", () => {
		const checked = debtCheck({
			name: "Example Card",
			kind: "revolving",
			balanceCents: 100_000,
			aprBp: 2000,
			minimumCents: 5_000,
			tracksFamilyLoan: true,
		});
		expect(checked).toEqual({
			ok: false,
			errors: { familyLoan: "Only money owed to a person can be the family loan." },
			first: "familyLoan",
		});
	});
});
